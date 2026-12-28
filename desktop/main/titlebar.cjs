"use strict";
// The window's title bar (docs/desktop.md "The title bar"): on Windows and macOS a Gallery window has none of the system's, the
// workbench's top bar is it (rules.cjs frameOptions). This file holds what the main process does for it:
// - the window's buttons follow the page: on Windows they are drawn on nothing (the top bar shows through), and their symbols take
//   the color the workbench says (window.galleryDesktop.setTitleBar, its light or dark look, which is its own and not the system's),
//   and its height times the page's zoom; the offline page's look is the app's own;
// - the app takes the workbench's look for its own (nativeTheme.themeSource: rules.cjs LOOKS), kept for the next start (desktop.json),
//   so that the window's frame, the buttons' grey under the pointer, the menus and the offline page are as light or dark as the page;
// - on Windows a window with no title bar has no menu bar: the menu's keys are taken by the app itself before the page
//   (before-input-event: Ctrl+N, Ctrl+O, Ctrl+W, Ctrl+R, the zoom keys, F11…, rules.cjs menuKeys), and Alt pressed and let go alone
//   pops the menu up under the window's top left corner, where the bar was (Electron's own keys of a menu with no bar are not
//   relied on: none can be pressed in a hidden test window, so the app does it and the test can see it);
// - on Windows a right click on what drags the window is the page's, once the page says it has a menu for it (setTitleBar's `menu`): the
//   system's window menu is not shown, and Electron then gives the page the click as a `contextmenu` where the pointer is. A page that
//   says nothing (an older workbench, the offline page) keeps the system's; Alt+Space has it in every window;
// - a page that does not draw the title bar (a workbench older than the app: a newer app on an older server) gets a few rules from
//   the app (FALLBACK_CSS), so that its top bar still drags the window and its right end is not under the window's buttons.
const { menuKeys, acceleratorMatches, titleBarAsked, lookOf, OVERLAY_COLOR, SYMBOLS, TITLE_BAR_HEIGHT, titleBarOf } = require("./rules.cjs");

/**
 * For a workbench that draws no title bar (no `desktop-frame` class): its top bar and its sidebar's head drag the window, the top bar
 * leaves the window's buttons their room. Only in a workbench's document (one with #root) that does not draw it: the sheet is put in
 * at did-finish-load, and should another page be there by the time it lands (the offline page), it touches nothing of it.
 */
const FALLBACK_CSS = `
html:not(.desktop-frame) :is(.topbar, .sb-head) { -webkit-app-region: drag; }
html:not(.desktop-frame) .topbar :is(button, a, input, [role="button"], [tabindex]), html:not(.desktop-frame) .sb-head :is(button, a, input, [role="button"], [tabindex], .sb-tabs) { -webkit-app-region: no-drag; }
html:not(.desktop-frame) .topbar { padding-right: calc(12px + 100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)) !important; }
html:not(.desktop-frame) .app.sb-collapsed .topbar { padding-left: calc(12px + env(titlebar-area-x, 0px)) !important; }
html:not(.desktop-frame) body:has(> #root) > :not(#root) { -webkit-app-region: no-drag; }
`;

/**
 * `nativeTheme` Electron's (its themeSource is set to the workbench's look); `remember(look)`: keeps it for the next start (index.cjs:
 * desktop.json), called only when it changed.
 */
function createTitleBar({ Menu, nativeTheme = null, remember = () => {}, platform = process.platform, test = false, log = () => {} }) {
  const overlay = titleBarOf(platform) === "overlay";
  const applied = new WeakMap(); // window → { symbolColor, height } last set
  const menus = new WeakSet(); // the windows whose page takes a right click on what drags the window
  const set = (window, wanted, why, always = false) => {
    if (platform !== "win32" || !window || window.isDestroyed()) return;
    const before = applied.get(window) ?? {};
    const next = { ...before, ...wanted };
    if (!always && next.symbolColor === before.symbolColor && next.height === before.height) return;
    try {
      window.setTitleBarOverlay({ color: OVERLAY_COLOR, ...(next.symbolColor ? { symbolColor: next.symbolColor } : {}), ...(next.height ? { height: next.height } : {}) });
      applied.set(window, next);
      log(`window ${window.id}: title bar ${why}: symbols ${next.symbolColor ?? "(the system's)"}, ${next.height ?? TITLE_BAR_HEIGHT} px`);
    } catch (error) {
      log(`window ${window.id}: title bar not set: ${error.message}`);
    }
  };

  /**
   * The app's look (nativeTheme.themeSource) is `look` (rules.cjs LOOKS): where the page draws the title bar (Windows, macOS). Set at
   * the start from desktop.json (`why` "kept", nothing remembered) and as the workbench says its own; true when it changed.
   */
  const setLook = (look, why) => {
    if (!overlay || !nativeTheme || !lookOf(look) || nativeTheme.themeSource === look) return false;
    try {
      nativeTheme.themeSource = look;
    } catch (error) {
      log(`the app's look not set: ${error.message}`);
      return false;
    }
    log(`the app's look: ${look} (${why})`);
    if (why !== "kept") remember(look);
    return true;
  };

  /** The page asked (window.galleryDesktop.setTitleBar): `zoom` its zoom factor (its CSS pixels are that many of the window's). */
  const asked = (window, options, zoom = 1) => {
    const plain = titleBarAsked(options);
    if (!plain) return false;
    if (plain.theme) setLook(plain.theme, "the workbench's");
    if (plain.menu) menus.add(window);
    const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    set(window, { ...(plain.symbolColor ? { symbolColor: plain.symbolColor } : {}), ...(plain.height ? { height: Math.max(16, Math.min(320, Math.round(plain.height * factor))) } : {}) }, "as the page asked");
    return true;
  };

  /** The app's own page (the offline page): its look, `dark` or not. */
  const own = (window, dark) => set(window, { symbolColor: dark ? SYMBOLS.dark : SYMBOLS.light, height: TITLE_BAR_HEIGHT }, "for the app's own page", true);

  /** A page of the server's finished loading: when it draws no title bar of its own (an older workbench), the app's few rules (`stillThere`: that page is still the one shown). */
  const loaded = async (window, drawsIt, stillThere = () => true) => {
    if (!overlay || drawsIt || window.isDestroyed() || !stillThere()) return;
    try {
      await window.webContents.insertCSS(FALLBACK_CSS, { cssOrigin: "author" });
      log(`window ${window.id}: the page draws no title bar: the app's rules put in`);
    } catch (error) {
      log(`window ${window.id}: the app's title bar rules not put in: ${error.message}`);
    }
  };

  /** The menu's keys, Alt and the right click of the title bar on `window` (Windows only: macOS keeps its menu bar at the top of the screen, Linux its frame). */
  const follow = (window) => {
    if (platform !== "win32") return;
    const contents = window.webContents;
    let alone = false; // Alt is down, nothing else pressed since
    contents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown") {
        if (input.key === "Alt" && !input.control && !input.shift && !input.meta) {
          if (!input.isAutoRepeat) alone = true;
          return;
        }
        alone = false;
        const menu = Menu.getApplicationMenu();
        const hit = menuKeys(menu).find(({ accelerator }) => acceleratorMatches(accelerator, input, platform));
        if (!hit || hit.item.enabled === false) return;
        event.preventDefault();
        if (test) log(`test: key ${hit.accelerator}: ${hit.item.id || hit.item.role || hit.item.label}`);
        try {
          hit.item.click(undefined, window, contents);
        } catch (error) {
          log(`key ${hit.accelerator}: ${error.message}`);
        }
        return;
      }
      if (input.type === "keyUp" && input.key === "Alt" && alone) {
        alone = false;
        popMenu(window, "Alt");
      }
    });
    contents.on("before-mouse-event", (_event, mouse) => { if (mouse.type === "mouseDown") alone = false; });
    window.on("blur", () => { alone = false; });
    contents.on("did-navigate", () => { menus.delete(window); }); // another page: until it says so itself
    window.on("system-context-menu", (event) => { if (menus.has(window)) event.preventDefault(); });
  };

  /** The menu, popped up under the window's top left corner (where the menu bar was); never while testing (it would be on the screen). */
  const popMenu = (window, why) => {
    const menu = Menu.getApplicationMenu();
    if (!menu || window.isDestroyed()) return;
    if (test) {
      log(`test: the menu (${why}) not shown (testing)`);
      return;
    }
    menu.popup({ window, x: 8, y: TITLE_BAR_HEIGHT - 4 });
  };

  /**
   * While testing (GALLERY_DESKTOP_TEST_KEYS=<file>): each time the file is there, its keys ("Control+=", "Control+N", "Alt": one a
   * line) are pressed on the first window as the system's keyboard would (webContents.sendInputEvent, which goes by before-input-event
   * as a person's keys do; puppeteer's, by the debugging protocol, do not), and the file taken away. A hidden window has no focus to
   * type into, so this is the way the test reaches the menu's keys.
   */
  const pressKeys = (window, text) => {
    for (const line of String(text).split(/\r?\n/).map((each) => each.trim()).filter(Boolean)) {
      const parts = line.split(/\+(?!$)/);
      const keyCode = parts.pop();
      const modifiers = parts.map((part) => part.toLowerCase());
      const held = { control: "Control", alt: "Alt", shift: "Shift", meta: "Meta" };
      log(`test: keys ${line} pressed`);
      // as a keyboard does: the modifiers down first, each with those before it, the key, the modifiers up again
      const send = (type, code, mods) => window.webContents.sendInputEvent({ type, keyCode: code, modifiers: mods });
      modifiers.forEach((modifier, index) => send("keyDown", held[modifier] ?? modifier, modifiers.slice(0, index)));
      send("keyDown", keyCode, modifiers);
      send("keyUp", keyCode, modifiers);
      [...modifiers].reverse().forEach((modifier, index, all) => send("keyUp", held[modifier] ?? modifier, all.slice(index + 1)));
    }
  };

  return { overlay, follow, asked, setLook, own, loaded, popMenu, pressKeys };
}

module.exports = { createTitleBar, FALLBACK_CSS };
