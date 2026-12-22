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

// The desktop app's title bar holding still (0.5.1's troubleshooting notes 5.1 and 5.2; desktopFrame.ts `hold`, desktop-frame.css; docs/workbench.md
// "The title bar of the desktop app"), simulated in a browser as desktopMacTitleBar is:
// 1. macOS, the window resized: the title bar area Electron 45 gave the page on macOS 27 while the window's bottom edge was dragged started at x 85 and
//    92 by turns, as wide all along (878 in a window 970 wide), and the whole top bar moved 7px and back each time (the open button 105 → 98, the
//    crumbs 137 → 130, the right buttons 16 → 23 from the window's right). The stand-in gives the page that area (navigator.windowControlsOverlay,
//    geometrychange) and what env(titlebar-area-*) would say (--frame-env-left, --frame-env-right on <html>; a workbench of 0.5.1 or before, whose style
//    sheet has no --frame-env-left, reads env() into --frame-left, --frame-right itself, and the stand-in sets those): ten changes 70ms apart, 85 for
//    15ms each, then 85 held past the 50ms after which the page reads the room again, read right after each change, each frame and two frames on.
//    The open button, the crumbs and the right buttons (the sidebar shut), the sidebar's toggle and the right buttons (open) stay where they were.
//    A control: with the page's held room taken away the same change moves the crumbs 7px (the stand-in reaches the layout).
// 2. Opening and shutting the sidebar, motion on, its transitions paused and stepped through 10ms at a time (what each frame would show, at any
//    load): the crumbs (one tab) and the strip (two tabs) go one way only, between where they are shut (macOS 137: the traffic lights' 92 and 45)
//    and open (282: the sidebar's 270 and 12). In 0.5.1 the top bar's left padding changed at the first frame, 92px at once, while the sidebar's
//    width and the open button's slid: the first frame put them at 45 opening, at 374 shutting.
//    On Windows and in a browser between 45 and 282.
// 3. Windows and a browser where they were: shut, the open button 13px in, the crumbs 45; open, the crumbs 282 and the toggle 13px in; the right
//    buttons 153px from the window's right on Windows (the window's buttons 137 and 16), 12 in a browser; two tabs, the strip where the crumbs are.
// GALLERY_TEST_FRAME_POSITIONS=<file>: every place measured at rest written there (JSON), to compare one build's with another's.
const MAC_ROOM = 92; // the traffic lights' room Electron 45 gave on macOS 27.2.1 (the notes' 970 − 878)

export async function desktopTitleBarSteady(t, { openHome }) {
  t.newReport("another", "另一份报告");
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  await t.page.evaluateOnNewDocument((lights, buttons) => {
    let platform = "darwin";
    try { platform = sessionStorage.getItem("test:desktop-platform") || "darwin"; } catch {}
    if (platform === "browser") return;
    window.galleryDesktop = { titleBar: "overlay", platform, setTitleBar() {} };
    const room = platform === "darwin" ? lights : buttons;
    const state = { x: platform === "darwin" ? lights : 0, legacy: null };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(state.x, 0, innerWidth - room, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    // The area from `x` (as wide as ever): what env(titlebar-area-*) would say this frame, and geometrychange
    window.__frameArea = (x) => {
      const root = document.documentElement;
      state.legacy ??= getComputedStyle(root).getPropertyValue("--frame-env-left").trim() === "";
      state.x = x;
      root.style.setProperty(state.legacy ? "--frame-left" : "--frame-env-left", `${x}px`);
      root.style.setProperty(state.legacy ? "--frame-right" : "--frame-env-right", `${room - x}px`);
      area.dispatchEvent(new Event("geometrychange"));
    };
  }, MAC_ROOM, WINDOWS_BUTTONS);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await openHome(t);
  const motion = (on) => t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: on ? "no-preference" : "reduce" }]);
  const open = async ({ platform, expanded, tabs = 1 }) => {
    await motion(false);
    await t.page.evaluate((platform, expanded) => {
      sessionStorage.setItem("test:desktop-platform", platform);
      sessionStorage.removeItem("gallery-workbench:tabs");
      localStorage.setItem("gallery/workbench:sidebar", JSON.stringify({ expanded, width: 270 }));
    }, platform, expanded);
    await openHome(t);
    if (tabs > 1) {
      await folderDocRow(t, "another");
      await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, { intent: "new" }), key("another"));
      await t.page.waitForFunction(() => document.querySelectorAll(".topbar .doc-tab").length >= 2, { timeout: 10000 }).catch(() => {});
      await t.sleep(800);
    }
    await t.page.evaluate((lights) => window.__frameArea?.(window.galleryDesktop?.platform === "darwin" ? lights : 0), MAC_ROOM);
    await t.page.mouse.move(900, 600); // over the page: nothing floats out
    await t.sleep(400);
  };
  // Where the top bar's things are now (the window's left to their left; `end`: the right buttons' right to the window's right)
  const at = () => t.page.evaluate(() => {
    const left = (selector) => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box && box.width ? box.left : null; };
    const right = document.querySelector(".topbar .tb-right")?.getBoundingClientRect();
    return { menu: left("#tbMenu"), crumbs: left(".topbar .crumbs"), strip: left(".topbar .tb-tabs"), toggle: left(".sidebar:not(.floating) .sb-toggle"), end: right ? innerWidth - right.right : null,
      collapsed: document.querySelector(".app").classList.contains("sb-collapsed") };
  });
  const near = (a, b, within = 0.5) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= within;
  const positions = {};
  const keep = (name, seen) => { positions[name] = seen; return seen; };

  // 1. macOS: the area's x 85 and 92 by turns; each frame and right after each change, everything where it was
  // (each change read at once and each frame; then 85 held past the 50ms after which the page reads the room again and read two frames on, and
  // 92 again: those two reads whatever the machine's load, which may leave few frames)
  const wobble = () => t.page.evaluate(async (lights) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const left = (selector) => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box && box.width ? box.left : null; };
    const read = (why) => { const right = document.querySelector(".topbar .tb-right").getBoundingClientRect(); return { why, menu: left("#tbMenu"), crumbs: left(".topbar .crumbs"), toggle: left(".sidebar:not(.floating) .sb-toggle"), end: innerWidth - right.right }; };
    const rows = [];
    const change = (x) => { window.__frameArea(x); rows.push(read(`x ${x}`)); };
    let sampling = true;
    const tick = () => { rows.push(read("frame")); if (sampling) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    for (let count = 0; count < 10; count++) {
      change(lights - 7);
      await wait(15);
      change(lights);
      await wait(55);
    }
    change(lights - 7);
    await wait(120);
    await frame();
    await frame();
    rows.push(read("85 held"));
    change(lights);
    await wait(120);
    await frame();
    await frame();
    rows.push(read("after"));
    sampling = false;
    return rows;
  }, MAC_ROOM);
  const still = (rows, base, names) => rows.filter((row) => names.some((name) => !near(row[name], base[name])));

  await open({ platform: "darwin", expanded: false });
  const macShut = keep("macShut", await at());
  t.check(near(macShut.menu, MAC_ROOM + 13) && near(macShut.crumbs, MAC_ROOM + 45) && near(macShut.end, 16),
    "macOS, sidebar shut: the open button 13px past the traffic lights (105), the crumbs at 137, the right buttons 16px from the window's right", JSON.stringify(macShut));
  let rows = await wobble();
  let moved = still(rows, macShut, ["menu", "crumbs", "end"]);
  t.check(rows.some((row) => row.why === "85 held") && moved.length === 0, `macOS, sidebar shut, the window resized (the area from x 85 and 92 by turns): the open button, the crumbs and the right buttons still in each of ${rows.length} reads`,
    JSON.stringify(moved.slice(0, 6)));
  const held = await t.page.evaluate(() => [document.documentElement.style.getPropertyValue("--frame-held-left"), document.documentElement.style.getPropertyValue("--frame-held-right")]);
  t.check(held[0] === `${MAC_ROOM}px` && held[1] === "0px", "…the room held on <html>: the traffic lights' 92px at the left, 0 at the right", JSON.stringify(held));
  // The control: the held room taken away, the same change moves the crumbs (the stand-in reaches the layout), then all as it was
  // (two frames later: the left padding's transition, a hundredth of a millisecond with motion reduced, starts where it was)
  const control = await t.page.evaluate(async (lights) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const style = document.documentElement.style;
    const kept = [style.getPropertyValue("--frame-held-left"), style.getPropertyValue("--frame-held-right")];
    style.removeProperty("--frame-held-left");
    style.removeProperty("--frame-held-right");
    window.__frameArea(lights - 7);
    await frame();
    await frame();
    const crumbs = document.querySelector(".topbar .crumbs").getBoundingClientRect().left;
    window.__frameArea(lights);
    if (kept[0]) { style.setProperty("--frame-held-left", kept[0]); style.setProperty("--frame-held-right", kept[1]); }
    await frame();
    await frame();
    return crumbs;
  }, MAC_ROOM);
  t.check(near(control, MAC_ROOM + 45 - 7), "…the control: with nothing held the same change puts the crumbs at 130 (the stand-in reaches the layout)", String(control));

  // 2. Opening (one tab): the crumbs from 137 to 282, one way, no frame out of that span
  // (the click, then as soon as the sidebar's class has changed every transition of the page paused and stepped through 0 to 300ms, 10ms at a time
  // (Web Animations: what each frame would show, whatever the machine's load), then finished)
  const slide = (selector, button) => t.page.evaluate(async (selector, button) => {
    const read = () => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box && box.width ? box.left : null; };
    const app = document.querySelector(".app");
    const was = app.classList.contains("sb-collapsed");
    const rows = [{ at: "before", left: read() }];
    document.querySelector(button).click();
    for (let tries = 0; tries < 200 && app.classList.contains("sb-collapsed") === was; tries++) await new Promise((resolve) => setTimeout(resolve, 0));
    read(); // the style worked out: the transitions start
    const running = document.getAnimations().filter((one) => one instanceof CSSTransition);
    for (const one of running) one.pause();
    for (let at = 0; at <= 300; at += 10) {
      for (const one of running) one.currentTime = at;
      rows.push({ at, left: read() });
    }
    for (const one of running) one.finish();
    rows.push({ at: "end", left: read() });
    return rows;
  }, selector, button);
  const oneWay = (rows, from, to) => {
    const lo = Math.min(from, to) - 0.5;
    const hi = Math.max(from, to) + 0.5;
    const sign = Math.sign(to - from);
    const inside = rows.every((row) => typeof row.left === "number" && row.left >= lo && row.left <= hi);
    const monotonic = rows.every((row, index) => index === 0 || (row.left - rows[index - 1].left) * sign >= -0.5);
    const between = rows.some((row) => Math.abs(row.left - from) > 2 && Math.abs(row.left - to) > 2);
    return inside && monotonic && between && near(rows.at(-1).left, to);
  };
  const brief = (rows) => JSON.stringify(rows.filter((_, index) => index < 6 || index % 4 === 0 || index === rows.length - 1).map((row) => [row.at, row.left === null ? null : +row.left.toFixed(1)]));
  const slides = async (label, shut, opened) => {
    await motion(true);
    let rows = await slide(".topbar .crumbs", "#tbMenu");
    t.check(oneWay(rows, shut, opened), `${label}, one tab, opening the sidebar: the crumbs from ${shut} to ${opened}, one way, no frame outside`, brief(rows));
    await t.sleep(200);
    rows = await slide(".topbar .crumbs", ".sb-toggle");
    t.check(oneWay(rows, opened, shut), `${label}, one tab, shutting it: the crumbs from ${opened} back to ${shut}, one way`, brief(rows));
    await t.sleep(200);
    await motion(false);
  };
  // macOS, the sidebar open: the toggle (13px past the traffic lights) and the right buttons still as the area moves
  await motion(true);
  rows = await slide(".topbar .crumbs", "#tbMenu");
  t.check(oneWay(rows, MAC_ROOM + 45, 282), `macOS, one tab, opening the sidebar: the crumbs from ${MAC_ROOM + 45} to 282, one way, no frame outside (0.5.1: 45 first)`, brief(rows));
  await motion(false);
  await t.sleep(300);
  const macOpen = keep("macOpen", await at());
  t.check(near(macOpen.toggle, MAC_ROOM + 13) && near(macOpen.crumbs, 282) && near(macOpen.end, 16), "macOS, sidebar open: the toggle at 105, the crumbs at 282, the right buttons 16px in", JSON.stringify(macOpen));
  rows = await wobble();
  moved = still(rows, macOpen, ["toggle", "crumbs", "end"]);
  t.check(rows.some((row) => row.why === "85 held") && moved.length === 0, `macOS, sidebar open, the window resized: the toggle, the crumbs and the right buttons still in each of ${rows.length} reads`, JSON.stringify(moved.slice(0, 6)));
  await motion(true);
  rows = await slide(".topbar .crumbs", ".sb-toggle");
  t.check(oneWay(rows, 282, MAC_ROOM + 45), `macOS, one tab, shutting the sidebar: the crumbs from 282 to ${MAC_ROOM + 45}, one way`, brief(rows));
  await motion(false);

  // Two tabs: the strip from 282 to 137 shutting (0.5.1: 374 first) and back
  await open({ platform: "darwin", expanded: true, tabs: 2 });
  const macTabs = keep("macTabsOpen", await at());
  await motion(true);
  rows = await slide(".topbar .tb-tabs", ".sb-toggle");
  t.check(oneWay(rows, macTabs.strip, MAC_ROOM + 45), `macOS, two tabs, shutting the sidebar: the strip from ${macTabs.strip} to ${MAC_ROOM + 45}, one way, no frame outside (0.5.1: 374 first)`, brief(rows));
  await t.sleep(200);
  rows = await slide(".topbar .tb-tabs", "#tbMenu");
  t.check(oneWay(rows, MAC_ROOM + 45, macTabs.strip), "macOS, two tabs, opening it again: the strip back, one way", brief(rows));
  await motion(false);

  // 3. Windows and a browser: where they were, and the same slides between 45 and 282
  for (const platform of ["win32", "browser"]) {
    const label = platform === "win32" ? "Windows" : "a browser";
    const end = platform === "win32" ? WINDOWS_BUTTONS + 16 : 12;
    await open({ platform, expanded: false });
    const shut = keep(`${platform}Shut`, await at());
    t.check(near(shut.menu, 13) && near(shut.crumbs, 45) && near(shut.end, end), `${label}, sidebar shut: the open button 13px in, the crumbs at 45, the right buttons ${end}px from the window's right`, JSON.stringify(shut));
    await slides(label, 45, 282);
    await t.page.evaluate(() => document.querySelector("#tbMenu").click());
    await t.sleep(500);
    const opened = keep(`${platform}Open`, await at());
    t.check(near(opened.toggle, 13) && near(opened.crumbs, 282) && near(opened.end, end), `${label}, sidebar open: the toggle 13px in, the crumbs at 282, the right buttons ${end}px in`, JSON.stringify(opened));
    await open({ platform, expanded: true, tabs: 2 });
    const tabsOpen = keep(`${platform}TabsOpen`, await at());
    await t.page.evaluate(() => document.querySelector(".sb-toggle").click());
    await t.sleep(500);
    const tabsShut = keep(`${platform}TabsShut`, await at());
    t.check(near(tabsOpen.strip, 282) && near(tabsShut.strip, 45) && near(tabsOpen.end, end) && near(tabsShut.end, end), `${label}, two tabs: the strip at 282 open, 45 shut`, JSON.stringify({ tabsOpen, tabsShut }));
  }

  if (process.env.GALLERY_TEST_FRAME_POSITIONS) await fs.writeFile(process.env.GALLERY_TEST_FRAME_POSITIONS, JSON.stringify(positions, null, 2));
  await motion(false).catch(() => {});
  await t.page.evaluate(() => sessionStorage.removeItem("test:desktop-platform")).catch(() => {});
  t.check(t.takeErrors().length === 0, "no page error");
}
