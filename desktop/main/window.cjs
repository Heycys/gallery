"use strict";
// Gallery's windows: made alike (the safe web preferences, the preload, hidden while testing), where the last one was (window.json;
// the small window's, window-mini.json: windows.cjs), and the page shown when the server does not answer. docs/desktop.md "Windows".
const fs = require("node:fs");
const path = require("node:path");
const { BrowserWindow, nativeTheme, screen } = require("electron");
const { FIRST, frameOptions, placeWindow, titleBarOf } = require("./rules.cjs");
const { kindOf } = require("./windows.cjs");

const PRELOAD = path.join(__dirname, "..", "preload.cjs");

/**
 * The web preferences of every Gallery window, the first and those a page opens: no Node, isolated, sandboxed, no <webview>. `kind`:
 * "main", or "mini" for the small window (windows.cjs), which the preload gives the page as galleryDesktop.windowKind.
 */
function webPreferences({ version, test = false, platform = process.platform, kind = "main" }) {
  return {
    // A window kept hidden while testing would be throttled as a background tab; one a person sees never is.
    ...(test ? { backgroundThrottling: false } : {}),
    preload: PRELOAD,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webviewTag: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: false,
    // A page's own alert, confirm and prompt (a document's embedded file may run them, it has allow-modals): a person can stop a
    // page that keeps opening them (safeDialogs); while testing none opens at all (the app's own dialogs are close.cjs's and index.cjs's).
    safeDialogs: true,
    ...(test ? { disableDialogs: true } : {}),
    // The preload reads these (it can read nothing else): the app's version, whether the page draws the window's title bar, and the
    // window's kind (made here by the main process: the page cannot change it).
    additionalArguments: [`--gallery-desktop-version=${version}`, `--gallery-title-bar=${titleBarOf(platform)}`, `--gallery-window=${kindOf(kind)}`],
  };
}

/** The window's background before the workbench paints (the workbench's own --bacPri, light or dark as the system is). */
const background = () => (nativeTheme.shouldUseDarkColors ? "#191919" : "#ffffff");

/**
 * window.json: where the window was (its normal bounds, maximized, full screen), written as it moves and as it closes, read when
 * one opens. Its place is checked against the screens there are now (rules.cjs placeWindow). `first`: the size when nothing was
 * saved, centred on `home()`'s work area (by default the primary screen's): the small window's (window-mini.json) is 880 by 760 on
 * the screen the pointer is on (windows.cjs MINI_FIRST).
 */
function createWindowState(file, log, { first = FIRST, home = () => screen.getPrimaryDisplay().workArea } = {}) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  const write = (window, placed) => {
    if (window.isDestroyed()) return;
    // A window placed where a screen's pixels do not fall on whole points (this machine's screen is at 225%) comes out a pixel or
    // two off, every time: within two of where it was placed, it is still there (else it would creep a little at every start).
    let bounds = window.getNormalBounds();
    if (placed && ["x", "y", "width", "height"].every((key) => Math.abs(bounds[key] - placed[key]) <= 2)) bounds = { x: placed.x, y: placed.y, width: placed.width, height: placed.height };
    const saved = { bounds, maximized: window.isMaximized(), fullScreen: window.isFullScreen() };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
    } catch (error) {
      log(`window: ${path.basename(file)} not written: ${error.message}`);
    }
  };
  /**
   * Where a window opens now: the saved place when enough of it is on a screen, else centred on the primary one; `offset` for one
   * opened beside another; `fresh`, where a first one goes (window.json not read).
   */
  const place = (offset = 0, { fresh = false } = {}) => {
    const displays = screen.getAllDisplays().map((display) => display.workArea);
    const placed = placeWindow(fresh ? null : read(), displays, home(), first);
    return offset ? { ...placed, x: placed.x + offset, y: placed.y + offset, maximized: false, fullScreen: false } : placed;
  };
  /** Where a window kept in session.json opens now (`saved`: its place there, window.json's shape), checked against the screens as place() checks window.json. */
  const placeAt = (saved) => {
    const displays = screen.getAllDisplays().map((display) => display.workArea);
    return placeWindow(saved, displays, home(), first);
  };
  /** Keeps `window`'s place in window.json: as it moves, resizes, (un)maximizes, and as it closes; `placed` where it was opened. */
  const follow = (window, placed = null) => {
    let timer = null;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => write(window, placed), 500);
    };
    for (const event of ["resize", "move", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) window.on(event, soon);
    window.on("close", () => { clearTimeout(timer); write(window, placed); });
  };
  return { read, place, placeAt, follow };
}

/**
 * A Gallery window: `test` keeps it hidden and never focused (GALLERY_DESKTOP_SHOW=1 shows it, inactive); otherwise it shows once
 * painted. `placed`: from createWindowState's place. `kind`: "main" or "mini" (the small window: windows.cjs). `unseen`: never shown
 * by itself, nor maximized (which shows a window): the small window kept ready (spare.cjs), shown once a file takes it (index.cjs).
 */
function makeWindow({ placed, version, test, show, log, platform = process.platform, kind = "main", unseen = false }) {
  const window = new BrowserWindow({
    x: placed.x, y: placed.y, width: placed.width, height: placed.height,
    minWidth: 480, minHeight: 360,
    show: false,
    title: "Gallery",
    backgroundColor: background(),
    // No title bar of the system's on Windows and macOS: the workbench's top bar is it (rules.cjs frameOptions; docs/desktop.md "The title bar").
    ...frameOptions(platform, nativeTheme.shouldUseDarkColors),
    webPreferences: webPreferences({ version, test, platform, kind }),
  });
  try {
    settle(window, placed);
    if (placed.maximized && !unseen) window.maximize();
    if (placed.fullScreen && !unseen) window.setFullScreen(true);
  } catch (error) {
    // Bounds Electron cannot take (a window.json written by hand: 1e308 a side): the window goes, and the caller makes one where a
    // first one goes (index.cjs openWindowSafely); a hidden window left would keep the app from quitting with its last window.
    window.destroy();
    throw error;
  }
  if (!unseen) window.once("ready-to-show", () => {
    if (!test) window.show();
    else if (show) window.showInactive();
  });
  window.webContents.on("render-process-gone", (_event, details) => log(`window ${window.id}: page gone (${details.reason}, exit ${details.exitCode})`));
  window.webContents.on("unresponsive", () => log(`window ${window.id}: page unresponsive`));
  window.webContents.on("responsive", () => log(`window ${window.id}: page responsive again`));
  return window;
}

/**
 * Puts `window` exactly at `placed`'s bounds: a window made at a scale that is not a whole number (this machine's screen is at 225%)
 * comes out a few pixels larger than asked (1000 wide becomes 1004), and would grow every time it opens where it was; setBounds is exact.
 */
function settle(window, placed) {
  const want = { x: placed.x, y: placed.y, width: placed.width, height: placed.height };
  const got = window.getBounds();
  if (got.x !== want.x || got.y !== want.y || got.width !== want.width || got.height !== want.height) window.setBounds(want);
}

/**
 * Has a window nobody sees yet draw as one on the screen does; returns what ends it. Chromium gives a hidden window's page frames as long
 * as it draws nothing new; after a few pictures nobody was shown (viz's limit of undrawn frames), one frame a second, whatever
 * backgroundThrottling says, and a document's first picture waits for frames (measured: 1 of them in 0.5 s, 60 before). A picture of one
 * pixel asked for again and again counts as drawn: about 44 in 0.5 s. Only while a window waits to be shown (index.cjs takeSpare).
 */
function drawUnseen(window) {
  let on = true;
  const again = () => {
    if (!on || window.isDestroyed()) return;
    window.webContents.capturePage({ x: 0, y: 0, width: 1, height: 1 }).catch(() => {}).then(() => setTimeout(again, 16));
  };
  again();
  return () => { on = false; };
}

const escape = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/**
 * The page a window shows when the server does not answer (it was stopped, or it could not start): what happened, and a button that
 * starts it again (window.galleryDesktop.restartServer(), the preload's). A data: page of the app's own, nothing loaded from anywhere.
 */
function offlinePage({ words, reason, dark }) {
  const html = `<!DOCTYPE html><html lang="${words.lang}"><head><meta charset="utf-8"><title>Gallery</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
:root { color-scheme: ${dark ? "dark" : "light"}; --tx: ${dark ? "#f0efed" : "#2c2c2b"}; --tx2: ${dark ? "#ada9a3" : "#7d7a75"}; --bg: ${dark ? "#191919" : "#ffffff"};
  --btn: ${dark ? "rgba(67,155,255,.24)" : "rgba(35,131,226,.14)"}; --btnHover: ${dark ? "rgba(67,155,255,.34)" : "rgba(35,131,226,.22)"}; --btnTx: ${dark ? "#7ab8ff" : "#1a69bd"}; }
html, body { height: 100%; margin: 0; background: var(--bg); color: var(--tx); font: 14px/1.6 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
main { max-width: 440px; margin: 0 auto; padding-top: 22vh; }
h1 { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
p { margin: 0 0 6px; color: var(--tx2); }
.why { font-size: 12px; word-break: break-word; margin-top: 10px; }
button { margin-top: 18px; border: 0; border-radius: 6px; padding: 6px 14px; font: inherit; color: var(--btnTx); background: var(--btn); cursor: pointer; }
button:hover { background: var(--btnHover); }
button:disabled { opacity: .6; cursor: default; }
/* The window has no title bar of the system's (Windows, macOS): the page's top strip drags it, its buttons drawn over the strip. */
.drag { position: fixed; top: 0; left: 0; right: 0; height: env(titlebar-area-height, 44px); -webkit-app-region: drag; app-region: drag; }
</style></head><body><div class="drag"></div><main>
<h1>${escape(words.offlineTitle)}</h1>
<p>${escape(words.offlineBody)}</p>
<p class="why" id="why">${escape(reason)}</p>
<button id="restart" type="button">${escape(words.offlineRestart)}</button>
</main><script>
const button = document.getElementById("restart");
button.addEventListener("click", async () => {
  button.disabled = true;
  button.textContent = ${JSON.stringify(words.offlineStarting)};
  const answer = await window.galleryDesktop?.restartServer?.().catch((error) => ({ ok: false, message: String(error) }));
  if (!answer?.ok) {
    document.getElementById("why").textContent = answer?.message ?? "";
    button.disabled = false;
    button.textContent = ${JSON.stringify(words.offlineRestart)};
  }
});
</script></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

module.exports = { makeWindow, createWindowState, drawUnseen, webPreferences, offlinePage, settle, background, PRELOAD };
