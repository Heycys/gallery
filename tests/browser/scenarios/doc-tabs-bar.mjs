// The top bar's two states (src/workbench/app/features/topbar/TabBar.tsx, Topbar.tsx; docs/workbench.md "Document tabs"): one tab, the
// top bar as it always was; two or more in the desktop app's window, its left part (the crumbs and the saved state) a strip of tabs,
// still one row of 44px, the buttons at its right as they were. A browser is told it is the desktop app's window as the app's preload
// tells it (`window.galleryDesktop`: the title bar drawn by the page, "overlay", on "win32" or "darwin"), the window's buttons' room as
// Window Controls Overlay gives it (scenarios/desktop-title-bar.mjs does the same). Tabs are opened through the workbench's own
// navigation module as Vite serves it (one instance with the app's), the way the entries of a later stage will open them.
// - docTabsTwoStates: one tab and two; a click on a tab, its × and the middle button; the dots (a receipt left behind, a page changed
//   elsewhere); every shape of the top bar with tabs: a document, a custom page, an extension's web page, nothing open, a database
//   over the whole page (the bar not given way then); macOS.
// - docTabsOverflow: 20 tabs, two of one name in two folders; 1280px and 480px windows: the buttons at the right whole, the active tab
//   in sight and clear of the fades, nothing after the strip (no ⌄); the strip scrolls sideways (the vertical wheel, a sideways wheel,
//   Shift and the wheel), a narrow fade at each end that hides tabs (each growing in and going out as the strip scrolls, none at an
//   end it has reached), the tabs under a fade clicked; the last tab dragged to the strip's left edge and held: the strip scrolls back
//   by itself under it.
// - docTabsNoJump: the frame and the page's text where they were as a second tab comes and goes (the bar's height never changes).
// - docTabsDrag: a tab pressed and moved sideways into another place (lib/rowDrag.ts), only along the strip, the title bar not dragging
//   the window meanwhile; Esc, far below, far left, a press on ×, a click and the middle button after.
// GALLERY_TEST_SHOTS=<folder>: pictures of the window at 1280×800, 2x, the window's buttons drawn where the system draws them.
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { clickDocRow } from "./studio-places.mjs";

const LIGHTS = 86; // macOS: the traffic lights' room at the left (desktop-title-bar.mjs)
const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right

// The page told it is the desktop app's window on `platform` (sessionStorage's test:desktop-platform, win32 at first), before its
// first script runs.
async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((lights, buttons) => {
    let platform = "win32";
    try { platform = sessionStorage.getItem("test:desktop-platform") || "win32"; } catch {}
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

// A picture of the window, the window's buttons drawn where the system draws them (a browser has none); `pointer` ({ x, y }): an arrow
// drawn where the pointer is (a picture has none).
async function shoot(t, name, platform = "win32", pointer = null) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  await t.page.evaluate((platform, lights, buttons, pointer) => {
    const box = document.body.appendChild(document.createElement("div"));
    box.id = "test-window-buttons";
    if (platform === "darwin") {
      box.style.cssText = `position:fixed;left:0;top:0;width:${lights}px;height:44px;z-index:2147483647;pointer-events:none`;
      ["#ff5f57", "#febc2e", "#28c840"].forEach((fill, at) => {
        const disc = box.appendChild(document.createElement("span"));
        disc.style.cssText = `position:absolute;left:${17 + 20 * at}px;top:16px;width:12px;height:12px;border-radius:50%;background:${fill};box-shadow:inset 0 0 0 0.5px rgba(0,0,0,.18)`;
      });
    } else {
      const ink = getComputedStyle(document.documentElement).getPropertyValue("--icoPri").trim() || "#5c5a55";
      box.style.cssText = `position:fixed;right:0;top:0;width:${buttons}px;height:44px;z-index:2147483647;pointer-events:none;display:flex`;
      for (const glyph of ["—", "▢", "✕"]) {
        const cell = box.appendChild(document.createElement("span"));
        cell.textContent = glyph;
        cell.style.cssText = `flex:1;display:flex;align-items:center;justify-content:center;font:12px system-ui;color:${ink}`;
      }
    }
    if (pointer) {
      const mark = box.appendChild(document.createElement("div"));
      mark.style.cssText = `position:fixed;left:${pointer.x}px;top:${pointer.y}px;width:14px;height:20px`;
      mark.innerHTML = '<svg viewBox="0 0 14 20" width="14" height="20"><path d="M1 1 L1 16 L5 12 L8 19 L10.5 18 L7.5 11 L13 11 Z" fill="#111" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
    }
  }, platform, LIGHTS, WINDOWS_BUTTONS, pointer);
  await t.page.screenshot({ path: path.join(shots, `${name}.png`), captureBeyondViewport: false });
  await t.page.evaluate(() => document.getElementById("test-window-buttons")?.remove());
}

// What the top bar shows: its classes and height, the tabs (name, hint, active, dot, tip, whether wholly in the strip's sight, whether
// × shows, whether clear of the fades), the crumbs and the saved state, what stands after the strip (nothing), the strip's fades, the buttons at its right (each whole: nothing over them, not cut), where the shown frame starts.
const bar = (t) => t.page.evaluate(() => {
  const top = document.querySelector(".topbar");
  const stripEl = top.querySelector(".doc-tabs");
  const strip = stripEl?.getBoundingClientRect();
  // The fades (tab-bar.css): the mask on the strip and how wide each end's is now (the strip's own scroll drives them).
  const css = stripEl && getComputedStyle(stripEl);
  const fade = css ? {
    mask: (css.maskImage || css.webkitMaskImage || "none") !== "none",
    start: Math.round(parseFloat(css.getPropertyValue("--tb-tabs-fade-start") || "0") * 100) / 100,
    end: Math.round(parseFloat(css.getPropertyValue("--tb-tabs-fade-end") || "0") * 100) / 100,
    scroll: Math.round(stripEl.scrollLeft), max: Math.round(stripEl.scrollWidth - stripEl.clientWidth),
  } : null;
  const whole = (node) => {
    const rect = node.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    return rect.width > 0 && [rect.left + 2, rect.left + rect.width / 2, rect.right - 2].every((x) => node.contains(document.elementFromPoint(x, y)));
  };
  const tabs = [...top.querySelectorAll(".doc-tab")].map((node) => {
    const rect = node.getBoundingClientRect();
    return {
      name: node.querySelector(".doc-tab-name")?.textContent ?? "", hint: node.querySelector(".doc-tab-hint")?.textContent ?? "",
      active: node.getAttribute("aria-selected") === "true", dot: node.querySelector(".doc-tab-dot")?.className.replace("doc-tab-dot", "").trim() ?? "",
      key: node.dataset.key, tip: node.dataset.tip, sub: node.dataset.sub ?? "", width: Math.round(rect.width),
      seen: Boolean(strip) && rect.left >= strip.left - 0.5 && rect.right <= strip.right + 0.5,
      clear: Boolean(strip) && rect.left >= strip.left + fade.start - 0.5 && rect.right <= strip.right - fade.end + 0.5,
      close: getComputedStyle(node.querySelector(".doc-tab-close")).visibility === "visible",
    };
  });
  const right = [...top.querySelectorAll(".tb-right > *")].filter((node) => node.getClientRects().length > 0);
  const after = top.querySelectorAll(".tb-tabs > :not(.doc-tabs)").length;
  const frame = document.querySelector("iframe.report-frame:not([data-pending]), iframe.link-frame");
  return {
    cls: top.className, height: Math.round(top.getBoundingClientRect().height * 100) / 100, tabs,
    crumbs: Boolean(top.querySelector(".crumbs")), badge: Boolean(top.querySelector(".session-badge")),
    after, fade, over: Boolean(top.querySelector(".tb-tabs.over")),
    right: right.map((node) => node.getAttribute("aria-label") || node.textContent.trim()),
    rightWhole: [...top.querySelectorAll(".tb-right button")].filter((node) => node.getClientRects().length > 0).every(whole),
    rightEnd: Math.round(top.querySelector(".tb-right")?.getBoundingClientRect().right ?? 0),
    frameTop: frame ? Math.round(frame.getBoundingClientRect().top) : null,
    window: innerWidth,
  };
});

// One of the workbench's navigation functions (state/navigation.ts), as Vite serves it.
const call = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
const tabIds = (t) => t.page.evaluate(async () => (await import("/src/workbench/app/state/tabs.ts")).tabsStore.get().tabs.map((tab) => tab.id));
// One frame left (the page before gone).
async function settled(t) {
  for (let tries = 0; tries < 40; tries += 1) {
    if (await t.page.evaluate(() => document.querySelectorAll("iframe.report-frame:not([data-warm])").length <= 1)) return;
    await t.sleep(150);
  }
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
// The middle of a tab's ×, or of the tab (index `at` of the strip).
const tabPoint = (t, at, part = ".doc-tab") => t.page.evaluate((at, part) => {
  const tab = document.querySelectorAll(".topbar .doc-tab")[at];
  const node = part === ".doc-tab" ? tab : tab?.querySelector(part);
  const rect = node?.getBoundingClientRect();
  return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
}, at, part);
async function mood(t, scheme) {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await t.sleep(150);
}
// The window opened again on `platform`, the sidebar as asked (expanded, at 270).
async function reopen(t, { openHome }, platform, expanded = true) {
  await t.page.evaluate((platform, expanded) => {
    sessionStorage.setItem("test:desktop-platform", platform);
    localStorage.setItem("gallery/workbench:sidebar", JSON.stringify({ expanded, width: 270 }));
  }, platform, expanded);
  await openHome(t);
}

// A small database (its block id tabsdbse), a document's to put over the whole page.
const DATABASE = `<div class="doc-database" data-block-id="tabsdbse">
      <script type="application/json">
      { "columns": [{ "id": "title", "name": "任务", "type": "title", "width": 220 }, { "id": "est", "name": "估时", "type": "number" }],
        "views": [{ "id": "v1", "name": "全部任务", "layout": "table" }] }
      </script>
      <table>
        <thead><tr><th data-column="title">任务</th><th data-column="est">估时</th></tr></thead>
        <tbody>
${Array.from({ length: 6 }, (_, at) => `          <tr><td>任务 ${at + 1}</td><td>${at + 1}</td></tr>`).join("\n")}
        </tbody>
      </table>
    </div>`;

export async function docTabsTwoStates(t, helpers) {
  const { openHome, frameReady, visibleFrame } = helpers;
  const site = http.createServer((_request, response) => response.end("<!doctype html><title>站点</title><p>一个网页</p>"));
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  try {
    const folder = path.join(t.places.extensions, "tabsite");
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, "sidebar.json"), JSON.stringify({ title: "标签站点", entries: [{ id: "site", title: "站点", url: `http://127.0.0.1:${site.address().port}/` }] }));
    t.gallery("page", "new", "home", "首页");
    await t.agentEdit((text) => text.replace("</main>", `${DATABASE}\n</main>`));
    await fakeDesktop(t);
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
    await mood(t, "light");
    await openHome(t);
    t.newReport("another", "另一份报告");
    const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
    await clickDocRow(t, "another");
    await frameReady(t, "another");
    await clickDocRow(t, "sample");
    await frameReady(t, "sample");
    await t.page.mouse.move(700, 400);

    // One tab: the top bar as before.
    const single = await bar(t);
    t.check(single.cls.includes("topbar") && !single.cls.includes("tb-tabbed") && single.tabs.length === 0 && single.crumbs && single.height === 44 && single.right.includes("操作"),
      "one tab: no strip of tabs, the crumbs, 44px, the buttons at its right", JSON.stringify(single));
    await shoot(t, "win-light-one-tab");

    // A second tab: the crumbs and the saved state a strip of two tabs, the new one active; one row, 44px; the right as it was.
    t.check(await call(t, "openReport", key("another"), { intent: "new" }), "an open in a new tab");
    await frameReady(t, "another");
    await settled(t);
    let now = await bar(t);
    t.check(now.cls.includes("tb-tabbed") && !now.crumbs && !now.badge && now.tabs.length === 2 && now.tabs[1].active && !now.tabs[0].active && now.height === 44,
      "two tabs: the strip instead of the crumbs and the saved state, the new one active, still 44px", JSON.stringify(now));
    t.check(now.after === 0 && !now.over && now.fade && !now.fade.mask, "two tabs fit: nothing after the strip and no fade", JSON.stringify({ after: now.after, over: now.over, fade: now.fade }));
    t.check(JSON.stringify(now.right) === JSON.stringify(single.right) && now.rightWhole && now.rightEnd === single.rightEnd,
      "the buttons at the right the same, whole, where they were", JSON.stringify({ before: single.right, now: now.right, end: [single.rightEnd, now.rightEnd] }));
    t.check(now.tabs[0].name === "sample" && now.tabs[1].name === "another" && now.tabs[1].sub.endsWith("another.html") && now.tabs[0].tip === "sample" && now.tabs[1].tip === "another",
      "each tab its file's name as the sidebar's row says it (not the title the top bar's crumb said), the full path in its tip", JSON.stringify(now.tabs));
    t.check(now.tabs[1].close && !now.tabs[0].close, "× on the active tab, not on the other while the pointer is elsewhere", JSON.stringify(now.tabs));
    const regions = await t.page.evaluate(() => {
      const region = (node) => node && (getComputedStyle(node).getPropertyValue("app-region") || getComputedStyle(node).getPropertyValue("-webkit-app-region"));
      return { strip: region(document.querySelector(".doc-tabs")), tab: region(document.querySelector(".doc-tab:not(.active)")), active: region(document.querySelector(".doc-tab.active")) };
    });
    t.check(!regions.strip || (regions.strip === "drag" && regions.tab === "no-drag" && regions.active === "no-drag"),
      "the title bar: the tabs do not drag the window, the strip's empty parts do", JSON.stringify(regions));
    await shoot(t, "win-light-two-tabs");
    await mood(t, "dark");
    await shoot(t, "win-dark-two-tabs");
    await mood(t, "light");

    // A click on the first tab: back to it.
    let point = await tabPoint(t, 0);
    await t.page.mouse.click(point.x, point.y);
    await frameReady(t, "sample");
    await settled(t);
    now = await bar(t);
    t.check(now.tabs[0].active && (await t.page.evaluate(async () => (await import("/src/workbench/app/state/navigation.ts")).navStore.get().current?.slug)) === key("sample"),
      "a click on the first tab: it active, its document shown", JSON.stringify(now.tabs));
    // × of the other (shown under the pointer): it closed, the document shown not changed, the top bar as with one tab.
    const marked = await t.page.evaluate(() => { const frame = document.querySelector("iframe.report-frame:not([data-pending])"); frame.dataset.testMark = "kept"; return frame.getAttribute("src"); });
    point = await tabPoint(t, 1);
    await t.page.mouse.move(point.x, point.y);
    await t.sleep(200);
    t.check((await bar(t)).tabs[1].close, "the pointer over the other tab: its × shows");
    point = await tabPoint(t, 1, ".doc-tab-close");
    await t.page.mouse.click(point.x, point.y);
    t.check(await until(t, async () => (await bar(t)).tabs.length === 0), "its × closed it: one tab, no strip");
    now = await bar(t);
    const kept = await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.dataset.testMark === "kept");
    t.check(now.crumbs && now.height === 44 && kept && JSON.stringify(now.right) === JSON.stringify(single.right), "the crumbs back, 44px, the same frame (the document shown not changed)", JSON.stringify({ now, kept, marked }));

    // The middle button on a tab closes it too.
    await call(t, "openReport", key("another"), { intent: "new" });
    await frameReady(t, "another");
    point = await tabPoint(t, 0);
    await t.page.mouse.click(point.x, point.y);
    await frameReady(t, "sample");
    point = await tabPoint(t, 1);
    await t.page.mouse.click(point.x, point.y, { button: "middle" });
    t.check(await until(t, async () => (await bar(t)).tabs.length === 0), "the middle button on the other tab: closed, one tab");

    // The dots. A reader's words left behind on leaving (state/tabs.ts noteLeft: what leaveReport answered): on the tab left, orange
    // for the browser's alone, red for cards or none kept; gone once it is active again; a page changed elsewhere and not seen, blue.
    await call(t, "openReport", key("another"), { intent: "new" });
    await frameReady(t, "another");
    const note = (slug, outcome) => t.page.evaluate(async (key, outcome) => (await import("/src/workbench/app/state/tabs.ts")).docTabs.noteLeft(key, outcome), key(slug), outcome);
    await note("sample", "stored");
    now = await bar(t);
    t.check(now.tabs[0].dot === "warn" && now.tabs[0].tip.includes("留在这台电脑上") && now.tabs[1].dot === "", "left with the words in the browser alone: an orange dot, said in its tip", JSON.stringify(now.tabs));
    await note("sample", "unstored");
    t.check((await bar(t)).tabs[0].dot === "danger", "with none kept: red");
    await note("sample", "written");
    await t.page.evaluate(async (key) => (await import("/src/workbench/app/state/updates.ts")).updatesStore.set((state) => ({ ...state, [key]: Date.now() })), key("sample"));
    now = await bar(t);
    t.check(now.tabs[0].dot === "new", "all in the file, changed elsewhere since: the blue dot", JSON.stringify(now.tabs));
    await t.page.mouse.move(700, 400);
    await t.sleep(400);
    await shoot(t, "win-light-dots");
    // The tip of a tab: its name, what its dot says, its full path.
    point = await tabPoint(t, 0);
    await t.page.mouse.move(point.x, point.y);
    t.check(await until(t, () => t.page.evaluate(() => [...document.querySelectorAll(".tip")].some((node) => node.textContent.includes("sample · 刚在外部修改过") && node.textContent.includes("sample.html"))), 3000),
      "the pointer resting on a tab: its name, its dot's words, its full path", await t.page.evaluate(() => [...document.querySelectorAll(".tip")].map((node) => node.textContent).join(" | ")));
    await shoot(t, "win-light-tab-tip");
    await t.page.mouse.move(700, 400);
    await note("sample", "held");
    point = await tabPoint(t, 0);
    await t.page.mouse.click(point.x, point.y);
    await frameReady(t, "sample");
    now = await bar(t);
    t.check(now.tabs[0].active && now.tabs[0].dot === "" && !(await t.page.evaluate(async () => (await import("/src/workbench/app/state/tabs.ts")).tabsStore.get().tabs[0].left)),
      "back to it: no dot (its page says for itself), what it was left with forgotten", JSON.stringify(now.tabs));
    // Words typed and the tab left at once: all written, no dot on it.
    const frame = await visibleFrame(t);
    await frame.evaluate(() => {
      const node = document.querySelector("main p[data-block-id]");
      const range = document.createRange();
      range.selectNodeContents(node);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      node.focus?.();
    });
    await t.page.keyboard.type("标签切走");
    point = await tabPoint(t, 1);
    await t.page.mouse.click(point.x, point.y);
    await frameReady(t, "another");
    t.check(await until(t, async () => (await t.read()).includes("标签切走"), 8000), "the words typed before the switch in the file");
    await t.sleep(300);
    t.check((await bar(t)).tabs[0].dot === "", "the tab left with everything written: no dot", JSON.stringify((await bar(t)).tabs));

    // A custom page in a new tab: its top bar's shape (··· alone at the right), the strip at its left.
    t.check(await call(t, "openCustomPage", "home", { intent: "new" }), "a custom page in a new tab");
    await t.page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.getAttribute("src") === "/pages/home", { timeout: 15000 });
    await t.sleep(400);
    now = await bar(t);
    t.check(now.cls.includes("tb-page") && now.cls.includes("tb-tabbed") && now.tabs.length === 3 && now.tabs[2].active && now.tabs[2].name === "首页" && JSON.stringify(now.right) === '["操作"]' && now.height === 44,
      "a custom page: the strip of three, ··· alone at the right, 44px", JSON.stringify(now));
    await shoot(t, "win-light-custom-page");
    // An extension's web page: the bar with the strip (no buttons at its right, as before).
    t.check(await call(t, "openExtensionEntry", "~tabsite/site", { intent: "new" }), "an extension's web page in a new tab");
    await t.page.waitForSelector("iframe.link-frame", { timeout: 10000 });
    await t.sleep(400);
    now = await bar(t);
    t.check(now.cls.includes("tb-web") && now.cls.includes("tb-tabbed") && now.tabs.length === 4 && now.tabs[3].active && now.tabs[3].name === "站点" && now.right.length === 0 && now.height === 44,
      "an extension's web page: the strip of four, nothing at the right, 44px", JSON.stringify(now));
    await shoot(t, "win-light-web-page");
    // Nothing open (what is open gone a moment): the bar with the strip still, nothing at the right.
    await t.page.evaluate(async () => {
      const { navStore } = await import("/src/workbench/app/state/navigation.ts");
      navStore.set({ current: null, revealNonce: navStore.get().revealNonce });
    });
    await t.sleep(200);
    now = await bar(t);
    // (tb-start, tb-end: where the bar stands, both with one pane: Topbar.tsx barPlace, the user's 2026-12-18 item 88)
    t.check(now.cls.replace(/ tb-(start|end)\b/g, "").trim() === "topbar tb-tabbed" && now.tabs.length === 4 && now.right.length === 0 && now.height === 44, "nothing open: the strip still there to go back by, 44px", JSON.stringify(now));
    const ids = await tabIds(t);
    t.check(await call(t, "switchTab", ids[0]), "back to the first tab from there");
    await frameReady(t, "sample");
    await settled(t);

    // A database over the whole page: the top bar does not give way (the tabs would have nowhere to be), one row over the frame,
    // the database's head under it, its first tab 48px in (full-room: no room asked of it; no way back at its left since the
    // user's 2026-12-17), the sidebar open or shut.
    const doc = await visibleFrame(t);
    await doc.waitForFunction(() => document.querySelector(".doc-database-app .db-head") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
    await doc.evaluate(() => document.querySelector(".doc-database").scrollIntoView({ block: "center" }));
    await t.sleep(300);
    const press = await doc.evaluate(() => { const rect = document.querySelector(".doc-database-app .tool-full").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
    const offset = await (await doc.frameElement()).evaluate((node) => ({ x: node.getBoundingClientRect().left, y: node.getBoundingClientRect().top }));
    await t.page.mouse.click(press.x + offset.x, press.y + offset.y);
    t.check(await until(t, async () => (await bar(t)).cls.includes("tb-tabs-full"), 4000), "over the whole page: the top bar stays, with the strip", JSON.stringify(await bar(t)));
    const head = () => doc.evaluate(() => ({ full: document.querySelector(".doc-database-app")?.classList.contains("is-full"), back: document.querySelectorAll(".doc-database-app .db-back").length, tab: Math.round(document.querySelector(".doc-database-app .db-head .tab")?.getBoundingClientRect().left ?? -1), top: Math.round(document.querySelector(".doc-database-app .db-head")?.getBoundingClientRect().top ?? -1) }));
    t.check(await until(t, async () => (await head()).tab === 48 && (await head()).back === 0), "the database's head: its tabs first, the first 48px in", JSON.stringify(await head()));
    now = await bar(t);
    const look = await head();
    t.check(now.height === 44 && now.frameTop === 44 && now.tabs.length === 4 && look.full && look.top === 0, "one row of 44px over the frame, the database's head at the frame's top", JSON.stringify({ now, look }));
    await shoot(t, "win-light-database-full");
    await t.page.evaluate(() => document.querySelector(".sb-toggle").click());
    await t.page.waitForSelector(".app.sb-collapsed", { timeout: 3000 });
    await t.sleep(500);
    t.check((await head()).tab === 48 && (await bar(t)).frameTop === 44, "the sidebar shut: the first tab still 48px in (nothing over the frame to make room for)", JSON.stringify(await head()));
    await t.page.evaluate(() => document.querySelector("#tbMenu").click());
    await t.page.waitForSelector(".app:not(.sb-collapsed)", { timeout: 3000 });
    await doc.evaluate(() => document.querySelector(".doc-database-app .tool-full").click());
    t.check(await until(t, async () => !(await bar(t)).cls.includes("tb-tabs-full") && (await bar(t)).cls.includes("tb-tabbed")), "退出整页: the document's top bar with the strip", JSON.stringify(await bar(t)));

    // macOS: the strip at the top bar's left, 12px in (no back or forward button since the user's 2026-12-16).
    await reopen(t, helpers, "darwin");
    await clickDocRow(t, "another");
    await frameReady(t, "another");
    await clickDocRow(t, "sample");
    await frameReady(t, "sample");
    await call(t, "openReport", key("another"), { intent: "new" });
    await frameReady(t, "another");
    await call(t, "openCustomPage", "home", { intent: "new" });
    await t.page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.getAttribute("src") === "/pages/home", { timeout: 15000 });
    point = await tabPoint(t, 1);
    await t.page.mouse.click(point.x, point.y);
    await frameReady(t, "another");
    await t.page.mouse.move(700, 400);
    await t.sleep(300);
    const mac = await t.page.evaluate(() => {
      const top = document.querySelector(".topbar")?.getBoundingClientRect();
      const strip = document.querySelector(".topbar .tb-tabs")?.getBoundingClientRect();
      return { html: document.documentElement.className, top: top ? Math.round(top.left) : null, strip: strip ? Math.round(strip.left) : null, nav: document.querySelectorAll(".tb-nav").length };
    });
    now = await bar(t);
    t.check(mac.html.includes("desktop-darwin") && now.tabs.length === 3 && now.tabs[1].active && mac.top !== null && mac.strip - mac.top === 12 && mac.nav === 0 && now.height === 44,
      "macOS: the strip at the top bar's left, 12px in (where the crumbs were), no back or forward, 44px", JSON.stringify({ mac, now }));
    await shoot(t, "mac-light-three-tabs", "darwin");
    await mood(t, "dark");
    await shoot(t, "mac-dark-three-tabs", "darwin");
    await mood(t, "light");
    // The sidebar shut: the open button after the traffic lights, the strip 4px after it.
    await t.page.evaluate(() => document.querySelector(".sb-toggle").click());
    await t.page.waitForSelector(".app.sb-collapsed", { timeout: 3000 });
    await t.page.mouse.move(700, 400);
    await t.sleep(500);
    const shut = await t.page.evaluate(() => ({ menu: Math.round(document.querySelector("#tbMenu").getBoundingClientRect().left), menuRight: Math.round(document.querySelector("#tbMenu").getBoundingClientRect().right), strip: Math.round(document.querySelector(".topbar .tb-tabs").getBoundingClientRect().left) }));
    t.check(shut.menu === LIGHTS + 13 && shut.strip - shut.menuRight === 4 && (await bar(t)).height === 44, "macOS, the sidebar shut: the open button past the traffic lights, the strip 4px after it", JSON.stringify(shut));
    await shoot(t, "mac-light-three-tabs-sidebar-shut", "darwin");
    await t.page.evaluate(() => localStorage.setItem("gallery/workbench:sidebar", JSON.stringify({ expanded: true, width: 270 })));
    await t.page.evaluate(() => sessionStorage.setItem("test:desktop-platform", "win32"));
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    site.close();
    await mood(t, "light").catch(() => {});
  }
}

export async function docTabsOverflow(t, { openHome, frameReady }) {
  const names = Array.from({ length: 17 }, (_, at) => `笔记 ${String(at + 1).padStart(2, "0")}.md`);
  for (const name of names) await fs.writeFile(path.join(t.studio, name), `# ${name.replace(/\.md$/, "")}\n\n一段字。\n`);
  for (const dir of ["甲", "乙"]) {
    await fs.mkdir(path.join(t.studio, dir), { recursive: true });
    await fs.writeFile(path.join(t.studio, dir, "同名.md"), `# 同名（${dir}）\n\n两个文件夹里各有一个。\n`);
  }
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  await mood(t, "light");
  await openHome(t);
  for (const dir of ["甲", "乙"]) {
    await t.page.waitForSelector(`.row.folder-dir[data-path="${dir}"]`, { timeout: 15000 });
    await t.page.evaluate((dir) => document.querySelector(`.row.folder-dir[data-path="${dir}"] .row-chevron`)?.click(), dir);
    await t.page.waitForSelector(`.row.folder-doc[data-path="${dir}/同名.md"]`, { timeout: 10000 });
  }
  const paths = [...names, "甲/同名.md", "乙/同名.md"];
  await t.page.waitForSelector(`.row.folder-doc[data-path="${names.at(-1)}"]`, { timeout: 15000 });
  const keys = await t.page.evaluate((paths) => paths.map((each) => document.querySelector(`.row.folder-doc[data-path="${each}"]`)?.dataset.id ?? null), paths);
  t.check(keys.every(Boolean), "the 19 files in the sidebar", JSON.stringify(keys));
  for (const key of keys) {
    await call(t, "openReport", key, { intent: "new" });
    await t.sleep(120);
  }
  await settled(t);
  await t.page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector("[data-doc-ready]"), { timeout: 15000 });
  await t.page.mouse.move(700, 400);
  await t.sleep(400);

  let now = await bar(t);
  const twins = now.tabs.filter((tab) => tab.name === "同名.md");
  t.check(now.tabs.length === 20 && now.tabs[19].active && now.tabs[19].seen && now.tabs[19].clear && now.after === 0 && now.over && now.height === 44 && now.rightWhole,
    "20 tabs at 1280px: the active one (the last opened) in sight and clear of the fade, nothing after the strip (no ⌄), 44px, the buttons at the right whole", JSON.stringify({ ...now, tabs: now.tabs.map((tab) => `${tab.name}${tab.active ? "*" : ""}${tab.seen ? "" : "(out)"}:${tab.width}`) }));
  t.check(twins.length === 2 && JSON.stringify(twins.map((tab) => tab.hint).sort()) === '["乙","甲"]', "two of one name: each its folder beside it", JSON.stringify(twins));
  const natural = await t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab-name")].every((node) => node.scrollWidth <= node.clientWidth + 1));
  t.check(now.tabs.every((tab) => tab.width <= 200) && natural, "no tab squeezed: every name whole (the strip scrolls instead)", JSON.stringify(now.tabs.map((tab) => tab.width)));
  t.check(now.fade.mask && now.fade.start === 18 && now.fade.end === 0 && now.fade.scroll === now.fade.max,
    "scrolled to its end: an 18px fade at the start (more hidden there), none at the end", JSON.stringify(now.fade));
  await shoot(t, "win-light-20-tabs-1280");

  // The strip scrolls by itself, no ⌄: the wheel turned vertically goes sideways, a sideways wheel does, Shift and the wheel do.
  const stripBox = () => t.page.evaluate(() => { const r = document.querySelector(".topbar .doc-tabs").getBoundingClientRect(); return { left: r.left, right: r.right, x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const scrollOf = () => t.page.evaluate(() => document.querySelector(".topbar .doc-tabs").scrollLeft);
  const spot = await stripBox();
  await t.page.mouse.move(spot.x, spot.y);
  let was = await scrollOf();
  await t.page.mouse.wheel({ deltaY: -300 });
  t.check(await until(t, async () => (await scrollOf()) <= was - 250, 3000), "the wheel turned vertically scrolls the strip sideways (back)", JSON.stringify({ was, now: await scrollOf() }));
  was = await scrollOf();
  await t.page.mouse.wheel({ deltaX: -200 });
  t.check(await until(t, async () => (await scrollOf()) <= was - 150, 3000), "a sideways wheel scrolls it (back)", JSON.stringify({ was, now: await scrollOf() }));
  was = await scrollOf();
  await t.page.keyboard.down("Shift");
  await t.page.mouse.wheel({ deltaY: 200 });
  await t.page.keyboard.up("Shift");
  t.check(await until(t, async () => (await scrollOf()) >= was + 150, 3000), "Shift and the wheel scroll it (forward)", JSON.stringify({ was, now: await scrollOf() }));
  // The fades as it scrolls: none at the start where it stands (under 10px), 18px at each end with more hidden past it, the start's
  // growing in over 10px to 28px, none at the end it reached.
  const scrollTo = (value) => t.page.evaluate((value) => { document.querySelector(".topbar .doc-tabs").scrollLeft = value; }, value);
  const fadeAt = async (value) => { await scrollTo(value); await t.sleep(250); return (await bar(t)).fade; };
  let fade = await fadeAt(0);
  t.check(fade.mask && fade.start === 0 && fade.end === 18, "at the strip's start: no fade there, 18px at the end", JSON.stringify(fade));
  fade = await fadeAt(5);
  t.check(fade.start === 0 && fade.end === 18, "5px in: still none at the start", JSON.stringify(fade));
  fade = await fadeAt(19);
  t.check(fade.start > 0 && fade.start < 18 && fade.end === 18, "19px in: the start's fade growing in", JSON.stringify(fade));
  fade = await fadeAt(Math.round(fade.max / 2));
  t.check(fade.start === 18 && fade.end === 18, "half-way: 18px at both ends", JSON.stringify(fade));
  fade = await fadeAt(fade.max - 19);
  t.check(fade.start === 18 && fade.end > 0 && fade.end < 18, "19px from the end: the end's fade going out", JSON.stringify(fade));
  fade = await fadeAt(fade.max);
  t.check(fade.start === 18 && fade.end === 0, "at the strip's end: 18px at the start, none at the end", JSON.stringify(fade));

  // A tab under a fade is a tab: a click on the part of one under the end's fade (the strip at its start) goes to it, and it is brought
  // into sight clear of the fade.
  await fadeAt(0);
  const under = async (side) => t.page.evaluate((side) => {
    const strip = document.querySelector(".topbar .doc-tabs").getBoundingClientRect();
    const x = side === "end" ? strip.right - 7 : strip.left + 7;
    const y = strip.top + strip.height / 2;
    const tab = document.elementFromPoint(x, y)?.closest(".doc-tab");
    return tab ? { x, y, index: [...document.querySelectorAll(".topbar .doc-tab")].indexOf(tab), active: tab.classList.contains("active") } : null;
  }, side);
  let hit = await under("end");
  t.check(hit && !hit.active, "a tab under the end's fade is there to click", JSON.stringify(hit));
  await t.page.mouse.click(hit.x, hit.y);
  t.check(await until(t, async () => { const tabs = (await bar(t)).tabs; return tabs[hit.index].active && tabs[hit.index].clear; }), "clicked under the end's fade: it is the active tab, brought into sight clear of the fade", JSON.stringify((await bar(t)).tabs.map((tab) => `${tab.name}${tab.active ? "*" : ""}${tab.clear ? "" : "(not clear)"}`)));
  await frameReady(t).catch(() => {});
  await fadeAt((await bar(t)).fade.max);
  hit = await under("start");
  t.check(hit && !hit.active, "a tab under the start's fade is there to click", JSON.stringify(hit));
  await t.page.mouse.click(hit.x, hit.y);
  t.check(await until(t, async () => { const tabs = (await bar(t)).tabs; return tabs[hit.index].active && tabs[hit.index].clear; }), "clicked under the start's fade: the active tab, clear of the fade", JSON.stringify((await bar(t)).tabs.map((tab) => `${tab.name}${tab.active ? "*" : ""}${tab.clear ? "" : "(not clear)"}`)));
  await frameReady(t).catch(() => {});
  // A tab made active from far out of sight (here through the navigation module, as Ctrl+Tab does) is brought in clear of the fades.
  await call(t, "switchTab", (await tabIds(t))[1]);
  t.check(await until(t, async () => { const tabs = (await bar(t)).tabs; return tabs[1].active && tabs[1].clear; }), "笔记 01.md made active from far out of sight: in sight, clear of the fade", JSON.stringify((await bar(t)).tabs.map((tab) => `${tab.name}${tab.active ? "*" : ""}${tab.clear ? "" : "(not clear)"}`)));
  await frameReady(t).catch(() => {});

  // The narrowest window (480px, desktop/main/window.cjs): still one row, the buttons at the right whole and clear of the window's
  // buttons, the active tab in sight, nothing after the strip.
  await t.page.setViewport({ width: 480, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  await t.sleep(600);
  now = await bar(t);
  t.check(now.height === 44 && now.rightWhole && now.rightEnd <= 480 - WINDOWS_BUTTONS && now.after === 0 && now.over && now.tabs.find((tab) => tab.active)?.seen,
    "480px: 44px, the buttons at the right whole and clear of the window's, nothing after the strip, the active tab in sight", JSON.stringify({ ...now, tabs: now.tabs.filter((tab) => tab.seen).map((tab) => `${tab.name}${tab.active ? "*" : ""}:${tab.width}`) }));
  await shoot(t, "win-light-20-tabs-480");
  await mood(t, "dark");
  await shoot(t, "win-dark-20-tabs-480");
  await mood(t, "light");
  // Cycling to the far end at 480: brought into sight.
  await call(t, "switchTab", (await tabIds(t))[19]);
  t.check(await until(t, async () => { const tabs = (await bar(t)).tabs; return tabs[19].active && tabs[19].seen; }), "the last tab made active at 480px: in sight");
  await t.page.setViewport({ width: 1280, height: 800 });
  await t.sleep(600);

  // The last tab (active, at the strip's right end) dragged to the strip's left edge and held there: the strip scrolls back by itself,
  // the tab with the pointer as far as the first place; let go, it is many places to the left, still the active one, nothing switched.
  const ids = await tabIds(t);
  const held = await t.page.evaluate(() => {
    const strip = document.querySelector(".topbar .doc-tabs");
    const tab = strip.querySelector(".doc-tab.active");
    const a = strip.getBoundingClientRect(), b = tab.getBoundingClientRect();
    return { left: a.left, scroll: strip.scrollLeft, x: b.left + b.width / 2, y: b.top + b.height / 2, offset: b.width / 2 };
  });
  await t.page.mouse.move(held.x, held.y);
  await t.page.mouse.down();
  await t.page.mouse.move(held.left + 6, held.y + 30, { steps: 16 });
  await t.sleep(1200);
  const rolling = await t.page.evaluate(() => {
    const strip = document.querySelector(".topbar .doc-tabs");
    const tab = strip.querySelector(".doc-tab[data-lifted]");
    const b = tab?.getBoundingClientRect();
    return { scroll: strip.scrollLeft, lifted: Boolean(tab), center: b ? b.left + b.width / 2 : null };
  });
  await t.page.mouse.up();
  await t.sleep(500);
  const order = await tabIds(t);
  const place = order.indexOf(ids[19]);
  // Where the tab stands: under the pointer, or (the strip scrolled back to its start) 6px past the first place and no further.
  t.check(rolling.lifted && held.scroll > 200 && rolling.scroll < held.scroll - 200 && Math.abs(rolling.center - Math.max(held.left + 6, held.left - 6 + held.offset)) <= 1,
    "held at the strip's left edge: the strip scrolled back by itself, the tab with the pointer as far as the first place", JSON.stringify({ held, rolling }));
  t.check(place >= 0 && place < 15 && (await bar(t)).tabs[place].active && order.length === 20, "let go: many places to the left, still the active one", JSON.stringify({ place, order }));
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function docTabsNoJump(t, { openHome, frameReady, visibleFrame }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800 });
  await openHome(t);
  t.newReport("another", "另一份报告");
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  await clickDocRow(t, "another");
  await frameReady(t, "another");
  await clickDocRow(t, "sample");
  await frameReady(t, "sample");
  await t.page.mouse.move(700, 400);
  // Where the frame starts, where the page's first block stands in the window, the bar's height.
  const where = async () => {
    const frame = await visibleFrame(t);
    const text = frame ? await frame.evaluate(() => Math.round(document.querySelector("main [data-block-id]")?.getBoundingClientRect().top ?? -1)) : null;
    const top = await t.page.evaluate(() => ({ frame: Math.round(document.querySelector("iframe.report-frame:not([data-pending])").getBoundingClientRect().top * 100) / 100, bar: Math.round(document.querySelector(".topbar").getBoundingClientRect().height * 100) / 100, tabs: document.querySelectorAll(".topbar .doc-tab").length }));
    return { ...top, text };
  };
  const one = await where();
  t.check(one.tabs === 0 && one.bar === 44, "one tab: 44px", JSON.stringify(one));
  await call(t, "openReport", key("another"), { intent: "new" });
  await frameReady(t, "another");
  await settled(t);
  const two = await where();
  t.check(two.tabs === 2 && two.bar === one.bar && two.frame === one.frame, "a second tab: the bar as high, the frame where it was", JSON.stringify({ one, two }));
  const point = async (at, part = ".doc-tab") => t.page.evaluate((at, part) => {
    const tab = document.querySelectorAll(".topbar .doc-tab")[at];
    const node = part === ".doc-tab" ? tab : tab.querySelector(part);
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, at, part);
  let spot = await point(0);
  await t.page.mouse.click(spot.x, spot.y);
  await frameReady(t, "sample");
  await settled(t);
  const back = await where();
  t.check(back.frame === one.frame && back.text === one.text, "back on the first tab: the frame and the page's text where they were with one tab", JSON.stringify({ one, back }));
  spot = await point(1);
  await t.page.mouse.move(spot.x, spot.y);
  await t.sleep(150);
  spot = await point(1, ".doc-tab-close");
  await t.page.mouse.click(spot.x, spot.y);
  await t.sleep(400);
  const closed = await where();
  t.check(closed.tabs === 0 && closed.bar === one.bar && closed.frame === one.frame && closed.text === one.text, "closed to one tab: the crumbs back, nothing below them moved", JSON.stringify({ one, closed }));
  // The active tab closed: the one left of it shown, the bar to one tab, the frame where it was.
  await call(t, "openReport", key("another"), { intent: "new" });
  await frameReady(t, "another");
  await settled(t);
  spot = await point(1, ".doc-tab-close");
  await t.page.mouse.click(spot.x, spot.y);
  await frameReady(t, "sample");
  await settled(t);
  const left = await where();
  t.check(left.tabs === 0 && left.bar === one.bar && left.frame === one.frame && left.text === one.text, "the active tab closed: its neighbour shown, one tab, nothing moved", JSON.stringify({ one, left }));
  t.check(t.takeErrors().length === 0, "no page error");
}

// A tab pressed and moved sideways (TabBar.tsx, lib/rowDrag.ts; the user's of 2026-12-14: 桌面版顶栏的标签页希望加上按住左右拖动调顺序，
// 就像选项卡组件和多维表格的顶部 sheet 标签选项一样，注意拖动标签时不要误触窗口拖动), four tabs, the third active: a press moved 3px drags
// nothing yet (the title bar no longer drags the window from the press on: body.row-held); past 4px the tab lifts and follows the pointer
// along the strip alone (translateX, its top as it was with the pointer 260px below the bar), those it passes make way (translateX by its
// width and the gap), the whole title bar no-drag meanwhile; let go far below the bar: the new order in the strip and in the tabs, the
// active one the same, its document still shown, the title bar still no-drag while they slide to their places, at rest every style the
// drag wrote gone and the title bar dragging the window again, the order kept
// for a reload (sessionStorage, TB8); released over another tab, the click the drop ends with switches nothing; Esc: everything back,
// nothing moved, the click of the release switching nothing; straight down 400px: it stays in the row, nothing moves; far left: no more
// than 6px past the first tab; a press on × drags nothing; a plain click still switches, the middle button still closes.
// GALLERY_TEST_SHOTS=<folder>: the bar with a tab held 260px below it, light and dark.
export async function docTabsDrag(t, { openHome, frameReady }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  const look = (scheme) => t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "no-preference" }]);
  await look("light");
  await openHome(t);
  t.newReport("another", "另一份报告");
  t.newReport("third", "第三份报告");
  t.newReport("fourth", "第四份报告");
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  for (const slug of ["fourth", "third", "another", "sample"]) {
    await clickDocRow(t, slug);
    await frameReady(t, slug);
  }
  for (const slug of ["another", "third", "fourth"]) {
    t.check(await call(t, "openReport", key(slug), { intent: "new" }), `${slug} in a new tab`);
    await frameReady(t, slug);
  }
  await settled(t);
  let point = await tabPoint(t, 2);
  await t.page.mouse.click(point.x, point.y);
  await frameReady(t, "third");
  await settled(t);
  await t.page.mouse.move(700, 400);
  await t.sleep(300);

  // The strip as it stands: the names in order (the tabs' too), the active one, the document shown, what the drag wrote, where each is.
  const strip = () => t.page.evaluate(async (stored) => {
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    const { navStore } = await import("/src/workbench/app/state/navigation.ts");
    const nodes = [...document.querySelectorAll(".topbar .doc-tab")];
    const name = (node) => node.querySelector(".doc-tab-name")?.textContent ?? "";
    const byId = new Map(nodes.map((node) => [node.dataset.tab, name(node)]));
    const region = (node) => node && (getComputedStyle(node).getPropertyValue("app-region") || getComputedStyle(node).getPropertyValue("-webkit-app-region"));
    let kept = null;
    try { kept = JSON.parse(sessionStorage.getItem(stored) ?? "null")?.tabs?.map((tab) => tab.slug) ?? null; } catch {}
    return {
      names: nodes.map(name),
      store: tabsStore.get().tabs.map((tab) => byId.get(tab.id) ?? tab.id),
      active: name(nodes.find((node) => node.getAttribute("aria-selected") === "true") ?? document.body),
      shown: navStore.get().current?.slug ?? null,
      lifted: nodes.filter((node) => node.hasAttribute("data-lifted")).map(name),
      transforms: nodes.map((node) => node.style.transform),
      styled: nodes.filter((node) => node.getAttribute("style") !== null).map(name),
      tops: nodes.map((node) => Math.round(node.getBoundingClientRect().top * 10) / 10),
      lefts: nodes.map((node) => Math.round(node.getBoundingClientRect().left * 10) / 10),
      rights: nodes.map((node) => Math.round(node.getBoundingClientRect().right * 10) / 10),
      body: document.body.className,
      region: { bar: region(document.querySelector(".topbar")), strip: region(document.querySelector(".doc-tabs")), tab: region(nodes[0]) },
      kept,
    };
  }, "gallery-workbench:tabs");
  const at = (now, name) => now.names.indexOf(name);
  const pointOf = async (name, part = ".doc-tab") => tabPoint(t, (await strip()).names.indexOf(name), part);
  // A transform's translateX in px (NaN for none), and two lengths within a rounding of each other.
  const xOf = (transform) => Number(/^translateX\((-?[\d.]+)px\)$/.exec(transform)?.[1] ?? NaN);
  const near = (a, b, by = 0.3) => Math.abs(a - b) <= by;
  const start = await strip();
  t.check(JSON.stringify(start.names) === '["sample","another","third","fourth"]' && start.active === "third" && start.shown === key("third") && start.lifted.length === 0 && !/\brow-held\b|\bdragging\b/.test(start.body),
    "four tabs, the third active", JSON.stringify(start));
  t.check(!start.region.bar || (start.region.bar === "drag" && start.region.strip === "drag" && start.region.tab === "no-drag"), "the title bar drags the window, a tab does not", JSON.stringify(start.region));

  // sample, the first, dragged right past another and third, the pointer going 260px below the bar.
  const from = await pointOf("sample");
  const third = start.rights[at(start, "third")];
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move(from.x + 3, from.y);
  const pressed = await strip();
  t.check(pressed.lifted.length === 0 && /\brow-held\b/.test(pressed.body) && !/\bdragging\b/.test(pressed.body) && (!pressed.region.bar || (pressed.region.bar === "no-drag" && pressed.region.strip === "no-drag")),
    "pressed and moved 3px: no drag yet, but the title bar no longer drags the window", JSON.stringify(pressed));
  const to = { x: third - 4, y: from.y + 260 };
  await t.page.mouse.move(to.x, to.y, { steps: 14 });
  await t.sleep(250);
  const during = await strip();
  const step = start.lefts[at(start, "another")] - start.lefts[0]; // sample's width and the gap after it (rounded to 0.1px)
  const shift = xOf(during.transforms[0]);
  t.check(JSON.stringify(during.lifted) === '["sample"]' && /\bdragging\b/.test(during.body) && /\brow-held\b/.test(during.body),
    "past 4px: the tab lifted, the page dragging", JSON.stringify(during));
  t.check(JSON.stringify(during.tops) === JSON.stringify(start.tops) && Math.abs(shift - (to.x - from.x)) <= 1 && near(during.lefts[0] - start.lefts[0], shift),
    "the pointer 260px below the bar: the tab still in its row, moved sideways only, as far as the pointer went", JSON.stringify({ tops: [start.tops, during.tops], shift, went: to.x - from.x, transform: during.transforms[0] }));
  t.check(near(xOf(during.transforms[1]), -step) && near(xOf(during.transforms[2]), -step) && during.transforms[3] === "",
    "another and third made way (its width and the gap), fourth not", JSON.stringify({ transforms: during.transforms, step }));
  t.check(!during.region.bar || (during.region.bar === "no-drag" && during.region.strip === "no-drag"), `the whole title bar no-drag while a tab is dragged (app-region: ${during.region.bar || "not computed by this browser"})`, JSON.stringify(during.region));
  const slides = await t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab")[1].style.transition);
  t.check(slides === "transform 0.18s cubic-bezier(0.2, 0, 0, 1)", "they slide as a 选项卡 block's tabs make way (.18s, the same curve)", slides);
  const lift = await t.page.evaluate(() => { const style = getComputedStyle(document.querySelector(".topbar .doc-tab[data-lifted]")); return { fill: style.backgroundColor, shadow: style.boxShadow, cursor: getComputedStyle(document.body).cursor }; });
  t.check(lift.fill === "rgb(255, 255, 255)" && /rgba\(15, 15, 15, 0\.14\) 0px 2px 6px/.test(lift.shadow) && lift.cursor === "grabbing", "lifted: the float's white, a hairline ring and a soft shadow; the grabbing hand", JSON.stringify(lift));
  await shoot(t, "tab-drag-light", "win32", to);
  await look("dark");
  await t.sleep(150);
  await shoot(t, "tab-drag-dark", "win32", to);
  await look("light");
  await t.page.mouse.up();
  await t.sleep(100);
  const dropped = await strip();
  t.check(JSON.stringify(dropped.names) === '["another","third","sample","fourth"]' && JSON.stringify(dropped.store) === JSON.stringify(dropped.names),
    "let go far below the bar: sample after third, in the strip and in the tabs", JSON.stringify(dropped));
  t.check(dropped.active === "third" && dropped.shown === key("third") && dropped.lifted.length === 0 && !/\bdragging\b/.test(dropped.body),
    "the active one the same, its document still shown, nothing lifted, the page no longer dragging", JSON.stringify(dropped));
  // Still sliding to their places (.18s from the next frame, the styles the slide wrote still on them): the title bar stays no-drag until
  // they rest, so that what Chromium collects as the window's draggable places is taken with every tab in its place (lib/rowDrag.ts;
  // desktop/tests/tab-drag.mjs). A page too slow to be read within the slide has them at rest already: then the check below says it.
  t.check(dropped.styled.length === 0 || (/\brow-held\b/.test(dropped.body) && (!dropped.region.bar || (dropped.region.bar === "no-drag" && dropped.region.strip === "no-drag"))),
    `100ms after the let-go, the tabs still sliding: the title bar still no-drag${dropped.styled.length ? "" : " (read too late: they rest already)"}`, JSON.stringify({ body: dropped.body, region: dropped.region, styled: dropped.styled }));
  await t.sleep(500);
  const settledNow = await strip();
  t.check(settledNow.styled.length === 0 && JSON.stringify(settledNow.tops) === JSON.stringify(start.tops), "slid into place: every style the drag wrote gone", JSON.stringify(settledNow));
  t.check(!/\brow-held\b/.test(settledNow.body) && (!settledNow.region.bar || (settledNow.region.bar === "drag" && settledNow.region.strip === "drag" && settledNow.region.tab === "no-drag")),
    "at rest: the title bar drags the window again", JSON.stringify({ body: settledNow.body, region: settledNow.region }));
  t.check(JSON.stringify(settledNow.kept) === JSON.stringify(["another", "third", "sample", "fourth"].map(key)), "the new order kept for a reload (TB8's sessionStorage)", JSON.stringify(settledNow.kept));

  // fourth, the last, dragged before another, the first, and let go over another: the click the drop ends with switches nothing.
  let now = await strip();
  const fourth = await pointOf("fourth");
  const first = now.lefts[0];
  await t.page.mouse.move(fourth.x, fourth.y);
  await t.page.mouse.down();
  await t.page.mouse.move(first + 6, fourth.y + 2, { steps: 14 });
  await t.page.mouse.up();
  await t.sleep(400);
  now = await strip();
  t.check(JSON.stringify(now.names) === '["fourth","another","third","sample"]' && now.active === "third" && now.shown === key("third"),
    "fourth dropped before another, let go over it: the click it ended with switched nothing", JSON.stringify(now));

  // Esc while dragging: all back where it was, nothing moved; the release over sample after it switches nothing.
  const another = await pointOf("another");
  const sample = await pointOf("sample");
  await t.page.mouse.move(another.x, another.y);
  await t.page.mouse.down();
  await t.page.mouse.move(sample.x, sample.y, { steps: 14 });
  const moved = await strip();
  await t.press("Escape");
  await t.sleep(500);
  const escaped = await strip();
  await t.page.mouse.up();
  await t.sleep(300);
  const after = await strip();
  t.check(moved.lifted.length === 1 && moved.transforms.filter(Boolean).length >= 2, "another dragged over third and sample", JSON.stringify(moved));
  t.check(escaped.lifted.length === 0 && escaped.styled.length === 0 && JSON.stringify(escaped.lefts) === JSON.stringify(now.lefts) && !/\bdragging\b/.test(escaped.body) && /\brow-held\b/.test(escaped.body),
    "Esc: each slid back to its place, nothing lifted (the button still down: the title bar still no-drag)", JSON.stringify(escaped));
  t.check(JSON.stringify(after.names) === JSON.stringify(now.names) && after.active === "third" && after.shown === key("third") && !/\brow-held\b/.test(after.body),
    "and let go over sample: nothing moved, nothing switched", JSON.stringify(after));

  // Straight down, far: it stays in the row, and where it was let go it was still its own place.
  const down = await pointOf("sample");
  await t.page.mouse.move(down.x, down.y);
  await t.page.mouse.down();
  await t.page.mouse.move(down.x + 2, down.y + 400, { steps: 12 });
  const below = await strip();
  await t.page.mouse.up();
  await t.sleep(400);
  now = await strip();
  t.check(JSON.stringify(below.lifted) === '["sample"]' && JSON.stringify(below.tops) === JSON.stringify(start.tops) && below.transforms[3] === "translateX(2px)",
    "dragged 400px straight down: the tab still in its row, 2px along it", JSON.stringify(below));
  t.check(JSON.stringify(now.names) === '["fourth","another","third","sample"]' && now.active === "third", "let go there: nothing moved", JSON.stringify(now));

  // Far left, to the window's left edge (still in it: out of the window the tab would leave the strip, doc-tabs-drag-out.mjs):
  // no more than 6px past the first tab.
  const last = await pointOf("sample");
  await t.page.mouse.move(last.x, last.y);
  await t.page.mouse.down();
  await t.page.mouse.move(2, last.y + 120, { steps: 16 });
  const far = await strip();
  await t.page.mouse.up();
  await t.sleep(400);
  now = await strip();
  t.check(Math.abs(far.lefts[3] - (start.lefts[0] - 6)) <= 0.6 && [0, 1, 2].every((index) => near(xOf(far.transforms[index]), step)),
    "dragged far left: 6px past the first tab and no further, the three others made way", JSON.stringify({ far, first: start.lefts[0] }));
  t.check(JSON.stringify(now.names) === '["sample","fourth","another","third"]' && now.active === "third", "let go there: the first", JSON.stringify(now));

  // A press on × moved away drags nothing (and closes nothing: it was let go elsewhere).
  const close = await tabPoint(t, (await strip()).names.indexOf("third"), ".doc-tab-close");
  await t.page.mouse.move(close.x, close.y);
  await t.page.mouse.down();
  await t.page.mouse.move(close.x + 60, close.y + 30, { steps: 8 });
  const fromClose = await strip();
  await t.page.mouse.up();
  await t.sleep(300);
  now = await strip();
  t.check(fromClose.lifted.length === 0 && now.names.length === 4 && now.active === "third", "a press on × moved away: no drag, nothing closed", JSON.stringify({ fromClose, now }));

  // A plain click still switches; the middle button still closes.
  point = await pointOf("fourth");
  await t.page.mouse.click(point.x, point.y);
  await frameReady(t, "fourth");
  now = await strip();
  t.check(now.active === "fourth" && now.shown === key("fourth"), "a click with no drag: switched", JSON.stringify(now));
  point = await pointOf("another");
  await t.page.mouse.click(point.x, point.y, { button: "middle" });
  t.check(await until(t, async () => JSON.stringify((await strip()).names) === '["sample","fourth","third"]'), "the middle button closed another", JSON.stringify((await strip()).names));
  t.check(t.takeErrors().length === 0, "no page error");
}
