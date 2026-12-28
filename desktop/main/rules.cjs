"use strict";
// The main process's decisions that need no Electron, so that tests/unit/desktop-paths.mjs can hold them: where a window may go, what
// leaves for the system's browser, which permission a page gets, where a window opens, which files a command line names, what
// `gallery open --json` said. docs/desktop.md "Security" and "Windows" say why each is so.
const fs = require("node:fs");
const path = require("node:path");

/** The origin of an address (`http://127.0.0.1:8080`), or null when it is none. */
function originOf(address) {
  try {
    const { origin } = new URL(address);
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

/**
 * An address as the log says it: its origin, or for one with none only its scheme (a mail address, a file's path or a data: page
 * is nobody's business in a log); about:blank as it is.
 */
function described(address) {
  const text = String(address ?? "");
  if (text === "about:blank") return text;
  const origin = originOf(text);
  if (origin) return origin;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text)?.[1];
  return scheme ? `${scheme.toLowerCase()}: (an address)` : "(no address)";
}

// The server's addresses of a document's own files: the media routes (/__gallery/edit/asset|file|embed/<doc>…: a picture, a file
// for saving, an embed block's HTML file under a CSP sandbox, so an opaque origin at the server's address), a page icon's picture,
// a folder's picture (/__gallery/folder/file|icon), a file of a preview's kind (a picture, a PDF, a sound, a video: 全部文件's
// /__gallery/folder/entry-file, a preview grant's /__gallery/preview/<id>/file; src/server/file-preview.mjs), with or without a
// folder's /~fp-<id> before them. None is a Gallery page.
const DOCUMENT_FILE = /\/__gallery\/+(?:edit\/+(?:asset|file|embed)\/|edit\/+icon\/*$|folder\/+(?:file\/|icon\/*$|entry-file\/*$)|preview\/+[^/]+\/+file\/*$)/i;
/** Whether `address` is one of a document's own files on the server (above): never shown at the top of a Gallery window. */
function documentFile(address) {
  try {
    return DOCUMENT_FILE.test(new URL(address).pathname);
  } catch {
    return false;
  }
}

const WEB = new Set(["http:", "https:"]);
/** The addresses the system's browser or mail program may be given: a web page's, a mail address. Anything else (file:, javascript:, a program's own scheme) never leaves the app. */
function externalAllowed(address) {
  try {
    const { protocol } = new URL(address);
    return WEB.has(protocol) || protocol === "mailto:";
  } catch {
    return false;
  }
}

/**
 * Where a window's page may go (will-navigate: a link, a form, `location`, a frame moving the top): "allow" on the server's own
 * origin, "external" for another web page (the system's browser opens it, the window stays) and for a document's own file on the
 * server (documentFile: the browser shows it in its own sandbox, never the top of a Gallery window), "deny" for the rest (file: a
 * file dropped on the window, javascript:, data:, a scheme of another program).
 */
function navigation(address, serverOrigin) {
  if (serverOrigin && originOf(address) === serverOrigin) return documentFile(address) ? "external" : "allow";
  return externalAllowed(address) ? "external" : "deny";
}

/**
 * window.open and a link with target="_blank" (setWindowOpenHandler): "window" (a new Gallery window, made as the first is) for the
 * server's own pages, "external" for a web page or a mail address elsewhere and for a document's own file on the server (an embed
 * block's 在新标签页打开: the system's browser shows it as a browser's tab would), "deny" for the rest (about:blank among them).
 */
function windowOpen(address, serverOrigin) {
  if (serverOrigin && originOf(address) === serverOrigin) return documentFile(address) ? "external" : "window";
  return externalAllowed(address) ? "external" : "deny";
}

/**
 * How long after a click or a key of the person's a page may open a window or give an address to the system's browser (Electron has
 * no popup blocker: without this a document's embedded file opens any number of them as it loads), as long as Chrome's transient
 * activation lasts; one opening for each press (as src/editor/page/web-page.mjs pressedHere spends one), and at most BURST.count in
 * any BURST.ms of one window.
 */
const ACTIVATION_MS = 5000;
const BURST = { count: 4, ms: 10_000 };
/** The keys that count as a press: Enter and Space (a link or a button), and any key with Ctrl, Alt or ⌘; never a held key repeating, never typing. */
function activatingKey(input) {
  if (!input || input.type !== "keyDown" || input.isAutoRepeat) return false;
  return input.key === "Enter" || input.key === " " || Boolean(input.control || input.meta || input.alt);
}
/**
 * One window's presses (createActivation().pressed() at each) and what a page asks to open: take() answers { ok: true } and spends
 * the press, or { ok: false, why }.
 */
function createActivation({ clock = Date.now, within = ACTIVATION_MS, burst = BURST } = {}) {
  let pressedAt = -Infinity;
  let spent = true;
  const opened = [];
  return {
    pressed() {
      pressedAt = clock();
      spent = false;
    },
    take() {
      const now = clock();
      if (spent || now - pressedAt > within) return { ok: false, why: "no click or key of the person's just before" };
      while (opened.length && now - opened[0] >= burst.ms) opened.shift();
      if (opened.length >= burst.count) return { ok: false, why: `more than ${burst.count} in ${burst.ms / 1000} s` };
      spent = true;
      opened.push(now);
      return { ok: true };
    },
  };
}

/**
 * Whether an IPC message comes from a page the app answers (index.cjs askedBy): `frame` the sender's frame ({ url, origin, parent }:
 * Electron's WebFrameMain), its top frame, whose real origin (WebFrameMain.origin, never its address's: a document's own HTML file is
 * sent with a CSP sandbox at an address on the server's origin, and its origin is "null") is the server's; with `offline` (a Set of
 * the addresses of the app's own offline pages that window was given), also one of those, a data: page.
 */
function trustedSender(frame, serverOrigin, { offline = null } = {}) {
  if (!frame || frame.parent) return false;
  if (serverOrigin && frame.origin === serverOrigin && originOf(frame.url) === serverOrigin) return true;
  return Boolean(offline?.has?.(frame.url)) && frame.origin === "null" && String(frame.url).startsWith("data:text/html");
}

/** The permissions the workbench uses: copying (and reading what the reader pastes, as Chrome lets a page do) and full screen (演示视图). */
const GRANTED = new Set(["clipboard-sanitized-write", "clipboard-read", "fullscreen"]);
/** Whether a page of `origin` gets `permission`: only the server's own pages, and only those three. A document's frame (another origin), never. */
function permitted(permission, origin, serverOrigin) {
  return Boolean(serverOrigin) && origin === serverOrigin && GRANTED.has(permission);
}

/**
 * Whether a permission request is granted (setPermissionRequestHandler, whose details give only the frame's address): `top` the
 * window's top frame's real origin, `frames` its frames ({ url, origin }: webContents.mainFrame.framesInSubtree). Only when the top
 * page is the server's own (its real origin, not an opaque page at the server's address) and the frame asking is the top one or a
 * frame whose every match by address has the server's real origin (a document's embedded file never does).
 */
function requestGranted({ permission, requestingUrl, isMainFrame, top, frames = [] }, serverOrigin) {
  if (!permitted(permission, originOf(requestingUrl), serverOrigin) || top !== serverOrigin) return false;
  if (isMainFrame) return true;
  const bare = (address) => String(address ?? "").split("#")[0];
  const at = frames.filter((frame) => bare(frame.url) === bare(requestingUrl));
  return at.length > 0 && at.every((frame) => frame.origin === serverOrigin);
}

/** A window's size the first time: 1280 by 860, centred. */
const FIRST = { width: 1280, height: 860 };
/** How much of a window must be on a screen for it to open where it was (as SiYuan): otherwise it opens centred on the primary one. */
const SHOWN = 160;
/**
 * Its title bar, too: the top TITLE pixels of the window, at least SHOWN wide and TITLE_SHOWN high of them on one screen (a few
 * pixels above the screen's top are allowed: a window dragged up to it reports its invisible border there), so that it can be
 * dragged back. The largest a saved size is taken (window.json written by hand, or wrong): MOST a side, and no larger than all the
 * screens together.
 */
const TITLE = 32;
const TITLE_SHOWN = 24;
const MOST = 16384;
const overlap = (a, b) => ({
  width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
});
const whole = (value) => Number.isFinite(value) ? Math.round(value) : null;
/**
 * Where a window opens: `saved` (window.json: { bounds: { x, y, width, height }, maximized, fullScreen }), `displays` the screens'
 * work areas, `primary` the primary screen's. The saved bounds when at least 160 by 160 pixels of them are on some screen and its
 * title bar is on one (above); else the saved size (or 1280 by 860), no larger than the primary screen's work area, centred on it.
 * A saved size under 400 by 300 or over 16384 a side is no size (1280 by 860 then); one larger than all the screens together is
 * made that large. `maximized` and `fullScreen` as saved. `first`: the size when there is none (the small window's is 880 by 760,
 * and its `primary` the screen the pointer is on: windows.cjs MINI_FIRST).
 */
function placeWindow(saved, displays, primary, first = FIRST) {
  const bounds = saved?.bounds;
  const size = { width: whole(bounds?.width), height: whole(bounds?.height) };
  const usable = size.width >= 400 && size.height >= 300 && size.width <= MOST && size.height <= MOST;
  const areas = displays.length ? displays : [primary];
  const all = { x: Math.min(...areas.map((area) => area.x)), y: Math.min(...areas.map((area) => area.y)) };
  all.width = Math.max(...areas.map((area) => area.x + area.width)) - all.x;
  all.height = Math.max(...areas.map((area) => area.y + area.height)) - all.y;
  const sized = usable ? { width: Math.min(size.width, all.width), height: Math.min(size.height, all.height) } : { width: first.width, height: first.height };
  const states = { maximized: saved?.maximized === true, fullScreen: saved?.fullScreen === true };
  if (bounds && usable && [bounds.x, bounds.y].every((value) => Number.isFinite(value) && Math.abs(value) <= MOST * 8)) {
    const box = { x: whole(bounds.x), y: whole(bounds.y), ...sized };
    const title = { x: box.x, y: box.y, width: box.width, height: TITLE };
    const seen = areas.some((area) => { const part = overlap(box, area); return part.width >= SHOWN && part.height >= SHOWN; });
    const titled = areas.some((area) => { const part = overlap(title, area); return part.width >= SHOWN && part.height >= TITLE_SHOWN; });
    if (seen && titled) return { ...box, ...states };
  }
  const width = Math.min(sized.width, primary.width);
  const height = Math.min(sized.height, primary.height);
  return { x: primary.x + Math.round((primary.width - width) / 2), y: primary.y + Math.round((primary.height - height) / 2), width, height, ...states };
}

/** The longest address a page may give the app to show in a window (desktop:open-window, desktop:to-main). */
const MOST_ADDRESS = 8192;
/**
 * Whether `address`, given by a page (window.galleryDesktop.openWindow, toMainWindow: 0.5.2's windows), is the workbench's own on the
 * server (`serverOrigin`): an http(s) address of the server's origin, its path `/` (never a document's own file, an API route or
 * another page of the server's), at most MOST_ADDRESS characters, no control characters, no user or password; its ?… and #… are the
 * workbench's to read (?handoff=…, the document's #…). Returns { ok: true, address } (as the URL parser writes it) or { ok: false, why }.
 */
function workbenchAddress(address, serverOrigin) {
  if (typeof address !== "string" || !address) return { ok: false, why: "no address" };
  if (address.length > MOST_ADDRESS) return { ok: false, why: `longer than ${MOST_ADDRESS} characters` };
  if (/[\u0000-\u001f\u007f]/.test(address)) return { ok: false, why: "control characters" };
  let url;
  try {
    url = new URL(address);
  } catch {
    return { ok: false, why: "not an address" };
  }
  if (!serverOrigin || !WEB.has(url.protocol) || url.origin !== serverOrigin) return { ok: false, why: "not the server's" };
  if (url.username || url.password) return { ok: false, why: "a user or password in it" };
  if (url.pathname !== "/") return { ok: false, why: "not the workbench's path" };
  return { ok: true, address: url.href };
}

/**
 * The files a command line names (a second start's, or the first's own): its words after the program (and the app's folder when
 * Electron runs a checkout, `defaultApp`), Chromium's and Electron's switches left out, each taken from `cwd`, the ones that are files.
 * A network or device path (\\server\share, \\.\, \\?\, NUL, COM1: `platform` win32) is never looked at on the disk (Windows would
 * reach the server, or the device): it is kept as written, for opening to refuse and say (open.cjs).
 * After `--` (the end of the switches, as Chromium reads a command line: what the installer registers, `"Gallery.exe" -- "%1"`) every
 * word is a file's, one that starts with "-" too; `--` itself is none.
 */
function filesIn(argv, { cwd = process.cwd(), defaultApp = false, platform = process.platform } = {}) {
  const given = argv.slice(defaultApp ? 2 : 1);
  const end = given.indexOf("--");
  const words = [...(end < 0 ? given : given.slice(0, end)).filter((word) => typeof word === "string" && word && !word.startsWith("-")), ...(end < 0 ? [] : given.slice(end + 1).filter((word) => typeof word === "string" && word))];
  const files = [];
  for (const word of words) {
    if (platform === "win32" && (/^(?:[\\/]{2}|\\\?\?\\)/.test(word) || /(?:^|[\\/])(?:con|prn|aux|nul|com\d|lpt\d)(?:\.[^\\/]*)?$/i.test(word))) {
      if (!files.includes(word)) files.push(word);
      continue;
    }
    const file = path.resolve(cwd, word);
    try {
      if (fs.statSync(file).isFile() && !files.includes(file)) files.push(file);
    } catch {}
  }
  return files;
}

/**
 * What `gallery open … --json` printed (src/cli/open.mjs, docs/internals.md "The desktop app: what Gallery knows of it"): its one
 * line of JSON, the last line that reads as an object, or null when there is none (a command that printed something else).
 */
function openAnswer(stdout) {
  const lines = String(stdout ?? "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith("{"));
  for (const line of lines.reverse()) {
    try {
      const answer = JSON.parse(line);
      if (answer && typeof answer === "object" && typeof answer.ok === "boolean") return answer;
    } catch {}
  }
  return null;
}

/**
 * Whether the page's window.galleryDesktop.openExternal(url) may give `url` to the system's browser: Gallery's own pages on GitHub
 * (https://github.com/Heycys/gallery/…: the releases, an installer to download, the manual, the issues) and, while testing, the
 * update feed's own origin (GALLERY_UPDATE_FEED). A link a person clicks in a document is not this: will-navigate and
 * setWindowOpenHandler give those (http:, https:, mailto:) to the system's browser.
 */
function pageMayOpen(address, env = process.env) {
  let url;
  try {
    url = new URL(String(address));
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:" && url.host === "github.com" && /^\/heycys\/gallery(\/|$)/i.test(url.pathname)) return true; // the project's address: github.com/heycys/gallery
  try {
    return Boolean(env.GALLERY_UPDATE_FEED) && url.origin === new URL(env.GALLERY_UPDATE_FEED).origin;
  } catch {
    return false;
  }
}

// ---- the window's title bar (docs/desktop.md "The title bar") ----------------------------------------------------------------
// On Windows and macOS a Gallery window has no title bar of the system's: the workbench's top bar is the title bar (its empty parts
// drag the window), and the window's own buttons are drawn over its right end (Windows: Electron's Window Controls Overlay, which
// gives the page `env(titlebar-area-*)` and `navigator.windowControlsOverlay`) or its left end (macOS: the traffic lights, moved to
// the top bar's middle). Linux keeps the system's frame and its menu bar (Alt).

/** The top bar's height, in CSS pixels at 100 % (the workbench's --topbar-h): the window's buttons are as tall. */
const TITLE_BAR_HEIGHT = 44;
/**
 * What the window's buttons are drawn on: nothing (the page's own top bar shows through them). Electron reads it as CSS does
 * (`content::ParseCssColorString`: #RRGGBBAA, not the #AARRGGBB of its other colors). Their grey under the pointer is not this
 * color's: Electron 45 (win_caption_button.cc) takes it from the window's color provider, white over a dark frame and black over a
 * light one, so it follows the app's light or dark look (nativeTheme.themeSource, which the workbench's look sets: LOOKS below).
 */
const OVERLAY_COLOR = "#00000000";
/** The buttons' symbols before the page says its own: the workbench's --icoPri, light and dark. */
const SYMBOLS = { light: "#5c5a55", dark: "#a9a69e" };
/** The window's title bar on `platform`: "overlay" (the page draws it, the system's buttons over it) or "native". */
const titleBarOf = (platform = process.platform) => (platform === "win32" || platform === "darwin" ? "overlay" : "native");
/** The options of new BrowserWindow that give a window that title bar (`dark`: the app's look, the workbench's last one: LOOKS). */
function frameOptions(platform = process.platform, dark = false) {
  if (platform === "win32") return { titleBarStyle: "hidden", titleBarOverlay: { color: OVERLAY_COLOR, symbolColor: dark ? SYMBOLS.dark : SYMBOLS.light, height: TITLE_BAR_HEIGHT } };
  // The traffic lights' top left (they are 14 high): centred on the top bar's middle (22), 16 in from the left. Not tried on a Mac.
  if (platform === "darwin") return { titleBarStyle: "hidden", titleBarOverlay: true, trafficLightPosition: { x: 16, y: 15 } };
  return { autoHideMenuBar: true };
}
/**
 * The workbench's look, which the app takes for its own (nativeTheme.themeSource: the window's frame and border, the buttons' grey
 * under the pointer, the menu Alt pops up, the right-click menus, the offline page, the window's color before a page paints): the
 * light or dark one picked with the workbench's theme button, or "system" while none is picked and the workbench follows the system.
 */
const LOOKS = ["light", "dark", "system"];
/** A look kept in desktop.json (`look`), or null when it is none of LOOKS. */
const lookOf = (value) => (LOOKS.includes(value) ? value : null);
/**
 * What a page asks of its window's buttons (window.galleryDesktop.setTitleBar), as plain values the main process takes: `symbolColor`
 * a hex color (#rgb, #rrggbb), `height` the top bar's height in CSS pixels (16 to 160), `theme` one of LOOKS, `menu` true when the page
 * has a menu of its own for a right click on what drags the window; anything else left out.
 * Null when nothing is.
 */
function titleBarAsked(asked) {
  if (!asked || typeof asked !== "object") return null;
  const plain = {};
  if (typeof asked.symbolColor === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(asked.symbolColor)) plain.symbolColor = asked.symbolColor.toLowerCase();
  if (typeof asked.height === "number" && Number.isFinite(asked.height) && asked.height >= 16 && asked.height <= 160) plain.height = Math.round(asked.height);
  if (lookOf(asked.theme)) plain.theme = asked.theme;
  if (asked.menu === true) plain.menu = true;
  return Object.keys(plain).length ? plain : null;
}

/**
 * The keys of the menu's items on Windows, where a window with no title bar of the system's has no menu bar: the app takes them
 * itself, before the page (index.cjs, before-input-event), so that they work whatever Electron does with a menu that has no bar.
 * A role's own key is Electron's (lib/browser/api/menu-item-roles.ts) when the item names none.
 */
const ROLE_KEYS = {
  close: "CommandOrControl+W", minimize: "CommandOrControl+M", reload: "CmdOrCtrl+R", forceReload: "Shift+CmdOrCtrl+R",
  resetZoom: "CommandOrControl+0", zoomIn: "CommandOrControl+Plus", zoomOut: "CommandOrControl+-", togglefullscreen: "F11",
  toggleDevTools: "Ctrl+Shift+I",
};
/** Every item of `menu` (Electron's Menu, or { items } alike) whose key the app takes: [{ item, accelerator }]. Items whose key is the page's (registerAccelerator false) are not. */
function menuKeys(menu) {
  const found = [];
  const walk = (items) => {
    for (const item of items ?? []) {
      if (item.submenu) walk(item.submenu.items);
      if (item.type === "separator" || item.type === "submenu" || item.registerAccelerator === false) continue;
      const accelerator = item.accelerator || ROLE_KEYS[item.role] || null;
      if (accelerator) found.push({ item, accelerator });
    }
  };
  walk(menu?.items);
  return found;
}
const KEY_NAMES = { plus: "+", minus: "-", space: " ", esc: "Escape", escape: "Escape", enter: "Enter", return: "Enter", tab: "Tab", backspace: "Backspace", delete: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", pageup: "PageUp", pagedown: "PageDown" };
/**
 * Whether a key pressed (`input`: before-input-event's { type, key, control, shift, alt, meta }) is `accelerator` ("CmdOrCtrl+N",
 * "CommandOrControl+Plus", "F11", "Ctrl+Shift+I") on `platform`. A key that is a symbol ("+", "=", "-", "0") is matched as typed,
 * so Shift is not asked of it (Ctrl+Plus is Ctrl+Shift+= on most keyboards, and Ctrl and the keypad's +).
 */
function acceleratorMatches(accelerator, input, platform = process.platform) {
  if (!input || input.type !== "keyDown" || typeof accelerator !== "string") return false;
  const mac = platform === "darwin";
  const want = { control: false, shift: false, alt: false, meta: false };
  let key = null;
  for (const part of accelerator.split(/\+(?!$)/)) {
    const name = part.toLowerCase();
    if (name === "cmdorctrl" || name === "commandorcontrol") want[mac ? "meta" : "control"] = true;
    else if (name === "ctrl" || name === "control") want.control = true;
    else if (name === "cmd" || name === "command" || name === "super" || name === "meta") want.meta = true;
    else if (name === "alt" || name === "option") want.alt = true;
    else if (name === "shift") want.shift = true;
    else key = KEY_NAMES[name] ?? part;
  }
  if (!key) return false;
  const pressed = String(input.key ?? "");
  // A backslash is a symbol that Shift tells apart: Ctrl+\ (the workbench's sidebar) is not Ctrl+Shift+\ (split right), and with Shift held a US keyboard says "|", its code says Backslash.
  const symbol = key.length === 1 && !/[a-z0-9]/i.test(key) && key !== "\\";
  const sameKey = key.length === 1 ? pressed.toLowerCase() === key.toLowerCase() || (key === "\\" && input.code === "Backslash") || (/^[a-z]$/i.test(key) && input.code === `Key${key.toUpperCase()}`) || (/^[0-9]$/.test(key) && input.code === `Digit${key}`) : pressed.toLowerCase() === key.toLowerCase();
  if (!sameKey) return false;
  return Boolean(input.control) === want.control && Boolean(input.alt) === want.alt && Boolean(input.meta) === want.meta && (symbol || Boolean(input.shift) === want.shift);
}

module.exports = {
  originOf, described, documentFile, externalAllowed, pageMayOpen, navigation, windowOpen, ACTIVATION_MS, BURST, activatingKey, createActivation,
  trustedSender, permitted, requestGranted, GRANTED, placeWindow, FIRST, SHOWN, TITLE, MOST, filesIn, openAnswer, workbenchAddress, MOST_ADDRESS,
  TITLE_BAR_HEIGHT, OVERLAY_COLOR, SYMBOLS, titleBarOf, frameOptions, LOOKS, lookOf, titleBarAsked, ROLE_KEYS, menuKeys, acceleratorMatches,
};
