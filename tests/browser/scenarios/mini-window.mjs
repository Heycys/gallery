import fs from "node:fs/promises";
import path from "node:path";
import { openSettingsSection } from "../settings-window.mjs";

// The desktop app's small window (src/workbench/app/windowKind.ts; docs/workbench.md "The small window", docs/desktop.md "The small
// window"; the 0.5.2 windows plan 2.3, the 0.5.1 notes' 4.3): a page told what the small window's preload tells it (window.galleryDesktop
// with windowKind "mini", titleBar "overlay", the window's buttons' room as Window Controls Overlay gives it), the main window another page
// of the same browser (galleryDesktop with windowKind "main", its onOpenAddress the shell's desktop:open-address).
// - miniWindowLayout: gallery-mini on <html> before the workbench draws; no sidebar at all (not even folded, no peek at the left edge, Mod+\
//   doing nothing), the sidebar's storage (shared by every window) never written; where the open button stands in a window with the
//   sidebar shut, the back arrow 在主窗口中打开 (13px in on Windows, 13px past the traffic lights on macOS, the crumbs 4px after it); no
//   welcome card though the server says to show it (a page of the main window, told the same, shows it); the shell's 新建文档 heard,
//   its menu under the back arrow, 添加文件夹… not heard (the main window hears both); a file outside every folder opens there as the
//   shell gives it. GALLERY_TEST_SHOTS=<folder>: pictures of it on macOS (the traffic lights drawn where macOS draws them), light and dark,
//   and on Windows.
// - miniWindowBack: the 0.5.1 notes' 4.3 example, as far as a browser goes: the main window showing another, the small one the sample and
//   third; a line written in the sample, the back arrow: the main window's active tab the sample, with the line, typing going on there;
//   the small window keeps third. The main window not opening (toMainWindow false): third kept, said (没能打开主窗口。), the window stays. Then third's back
//   arrow: the main window gets it, the small window closed (closeWindow) once it has none left. (The desktop app itself:
//   desktop/tests/windows.mjs.)
// - miniWindowSetting: 设置 › 文件关联's first row, 从资源管理器打开的文件 (macOS 从访达打开的文件, else 从系统打开的文件): Gallery's own menu
//   card (no native select), 在主窗口的新标签页打开 or 在独立小窗口打开, the hint 侧栏里点开的文件不受影响。, kept by the shell
//   (setOpenedFiles) and read back after a reload; refused by the shell: the choice as it was, said; found by the settings' search;
//   above the table of default apps when the shell has both; none with a shell that has no openedFiles.
// - miniWindowKept (0.5.4; state/spareWindow.ts, docs/desktop.md "The small window kept ready"): the small window with no document in its
//   address, as the shell keeps one ready: it opens nothing (a main window opens the home page there), says "nothing" to the shell
//   (windowShows) once its list is read, again after a reload; an address given then opens in it, one tab, and "document" is said once,
//   when the document is drawn; one opened on a document says "document" alone; a main window, told the same, says neither; a shell
//   with no windowShows (older) is as before.
const LIGHTS = 86; // Electron's overlay on macOS starts after the traffic lights' box (desktop-title-bar.mjs)
const WINDOWS_BUTTONS = 137;
const SIDEBAR_KEY = "gallery/workbench:sidebar";

const pagePath = (t, slug) => `/~${t.project}/generated/${t.fileId(slug)}.html`;
const keyOf = (t, slug) => `~${t.project}/${t.fileId(slug)}`;

async function until(t, test, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await test()) return true;
    } catch (error) {
      if (!/context was destroyed|detached|Target closed|Session closed/i.test(error.message)) throw error;
    }
    await t.sleep(150);
  }
  return false;
}
// The frame of `page` showing `src` (not one loading beside it), drawn and editing; null when it is not within the time.
async function shownFrame(t, page, src, timeout = 20000) {
  let found = null;
  await until(t, async () => {
    found = null;
    for (const frame of page.frames()) {
      if (frame === page.mainFrame() || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node, src) => node.isConnected && node.classList.contains("report-frame") && !node.hasAttribute("data-pending") && (!src || node.getAttribute("src")?.replace("?ahead", "") === src), src).catch(() => false))) continue;
      if (await frame.evaluate(() => Boolean(document.querySelector("[data-doc-ready]")) && document.documentElement.hasAttribute("data-ge-save")).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
// The caret in the frame's text block holding `text`, right after `after`.
const caretIn = (frame, text, after) => frame.evaluate((text, after) => {
  const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(text) && node.getClientRects().length > 0);
  if (!host) return false;
  host.scrollIntoView({ block: "center" });
  globalThis.__galleryPrepareNear?.(host);
  host.focus();
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const at = node.data.indexOf(after);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at + after.length);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }
  return false;
}, text, after);
// `page`'s tabs: keys in order, the active one's key, ids by key.
const tabsOf = (page) => page.evaluate(async () => {
  const { tabsStore, tabKey } = await import("/src/workbench/app/state/tabs.ts");
  const { tabs, active } = tabsStore.get();
  const on = tabs.find((tab) => tab.id === active);
  return { keys: tabs.map((tab) => tabKey(tab.target)), active: on ? tabKey(on.target) : null, ids: Object.fromEntries(tabs.map((tab) => [tabKey(tab.target), tab.id])) };
});
const toastNow = (page) => page.evaluate(() => {
  const node = document.querySelector(".toast.show");
  return node && node.getClientRects().length ? node.textContent : null;
});

/**
 * `page` told it is a window of the desktop app (before anything of it runs): `kind` "main" or "mini", `platform` (sessionStorage
 * test:platform overrides it after a reload), the shell's functions recorded on window: __toMain (toMainWindow's addresses; window.__deliver,
 * if the test exposed one, answers it), __closed (closeWindow), __commands (onCommand's handlers), __onAddress (onOpenAddress's handler).
 * `welcome`: the server's answer to welcome made { show: true } (window.__welcomeAsked counts the asks). `opened`: openedFiles and
 * setOpenedFiles answered by window.__openedGet / __openedSet (exposed by the test). `fileTypes`: a fileTypes that never answers.
 */
async function desktopShell(page, { kind, platform = "win32", welcome = false, opened = false, fileTypes = false }) {
  await page.evaluateOnNewDocument((kind, platform, welcome, opened, fileTypes, lights, buttons) => {
    if (window !== window.top) return;
    try { platform = sessionStorage.getItem("test:platform") || platform; } catch {}
    try { opened = sessionStorage.getItem("test:opened") ? sessionStorage.getItem("test:opened") === "1" : opened; } catch {}
    try { fileTypes = sessionStorage.getItem("test:file-types") ? sessionStorage.getItem("test:file-types") === "1" : fileTypes; } catch {}
    window.__toMain = [];
    window.__closed = 0;
    window.__commands = {};
    window.__welcomeAsked = 0;
    window.__welcomeSeen = false;
    window.__classAtDraw = null;
    const api = {
      apiVersion: 3, version: "0.0.1", titleBar: "overlay", platform, windowKind: kind, setTitleBar() {},
      openWindow: async () => true,
      toMainWindow: async (address) => {
        window.__toMain.push(address);
        return typeof window.__deliver === "function" ? (await window.__deliver(address)) === true : true;
      },
      closeWindow: () => { window.__closed += 1; },
      onCommand: (command, handler) => { window.__commands[command] = handler; return () => { if (window.__commands[command] === handler) delete window.__commands[command]; }; },
      onOpenAddress: (handler) => { window.__onAddress = handler; return () => {}; },
    };
    if (opened) {
      api.openedFiles = async () => (await window.__openedGet()) === "mini" ? "mini" : "tab";
      api.setOpenedFiles = async (way) => (await window.__openedSet(way)) === true;
    }
    if (fileTypes) api.fileTypes = () => new Promise(() => {});
    window.galleryDesktop = api;
    const left = platform === "darwin" ? lights : 0;
    const right = platform === "darwin" ? 0 : buttons;
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(left, 0, innerWidth - left - right, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    if (welcome) {
      const real = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input?.url ?? input).includes("/__gallery/workspace/welcome") && (init?.method ?? "GET").toUpperCase() === "GET") {
          window.__welcomeAsked += 1;
          return Promise.resolve(new Response(JSON.stringify({ ok: true, show: true, version: 99 }), { headers: { "content-type": "application/json" } }));
        }
        return real(input, init);
      };
    }
    const mark = () => {
      document.documentElement.style.setProperty("--frame-left", `${left}px`);
      document.documentElement.style.setProperty("--frame-right", `${right}px`);
      // <html>'s classes when the workbench's first element appears
      new MutationObserver((_, observer) => {
        if (!document.querySelector("#root .app")) return;
        window.__classAtDraw = document.documentElement.className;
        observer.disconnect();
      }).observe(document.documentElement, { childList: true, subtree: true });
      // the welcome card, if it ever comes (window.__welcomeSeen), however long it stays
      new MutationObserver((_, observer) => {
        if (!document.querySelector(".wt-card")) return;
        window.__welcomeSeen = true;
        observer.disconnect();
      }).observe(document.documentElement, { childList: true, subtree: true });
    };
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, kind, platform, welcome, opened, fileTypes, LIGHTS, WINDOWS_BUTTONS);
}

/** A new page of the test's browser (another window), its page errors in `errors` */
async function newWindow(t, { width = 760, height = 620 } = {}) {
  const page = await t.page.browserContext().newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error.message).split("\n")[0]));
  await page.setViewport({ width, height });
  return { page, errors };
}

/** What the small window shows at its top-left, and its sidebar's traces */
const miniNow = (page) => page.evaluate(() => {
  const box = (selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    if (style.display === "none" || style.visibility === "hidden" || rect.width === 0) return null;
    return { left: rect.left, right: rect.right, width: rect.width, top: rect.top, bottom: rect.bottom, mid: rect.top + rect.height / 2 };
  };
  const back = document.querySelector("#tbBack");
  const app = document.querySelector("#root .app");
  return {
    html: document.documentElement.className, classAtDraw: window.__classAtDraw,
    sidebar: Boolean(document.querySelector("#sidebar, .sidebar, .sb-edge, .sb-peek")), app: app?.className ?? null,
    back: box("#tbBack"), menu: box("#tbMenu"), crumbs: box(".topbar .crumbs"), strip: box(".topbar .tb-tabs"),
    backLabel: back?.getAttribute("aria-label") ?? null, backTip: back?.getAttribute("data-tip") ?? null,
    backWhole: (() => {
      const rect = back?.getBoundingClientRect();
      if (!rect || !rect.width) return false;
      const y = rect.top + rect.height / 2;
      return [rect.left + 2, rect.left + rect.width / 2, rect.right - 2].every((x) => back.contains(document.elementFromPoint(x, y)));
    })(),
    backBorder: back ? getComputedStyle(back).borderTopWidth : null,
    welcome: Boolean(document.querySelector(".wt-card")) || window.__welcomeSeen, welcomeAsked: window.__welcomeAsked,
    commands: Object.keys(window.__commands).sort(),
  };
});

const near = (a, b, within = 0.5) => typeof a === "number" && Math.abs(a - b) <= within;

async function shoot(t, page, shots, name, platform) {
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  await page.evaluate((platform, lights, buttons) => {
    const box = document.body.appendChild(document.createElement("div"));
    box.id = "test-window-buttons";
    if (platform === "darwin") {
      // the traffic lights macOS draws at (16, 15): three 12px discs 20px apart (desktop-title-bar.mjs)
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
  }, platform, LIGHTS, WINDOWS_BUTTONS);
  await page.screenshot({ path: path.join(shots, `${name}.png`), captureBeyondViewport: false });
  await page.evaluate(() => document.getElementById("test-window-buttons")?.remove());
}

export async function miniWindowLayout(t, { openHome }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  t.newReport("another", "另一份报告");
  // The main window (this page): the sidebar open, as the reader left it
  await desktopShell(t.page, { kind: "main" });
  await openHome(t);
  await t.page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ expanded: true, width: 300 })), SIDEBAR_KEY);
  const stored = () => t.page.evaluate((key) => localStorage.getItem(key), SIDEBAR_KEY);
  const before = await stored();
  const mainCommands = await t.page.evaluate(() => Object.keys(window.__commands).sort());
  t.check(mainCommands.includes("new-document") && mainCommands.includes("add-folder"), "the main window hears 新建文档 and 添加文件夹…", JSON.stringify(mainCommands));

  const windows = [];
  try {
    // A page of the main window told to show the welcome card shows it (so the small window's not showing it is the small window's)
    const control = await newWindow(t);
    windows.push(control);
    await desktopShell(control.page, { kind: "main", welcome: true });
    await control.page.bringToFront();
    await control.page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    const card = await until(t, () => control.page.evaluate(() => window.__welcomeSeen), 20000);
    t.check(card, "a main window told to show the welcome card shows it", JSON.stringify(await control.page.evaluate(() => ({ asked: window.__welcomeAsked, modal: [...document.querySelectorAll('[aria-modal="true"], .modal')].map((node) => node.className), errors: null })).catch((error) => String(error))) + JSON.stringify(control.errors));
    await control.page.close();
    windows.pop();

    const mini = await newWindow(t);
    windows.push(mini);
    await desktopShell(mini.page, { kind: "mini", welcome: true });
    await mini.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await mini.page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    t.check(Boolean(await shownFrame(t, mini.page, pagePath(t, "sample"))), "the small window shows the sample");
    await mini.page.bringToFront();
    await t.sleep(2500); // the welcome card would be up by now (450 ms after the workbench is drawn)
    let now = await miniNow(mini.page);
    t.check(now.html.split(" ").includes("gallery-mini") && (now.classAtDraw ?? "").split(" ").includes("gallery-mini"), "gallery-mini on <html>, already when the workbench first drew", JSON.stringify({ html: now.html, atDraw: now.classAtDraw }));
    t.check(!now.sidebar && /\bsb-collapsed\b/.test(now.app ?? "") && !/\bpeekable\b/.test(now.app ?? ""), "no sidebar at all, the app shut and not peekable", JSON.stringify({ sidebar: now.sidebar, app: now.app }));
    t.check(now.back && !now.menu && near(now.back.left, 13) && now.back.width === 28 && now.backWhole && now.backBorder === "0px", "Windows: the back arrow where the open button stands (13px in, 28 wide, whole, no border), no open button", JSON.stringify({ back: now.back, menu: now.menu, whole: now.backWhole, border: now.backBorder }));
    t.check(now.backLabel === "在主窗口中打开" && now.backTip === "在主窗口中打开", "its name and tip: 在主窗口中打开", JSON.stringify({ label: now.backLabel, tip: now.backTip }));
    t.check(now.crumbs && near(now.crumbs.left - now.back.right, 4) && near(now.crumbs.mid, now.back.mid, 1), "the crumbs 4px after it, on its line", JSON.stringify({ back: now.back, crumbs: now.crumbs }));
    t.check(!now.welcome && now.welcomeAsked === 0, "no welcome card, the server not even asked", JSON.stringify({ welcome: now.welcome, asked: now.welcomeAsked }));
    t.check(now.commands.includes("new-document") && !now.commands.includes("add-folder"), "the shell's 新建文档 heard, 添加文件夹… not", JSON.stringify(now.commands));

    // The left edge and Mod+\: nothing; the sidebar's storage as the main window left it
    await mini.page.mouse.move(2, 300);
    await t.sleep(300);
    await mini.page.mouse.move(1, 320);
    await t.sleep(900);
    t.check(!(await miniNow(mini.page)).sidebar, "the pointer at the left edge: no sidebar peeks");
    await mini.page.mouse.move(400, 300);
    await mini.page.keyboard.down("Control");
    await mini.page.keyboard.press("Backslash");
    await mini.page.keyboard.up("Control");
    await t.sleep(600);
    now = await miniNow(mini.page);
    t.check(!now.sidebar && /\bsb-collapsed\b/.test(now.app ?? ""), "Ctrl+\\: still no sidebar", JSON.stringify(now.app));
    t.check((await stored()) === before && (await mini.page.evaluate((key) => localStorage.getItem(key), SIDEBAR_KEY)) === before, "the sidebar's storage (every window's) never written by the small window", JSON.stringify({ before, after: await stored() }));

    // The shell's 新建文档: its menu under the back arrow
    await mini.page.evaluate(() => window.__commands["new-document"]());
    // The menu card once it stands where it goes (placed a frame after it is made)
    const menu = await until(t, () => mini.page.evaluate(() => { const node = document.querySelector("[role='menu']"); return Boolean(node) && node.getBoundingClientRect().top > 0; }), 5000) && await mini.page.evaluate(() => {
      const node = document.querySelector("[role='menu']");
      const rect = node.getBoundingClientRect();
      const back = document.querySelector("#tbBack").getBoundingClientRect();
      return { left: rect.left, top: rect.top, backLeft: back.left, backBottom: back.bottom, items: [...node.querySelectorAll(".mi-label")].map((label) => label.textContent) };
    });
    t.check(menu && menu.items.length > 0 && menu.top >= menu.backBottom - 1 && menu.top - menu.backBottom < 16 && Math.abs(menu.left - menu.backLeft) < 16, "新建文档 from the shell's menu: the kinds' menu under the back arrow", JSON.stringify(menu));
    await mini.page.keyboard.press("Escape");
    await t.sleep(300);
    t.check(!(await miniNow(mini.page)).sidebar && (await stored()) === before, "and still no sidebar, nothing written");

    // A file outside every folder, given by the shell (onOpenAddress): opened in a new tab of the small window
    const looseFolder = path.join(t.root, "零散");
    await fs.mkdir(looseFolder, { recursive: true });
    const loose = path.join(looseFolder, "零散笔记.md");
    await fs.writeFile(loose, "# 零散笔记\n\n零散的一段，不在任何文件夹里。\n");
    const opened = JSON.parse(t.gallery("open", loose, "--json", "--no-browser"));
    t.check(opened.loose === true && /#~fp-/.test(opened.address ?? ""), "the loose file's address (gallery open, as the shell gets it)", JSON.stringify(opened).slice(0, 300));
    await mini.page.evaluate((address) => window.__onAddress?.(address), opened.address);
    const looseShown = await until(t, async () => {
      for (const frame of mini.page.frames()) {
        if (frame === mini.page.mainFrame() || frame.isDetached()) continue;
        const element = await frame.frameElement().catch(() => null);
        if (!element || !(await element.evaluate((node) => node.isConnected && node.classList.contains("report-frame") && !node.hasAttribute("data-pending") && node.getClientRects().length > 0).catch(() => false))) continue;
        if (await frame.evaluate(() => document.body?.textContent.includes("零散的一段")).catch(() => false)) return true;
      }
      return false;
    }, 20000);
    const tabs = await tabsOf(mini.page);
    const known = await mini.page.evaluate(async () => { const { workspaceStore } = await import("/src/workbench/app/workspace/store.ts"); return { folders: Object.keys(workspaceStore.get().folders), href: location.href }; });
    t.check(looseShown && tabs.keys.length === 2 && tabs.active !== keyOf(t, "sample"), "a loose file given by the shell: shown in a new tab of the small window, without a sidebar", JSON.stringify({ tabs, known, address: opened.address }));

    // Pictures: Windows (light), macOS light and dark (the arrow clear of the traffic lights)
    await shoot(t, mini.page, shots, "mini-windows-light", "win32");
    for (const scheme of ["light", "dark"]) {
      await mini.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await mini.page.evaluate(() => { sessionStorage.setItem("test:platform", "darwin"); sessionStorage.removeItem("gallery-workbench:tabs"); });
      await mini.page.goto("about:blank"); // the page loaded anew (the same address but its #… would be a navigation within it)
      await mini.page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
      await shownFrame(t, mini.page, pagePath(t, "sample"));
      await mini.page.mouse.move(500, 22);
      await t.sleep(500);
      const mac = await miniNow(mini.page);
      t.check(mac.html.includes("desktop-darwin") && mac.html.includes("gallery-mini") && mac.back && near(mac.back.left, LIGHTS + 13) && mac.backWhole && !mac.sidebar && near(mac.crumbs?.left - mac.back.right, 4),
        `macOS (${scheme}): the back arrow 13px past the traffic lights, whole, the crumbs 4px after it`, JSON.stringify({ html: mac.html, back: mac.back, crumbs: mac.crumbs }));
      await shoot(t, mini.page, shots, `mini-mac-${scheme}`, "darwin");
    }
    t.check((await stored()) === before, "the sidebar's storage still as it was after reloading the small window");
    t.check(mini.errors.length === 0, "no page error in the small window", JSON.stringify(mini.errors));
    t.check(t.takeErrors().length === 0, "no page error in the main window");
  } finally {
    for (const one of windows) await one.page.close().catch(() => {});
    await t.page.bringToFront().catch(() => {});
  }
}

export async function miniWindowBack(t, { waitFor, paragraph }) {
  t.newReport("another", "另一份报告");
  t.newReport("third", "第三份报告");
  // The main window (this page) showing another
  await desktopShell(t.page, { kind: "main" });
  await t.page.goto(`${t.home()}#${t.link("another")}`, { waitUntil: "load" });
  t.check(Boolean(await shownFrame(t, t.page, pagePath(t, "another"))), "the main window shows another");
  const windows = [];
  try {
    const mini = await newWindow(t);
    windows.push(mini);
    let deliver = "go";
    // The shell's toMainWindow: the address given to the main window as desktop:open-address (its onOpenAddress), the window shown
    await mini.page.exposeFunction("__deliver", async (address) => {
      if (deliver !== "go") return false;
      await t.page.evaluate((address) => window.__onAddress?.(address), address);
      return true;
    });
    await desktopShell(mini.page, { kind: "mini" });
    await mini.page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    t.check(Boolean(await shownFrame(t, mini.page, pagePath(t, "sample"))), "the small window shows the sample");
    // A second file given by the shell: a second tab of the small window; the sample active again
    await mini.page.evaluate(async (address) => (await import("/src/workbench/app/state/navigation.ts")).openAddress(address), `${t.home()}#${t.link("third")}`);
    t.check(Boolean(await shownFrame(t, mini.page, pagePath(t, "third"))), "third in a second tab of the small window");
    let tabs = await tabsOf(mini.page);
    await mini.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).switchTab(id), tabs.ids[keyOf(t, "sample")]);
    const frame = await shownFrame(t, mini.page, pagePath(t, "sample"));
    tabs = await tabsOf(mini.page);
    t.check(frame && JSON.stringify(tabs.keys) === JSON.stringify([keyOf(t, "sample"), keyOf(t, "third")]) && tabs.active === keyOf(t, "sample"), "the small window: two tabs, the sample active", JSON.stringify(tabs));
    t.check(JSON.stringify((await tabsOf(t.page)).keys) === JSON.stringify([keyOf(t, "another")]), "the main window still another alone");
    if (!frame) return;

    // A line written in the sample, then the back arrow at once
    await mini.page.bringToFront();
    t.check(await caretIn(frame, paragraph, paragraph.slice(-4)), "the caret at the end of the sample's paragraph");
    await mini.page.keyboard.press("End");
    await mini.page.keyboard.press("Enter");
    await mini.page.keyboard.type("小窗口里写的一行");
    await t.sleep(200);
    await mini.page.click("#tbBack");
    t.check(await until(t, async () => (await tabsOf(mini.page)).keys.length === 1, 40000), "the sample gone from the small window");
    const asked = await mini.page.evaluate(() => window.__toMain.slice());
    t.check(asked.length === 1 && /\?handoff=[a-z2-7]{20}#/.test(asked[0]), "toMainWindow given the sample's address with ?handoff=", JSON.stringify(asked));
    tabs = await tabsOf(mini.page);
    t.check(JSON.stringify(tabs.keys) === JSON.stringify([keyOf(t, "third")]) && tabs.active === keyOf(t, "third") && (await mini.page.evaluate(() => window.__closed)) === 0, "the small window keeps third (active), not closed", JSON.stringify(tabs));
    t.check(Boolean(await shownFrame(t, mini.page, pagePath(t, "third"))), "and shows it");
    const main = await tabsOf(t.page);
    t.check(JSON.stringify(main.keys) === JSON.stringify([keyOf(t, "another"), keyOf(t, "sample")]) && main.active === keyOf(t, "sample"), "the main window: another, then the sample, active", JSON.stringify(main));
    await t.page.bringToFront();
    const there = await shownFrame(t, t.page, pagePath(t, "sample"));
    t.check(there && await waitFor(t, () => there.evaluate(() => document.body.textContent.includes("小窗口里写的一行")), 10000), "the main window shows the line written in the small window");
    t.check(await waitFor(t, async () => (await t.read()).includes("小窗口里写的一行"), 10000), "the line in the sample's file");
    // Typing goes on in the main window
    if (there) {
      t.check(await caretIn(there, "小窗口里写的一行", "一行"), "the caret after the line, in the main window");
      await t.page.keyboard.type("，接着写");
      t.check(await waitFor(t, async () => (await t.read()).includes("小窗口里写的一行，接着写"), 10000), "typing goes on there: the file has it");
    }

    // The main window not opening (the shell's toMainWindow false): third kept, said, the window stays
    deliver = "no";
    await mini.page.bringToFront();
    await mini.page.click("#tbBack");
    t.check(await until(t, async () => ((await toastNow(mini.page)) ?? "").includes("没能打开主窗口"), 8000), "toMainWindow false: said (没能打开主窗口。)", String(await toastNow(mini.page)));
    t.check(JSON.stringify((await tabsOf(mini.page)).keys) === JSON.stringify([keyOf(t, "third")]) && (await mini.page.evaluate(() => window.__closed)) === 0, "third kept, the window not closed");

    // Third's back arrow: the main window gets it, the small window closed once it has no other tab
    deliver = "go";
    await t.sleep(400);
    await mini.page.click("#tbBack");
    t.check(await until(t, () => mini.page.evaluate(() => window.__closed === 1), 40000), "the last tab moved: the small window closed (closeWindow)");
    const after = await tabsOf(t.page);
    t.check(JSON.stringify(after.keys) === JSON.stringify([keyOf(t, "another"), keyOf(t, "sample"), keyOf(t, "third")]) && after.active === keyOf(t, "third"), "the main window has third too, active", JSON.stringify(after));
    t.check(mini.errors.length === 0, "no page error in the small window", JSON.stringify(mini.errors));
    t.check(t.takeErrors().length === 0, "no page error in the main window");
  } finally {
    for (const one of windows) await one.page.close().catch(() => {});
    await t.page.bringToFront().catch(() => {});
  }
}

export async function miniWindowSetting(t, { openHome }) {
  const { page } = t;
  let way = "tab";
  let answer = true;
  const sets = [];
  await page.exposeFunction("__openedGet", () => way);
  await page.exposeFunction("__openedSet", (next) => { sets.push(next); if (answer === true) way = next; return answer; });
  await desktopShell(page, { kind: "main", opened: true });
  await openHome(t);
  const row = '.settings-page [data-setting="openedFiles"]';
  const rowNow = () => page.evaluate((row) => {
    const node = document.querySelector(row);
    if (!node) return null;
    const button = node.querySelector(".opened-files-select");
    const style = button ? getComputedStyle(button) : null;
    const assoc = document.querySelector('.settings-page [data-setting="association"]');
    return {
      text: node.textContent, value: button?.dataset.value ?? null, shown: button?.querySelector("span")?.textContent ?? null, popup: button?.getAttribute("aria-haspopup"),
      flat: style ? style.borderTopWidth === "0px" && !/inset/.test(style.boxShadow) : false, selects: document.querySelectorAll(".settings-page select").length,
      assocAfter: assoc ? Boolean(node.compareDocumentPosition(assoc) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
    };
  }, row);
  const openPage = async () => {
    await openSettingsSection(t, "association");
    await until(t, async () => (await rowNow())?.value != null, 5000);
    return rowNow();
  };
  const pick = async (label) => {
    await page.click(`${row} .opened-files-select`);
    await page.waitForSelector(".menu-select .mi-label", { visible: true, timeout: 5000 });
    const items = await page.evaluate(() => [...document.querySelectorAll(".menu-select .menu-item")].map((item) => { const label = item.querySelector(".mi-label"); return { label: label?.textContent, checked: item.getAttribute("aria-checked"), whole: Boolean(label) && label.scrollWidth <= label.clientWidth }; }));
    await page.evaluate((label) => [...document.querySelectorAll(".menu-select .menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);
    return items;
  };

  // Windows, the shell with openedFiles and no fileTypes: the section, the row alone
  let now = await openPage();
  t.check(now && now.text.includes("从资源管理器打开的文件") && now.text.includes("侧栏里点开的文件不受影响。") && now.shown === "在主窗口的新标签页打开" && now.value === "tab",
    "Windows: 从资源管理器打开的文件, the hint, 在主窗口的新标签页打开 as the shell says", JSON.stringify(now));
  t.check(now.popup === "menu" && now.flat && now.selects === 0 && now.assocAfter === null, "Gallery's menu button, flat, no native select; no table of default apps without fileTypes", JSON.stringify(now));
  const items = await pick("在独立小窗口打开");
  t.check(JSON.stringify(items) === JSON.stringify([{ label: "在主窗口的新标签页打开", checked: "true", whole: true }, { label: "在独立小窗口打开", checked: "false", whole: true }]), "the menu card: the two ways, the current one checked, each label whole", JSON.stringify(items));
  t.check(await until(t, async () => (await rowNow())?.value === "mini", 4000) && way === "mini" && JSON.stringify(sets) === JSON.stringify(["mini"]), "在独立小窗口打开 picked: given to the shell (setOpenedFiles)", JSON.stringify({ sets, way }));
  t.check((await rowNow()).shown === "在独立小窗口打开", "and shown");
  // Read back after a reload
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
  now = await openPage();
  t.check(now.value === "mini" && now.shown === "在独立小窗口打开", "after a reload: read from the shell, 在独立小窗口打开", JSON.stringify(now));
  // The shell refusing: back to what it was, said
  answer = false;
  await pick("在主窗口的新标签页打开");
  t.check(await until(t, async () => ((await toastNow(page)) ?? "").includes("没能改这个设置"), 4000) && (await rowNow()).value === "mini" && way === "mini", "the shell refusing: still 在独立小窗口打开, 没能改这个设置。", JSON.stringify({ toast: await toastNow(page), now: await rowNow() }));
  answer = true;
  // The settings' search finds it
  await page.evaluate(() => document.querySelector(".settings-page .settings-close")?.click());
  await page.waitForSelector(".settings-shell", { hidden: true, timeout: 5000 }).catch(() => {});
  await openSettingsSection(t, "general");
  await page.click(".settings-search input");
  await page.keyboard.type("资源管理器");
  t.check(await until(t, () => page.evaluate(() => [...document.querySelectorAll(".settings-hits [role='option']")].some((hit) => hit.textContent.includes("从资源管理器打开的文件"))), 4000), "the settings' search: 资源管理器 finds the row");
  await page.keyboard.press("Enter");
  t.check(await until(t, () => page.evaluate(() => Boolean(document.querySelector('.settings-page [data-setting="openedFiles"]'))), 4000), "and Enter goes to it");
  await page.evaluate(() => document.querySelector(".settings-page .settings-close")?.click());
  await page.waitForSelector(".settings-shell", { hidden: true, timeout: 5000 }).catch(() => {});

  // macOS with fileTypes too: 从访达打开的文件, above the table of default apps; Linux: 从系统打开的文件
  for (const [platform, label] of [["darwin", "从访达打开的文件"], ["linux", "从系统打开的文件"]]) {
    await page.evaluate((platform) => { sessionStorage.setItem("test:platform", platform); sessionStorage.setItem("test:file-types", "1"); }, platform);
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    now = await openPage();
    t.check(now && now.text.includes(label) && now.assocAfter === true, `${platform}: ${label}, above the default apps`, JSON.stringify(now));
    if (process.env.GALLERY_TEST_SHOTS && platform === "darwin") {
      await fs.mkdir(process.env.GALLERY_TEST_SHOTS, { recursive: true });
      await page.click(`${row} .opened-files-select`);
      await page.waitForSelector(".menu-select .mi-label", { visible: true, timeout: 5000 });
      await page.screenshot({ path: path.join(process.env.GALLERY_TEST_SHOTS, "mini-setting-mac.png") });
      await page.keyboard.press("Escape");
    }
    await page.evaluate(() => document.querySelector(".settings-page .settings-close")?.click());
    await page.waitForSelector(".settings-shell", { hidden: true, timeout: 5000 }).catch(() => {});
  }
  // An older shell (no openedFiles): no row; with no fileTypes either, no section
  await page.evaluate(() => { sessionStorage.setItem("test:platform", "win32"); sessionStorage.setItem("test:opened", "0"); sessionStorage.setItem("test:file-types", "1"); });
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
  await openSettingsSection(t, "association");
  t.check(!(await page.$(row)) && Boolean(await page.$('.settings-page [data-setting="association"]')), "a shell without openedFiles: 文件关联 without the row");
  await page.evaluate(() => document.querySelector(".settings-page .settings-close")?.click());
  await page.waitForSelector(".settings-shell", { hidden: true, timeout: 5000 }).catch(() => {});
  await page.evaluate(() => sessionStorage.setItem("test:file-types", "0"));
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
  await openSettingsSection(t, "general");
  t.check(!(await page.$('[data-settings-tab="association"]')), "neither: no 文件关联 section");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function miniWindowKept(t) {
  t.newReport("another", "另一份报告");
  const windows = [];
  // A page told it is a window of the app whose shell has windowShows: what it says, and whether the document was drawn as it said so
  const shell = async (kind, { older = false } = {}) => {
    const made = await newWindow(t, { width: 880, height: 760 });
    windows.push(made);
    await desktopShell(made.page, { kind });
    await made.page.evaluateOnNewDocument((older) => {
      if (window !== window.top) return;
      window.__shows = [];
      if (!older) window.galleryDesktop.windowShows = (what) => {
        const frame = document.querySelector("iframe.report-frame");
        window.__shows.push({ what, drawn: Boolean(frame?.contentDocument?.documentElement?.hasAttribute("data-doc-ready")), hidden: Boolean(frame?.hasAttribute("data-pending")) });
      };
    }, older);
    return made;
  };
  const says = (page) => page.evaluate(() => window.__shows.map((each) => each.what).join());
  const stands = (page) => page.evaluate(() => ({ hash: location.hash, frames: document.querySelectorAll("iframe").length, tabs: document.querySelectorAll(".topbar .doc-tab").length, toast: document.querySelector(".toast.show")?.textContent ?? null, bar: Boolean(document.querySelector("header.topbar")), listens: typeof window.__onAddress === "function" }));
  const empty = (seen) => seen.hash === "" && seen.frames === 0 && seen.tabs === 0 && !seen.toast && seen.bar && seen.listens;
  try {
    const kept = await shell("mini");
    await kept.page.goto(t.home(), { waitUntil: "load" });
    t.check(await until(t, async () => (await says(kept.page)) === "nothing", 20000), "the small window kept ready says it stands with nothing", await says(kept.page));
    await t.sleep(1200);
    let seen = await stands(kept.page);
    t.check(empty(seen) && (await says(kept.page)) === "nothing", "…opening nothing, listening, said once", JSON.stringify(seen));
    await kept.page.reload({ waitUntil: "load" });
    t.check(await until(t, async () => (await says(kept.page)) === "nothing", 20000) && empty(seen = await stands(kept.page)), "loaded again (the language set in another window): the same, said again", JSON.stringify(seen));

    await kept.page.evaluate((address) => window.__onAddress(address), `${t.home()}#${t.link()}`);
    t.check(await until(t, async () => (await says(kept.page)) === "nothing,document"), "given an address: says its document is drawn", await says(kept.page));
    const drawn = await kept.page.evaluate(() => window.__shows.at(-1));
    t.check(drawn.drawn && !drawn.hidden, "…when it was, not before", JSON.stringify(drawn));
    t.check(Boolean(await shownFrame(t, kept.page, pagePath(t, "sample"))), "…the sample, editing");
    const tabs = await tabsOf(kept.page);
    t.check(tabs.keys.length === 1 && tabs.active === keyOf(t, "sample"), "…its one tab", JSON.stringify(tabs));
    await kept.page.evaluate((address) => window.__onAddress(address), `${t.home()}#${t.link("another")}`);
    t.check(Boolean(await shownFrame(t, kept.page, pagePath(t, "another"))), "another address: a tab beside it");
    t.check((await tabsOf(kept.page)).keys.length === 2 && (await says(kept.page)) === "nothing,document", "…\"document\" is the first one's, said once", await says(kept.page));

    const opened = await shell("mini");
    await opened.page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    t.check(Boolean(await shownFrame(t, opened.page, pagePath(t, "sample"))) && (await says(opened.page)) === "document", "a small window opened on a document says that alone", await says(opened.page));

    const older = await shell("mini", { older: true });
    await older.page.goto(t.home(), { waitUntil: "load" });
    await until(t, async () => empty(await stands(older.page)));
    await older.page.evaluate((address) => window.__onAddress(address), `${t.home()}#${t.link()}`);
    t.check(Boolean(await shownFrame(t, older.page, pagePath(t, "sample"))), "a shell with no windowShows: an address opens as before");

    const main = await shell("main");
    await main.page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    t.check(Boolean(await shownFrame(t, main.page, pagePath(t, "sample"))) && (await says(main.page)) === "", "a main window says neither", await says(main.page));
    for (const { errors } of windows) t.check(errors.length === 0, "no page error", errors.join(" | "));
  } finally {
    for (const { page } of windows) await page.close().catch(() => {});
  }
}
