import fs from "node:fs/promises";
import path from "node:path";
import { folderDocRow } from "./studio-places.mjs";

// The desktop app's title bar on Windows and macOS, in a browser (src/workbench/app/desktopFrame.ts, desktop-frame.css; docs/workbench.md
// "The title bar of the desktop app", docs/desktop.md "The title bar"). The page is told what the app's preload tells it
// (`galleryDesktop.titleBar` "overlay", `platform` "darwin" or "win32"; "browser": no galleryDesktop at all), the room of the window's
// buttons as Window Controls Overlay gives it (`navigator.windowControlsOverlay`'s area: from x 86 on macOS, the traffic lights' room;
// 137 at the right on Windows) and `--frame-left`, `--frame-right` set on <html> to the same (a browser's `env(titlebar-area-*)` has no
// overlay, so they would be 0).
// The user's word of 2026-12-16: “去掉界面上的 ← → 按钮（底层功能全保留：快捷键 Alt+←/→ / ⌘[/]、鼠标侧键、菜单「前往 → 返回/前进」照常能用），
// win恢复gallery的文字logo，然后mac依然不加gallery logo”. So no back or forward button anywhere in the window (the sidebar's head, the top bar
// open or shut, macOS or Windows); on Windows the sidebar's first row is the browser's again: the toggle, the wordmark Gallery 5px after it
// (a button opening the home page, there being custom pages), 搜索 and 新建 at its end, whole at 270 and the narrowest 216 and at 125%,
// 150% and 200%; on macOS the row holds the traffic lights' room, the toggle, 搜索 and 新建 alone (no wordmark: the user's 2026-12-14,
// the traffic lights' ~80px). Shut, the open button 13px in (past the traffic lights on macOS), the crumbs or the tabs 4px after it, as in
// a browser; open, the crumbs or the tabs 12px in from the top bar's left on both. (The menu's 返回 and 前进 and the mouse's buttons:
// doc-tabs-history.mjs docTabsHistory, desktop/tests/window.mjs.)
// GALLERY_TEST_SHOTS=<folder>: pictures of the window at 1280×800, 2x, the window's buttons drawn where the system draws them (the test's
// own: a browser has none), light and dark: each platform with the sidebar at 270, at 216, shut, floating over the page, two tabs (open
// and shut), split; Windows in English; the browser for comparison; macOS with three custom pages, floating and docked, at 270 and 216.
const LIGHTS = 86; // Electron's overlay on macOS starts after the buttons' box and the traffic light position's x on both sides: 16 + 54 + 16
const WINDOWS_BUTTONS = 137;

export async function desktopMacTitleBar(t, { openHome, frameReady }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  // A custom page (the wordmark a button then, opening it) and a second document (for a second tab and the split view)
  t.gallery("page", "new", "home", "首页");
  t.newReport("another", "另一份报告");
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  await t.page.evaluateOnNewDocument((lights, buttons) => {
    let platform = "darwin";
    try { platform = sessionStorage.getItem("test:desktop-platform") || "darwin"; } catch {}
    if (platform === "browser") return;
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
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  await openHome(t);

  const call = (name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
  // The window opened again as asked: its platform, the sidebar (open or not, how wide), the look, the language, one tab or two, split or not
  const open = async ({ platform = "darwin", width = 270, expanded = true, scheme = "light", lang = "zh", tabs = 1, split = false } = {}) => {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.page.evaluate((platform, width, expanded, lang) => {
      sessionStorage.setItem("test:desktop-platform", platform);
      sessionStorage.removeItem("gallery-workbench:tabs"); // one tab again (tabSession.ts keeps the window's tabs over a reload)
      localStorage.setItem("gallery/workbench:sidebar", JSON.stringify({ expanded, width }));
      localStorage.setItem("gallery:language", lang);
    }, platform, width, expanded, lang);
    await openHome(t); // the sample document's address (a reload would keep the last tab's)
    // The frames shown (not one loading out of sight, data-pending) each with its page ready: `count` of them
    const shownReady = (count) => t.page.waitForFunction((count) => [...document.querySelectorAll("iframe.report-frame:not([data-pending])")]
      .filter((frame) => frame.getClientRects().length && frame.contentDocument?.querySelector("[data-doc-ready]") && frame.contentDocument.querySelector("html[data-ge-save]")).length >= count, { timeout: 15000 }, count).catch(() => {});
    if (tabs > 1) {
      await folderDocRow(t, "another"); // its folder open: the workbench knows the file
      await call("openReport", key("another"), { intent: "new" });
      await t.page.waitForFunction(() => document.querySelectorAll(".topbar .doc-tab").length >= 2, { timeout: 10000 }).catch(() => {});
      await shownReady(1);
    }
    if (split) {
      await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "document", slug }), key("sample"));
      await shownReady(2);
    }
    await t.sleep(tabs > 1 || split ? 800 : 0);
    await t.page.mouse.move(1000, 22); // an empty part of the top bar: no row or block under the pointer
    await t.sleep(400);
  };
  const measure = () => t.page.evaluate(() => {
    const box = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      if (style.display === "none" || style.visibility === "hidden" || rect.width === 0) return null;
      return { left: rect.left, right: rect.right, width: rect.width, top: rect.top, mid: rect.top + rect.height / 2 };
    };
    // Each button whole: the point at its centre and at 2px in from each side is the button itself (not clipped, nothing over it)
    const whole = (selector) => {
      const node = document.querySelector(selector);
      const rect = node?.getBoundingClientRect();
      if (!rect || rect.width === 0) return false;
      const y = rect.top + rect.height / 2;
      return [rect.left + 2, rect.left + rect.width / 2, rect.right - 2].every((x) => node.contains(document.elementFromPoint(x, y)));
    };
    const side = document.querySelector("#sidebar").getBoundingClientRect();
    const top = document.querySelector(".sb-top");
    const brand = document.querySelector(".sb-brand");
    // The wordmark's letters: their box (a range over its text) inside the wordmark's, not cut by it
    const range = document.createRange();
    if (brand) range.selectNodeContents(brand);
    const letters = brand ? range.getBoundingClientRect() : null;
    // Any back or forward button left in the workbench (the old ones' classes, or a button named so)
    const navButtons = document.querySelectorAll(".tb-nav, .tb-nav-back, .tb-nav-forward, #root button[aria-label='返回'], #root button[aria-label='前进'], #root button[aria-label='Back'], #root button[aria-label='Forward']").length;
    return {
      html: document.documentElement.className, ratio: devicePixelRatio,
      sidebar: { left: side.left, right: side.right, width: side.width },
      toggle: box(".sb-toggle"), search: box(".sb-search"), make: box(".sb-new"), brand: box(".sb-brand"),
      brandText: brand?.textContent ?? null, brandButton: brand?.tagName === "BUTTON",
      brandWhole: Boolean(brand) && brand.scrollWidth <= brand.clientWidth && letters.right <= brand.getBoundingClientRect().right + 0.5,
      menu: box("#tbMenu"), crumbs: box(".topbar .crumbs"), strip: box(".topbar .tb-tabs"), topbar: box(".topbar"),
      tab: box(".sb-tabs > .sb-tab"), tabs: box(".sb-tabs"), head: (() => { const rect = document.querySelector(".sb-head").getBoundingClientRect(); return { top: rect.top, height: rect.height }; })(),
      whole: { toggle: whole(".sb-toggle"), search: whole(".sb-search"), make: whole(".sb-new"), brand: whole(".sb-brand"), menu: whole("#tbMenu") },
      overflow: top.scrollWidth - top.clientWidth, navButtons,
    };
  });
  const near = (a, b, within = 0.5) => typeof a === "number" && Math.abs(a - b) <= within;
  const facts = [];
  const shoot = async (name, platform) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await t.page.evaluate((platform, lights, buttons) => {
      const box = document.body.appendChild(document.createElement("div"));
      box.id = "test-window-buttons";
      if (platform === "darwin") {
        // the traffic lights macOS draws at (16, 15): three 12px discs 20px apart, centred on the first row's middle (22)
        box.style.cssText = `position:fixed;left:0;top:0;width:${lights}px;height:44px;z-index:2147483647;pointer-events:none`;
        ["#ff5f57", "#febc2e", "#28c840"].forEach((fill, at) => {
          const disc = box.appendChild(document.createElement("span"));
          disc.style.cssText = `position:absolute;left:${17 + 20 * at}px;top:16px;width:12px;height:12px;border-radius:50%;background:${fill};box-shadow:inset 0 0 0 0.5px rgba(0,0,0,.18)`;
        });
      } else if (platform === "win32") {
        const ink = getComputedStyle(document.documentElement).getPropertyValue("--icoPri").trim() || "#5c5a55";
        box.style.cssText = `position:fixed;right:0;top:0;width:${buttons}px;height:44px;z-index:2147483647;pointer-events:none;display:flex`;
        for (const glyph of ["—", "▢", "✕"]) {
          const cell = box.appendChild(document.createElement("span"));
          cell.textContent = glyph;
          cell.style.cssText = `flex:1;display:flex;align-items:center;justify-content:center;font:12px system-ui;color:${ink}`;
        }
      }
    }, platform, LIGHTS, WINDOWS_BUTTONS);
    await t.page.screenshot({ path: path.join(shots, `${name}.png`), captureBeyondViewport: false });
    await t.page.evaluate(() => document.getElementById("test-window-buttons")?.remove());
  };
  const noNav = (seen, label) => t.check(seen.navButtons === 0, `${label}: no back or forward button anywhere in the window`, String(seen.navButtons));

  // The browser, for comparison: the sidebar's first row as Windows' must be
  await open({ platform: "browser", width: 270 });
  const browser = await measure();
  facts.push({ browser: true, seen: browser });
  await shoot("browser-light-sidebar-270", "browser");

  // ---- macOS --------------------------------------------------------------------------------------------------------------------
  // The sidebar open at the default 270 and the narrowest 216, light and dark: the row the traffic lights' room, the toggle, 搜索 and 新建
  // alone; no wordmark; the crumbs 12px in from the top bar's left (nothing before them)
  for (const width of [270, 216]) {
    for (const scheme of ["light", "dark"]) {
      await open({ width, scheme });
      const seen = await measure();
      facts.push({ mac: true, width, scheme, seen });
      const side = seen.sidebar;
      const row = seen.toggle && seen.search && seen.make
        && near(seen.toggle.left - side.left, 8 + 5 + LIGHTS) && seen.toggle.width === 28 && seen.search.width === 28 && seen.make.width === 28
        && near(side.right - seen.make.right, 14) && near(seen.make.left - seen.search.right, 2) && seen.search.left - seen.toggle.right >= 5
        && seen.whole.toggle && seen.whole.search && seen.whole.make && seen.overflow === 0;
      t.check(seen.html.includes("desktop-darwin") && near(side.width, width) && row && !seen.brand,
        `macOS, sidebar ${width} (${scheme}): its first row the traffic lights' room, the toggle, 搜索 and 新建 alone, each whole, 新建 14px in from the right; no wordmark`,
        JSON.stringify({ side, toggle: seen.toggle, search: seen.search, make: seen.make, brand: seen.brand, whole: seen.whole, overflow: seen.overflow }));
      t.check(seen.crumbs && seen.topbar && near(seen.crumbs.left - seen.topbar.left, 12) && !seen.menu && near(seen.crumbs.mid, seen.toggle.mid, 1),
        `macOS, sidebar ${width} (${scheme}): the crumbs first in the top bar, 12px in, on the toggle's line`, JSON.stringify({ topbar: seen.topbar, crumbs: seen.crumbs, menu: seen.menu }));
      noNav(seen, `macOS, sidebar ${width} (${scheme})`);
      await shoot(`mac-${scheme}-sidebar-${width}`, "darwin");
    }
  }
  // Shut: the open button 13px past the traffic lights, the crumbs 4px after it
  for (const scheme of ["dark", "light"]) {
    await open({ expanded: false, scheme });
    const shut = await measure();
    facts.push({ mac: true, shut: true, scheme, seen: shut });
    t.check(shut.html.includes("desktop-darwin") && shut.menu && near(shut.menu.left, LIGHTS + 13) && near(shut.crumbs.left - shut.menu.right, 4) && shut.whole.menu,
      `macOS, sidebar shut (${scheme}): the open button 13px past the traffic lights, the crumbs 4px after it`, JSON.stringify({ menu: shut.menu, crumbs: shut.crumbs }));
    noNav(shut, `macOS, sidebar shut (${scheme})`);
    await shoot(`mac-${scheme}-collapsed`, "darwin");
  }
  // Floating over the page (the pointer on the open button, then in the panel)
  await t.page.hover("#tbMenu");
  await t.sleep(700);
  await t.page.mouse.move(150, 400); // into the panel: it stays out, the open button's tooltip goes
  await t.sleep(500);
  const macFloat = await measure();
  t.check(macFloat.sidebar.left >= 0 && !macFloat.brand && macFloat.whole.search && macFloat.whole.make && macFloat.navButtons === 0,
    "macOS, floating over the page: 搜索 and 新建, no wordmark, no back or forward", JSON.stringify({ sidebar: macFloat.sidebar, brand: macFloat.brand }));
  // Its head one row (the user's 2026-12-17, as recommended: Mac 上浮出侧栏头部第一行只剩搜索、新建时收矮): 搜索 and 新建 at the right of the custom
  // pages' row, on its middle line, the tabs clear of them, 新建 14px from the panel's right as ever; the head 42px (8 + 30 + 4), 78 until then.
  const oneRow = (seen) => seen.tab && seen.search && seen.make && near(seen.search.mid, seen.tab.mid) && near(seen.make.mid, seen.tab.mid)
    && seen.tabs.right <= seen.search.left - 5.5 && near(seen.sidebar.right - seen.make.right, 14) && near(seen.head.height, 42) && near(seen.tab.top - seen.head.top, 8);
  t.check(oneRow(macFloat), "…its head one row: 搜索 and 新建 at the right of the pages' tabs, on their line, the head 42px", JSON.stringify({ tab: macFloat.tab, tabs: macFloat.tabs, search: macFloat.search, make: macFloat.make, head: macFloat.head, sidebar: macFloat.sidebar }));
  await shoot("mac-light-collapsed-floating", "darwin");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await t.sleep(300);
  await shoot("mac-dark-collapsed-floating", "darwin");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  // 新建 and 搜索 under the pointer there are theirs (nothing of the tabs' row laid over them: the pointer finds the button), the
  // tabs untouched; an icon button greys only as it is pressed.
  const hit = await t.page.evaluate((points) => points.map(([x, y, of]) => Boolean(document.elementFromPoint(x, y)?.closest(of))), [
    [macFloat.make.left + macFloat.make.width / 2, macFloat.make.mid, ".sb-new"], [macFloat.search.left + macFloat.search.width / 2, macFloat.search.mid, ".sb-search"],
    [macFloat.tab.left + macFloat.tab.width / 2, macFloat.tab.mid, ".sb-tab"]]);
  t.check(hit.every(Boolean), "…the pointer finding 新建, 搜索 and the first tab where they show", JSON.stringify(hit));
  await t.page.mouse.move(macFloat.make.left + macFloat.make.width / 2, macFloat.make.mid);
  await t.sleep(300);
  await shoot("mac-light-collapsed-floating-hover-new", "darwin");
  await t.page.mouse.move(150, 400);
  await t.sleep(200);
  // Docked again (the top bar's open button): the first row back, the toggle, 搜索 and 新建 in it, the tabs under it as before.
  await t.page.evaluate(() => document.querySelector("#tbMenu").click());
  await t.page.waitForSelector(".app:not(.sb-collapsed)", { timeout: 3000 });
  await t.sleep(700);
  const docked = await measure();
  t.check(docked.toggle && docked.search && docked.tab && near(docked.search.mid, docked.toggle.mid) && docked.tab.top >= docked.search.top + 28 + 8 - 0.5 && near(docked.head.height, 78),
    "docked again: the first row back (the toggle, 搜索, 新建), the tabs under it, the head 78px", JSON.stringify({ toggle: docked.toggle, search: docked.search, tab: docked.tab, head: docked.head }));
  // Two tabs: the strip where the crumbs were (12px in open; 4px after the open button shut)
  for (const [expanded, scheme] of [[true, "light"], [true, "dark"], [false, "light"]]) {
    await open({ expanded, scheme, tabs: 2 });
    const seen = await measure();
    facts.push({ mac: true, tabs: 2, expanded, scheme, seen });
    const at = expanded ? seen.strip && near(seen.strip.left - seen.topbar.left, 12) : seen.strip && seen.menu && near(seen.strip.left - seen.menu.right, 4);
    t.check(Boolean(at) && near(seen.topbar.mid, 22, 0.6), `macOS, two tabs, sidebar ${expanded ? "open" : "shut"} (${scheme}): the strip ${expanded ? "12px in" : "4px after the open button"}`, JSON.stringify({ strip: seen.strip, menu: seen.menu, topbar: seen.topbar }));
    noNav(seen, `macOS, two tabs (${scheme})`);
    await shoot(`mac-${scheme}-two-tabs${expanded ? "" : "-collapsed"}`, "darwin");
  }
  await open({ split: true, tabs: 2 });
  facts.push({ mac: true, split: true, seen: await measure() });
  noNav(await measure(), "macOS, split");
  await shoot("mac-light-split", "darwin");

  // ---- Windows ------------------------------------------------------------------------------------------------------------------
  // Open at 270 and 216, light and dark: the toggle 13px in, the wordmark 5px after it as in a browser, 搜索 and 新建 at the end, whole
  for (const width of [270, 216]) {
    for (const scheme of ["light", "dark"]) {
      await open({ platform: "win32", width, scheme });
      const seen = await measure();
      facts.push({ windows: true, width, scheme, seen });
      const side = seen.sidebar;
      const row = seen.toggle && seen.brand && seen.search && seen.make
        && near(seen.toggle.left - side.left, 13) && near(seen.brand.left - seen.toggle.right, 5) && seen.search.left - seen.brand.right >= 8
        && near(side.right - seen.make.right, 14) && near(seen.make.left - seen.search.right, 2)
        && seen.whole.toggle && seen.whole.brand && seen.whole.search && seen.whole.make && seen.brandWhole && seen.overflow === 0;
      t.check(seen.html.includes("desktop-win32") && near(side.width, width) && row && seen.brandText === "Gallery" && seen.brandButton,
        `Windows, sidebar ${width} (${scheme}): the toggle 13px in, the wordmark Gallery 5px after it (its letters whole), 搜索 and 新建 at the end, 14px in, nothing cut`,
        JSON.stringify({ side, toggle: seen.toggle, brand: seen.brand, brandWhole: seen.brandWhole, search: seen.search, make: seen.make, whole: seen.whole, overflow: seen.overflow }));
      if (width === 270) {
        const same = ["toggle", "brand", "search", "make"].every((name) => browser[name] && seen[name] && near(seen[name].left - side.left, browser[name].left - browser.sidebar.left) && near(seen[name].mid, browser[name].mid) && near(seen[name].width, browser[name].width));
        t.check(same, `Windows, sidebar 270 (${scheme}): the first row as in a browser, each thing where it is there`, JSON.stringify({ windows: { toggle: seen.toggle, brand: seen.brand }, browser: { toggle: browser.toggle, brand: browser.brand } }));
      }
      t.check(seen.crumbs && near(seen.crumbs.left - seen.topbar.left, 12) && !seen.menu, `Windows, sidebar ${width} (${scheme}): the crumbs first in the top bar, 12px in`, JSON.stringify({ topbar: seen.topbar, crumbs: seen.crumbs }));
      noNav(seen, `Windows, sidebar ${width} (${scheme})`);
      await shoot(`win-${scheme}-sidebar-${width}`, "win32");
    }
  }
  // At 125%, 150% and 200%, at the narrowest: the row still whole, the wordmark's letters whole and on the toggle's line
  for (const ratio of [1.25, 1.5, 2]) {
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: ratio });
    await open({ platform: "win32", width: 216 });
    const seen = await measure();
    facts.push({ windows: true, width: 216, ratio, seen });
    t.check(seen.ratio === ratio && seen.brand && near(seen.brand.left - seen.toggle.right, 5) && near(seen.brand.mid, seen.toggle.mid, 0.5) && seen.brandWhole && seen.whole.make && seen.overflow === 0
      && near(seen.sidebar.right - seen.make.right, 14),
      `Windows, sidebar 216 at ${ratio * 100}%: the wordmark 5px after the toggle, on its line, whole; 新建 whole, 14px in`,
      JSON.stringify({ ratio: seen.ratio, toggle: seen.toggle, brand: seen.brand, brandWhole: seen.brandWhole, make: seen.make, overflow: seen.overflow }));
  }
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  // The wordmark opens the home page (a custom page there is)
  await open({ platform: "win32" });
  const clicked = await t.page.click(".sb-brand").then(() => true, () => false);
  const home = clicked && await t.page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.getAttribute("src") === "/pages/home", { timeout: 15000 }).then(() => true, () => false);
  t.check(home, "Windows: the wordmark opens the home page");
  // English: the same row (the wordmark is the same word)
  await open({ platform: "win32", width: 216, lang: "en" });
  const english = await measure();
  facts.push({ windows: true, english: true, seen: english });
  t.check(english.html.includes("desktop-win32") && english.brand && english.brandWhole && english.overflow === 0 && english.whole.make && english.whole.search,
    "Windows in English, sidebar 216: the row whole", JSON.stringify({ brand: english.brand, overflow: english.overflow }));
  await shoot("win-light-sidebar-216-english", "win32");
  // Shut: the open button where the toggle was (13px in), the crumbs 4px after it as in a browser
  for (const scheme of ["dark", "light"]) {
    await open({ platform: "win32", expanded: false, scheme });
    const shut = await measure();
    facts.push({ windows: true, shut: true, scheme, seen: shut });
    t.check(shut.html.includes("desktop-win32") && shut.menu && near(shut.menu.left, 13) && near(shut.crumbs.left - shut.menu.right, 4) && shut.whole.menu,
      `Windows, sidebar shut (${scheme}): the open button 13px in, the crumbs 4px after it`, JSON.stringify({ menu: shut.menu, crumbs: shut.crumbs }));
    noNav(shut, `Windows, sidebar shut (${scheme})`);
    await shoot(`win-${scheme}-collapsed`, "win32");
  }
  await t.page.hover("#tbMenu");
  await t.sleep(700);
  await t.page.mouse.move(150, 400); // into the panel: it stays out, the open button's tooltip goes
  await t.sleep(500);
  const winFloat = await measure();
  t.check(winFloat.brand && near(winFloat.brand.left - winFloat.sidebar.left, 18) && winFloat.brandWhole && winFloat.whole.make && winFloat.navButtons === 0,
    "Windows, floating over the page: the wordmark first in its first row, 18px in, as in a browser", JSON.stringify({ sidebar: winFloat.sidebar, brand: winFloat.brand }));
  t.check(winFloat.tab && winFloat.search && winFloat.tab.top >= winFloat.search.top + 28 + 8 - 0.5 && near(winFloat.head.height, 78), "…its head as before: the first row (the wordmark, 搜索, 新建), the pages' tabs under it (macOS alone gives up that row)", JSON.stringify({ tab: winFloat.tab, search: winFloat.search, head: winFloat.head }));
  await shoot("win-light-collapsed-floating", "win32");
  for (const [expanded, scheme] of [[true, "light"], [true, "dark"], [false, "light"]]) {
    await open({ platform: "win32", expanded, scheme, tabs: 2 });
    const seen = await measure();
    facts.push({ windows: true, tabs: 2, expanded, scheme, seen });
    const at = expanded ? seen.strip && near(seen.strip.left - seen.topbar.left, 12) : seen.strip && seen.menu && near(seen.strip.left - seen.menu.right, 4);
    t.check(Boolean(at), `Windows, two tabs, sidebar ${expanded ? "open" : "shut"} (${scheme}): the strip ${expanded ? "12px in" : "4px after the open button"}`, JSON.stringify({ strip: seen.strip, menu: seen.menu, topbar: seen.topbar }));
    noNav(seen, `Windows, two tabs (${scheme})`);
    await shoot(`win-${scheme}-two-tabs${expanded ? "" : "-collapsed"}`, "win32");
  }
  await open({ platform: "win32", split: true, tabs: 2 });
  noNav(await measure(), "Windows, split");
  await shoot("win-light-split", "win32");
  await open({ platform: "win32", split: true, tabs: 2, scheme: "dark" });
  await shoot("win-dark-split", "win32");

  // ---- macOS, floating, more pages than its row holds (the 2026-12-17 look check) ----------------------------------------------------
  // Three custom pages. Docked at 270 the row shows 首页 · 周报汇总 · ···; floating, 搜索 and 新建 in that row would leave room for 首页
  // alone (周报汇总 into 更多页面), so the head keeps its two rows (as docked, as on Windows) and shows the same tabs as docked. At 216
  // docked shows 首页 · ··· alone: floating takes the one row (the head 42px), the tabs the same.
  t.gallery("page", "new", "weekly", "周报汇总");
  t.gallery("page", "new", "progress", "项目进度看板");
  const shownTabs = () => t.page.evaluate(() => ({
    labels: [...document.querySelectorAll(".sb-tabs > .sb-tab .sb-tab-label")].map((node) => node.textContent),
    more: Boolean(document.querySelector(".sb-tabs > .sb-more-pages")),
    head: document.querySelector(".sb-head").getBoundingClientRect().height,
    floating: Boolean(document.querySelector(".sidebar.floating")),
  }));
  const floatOut = async () => {
    await t.page.hover("#tbMenu");
    await t.sleep(700);
    await t.page.mouse.move(150, 400);
    await t.sleep(500);
  };
  for (const width of [270, 216]) {
    for (const scheme of width === 270 ? ["light", "dark"] : ["light"]) {
      await open({ width, scheme });
      const docked = await shownTabs();
      await open({ width, scheme, expanded: false });
      await floatOut();
      const floating = await shownTabs();
      const seen = await measure();
      facts.push({ mac: true, pages: 3, width, scheme, docked, floating, seen });
      const same = docked.more && floating.more && JSON.stringify(docked.labels) === JSON.stringify(floating.labels);
      if (width === 270) {
        t.check(same && floating.floating && floating.labels.includes("周报汇总") && near(floating.head, 78) && seen.tab && seen.search && seen.tab.top >= seen.search.top + 28 + 8 - 0.5,
          `macOS, floating at 270 with three pages (${scheme}): the same tabs as docked (首页 · 周报汇总 · ···), so the head keeps its two rows`, JSON.stringify({ docked, floating, tab: seen.tab, search: seen.search }));
      } else {
        t.check(same && floating.floating && JSON.stringify(floating.labels) === JSON.stringify(["首页"]) && oneRow(seen),
          "macOS, floating at 216 with three pages: docked shows 首页 · ··· alone, so the one row (搜索 and 新建 beside the same tabs, the head 42px)", JSON.stringify({ docked, floating, tab: seen.tab, tabs: seen.tabs, search: seen.search, make: seen.make, head: seen.head }));
      }
      await shoot(`mac-${scheme}-floating-three-pages-${width}`, "darwin");
      await open({ width, scheme });
      await shoot(`mac-${scheme}-docked-three-pages-${width}`, "darwin");
    }
  }

  if (shots) await fs.writeFile(path.join(shots, "facts.json"), JSON.stringify(facts, null, 2));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]).catch(() => {});
  await t.page.evaluate(() => { localStorage.setItem("gallery:language", "zh"); sessionStorage.removeItem("test:desktop-platform"); }).catch(() => {});
  t.check(t.takeErrors().length === 0, "no page error");
}
