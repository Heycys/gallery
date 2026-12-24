// A tab dragged out of the window (the 0.5.2 windows plan 2.4; the optimization notes' 5.4 将标签拖出当前窗口独立打开: 编辑 B 时拖出
// B，A、C 的顺序和内容保持不变。新位置保留 B 的最新输入、光标和滚动位置。取消拖动或目标打开失败时，原标签继续保留) by the browser's own
// input (CDP mouse events): a pointer captured by the lifted tab is told of moves and the let-go out of the viewport, headless and
// headful alike (checked before this was written; the click that follows lands on the tab too), so no event is made up. The move
// itself is state/windowHandoff.ts moveToWindow (window-handoff.mjs holds its own scenarios and the helpers used here).
// - tabDragOutWeb: three tabs (another, the sample, third), words composed under an input method in the sample and the page scrolled;
//   the sample pressed and dragged above the window: the others back in their places, it back in its own and faded (data-leaving),
//   the order as it was; let go there: a new browser's tab shows the sample with the words, the same element at the window's top and
//   the caret in the same block at the same offset; the tab still there when the new page says hello and taken, gone after, another
//   and third in their order. third dragged out and back in, let go before another: only reordered, nothing opened. another dragged
//   out, Esc: nothing changes, nothing opened at the let-go out there.
// - tabDragOutBlocked: window.open opening nothing (a popup blocker): the sample dragged out and let go stays, said with
//   在新标签页打开, which opens the page and moves it.
// - tabDragOutDesktopStub: the desktop app's window (window.galleryDesktop with openWindow a stand-in that records what it is given
//   and opens the address as a browser's tab): the drag out asks openWindow with the address (?handoff=) and the point it was let go
//   at (the pointerup's screenX, screenY); the tab menu's 在新窗口中打开 moves the tab the same way (no point), a file of 全部文件
//   too (a picture named with %41 in it: the address's # and the handoff's record still agree), and a tab is gone only after the new
//   page took it.
// - tabDragOutReady (0.5.4, state/windowHandoff.ts readyNewWindow): the same shell with a readyWindow that records what it is asked, the
//   window made ready a page this test opens at that address, and openWindow giving it the address as the shell does (onOpenAddress):
//   along the strip nothing is asked; 32px under it, or out of the window, one with ?waiting=<id> and the sample's #, back in the strip
//   nothing more (null), Esc the same; the words typed just before in the file while the tab is still held. That page stands with
//   nothing shown (its top bar and sidebar there, no tab of a document), says so to the shell, and has the sample's page begun behind.
//   Let go: the same handoff's id, that very page shown (not loaded again) with the words, the element at the window's top and the
//   caret where they were, ?waiting= gone from the address, the tab gone. another held outside, its page scrolled since: another id, its
//   page loaded anew at the new place. The tab's menu open: asked; Esc: null.
import fs from "node:fs/promises";
import path from "node:path";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { caretIn, caretNow, composeAndCommit, heard, keyOf, listen, pagePath, placeOf, records, shownFrame, tabsOf, threeTabs, toastNow, until, watchPages } from "./window-handoff.mjs";

// The strip of `page`'s top bar as drawn: the tabs' keys in order, the lifted, the leaving and the closing ones, the transforms the
// drag wrote, each one's opacity.
const stripOf = (page) => page.evaluate(() => {
  const nodes = [...document.querySelectorAll(".topbar .doc-tab")];
  const with_ = (test) => nodes.filter(test).map((node) => node.dataset.key);
  return {
    keys: nodes.map((node) => node.dataset.key),
    lifted: with_((node) => node.hasAttribute("data-lifted")),
    leaving: with_((node) => node.hasAttribute("data-leaving")),
    closing: with_((node) => node.classList.contains("closing")),
    transforms: nodes.map((node) => node.style.transform),
    opacity: Object.fromEntries(nodes.map((node) => [node.dataset.key, Number(getComputedStyle(node).opacity)])),
    dragging: document.body.classList.contains("dragging"),
  };
});
// The middle of the tab of `key` in `page`'s strip.
const tabAt = (page, key) => page.evaluate((key) => {
  const node = document.querySelector(`.topbar .doc-tab[data-key="${CSS.escape(key)}"]`);
  const box = node?.getBoundingClientRect();
  return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
}, key);
// Where the pointer was let go, each time (screenX, screenY of every pointerup): window.__ups.
const watchUps = (page) => page.evaluate(() => {
  window.__ups = [];
  window.addEventListener("pointerup", (event) => window.__ups.push({ x: event.screenX, y: event.screenY }), true);
});
// The tab of `key` pressed, moved 40px along the strip (lifted), then to `to` ({ x, y }, the page's px: out of the window when
// negative), each in steps; the button still down.
async function dragTo(t, key, to) {
  const from = await tabAt(t.page, key);
  if (!from) return false;
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move(from.x + 40, from.y + 2, { steps: 6 });
  await t.page.mouse.move(to.x ?? from.x + 40, to.y, { steps: 8 });
  await t.sleep(300);
  return true;
}
// Out of the window, as drawn: `key` lifted and leaving, faded, every tab in its own place (no transform), the order `keys`.
const leavingAs = (strip, key, keys) => JSON.stringify(strip.keys) === JSON.stringify(keys) && JSON.stringify(strip.lifted) === JSON.stringify([key])
  && JSON.stringify(strip.leaving) === JSON.stringify([key]) && strip.transforms.every((transform) => transform === "") && strip.opacity[key] < 0.6;
// The item of the tab menu of `key` called `label` chosen (a right click on the tab, Gallery's menu card).
async function tabMenu(t, key, label) {
  const at = await tabAt(t.page, key);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 }).catch(() => {});
  return t.page.evaluate((label) => {
    const item = [...document.querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
    item?.click();
    return Boolean(item);
  }, label);
}

export async function tabDragOutWeb(t, helpers) {
  const { paragraph } = helpers;
  const pages = watchPages(t);
  try {
    const { frame } = await threeTabs(t, helpers);
    if (!frame) return;
    const [A, B, C] = ["another", "sample", "third"].map((slug) => keyOf(t, slug));
    t.check(await caretIn(frame, paragraph, "直接打开的独立"), "the caret in a paragraph of the sample");
    await composeAndCommit(t, "tuochu", "拖出");
    t.check(await frame.evaluate(() => document.querySelector("main")?.textContent.includes("独立拖出")), "the words composed and committed on the page");
    await frame.evaluate(() => window.scrollBy(0, 120));
    await t.sleep(200);
    const before = await placeOf(t.page);
    t.check(before && before.unit && before.offset === paragraph.indexOf("直接打开的独立") + "直接打开的独立拖出".length && before.y > 0 && before.top,
      "the place before: the caret's block and offset, the element at the top, scrolled", JSON.stringify(before));
    t.check(!(await t.read()).includes("独立拖出"), "the words not in the file yet: the move hands them in");

    // The sample dragged above the window: leaving, the order as it was.
    await listen(t.page);
    t.check(await dragTo(t, B, { y: -40 }), "the sample's tab pressed and dragged");
    let strip = await stripOf(t.page);
    t.check(leavingAs(strip, B, [A, B, C]) && strip.dragging, "above the window: the others back in their places, the sample back in its own and faded, the order kept", JSON.stringify(strip));
    t.check(pages.born.length === 0, "nothing opened yet");
    await t.page.mouse.up();
    await t.sleep(150);
    strip = await stripOf(t.page);
    t.check(strip.lifted.length === 0 && strip.leaving.length === 0 && JSON.stringify(strip.closing) === JSON.stringify([B]) && JSON.stringify(strip.keys) === JSON.stringify([A, B, C]),
      "let go there: nothing lifted, the sample drawn moving, the order kept", JSON.stringify(strip));
    t.check((await tabsOf(t.page)).active === B, "the click the let-go ends with switched nothing", JSON.stringify(await tabsOf(t.page)));
    const other = await pages.next();
    t.check(Boolean(other), "a new browser's tab opened");
    if (!other) return;
    t.check(await until(t, async () => (await tabsOf(t.page)).keys.length === 2, 40000), "then the tab gone from this window");
    const said = await heard(t.page);
    const hello = said.find((one) => one.type === "hello");
    const taken = said.find((one) => one.type === "taken");
    t.check(Boolean(hello) && hello.keys.includes(B) && Boolean(taken) && taken.keys.includes(B), "the tab still there when the new page said hello and taken", JSON.stringify(said));
    const left = await tabsOf(t.page);
    t.check(JSON.stringify(left.keys) === JSON.stringify([A, C]) && left.moving === null, "another and third left in their order", JSON.stringify(left));
    t.check((await t.read()).includes("独立拖出"), "the words in the file");

    // The new page: the sample, the words, the place, the caret.
    const there = await shownFrame(t, other, pagePath(t, "sample"));
    t.check(Boolean(there), "the new page shows the sample");
    if (there) {
      t.check(await there.evaluate(() => document.querySelector("main")?.textContent.includes("独立拖出")), "with the words");
      const after = await placeOf(other);
      t.check(after && JSON.stringify(after.top) === JSON.stringify(before.top), "the same element at the window's top", JSON.stringify({ before, after }));
      let caret = null;
      t.check(await until(t, async () => { caret = await caretNow(there); return caret?.unit === before.unit && caret.offset === before.offset; }, 5000),
        "the caret in the same block, at the same offset", JSON.stringify({ before, caret }));
    }
    t.check((await records(other)).length === 0, "the record gone");
    await t.page.bringToFront();

    // third dragged out and back in, let go before another: reordered only.
    const first = await tabAt(t.page, A);
    t.check(await dragTo(t, C, { y: -30 }), "third pressed and dragged out");
    strip = await stripOf(t.page);
    t.check(leavingAs(strip, C, [A, C]), "third out of the window: leaving", JSON.stringify(strip));
    await t.page.mouse.move(first.x - 30, first.y + 2, { steps: 10 });
    await t.sleep(250);
    strip = await stripOf(t.page);
    t.check(JSON.stringify(strip.lifted) === JSON.stringify([C]) && strip.leaving.length === 0 && strip.transforms.some(Boolean), "back in the window: following the pointer again, another made way", JSON.stringify(strip));
    await t.page.mouse.up();
    await t.sleep(500);
    strip = await stripOf(t.page);
    t.check(JSON.stringify(strip.keys) === JSON.stringify([C, A]) && strip.lifted.length === 0 && strip.closing.length === 0, "let go before another: third the first, nothing moved away", JSON.stringify(strip));

    // another dragged out, Esc: nothing changes; the let-go out there opens nothing.
    t.check(await dragTo(t, A, { y: -30 }), "another pressed and dragged out");
    t.check(leavingAs(await stripOf(t.page), A, [C, A]), "another leaving", JSON.stringify(await stripOf(t.page)));
    await t.press("Escape");
    await t.sleep(400);
    strip = await stripOf(t.page);
    t.check(strip.lifted.length === 0 && strip.leaving.length === 0 && !strip.dragging, "Esc: given up, nothing lifted or leaving", JSON.stringify(strip));
    await t.page.mouse.up();
    await t.sleep(1500);
    strip = await stripOf(t.page);
    t.check(JSON.stringify(strip.keys) === JSON.stringify([C, A]) && strip.closing.length === 0 && pages.born.length === 0, "let go out there after: nothing moved, nothing opened", JSON.stringify({ strip, born: pages.born.length }));
    t.check(JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([C, A]), "the tabs as the strip says");
    t.check(pages.errors.length === 0, "no error on the new page", pages.errors.join(" | "));
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}

export async function tabDragOutBlocked(t, helpers) {
  const pages = watchPages(t);
  try {
    const { frame } = await threeTabs(t, helpers);
    if (!frame) return;
    const [A, B, C] = ["another", "sample", "third"].map((slug) => keyOf(t, slug));
    // window.open opening nothing (a popup blocker): no hello within 8 s.
    await t.page.evaluate(() => { window.__realOpen = window.open; window.open = () => null; });
    t.check(await dragTo(t, B, { y: -40 }), "the sample dragged out");
    t.check(leavingAs(await stripOf(t.page), B, [A, B, C]), "leaving");
    const started = Date.now();
    await t.page.mouse.up();
    await t.sleep(1000);
    t.check(JSON.stringify((await stripOf(t.page)).closing) === JSON.stringify([B]), "while it waits: the sample drawn moving");
    let told = null;
    t.check(await until(t, async () => (told = await toastNow(t.page))?.text.startsWith("新标签页没有打开，「"), 15000), "said the new tab did not open", JSON.stringify(told));
    t.check(Date.now() - started >= 7500 && told?.text.includes("」留在这里。") && told.action === "在新标签页打开", "after 8 s, with 在新标签页打开", JSON.stringify({ told, after: Date.now() - started }));
    let strip = await stripOf(t.page);
    t.check(JSON.stringify(strip.keys) === JSON.stringify([A, B, C]) && strip.closing.length === 0 && (await tabsOf(t.page)).active === B, "the sample kept, active, not drawn moving", JSON.stringify(strip));
    t.check(pages.born.length === 0 && (await records(t.page)).length === 0, "nothing opened, no record left");
    // 在新标签页打开: opened this time, moved.
    await t.page.evaluate(() => { window.open = window.__realOpen; });
    await t.page.evaluate(() => [...document.querySelectorAll(".toast button")].find((node) => node.textContent === "在新标签页打开")?.click());
    const opened = await pages.next();
    t.check(Boolean(opened), "在新标签页打开: a new page");
    t.check(await until(t, async () => (await tabsOf(t.page)).keys.length === 2, 40000), "…the sample moved to it", JSON.stringify(await tabsOf(t.page)));
    strip = await stripOf(t.page);
    t.check(JSON.stringify(strip.keys) === JSON.stringify([A, C]), "another and third left in their order", JSON.stringify(strip));
    if (opened) t.check(Boolean(await shownFrame(t, opened, pagePath(t, "sample"))), "…which shows the sample");
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}

// The page told it is the desktop app's window on Windows before its first script runs, with openWindow a stand-in: each call in
// window.__openWindow ([address, at]), the address then opened as a browser's tab (noopener); window.open counted in
// window.__windowOpens. `ready`: with a readyWindow too, what it was asked in window.__ready, and openWindow opens nothing itself: it
// answers what window.__deliver (exposed by the test) says of the address.
async function fakeDesktop(t, { ready = false } = {}) {
  await t.page.evaluateOnNewDocument((ready) => {
    if (window !== window.top) return;
    window.__openWindow = [];
    window.__windowOpens = 0;
    const real = window.open.bind(window);
    window.open = (...args) => { window.__windowOpens += 1; return real(...args); };
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {},
      openWindow: async (address, at) => {
        window.__openWindow.push([address, at ?? null]);
        real(address, "_blank", "noopener");
        return true;
      },
    };
    if (ready) {
      window.__ready = [];
      window.galleryDesktop.readyWindow = (address) => window.__ready.push(address);
      window.galleryDesktop.openWindow = async (address, at) => {
        window.__openWindow.push([address, at ?? null]);
        return (await window.__deliver(address)) === true;
      };
    }
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - 137, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
  }, ready);
}

export async function tabDragOutReady(t, helpers) {
  const { paragraph } = helpers;
  const pages = watchPages(t);
  let waiting = null;
  try {
    await t.page.exposeFunction("__deliver", (address) => waiting.evaluate((address) => { if (!window.__onAddress) return false; window.__onAddress(address); return true; }, address));
    await fakeDesktop(t, { ready: true });
    const { frame } = await threeTabs(t, helpers);
    if (!frame) return;
    const [A, B, C] = ["another", "sample", "third"].map((slug) => keyOf(t, slug));
    const asked = () => t.page.evaluate(() => window.__ready.slice());
    const idOf = (address, name) => new URL(address).searchParams.get(name);
    // The window the shell makes ready, a main window's page behind the one the tab is dragged in (there before the drag: a page opened
    // in front meanwhile takes the focus, which gives the drag up), and at() the address asked, until it stands ready and has begun
    // `slug`'s page.
    async function windowBehind() {
      const page = await t.page.browserContext().newPage();
      await page.setViewport({ width: 1280, height: 900 });
      await page.evaluateOnNewDocument(() => {
        if (window !== window.top) return;
        window.__says = [];
        window.galleryDesktop = { titleBar: "overlay", platform: "win32", windowKind: "main", setTitleBar() {}, openWindow: async () => true, windowShows: (what) => window.__says.push(what), onOpenAddress: (handler) => { window.__onAddress = handler; return () => {}; } };
      });
      page.on("pageerror", (error) => pages.errors.push(String(error.message).split("\n")[0]));
      await t.page.bringToFront();
      return page;
    }
    async function at(page, address, slug) {
      await page.goto(address);
      const src = pagePath(t, slug);
      const begun = await until(t, () => page.evaluate((src) => {
        const early = document.querySelector(`iframe[src="${src}"]`);
        if (!window.__says.includes("nothing") || !early?.contentDocument?.querySelector("main") || early.contentDocument.readyState !== "complete") return false; // (no frames there: drawn once in front)
        early.contentWindow.__begun = true;
        return true;
      }, src), 20000);
      return { begun, now: await page.evaluate(() => JSON.stringify({ says: window.__says, frames: [...document.querySelectorAll("iframe")].map((frame) => [frame.getAttribute("src"), frame.contentDocument?.readyState]) })) };
    }
    const standing = (page) => page.evaluate(() => ({ bar: Boolean(document.querySelector("header.topbar")), sidebar: Boolean(document.querySelector(".sb-inner")), shown: document.querySelectorAll(".report-pane iframe").length, search: location.search.replace(/=.*/, "=") }));

    // Along the strip, under it, back, out, Esc.
    t.check(await caretIn(frame, paragraph, "直接打开的独立"), "the caret in a paragraph of the sample");
    await composeAndCommit(t, "tuochu", "拖出");
    await frame.evaluate(() => window.scrollBy(0, 120));
    await t.sleep(200);
    const before = await placeOf(t.page);
    const own = await tabAt(t.page, B);
    await t.page.mouse.move(own.x, own.y);
    await t.page.mouse.down();
    await t.page.mouse.move(own.x + 40, own.y + 2, { steps: 6 });
    await t.page.mouse.move(own.x - 40, own.y + 20, { steps: 6 });
    await t.sleep(250);
    t.check((await asked()).length === 0, "along the strip: nothing asked of the shell", JSON.stringify(await asked()));
    await t.page.mouse.move(own.x, own.y + 90, { steps: 6 });
    t.check(await until(t, async () => (await asked()).length === 1, 3000), "under the strip: a window made ready", JSON.stringify(await asked()));
    let [address] = await asked();
    t.check(/\?waiting=[a-z2-7]{20}#/.test(address ?? "") && decodeURIComponent(new URL(address).hash) === `#${t.link()}`, "…at the workbench's address, ?waiting= and the sample's #", JSON.stringify(address));
    t.check((await t.read()).includes("独立拖出"), "…the words typed just before in the file by then");
    await t.page.mouse.move(own.x, own.y, { steps: 6 });
    t.check(await until(t, async () => (await asked()).at(-1) === null, 3000) && (await asked()).length === 2 && (await records(t.page)).length === 0, "back in the strip: not wanted any more, its record gone", JSON.stringify(await asked()));
    await t.page.mouse.move(own.x, own.y - 60, { steps: 6 });
    t.check(await until(t, async () => (await asked()).length === 3, 3000), "out over the window's top: wanted again");
    await t.page.keyboard.press("Escape");
    t.check(await until(t, async () => (await asked()).length === 4 && (await asked())[3] === null, 3000), "Esc: not wanted", JSON.stringify(await asked()));
    await t.page.mouse.up();
    await t.sleep(300);
    t.check((await tabsOf(t.page)).keys.length === 3 && (await t.page.evaluate(() => window.__openWindow.length)) === 0, "nothing moved");

    // Held outside until the window stands ready, then let go.
    waiting = await windowBehind();
    t.check(await dragTo(t, B, { y: -40 }), "the sample dragged above the window");
    t.check(await until(t, async () => (await asked()).length === 5, 3000), "a window made ready");
    address = (await asked())[4];
    let made = await at(waiting, address, "sample");
    t.check(made.begun, "that window says it stands ready, the sample's page begun behind it", made.now);
    let stands = await standing(waiting);
    t.check(stands.bar && stands.sidebar && stands.shown === 0 && stands.search === "?waiting=", "…its workbench there, no document shown", JSON.stringify(stands));
    t.check(JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([A, B, C]), "the tab still in its window");
    await t.page.mouse.up();
    t.check(await until(t, async () => JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([A, C]), 20000), "let go: the sample moved", JSON.stringify(await tabsOf(t.page)));
    let [given] = (await t.page.evaluate(() => window.__openWindow)).at(-1) ?? [];
    t.check(Boolean(given) && idOf(given, "handoff") === idOf(address, "waiting"), "…by the handoff its window was made ready with", JSON.stringify([address, given]));
    await waiting.bringToFront();
    let there = await shownFrame(t, waiting, pagePath(t, "sample"));
    t.check(Boolean(there), "that window shows the sample");
    if (there) {
      t.check(await there.evaluate(() => window.__begun === true), "…the very page begun behind it, not loaded again");
      t.check(await there.evaluate(() => document.querySelector("main")?.textContent.split("独立拖出").length === 2), "…with the words, once");
      const after = await placeOf(waiting);
      t.check(after && JSON.stringify(after.top) === JSON.stringify(before.top), "…the same element at the window's top", JSON.stringify({ before, after }));
      let caret = null;
      t.check(await until(t, async () => { caret = await caretNow(there); return caret?.unit === before.unit && caret.offset === before.offset; }, 5000), "…the caret in the same block, at the same offset", JSON.stringify({ before, caret }));
    }
    t.check((await waiting.evaluate(() => location.search)) === "" && (await records(waiting)).length === 0, "nothing of its waiting in the address, the record gone", await waiting.evaluate(() => location.href));
    await waiting.close();

    // another held outside, its page scrolled since: what its window began is not what is shown.
    waiting = await windowBehind();
    const tab = await tabAt(t.page, A);
    await t.page.mouse.click(tab.x, tab.y);
    const source = await shownFrame(t, t.page, pagePath(t, "another"));
    t.check(Boolean(source) && await dragTo(t, A, { y: -40 }), "another shown, dragged above the window");
    t.check(await until(t, async () => (await asked()).length === 6, 3000), "a window made ready");
    address = (await asked())[5];
    made = await at(waiting, address, "another");
    t.check(made.begun, "another's page begun behind it", made.now);
    const place = await source.evaluate(() => { document.body.style.minHeight = "4000px"; window.scrollTo(0, 150); return Math.round(scrollY); });
    await t.sleep(200);
    await t.page.mouse.up();
    t.check(await until(t, async () => JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([C]), 20000), "let go: another moved", JSON.stringify(await tabsOf(t.page)));
    [given] = (await t.page.evaluate(() => window.__openWindow)).at(-1) ?? [];
    t.check(place > 0 && Boolean(given) && idOf(given, "handoff") !== idOf(address, "waiting"), "scrolled since: another handoff", JSON.stringify([place, address, given]));
    await waiting.bringToFront();
    there = await shownFrame(t, waiting, pagePath(t, "another"));
    t.check(Boolean(there) && await there.evaluate(() => window.__begun !== true), "…another's page loaded anew, never the one begun before");
    stands = await waiting.evaluate(() => document.querySelectorAll("iframe.report-frame").length);
    t.check(stands === 1, "…which is gone", String(stands));

    // The tab's menu.
    await t.page.bringToFront();
    const last = await tabAt(t.page, C);
    if (last) {
      await t.page.mouse.click(last.x, last.y, { button: "right" });
      t.check(await until(t, async () => (await asked()).length === 7 && (await asked())[6] !== null, 5000), "the tab's menu open: a window made ready", JSON.stringify(await asked()));
      await t.page.keyboard.press("Escape");
      t.check(await until(t, async () => (await asked()).length === 8 && (await asked())[7] === null, 3000), "Esc: not wanted", JSON.stringify(await asked()));
    }
    t.check(pages.errors.length === 0, "no error on the windows", pages.errors.join(" | "));
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
  }
}

export async function tabDragOutDesktopStub(t, helpers) {
  const pages = watchPages(t);
  try {
    await fakeDesktop(t);
    const { frame } = await threeTabs(t, helpers);
    if (!frame) return;
    const [A, B, C] = ["another", "sample", "third"].map((slug) => keyOf(t, slug));
    const calls = () => t.page.evaluate(() => ({ calls: window.__openWindow.slice(), opens: window.__windowOpens }));
    await watchUps(t.page);

    // The drag out: openWindow given the address and the point it was let go at.
    t.check(await dragTo(t, B, { y: -40 }), "the sample dragged above the window");
    t.check(leavingAs(await stripOf(t.page), B, [A, B, C]), "leaving");
    await t.page.mouse.up();
    t.check(await until(t, async () => (await calls()).calls.length === 1, 15000), "openWindow asked");
    const up = await t.page.evaluate(() => window.__ups.at(-1));
    let asked = await calls();
    const [address, at] = asked.calls[0] ?? [];
    t.check(/\?handoff=[a-z2-7]{20}#/.test(address ?? "") && decodeURIComponent(new URL(address).hash) === `#${t.link()}`, "…with the workbench's address, ?handoff= and the sample's #", JSON.stringify(asked));
    t.check(at && up && at.x === up.x && at.y === up.y, "…and the point it was let go at (the pointerup's screenX, screenY)", JSON.stringify({ at, up }));
    t.check(asked.opens === 0, "window.open never called", JSON.stringify(asked));
    let opened = await pages.next();
    t.check(Boolean(opened), "the new window opened");
    t.check(await until(t, async () => JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([A, C]), 40000), "the sample moved to it", JSON.stringify(await tabsOf(t.page)));
    if (opened) t.check(Boolean(await shownFrame(t, opened, pagePath(t, "sample"))), "…which shows the sample");
    await t.page.bringToFront();

    // A file of 全部文件 (a picture, %41 in its name) in a tab of its own, moved by the tab menu's 在新窗口中打开.
    const name = "截图%41.jpg";
    await fs.writeFile(path.join(t.studio, name), await fs.readFile(path.join(MEDIA_DIR, "image", "photo.jpg")));
    const fileKey = `~${t.project}/${name}`;
    await t.page.evaluate(async (id, name) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, name, { intent: "new" }), t.project, name);
    const picture = (page) => page.evaluate((name) => Boolean(document.querySelector(`.report-pane .file-view[data-file="${CSS.escape(name)}"] .image-view-img`)), name);
    t.check(await until(t, () => picture(t.page), 15000), "the picture in a tab of its own");
    t.check(JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([A, C, fileKey]), "three tabs, the picture's the last", JSON.stringify(await tabsOf(t.page)));
    await listen(t.page);
    t.check(await tabMenu(t, fileKey, "在新窗口中打开"), "its menu has 在新窗口中打开");
    t.check(await until(t, async () => (await calls()).calls.length === 2, 15000), "openWindow asked again");
    asked = await calls();
    const [fileAddress, fileAt] = asked.calls[1] ?? [];
    t.check(/\?handoff=[a-z2-7]{20}#/.test(fileAddress ?? "") && fileAt === null && asked.opens === 0, "…with ?handoff=, no point, no window.open", JSON.stringify(asked));
    opened = await pages.next();
    t.check(Boolean(opened), "the new window opened");
    t.check(await until(t, async () => JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([A, C]), 40000), "the picture moved to it", JSON.stringify(await tabsOf(t.page)));
    let said = await heard(t.page);
    t.check(said.some((one) => one.type === "taken" && one.keys.includes(fileKey)), "its tab still here when the new window took it", JSON.stringify(said));
    if (opened) {
      t.check(await until(t, () => picture(opened), 15000), "…which shows the picture");
      const theirs = await tabsOf(opened);
      t.check(theirs.active === fileKey && theirs.keys.length === 1, "its one tab, the picture's", JSON.stringify(theirs));
    }
    await t.page.bringToFront();

    // third by the menu: gone only once the new window took it.
    await listen(t.page);
    t.check(await tabMenu(t, C, "在新窗口中打开"), "third's 在新窗口中打开");
    opened = await pages.next();
    t.check(Boolean(opened), "the new window opened");
    t.check(await until(t, async () => JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([A]), 40000), "third moved to it", JSON.stringify(await tabsOf(t.page)));
    said = await heard(t.page);
    const hello = said.find((one) => one.type === "hello");
    const taken = said.find((one) => one.type === "taken");
    t.check(Boolean(hello) && hello.keys.includes(C) && Boolean(taken) && taken.keys.includes(C), "third still here at hello and taken, gone after", JSON.stringify(said));
    if (opened) t.check(Boolean(await shownFrame(t, opened, pagePath(t, "third"))), "the new window shows third");
    t.check((await calls()).calls.length === 3 && (await calls()).opens === 0, "each through openWindow", JSON.stringify(await calls()));
    t.check(pages.errors.length === 0, "no error on the new pages", pages.errors.join(" | "));
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await pages.end();
    await fs.rm(path.join(t.studio, "截图%41.jpg"), { force: true }).catch(() => {});
  }
}
