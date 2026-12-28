"use strict";
// Gallery desktop, the main process (docs/desktop.md). In the order it runs:
//   1. every error it does not catch is a line of <data folder>/logs/desktop.log, never a dialog;
//   2. Chromium's own files (userData) go to <data folder>/desktop, before anything else of Electron's is made; no page looks a name
//      up for a dns-prefetch hint (pdf.cjs NAME_LOOKUPS_OFF);
//   3. one app per data folder: a second start hands its command line to the first and ends;
//   4. verify the running server or ask `gallery open --json` with the Node and the package the app carries before Electron is
//      ready, at the same time as Chromium starts: once Electron runs, a server started from this process would keep it from ever
//      quitting (server.cjs says why);
//   5. once ready: the rules of what a page may do (security.cjs), the menu, the first window, on the address the command gave.
// The server outlives the app (an Agent may be using it), as the npm package's does; 文件 › 退出并停止后台服务 stops both.
//
// While testing (GALLERY_DESKTOP_TEST=1, or the smoke's GALLERY_DESKTOP_QUIT_AFTER_LOAD=1) no window is shown or focused
// (GALLERY_DESKTOP_SHOW=1 shows them, inactive), no dialog opens, nothing goes to the system's browser, a download is cancelled;
// GALLERY_DESKTOP_TEST_QUIT=<file> quits once that file is there (closes every Gallery window, as their close buttons do, when it
// says "close"); GALLERY_DESKTOP_TEST_MENU=<file> presses the menu item whose id that file says, once it is there and only when the
// item is on (then takes the file away; the log says `test: menu <id>: …`), and GALLERY_DESKTOP_TEST_OPEN=<file> gives 文件 ›
// 打开文件… the paths in that file (one a line) in place of the open dialog's (D5). GALLERY_DESKTOP_TEST_FREE_MB=<n> stands for the
// machine's free memory (spare.cjs), and GALLERY_DESKTOP_TEST_DRAWN=1 has the hidden windows draw as shown ones do, for what is timed.
const started = Date.now();
const fs = require("node:fs");
const path = require("node:path");
const { appFiles, carried, dataDirectory, skillCommand } = require("./paths.cjs");
const { createLog } = require("./log.cjs");

const data = dataDirectory();
const files = appFiles(data);
const log = createLog(files.log, { started });

// ---- 1. errors: a line in the log, never a dialog --------------------------------------------------------------------------------
let shown = false; // a window was shown (or would have been, testing): an error before it ends the app, after it the app runs on
process.on("uncaughtException", (error) => {
  log("uncaughtException", error);
  if (!shown) {
    try { require("electron").app.exit(1); } catch { process.exit(1); }
  }
});
process.on("unhandledRejection", (error) => {
  // As an uncaught error: before the first window was painted nothing on the screen would say anything (an error in the async
  // start, a window that could not be made), so the app ends rather than run on unseen, holding the data folder's lock.
  log("unhandledRejection", error);
  if (!shown) {
    try { require("electron").app.exit(1); } catch { process.exit(1); }
  }
});
const electron = require("electron");
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, screen, session, shell } = electron;
dialog.showErrorBox = (title, content) => log(`showErrorBox: ${title}: ${content}`);

const env = process.env;
const test = env.GALLERY_DESKTOP_TEST === "1" || env.GALLERY_DESKTOP_QUIT_AFTER_LOAD === "1";
const showTesting = env.GALLERY_DESKTOP_SHOW === "1";
// The installed app takes no remote debugging from its command line: the fuses turn off Node's --inspect, not Chromium's
// --remote-debugging-port and --remote-debugging-pipe, with which any program of the person's starting the app first could run
// anything in the workbench's origin. The tests of the installed app keep them (they connect through the port);
// GALLERY_DESKTOP_TEST_DEBUG_OFF=1 has a test see them go.
if (app.isPackaged && (!test || env.GALLERY_DESKTOP_TEST_DEBUG_OFF === "1")) {
  const given = ["remote-debugging-port", "remote-debugging-pipe"].filter((name) => app.commandLine.hasSwitch(name));
  for (const name of ["remote-debugging-port", "remote-debugging-pipe"]) app.commandLine.removeSwitch(name);
  if (given.length) log(`start: --${given.join(" and --")} taken away (the installed app takes no remote debugging)`);
}
if (test) {
  // No dialog of any kind while testing: each answers as if dismissed, and says so in the log.
  const dismissed = (name, answer) => (...args) => {
    log(`dialog ${name} not shown (testing): ${JSON.stringify(args.at(-1)?.message ?? args.at(-1)?.title ?? "").slice(0, 120)}`);
    return answer();
  };
  dialog.showMessageBox = dismissed("showMessageBox", () => Promise.resolve({ response: 0, checkboxChecked: false }));
  dialog.showMessageBoxSync = dismissed("showMessageBoxSync", () => 0);
  dialog.showOpenDialog = dismissed("showOpenDialog", () => Promise.resolve({ canceled: true, filePaths: [] }));
  dialog.showOpenDialogSync = dismissed("showOpenDialogSync", () => undefined);
  dialog.showSaveDialog = dismissed("showSaveDialog", () => Promise.resolve({ canceled: true }));
  dialog.showSaveDialogSync = dismissed("showSaveDialogSync", () => undefined);
}

// ---- 2. userData -----------------------------------------------------------------------------------------------------------------
// Chromium's files beside Gallery's, never %APPDATA%\Gallery: on macOS that default would be the data folder itself.
app.setPath("userData", files.userData);
if (process.platform === "win32") app.setAppUserModelId("com.heycys.gallery");
app.enableSandbox();
// No page of the app looks a name up for a dns-prefetch hint (pdf.cjs NAME_LOOKUPS_OFF: a printed page's would reach the DNS server
// past every rule of its window): before any renderer starts.
app.commandLine.appendSwitch(...require("./pdf.cjs").NAME_LOOKUPS_OFF);
const version = app.getVersion();
log(`start: Gallery desktop ${version} (electron ${process.versions.electron}, packaged ${app.isPackaged}, pid ${process.pid}${test ? ", testing" : ""}) data ${data}`);

// ---- 3. one app per data folder --------------------------------------------------------------------------------------------------
const pendingFiles = [];
const gotLock = app.requestSingleInstanceLock({ argv: process.argv, cwd: process.cwd() });
if (!gotLock) {
  log("second start: handed to the app that runs, ended");
  app.quit();
} else {
  main();
}

function main() {
  const { described, filesIn, originOf, externalAllowed, frameOptions, pageMayOpen, trustedSender, workbenchAddress } = require("./rules.cjs");
  const { createServer } = require("./server.cjs");
  const { isPrintWindow } = require("./pdf.cjs");
  const { MINI_FIRST, MOST_WINDOWS, OPENED_FILES, OPEN_EVERY, createLimiter, createRecent, kindOf, openedFilesOf, openingAddress, placeAtPoint, pointOf, routeOf, startsSmall, waits, waitsAs } = require("./windows.cjs");
  // The app's Gallery windows: never a hidden window printing a PDF (pdf.cjs), nor a window made ready (spare.cjs: the small window kept
  // ready, `spare`, and the main window for a tab on its way out, `tabSpare`: no window of the person's until a file or the tab takes
  // it), so that nothing here counts, lists, asks or keeps either.
  let spare = null;
  let tabSpare = null;
  const isSpare = (window) => spare?.is(window) === true || tabSpare?.is(window) === true;
  /** Both told what became of `window` (each heeds its own only). */
  const tellSpares = (tell) => { for (const each of [spare, tabSpare]) if (each) tell(each); };
  const galleryWindows = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed() && !isPrintWindow(window) && !isSpare(window));
  const frontWindow = () => {
    const focused = BrowserWindow.getFocusedWindow();
    return focused && !isPrintWindow(focused) && !isSpare(focused) ? focused : galleryWindows().at(-1) ?? null;
  };
  // The windows' kinds (windows.cjs; docs/desktop.md "The small window"): "main", or "mini" for the small window where the system's
  // files go when 设置 says so. A window a page opens (window.open) is a main one. The order they were last used in, the most recent
  // first (focused, or made: a hidden test window is never focused, and the last made is in front, as Electron's own list has it).
  const kinds = new Map(); // window id → "main" | "mini"
  const recent = createRecent();
  const kindOfWindow = (window) => kindOf(kinds.get(window.id));
  const windowsOf = (kind) => {
    const open = galleryWindows();
    const ordered = [...recent.order().map((id) => open.find((window) => window.id === id)).filter(Boolean), ...open.filter((window) => !recent.order().includes(window.id))];
    return ordered.filter((window) => kindOfWindow(window) === kind);
  };
  const frontMain = () => windowsOf("main")[0] ?? null;
  // How often a page asks for a window (desktop:open-window, desktop:to-main): once every OPEN_EVERY ms a page (windows.cjs)
  const opening = createLimiter({ every: OPEN_EVERY });
  const { createClosing } = require("./close.cjs");
  const own = carried({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, desktopDirectory: path.join(__dirname, "..") });
  let ready = false;
  // While testing, the server never registers itself to start at login: a desktop server would otherwise point the person's real
  // login item (HKCU\...\Run\HeycysGallery, ~/Library/LaunchAgents) at the test's temporary data folder.
  const serverEnv = test ? { ...env, GALLERY_NO_AUTOSTART: "1" } : env;
  const server = createServer({ node: own.node, cli: own.cli, env: serverEnv, data, launcherFile: files.launcher, log, ready: () => ready });

  // macOS runs an app opened from a disk image or the Downloads folder from a random place: asked once to move it to Applications,
  // and the server waits for the answer (it would run from that place otherwise).
  const state = readJson(files.state) ?? {};
  const askMove = process.platform === "darwin" && app.isPackaged && !test && !state.moveDeclined && !app.isInApplicationsFolder();

  // ---- 4. the server, before ready -------------------------------------------------------------------------------------------
  const missing = [own.node, own.cli].filter((file) => !fs.existsSync(file));
  let first = null;
  if (missing.length) {
    log(`server: not there: ${missing.join(", ")}${app.isPackaged ? "" : " (run `node desktop/scripts/stage.mjs` after `npm run release:build`)"}`);
    first = Promise.resolve({ ok: false, reason: "missing", message: `${missing.join(", ")} is missing.` });
  } else if (!askMove) {
    log("server: checking the service before Electron is ready");
    first = app.isPackaged ? server.initial(version) : server.ensure();
  }

  for (const file of filesIn(process.argv, { defaultApp: Boolean(process.defaultApp) })) pendingFiles.push(file);
  app.on("open-file", (event, file) => {
    event.preventDefault();
    handFiles([file], "Finder");
  });

  // ---- 5. once ready ---------------------------------------------------------------------------------------------------------
  const { secure } = require("./security.cjs");
  const { buildMenu, PAGE_COMMANDS } = require("./menu.cjs");
  const { background, createWindowState, drawUnseen, makeWindow, offlinePage, settle, webPreferences } = require("./window.cjs");
  const { wordsFor } = require("./words.cjs");
  // The window's title bar (titlebar.cjs; docs/desktop.md "The title bar"): the menu's keys and Alt on Windows, the buttons' colors,
  // the app's look the workbench's (kept in desktop.json for the next start).
  const titleBar = require("./titlebar.cjs").createTitleBar({ Menu, nativeTheme, test, log, remember: (look) => writeJson(files.state, { ...(readJson(files.state) ?? {}), look }) });
  let words = null;
  let windowState = null;
  let miniState = null; // the small window's place (window-mini.json): its own, never window.json
  // Where the files the system hands over open (设置's 「从资源管理器打开的文件」, desktop.json `openedFiles`: windows.cjs OPENED_FILES)
  let openedFiles = openedFilesOf(state.openedFiles);
  let smallStart = null; // the id of the small window this start opened alone (startsSmall), until it is given a file
  let address = null; // the workbench's, from the last answer
  const targets = new Map(); // window id → the address it was to show when it got the offline page
  const listening = new Map(); // web contents id → the menu commands its page listens for
  const offlineShown = new Map(); // web contents id → the addresses of the offline pages it was given (the only data: pages trusted)
  let stopOnQuit = false;
  let stopping = false;
  // The windows' tabs kept across a restart (session.cjs, TB8; docs/desktop.md "Tabs kept across a restart").
  const { createSession, hashOf, MOST_BYTES: MOST_TABS_BYTES } = require("./session.cjs");
  const { closedMains, forgetOnClose, isHeld, windowsHolding } = require("./session.cjs");
  const kept = createSession({ file: files.session, log });
  const startHashes = new Map(); // window id → the #… it opens on (a window of the last start's: arrive)
  const handTabs = new Set(); // window ids whose next page gets the tabs kept for them (the app loaded it: a restart, the server back)
  const addressTakers = new Set(); // web contents ids whose page opens a file's address as a tab (onOpenAddress)
  const waiting = new Map(); // window id → { urls, tab, timer }: files' addresses (and a tab's) for a page on its way, until it opens them as tabs
  let quitting = false; // a quit under way: a window that closes keeps its place in the session
  let installer;
  const requestedVersion = argv => argv.find(arg => typeof arg === "string" && /^--gallery-update=\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(arg))?.split("=")[1];
  let requested = requestedVersion(process.argv);
  let updateRequested = Boolean(requested);
  function offerUpdate(window) {
    if (!window || !updateRequested || !listening.get(window.webContents.id)?.has("check-updates")) return;
    updateRequested = false;
    if (requested) {
      void installer.request("download", requested);
      requested = null;
    }
    window.webContents.send("desktop:command", "check-updates");
  }

  const serverOrigin = () => originOf(address ?? "");
  // Closing a window, quitting, the session ending (close.cjs, D3): the page hands in what waits first.
  const closing = createClosing({
    app, BrowserWindow, ipcMain, dialog, trusted: (event) => askedBy(event), words: () => words, log, test, env,
    flushStorage: () => session.defaultSession.flushStorageData(),
    onQuitCancelled: () => { stopOnQuit = false; quitting = false; installer?.cancel(); spare?.soon(); },
    // A hidden window printing a PDF is never asked, nor waited for (pdf.cjs; endPrinting below).
    windows: galleryWindows,
  });
  const external = (url) => {
    if (!externalAllowed(url)) return false;
    if (test) {
      log(`external: ${described(url)} (testing: not opened)`);
      return true;
    }
    shell.openExternal(url).catch((error) => log(`external: ${error.message}`));
    return true;
  };

  // The files a command line or Finder named, opened once Electron is ready and the server has answered (open.cjs).
  let opener = null;
  let answered = false; // the server's first answer came (the files named before it wait for it)
  function openFiles(how = "command line") {
    if (!pendingFiles.length || !opener || !answered) return;
    log(`open: ${pendingFiles.length} file(s) to open (${how}): ${pendingFiles.join(", ")}`);
    void opener.open(pendingFiles.splice(0), { window: null, how, find: true }).catch(() => {}).then(() => leaveSmallStart("none of the start's files opened"));
  }
  // The files the system hands over after the server's first answer (a second start's command line, Finder's open-file; before it,
  // they wait for it with the start's own, one batch: openFiles): gathered into batches as they come (open.cjs createBurst: Explorer
  // starts one Gallery.exe a file, Finder sends one open-file a file), at most open.cjs MOST of a burst; each file shown in the window
  // that holds it already, else the main window in front, or the small window when 设置 says so (showAddress `find`, windows.cjs routeOf).
  const burst = require("./open.cjs").createBurst({ open: (files, { how, more }) => void opener?.open(files, { window: null, how, more, find: true }) });
  function handFiles(files, how) {
    if (!files.length) return;
    if (!opener || !answered) {
      pendingFiles.push(...files);
      return;
    }
    burst.add(files, how);
  }

  // A file opened (open.cjs): its address shown in `target` (a window, "new" for a window of its own, null for the one in front);
  // only the server's address. A page that opens addresses as tabs (onOpenAddress, TB8) is given it: a tab of its own, or the tab it
  // is already open in. Otherwise the first address to come to the window while its page does not listen is the window's (an address
  // the window has already is not loaded again; one that differs by its #… only is a navigation in the same page; a page loaded anew is
  // given the window's tabs), and each other, and every one while the window's workbench is on its way (onItsWay), waits for the page
  // to take it as a tab (a page that never does, a workbench older than the app: each in a window of its own, as before). "The first"
  // is the window's (loading, below), not a batch's: the files of a burst, a batch each (open.cjs createBurst), were each the first of
  // their batch and loaded over one another, the last alone opened (the plan's 2.3). A file the system handed over (`find`, its `fileId`
  // gallery open's, `how` the way it came) goes where windows.cjs routeOf says: the window that holds it already (holdersOf), where its
  // page shows that tab, else the main window most recently used; with 设置's 「在独立小窗口打开」 the small window (the one that holds
  // it, else the small window, else a new one, the rest of the batch waiting for its page), never a main window.
  function showAddress(url, target, { fileId = null, find = false, how = null, tab = false } = {}) {
    if (originOf(url) !== serverOrigin()) return;
    let window = null;
    let holder = false;
    if (find && !target) {
      const route = routeOf({ how, way: openedFiles, holding: holdersOf(fileId), mains: windowsOf("main").map((each) => each.id), minis: windowsOf("mini").map((each) => each.id) });
      if (route.create === "mini") {
        const ready = takeSpare(url);
        if (ready) return log(`open: window ${ready.id}: the small window kept ready takes it (${how})`);
        const made = openWindowSafely(url, { kind: "mini" });
        if (made) {
          markLoading(made);
          bringForward(made); // at once, before its workbench has painted: the window on its way is seen
        }
        log(`open: ${made ? `window ${made.id}: a small window made for it` : "no small window made"} (${how})`);
        return;
      }
      if (route.create === "main") {
        const main = mainWindowFor(url);
        if (!main.window || main.given) return;
        window = main.window;
      } else {
        window = BrowserWindow.fromId(route.window);
        holder = route.holder === true;
      }
    } else window = target === "new" ? null : target && !target.isDestroyed() && !isPrintWindow(target) ? target : frontWindow();
    if (!window || window.isDestroyed()) {
      openWindowSafely(url);
      return;
    }
    if (window.id === smallStart) smallStart = null; // the small window this start opened alone has its file
    const contents = window.webContents;
    if (addressTakers.has(contents.id)) {
      contents.send("desktop:open-address", url);
      log(`open: window ${window.id}: its page opens it in a tab${holder ? " (the window that holds it)" : ""}`);
    } else if (!loading.has(window.id) && !onItsWay(window)) {
      // The page loaded anew gets the window's tabs back (takeTabs), as one the app loads when the server is back (arrive): a window on
      // the offline page, or reloading, came back with that one tab, and its save took the others out of the session (the review of TB8)
      if (contents.getURL() !== url) {
        if (kept.tabsOf(window.id)) handTabs.add(window.id);
        window.loadURL(url).catch(() => {});
      }
      markLoading(window);
      log(`open: window ${window.id}: its page does not listen: the address loaded${holder ? " (the window that holds it)" : ""}`);
    } else {
      const held = holdFor(window);
      if (tab) held.tab = url;
      else {
        held.urls.push(url);
        clearTimeout(held.timer);
        held.timer = setTimeout(() => {
          const urls = held.urls.splice(0);
          if (!held.tab) waiting.delete(window.id);
          log(`open: window ${window.id}: its page took no address as a tab: ${urls.length} in window(s) of their own`);
          for (const each of urls) showAddress(each, "new");
        }, ADDRESS_WAIT);
      }
    }
    bringForward(window);
  }
  // When a window first came on the screen (while testing: when it would have), in the log: what is timed from (desktop/tests/tab-out-speed.mjs).
  const onScreen = new Set(); // window ids
  function noteShown(window) {
    if (onScreen.has(window.id)) return;
    onScreen.add(window.id);
    log(`window ${window.id}: on the screen`);
  }
  // A window shown in front of the others (never while testing: GALLERY_DESKTOP_SHOW=1 shows it where it is); not one that waits for its
  // document to be drawn (unseen, below: it is shown as it is).
  function bringForward(window) {
    if (window.isDestroyed() || unseen.has(window.id)) return;
    noteShown(window);
    if (test) return showTesting ? window.showInactive() : undefined;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  // ---- the small window kept ready (spare.cjs; docs/desktop.md "The small window kept ready") --------------------------------------
  // A file taken by it: it becomes the small window, where window-mini.json says now (the screen the pointer is on, the first time),
  // its page given the address, and it is shown once the document is drawn (desktop:window-shows), SHOW_WITHIN at most: before that
  // it would show an empty workbench. A small window that was left maximized is shown at once and maximized (which shows a window),
  // its document drawn at that size. Returns the window, or null when none is ready (a small window is then made as before).
  const SHOW_WITHIN = 1000;
  const drawnInTests = test && env.GALLERY_DESKTOP_TEST_DRAWN === "1"; // manage
  const unseen = new Map(); // window id → { timer, since, rest }: taken, shown once its document is drawn (rest: it draws as if shown until then)
  function takeSpare(url) {
    const window = spare?.take(server.identity());
    if (!window) return null;
    if (!addressTakers.has(window.webContents.id)) { // it said it stands ready, and listens no more: not to be given anything
      window.destroy();
      return null;
    }
    try {
      return giveSpare(window, url);
    } catch (error) { // the file is not lost with it: a window is made for it
      log(`spare: window ${window.id} not given: ${error.stack ?? error}`);
      window.destroy();
      return null;
    }
  }
  function giveSpare(window, url) {
    const placed = miniState.place(0);
    settle(window, placed);
    window.setBackgroundColor(background());
    log(`window ${window.id}: the small window, at ${placed.x},${placed.y} ${placed.width}x${placed.height}${placed.maximized ? ", maximized" : ""}${placed.fullScreen ? ", full screen" : ""}`);
    adopt(window, placed);
    if (placed.maximized || placed.fullScreen) {
      if (placed.maximized) window.maximize();
      if (placed.fullScreen) window.setFullScreen(true);
      bringForward(window);
    } else unseen.set(window.id, { since: Date.now(), rest: drawUnseen(window), timer: setTimeout(() => reveal(window, "its document not drawn yet"), SHOW_WITHIN) });
    window.webContents.send("desktop:open-address", url);
    spare.soon();
    return window;
  }
  function reveal(window, why) {
    const held = unseen.get(window.id);
    if (!held) return;
    clearTimeout(held.timer);
    held.rest();
    unseen.delete(window.id);
    if (window.isDestroyed()) return;
    log(`window ${window.id}: shown ${Date.now() - held.since} ms after it was taken: ${why}`);
    bringForward(window);
    if (drawnInTests) drawUnseen(window);
  }
  // ---- the main window made ready for a tab (spare.cjs; docs/desktop.md "The main window made ready for a tab") ---------------------
  // A page says a tab is on its way out of its window (desktop:ready-window: dragged to the window's edge, or its menu open): a main
  // window is made then, where nobody sees it, on the address the page gives (the tab's, saying that it waits: windows.cjs waits), and
  // the tab let go gets it (desktop:open-window), at the point it was let go at and on the screen at once, whether its workbench is
  // there yet or not. The tab back in its window, Esc, or the menu closed: it is let go of LINGER ms later (a tab that goes in and out
  // again finds it still there), and after ASKED_FOR in any case. With no tab on its way out there is none.
  const LINGER = 5000;
  const ASKED_FOR = 60_000;
  let asking = null; // { id: the web contents that asked, address: what its window loads, until: when it counts no more }
  function readyWindow(id, url) {
    if (url) {
      if (galleryWindows().length >= MOST_WINDOWS) return;
      asking = { id, address: url, until: Date.now() + ASKED_FOR };
      // One still there of a moment ago goes to the new address: only once its page is there, or its process would be started anew
      const window = tabSpare?.window();
      if (window && !window.isDestroyed() && originOf(window.webContents.mainFrame?.url ?? "") && window.webContents.getURL() !== url) {
        tabSpare.unready(window);
        loadOver(window, url);
      }
      tabSpare?.soon();
    } else if (asking?.id === id) {
      asking.until = Math.min(asking.until, Date.now() + LINGER);
      tabSpare?.soon(LINGER);
    }
  }
  // A window made ready sent to another address, over a page that listens. That page is there until the next one is (10 to 50 ms, more on
  // a busy machine), and what it was given meanwhile would go with it: the tab nowhere, its window empty. From here on the window counts
  // as one whose page is on its way: what the old page still says is not heard (desktop:open-address-listen), and the tab's address waits
  // for the next one. Until that one is there (did-navigate, known by what its address waits as: a page of a moment before may still
  // arrive), or the load ends otherwise.
  const comingTo = new Map(); // web contents id → the address on its way
  function loadOver(window, url) {
    const id = window.webContents.id;
    comingTo.set(id, url);
    addressTakers.delete(id);
    const over = () => { if (comingTo.get(id) === url) comingTo.delete(id); };
    window.loadURL(url).then(over, over);
  }
  // The address a window made ready was given, until its page has opened it (its address then says no more that it waits). A page may be
  // loaded again before that (F5 on a window just shown, its list of files not read yet): the address went with the page, and the next one
  // is given it again (did-navigate), or the window would stay empty, F5 after F5.
  const tabGiven = new Map(); // window id → the address
  // An address waits for the window's page to listen (desktop:open-address-listen). A tab's (`tab`) waits however long the page takes: the
  // window is there for it; the others (files) as showAddress says.
  function holdFor(window) {
    const held = waiting.get(window.id) ?? { urls: [], tab: null, timer: null };
    waiting.set(window.id, held);
    return held;
  }
  // The window made for it: the small window kept ready when there is one (the setting is on), which is a main window from here on
  // (the preload asks for its kind anew as its page loads): its process runs already, and the workbench loads in a fifth of a second.
  // Another small one is kept ready once it is quiet again. Else a window of its own, of the size it will have (window.json's). It draws
  // as a shown one does all along: what it holds is drawn by the time it is shown (its first picture took 0.2 s of the tab's wait).
  let restTabWindow = () => {};
  // Until a tab is let go into it, it is silent: a tab held outside loads its page there, and a web page may play as it comes.
  function soundOf(window, on) {
    window.webContents.setAudioMuted(!on);
    log(`tab window: window ${window.id}: sound ${window.webContents.isAudioMuted() ? "off" : "on"}`);
  }
  function makeTabWindow() {
    const placed = { ...windowState.place(0), maximized: false, fullScreen: false };
    const small = spare?.ready() ? spare.take(server.identity()) : null;
    if (small) {
      kinds.set(small.id, "main");
      log(`tab window: window ${small.id}, the small window kept ready, is made a main one`);
      settle(small, placed);
      soundOf(small, false);
      loadOver(small, asking.address);
    }
    const window = small ?? openWindowSafely(asking.address, { ready: true, placed });
    if (!small) soundOf(window, false); // (its page is still to be asked for)
    restTabWindow = drawUnseen(window);
    return window;
  }
  // The window for a tab let go: the one made ready, shown at `placed` and given `url`; null when there is none (one is made then).
  // A page that listens takes the address as a tab, as a file's is taken; one whose workbench is on its way is given it once it
  // listens (waiting). The address is never loaded over the one on its way: that would start the window's process anew (1.3 s, measured).
  function takeTabSpare(url, placed) {
    asking = null; // with none made yet too: the tab gets a window of its own, and none is made after it
    const window = tabSpare?.take(server.identity(), { early: true });
    if (!window) return null;
    if (!drawnInTests) restTabWindow();
    try {
      settle(window, placed);
      settle(window, placed); // again: a window moved to a screen of another scale takes its size at the first (nothing when it is there)
      window.setBackgroundColor(background());
      log(`window ${window.id}: at ${placed.x},${placed.y} ${placed.width}x${placed.height}`);
      adopt(window, placed);
      soundOf(window, true);
      if (!addressTakers.has(window.webContents.id)) markLoading(window);
      tabGiven.set(window.id, url);
      showAddress(url, window, { tab: true });
      return window;
    } catch (error) { // the tab is not lost with it: a window is made for it
      log(`tab window: window ${window.id} not given: ${error.stack ?? error}`);
      window.destroy();
      return null;
    }
  }
  // A window whose workbench is on its way (loading a page of the server's: a reload, a start's page, one an address was loaded into):
  // an address waits for it to listen, never loaded over it. Loaded into a reloading page, the address would take the active tab's place
  // as the page comes back with its tabs (tabSession.ts: the active tab opens the window's address), that tab gone.
  const onItsWay = (window) => window.webContents.isLoading() && originOf(window.webContents.getURL()) === serverOrigin();
  // The windows an address was loaded into (or was already at) while their page did not listen (showAddress): the others wait for that
  // page. Until it listens (desktop:open-address-listen), its load fails, the window closes, or ADDRESS_WAIT has passed.
  const loading = new Map(); // window id → its timer
  function markLoading(window) {
    clearTimeout(loading.get(window.id));
    const timer = setTimeout(() => loading.delete(window.id), ADDRESS_WAIT);
    timer.unref?.();
    loading.set(window.id, timer);
  }
  function unmarkLoading(id) {
    clearTimeout(loading.get(id));
    loading.delete(id);
  }
  // The windows that hold file `fileId` in a tab already (session.cjs windowsHolding: the tabs each window's page last handed in, or the
  // last start's), best first, each with its kind ([{ id, kind }], for windows.cjs routeOf): those whose page listens before those whose
  // page is on its way (a start, a reload: loaded with the address, it shows that tab), the one in front first among each, then the
  // session's order. [] for none.
  function holdersOf(fileId) {
    const windows = windowsHolding(kept.windows(), fileId).map((id) => BrowserWindow.fromId(id)).filter((window) => window && !window.isDestroyed() && !isPrintWindow(window));
    const front = frontWindow();
    const rank = (window) => (addressTakers.has(window.webContents.id) ? 0 : 2) + (window === front ? 0 : 1);
    return windows.map((window, index) => ({ window, index })).sort((a, b) => rank(a.window) - rank(b.window) || a.index - b.index)
      .map(({ window }) => ({ id: window.id, kind: kindOfWindow(window) }));
  }
  // The main window an address goes to (the small window's back arrow: desktop:to-main; a file the system hands over for a tab of the
  // main window): the one most recently used; none open (the last one closed while a small window stayed open, or on macOS none at all),
  // the main windows the session keeps opened again with their tabs (restoreMains), the address waiting for the page to take it as a
  // tab; nothing kept, a new main window loaded with the address (`given`). Returns { window, given }.
  function mainWindowFor(url) {
    const front = frontMain();
    if (front) return { window: front, given: false };
    const restored = restoreMains();
    if (restored) {
      markLoading(restored);
      return { window: restored, given: false };
    }
    const made = openWindowSafely(url);
    if (made) markLoading(made);
    return { window: made, given: true };
  }
  // The main windows the session keeps and that are not open (session.cjs closedMains) opened again, each on its active tab's #… with
  // its tabs (the page takes them: takeTabs), as at a start: the one most recently used of them, or null when the session keeps none.
  function restoreMains() {
    const gone = closedMains(kept.windows(), new Set(galleryWindows().map((window) => window.id)));
    if (!gone.length) return null;
    for (const [id] of gone) kept.drop(id);
    const opened = restoreWindows(gone.map(([, each]) => each));
    if (!opened.length) return null;
    if (address) for (const window of opened) window.loadURL(startOf(window)).catch(() => {});
    return opened.at(-1);
  }
  // A main window in front: the one most recently used, else the session's opened again, else a new one (a second start with no file,
  // macOS's Dock icon: only small windows open, or none).
  // The last start's windows held by a start that opened the small window alone come first (session.cjs hold): the person asks for
  // Gallery, and has not seen them yet, a main window opened from the small one meanwhile notwithstanding.
  function showMain() {
    const held = kept.windows().some(([id]) => isHeld(id)) ? restoreMains() : null;
    const window = held ?? frontMain() ?? restoreMains() ?? openWindowSafely(address);
    if (window) bringForward(window);
  }
  // The small window a start opened alone (startsSmall) that got no file (none of them could be opened, the server did not start): the
  // main windows open after all, as a start with no file opens them, and it goes.
  function leaveSmallStart(why) {
    const window = smallStart === null ? null : BrowserWindow.fromId(smallStart);
    smallStart = null;
    if (!window || window.isDestroyed() || quitting) return;
    log(`window ${window.id}: ${why}: the main window opened in the small one's place`);
    showMain();
    window.destroy();
  }
  // What was not opened, one line each, in one message (a dialog nobody sees while testing: logged).
  function tellNotOpened(lines, target) {
    leaveSmallStart("nothing of the start's to show in it"); // before the message, whose window it would be
    const parent = target && target !== "new" && !target.isDestroyed() ? target : frontWindow();
    log(`open: said: ${lines.join(" | ")}`);
    message({ type: "warning", message: words.notOpened, detail: lines.join("\n") }, parent);
  }
  function message(options, parent = frontWindow()) {
    const shown = { buttons: [words.ok], defaultId: 0, noLink: true, ...options };
    (parent ? dialog.showMessageBox(parent, shown) : dialog.showMessageBox(shown)).catch(() => {});
  }
  // 文件 › 打开文件…: the system's open dialog (while testing, GALLERY_DESKTOP_TEST_OPEN's paths), the files chosen opened.
  async function chooseFiles() {
    const window = frontWindow();
    let paths = [];
    if (test && env.GALLERY_DESKTOP_TEST_OPEN) {
      try { paths = fs.readFileSync(env.GALLERY_DESKTOP_TEST_OPEN, "utf8").split(/\r?\n/).filter(Boolean); } catch {}
      log(`menu: 打开文件… (testing: ${paths.length} path(s) from GALLERY_DESKTOP_TEST_OPEN, no dialog)`);
    } else {
      // The second filter lets a file with no extension be chosen (a Dockerfile, a Makefile: open.cjs NAMES); one Gallery does not open is refused, said, as a drop is.
      const { EXTENSIONS } = require("./open.cjs");
      const options = { title: words.openFileTitle, properties: ["openFile", "multiSelections"], filters: [{ name: words.openFileKinds, extensions: EXTENSIONS.map((extension) => extension.slice(1)) }, { name: words.openFileAll, extensions: ["*"] }] };
      const chosen = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
      if (chosen.canceled) return;
      paths = chosen.filePaths;
    }
    if (paths.length) await opener?.open(paths, { window, how: "menu" });
  }

  // A window, the first or one a page opened: shown once painted (never while testing), its failed loads turned into the offline page.
  // Its place kept in its kind's file (window.json, the small window's window-mini.json); in front of the others (recent) until another
  // is used. A main window made anew forgets the main window the session kept closed (forgetClosedMains). `ready`: the small window
  // kept ready, managed as the others but for what makes it the person's (adopt), which comes as a file takes it.
  function manage(window, placed = null, { ready: keptReady = false } = {}) {
    const place = placed ?? popupPlace;
    if (!placed && popupPlace) settle(window, popupPlace);
    popupPlace = null;
    const kind = kindOfWindow(window);
    kinds.set(window.id, kind);
    // (while testing, GALLERY_DESKTOP_TEST_DRAWN=1: the hidden windows draw as shown ones do, for what is timed: window.cjs drawUnseen)
    if (drawnInTests && !keptReady) drawUnseen(window);
    if (!keptReady) window.once("ready-to-show", () => {
      if (!shown) log(`window ${window.id}: painted`);
      shown = true;
      noteShown(window);
      if (!test) window.show();
      else if (showTesting) window.showInactive();
    });
    const contents = window.webContents;
    const id = contents.id;
    let failed = false; // the load under way failed (Chromium's error page then finishes loading, at the address that failed)
    let shownBefore = null; // the address of the page the window showed before (its top frame's last committed document)
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) failed = false;
    });
    // The top page replaced by another (committed; Chromium's error page is did-fail-load's): what it listened for goes with it. Not
    // as the navigation starts: one the app keeps from happening (security.cjs will-navigate: another site, a document's own file)
    // leaves the page where it is, still listening.
    contents.on("did-navigate", (_event, url) => {
      const from = shownBefore;
      shownBefore = url;
      if (listening.delete(id)) refreshMenu();
      addressTakers.delete(id);
      if (comingTo.has(id) && waitsAs(comingTo.get(id)) === waitsAs(url)) comingTo.delete(id);
      if (!waits(url)) tabGiven.delete(window.id);
      else if (tabGiven.has(window.id)) holdFor(window).tab = tabGiven.get(window.id);
      tellSpares((each) => each.unready(window));
      // The workbench arrived from about:blank (the window opened while the server answered) or from the offline page: neither stays
      // in the window's history, so that the mouse's back button or history.back() never takes the window back to them (a blank
      // page with no workbench, which 重新载入 only reloads). Only at that arrival: what the workbench later adds to its history stays.
      const before = from === null || from === "about:blank" || from.startsWith("data:");
      if (before && serverOrigin() && originOf(url) === serverOrigin() && contents.navigationHistory.length() > 1) {
        contents.navigationHistory.clear();
        log(`window ${window.id}: the workbench arrived, its history before it cleared (${contents.navigationHistory.length()} left)`);
      }
    });
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => { if (isMainFrame && !waits(url)) tabGiven.delete(window.id); });
    contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: a load another one replaced, or one the app kept from happening
      if (listening.delete(id)) refreshMenu(); // Chromium's error page in the page's place
      if (url.startsWith("data:")) return;
      failed = true;
      unmarkLoading(window.id);
      log(`window ${window.id}: ${described(url)} did not load (${code} ${description})`);
      if (isSpare(window)) return setImmediate(() => tellSpares((each) => each.failed(window, "its page did not load")));
      showOffline(window, openingAddress(url), `${description} (${code})`);
    });
    // The small window kept ready is made once the person's windows have stood still a while: their documents come first
    contents.on("did-stop-loading", () => { if (!isSpare(window)) spare?.soon(); });
    contents.on("did-finish-load", async () => {
      const url = contents.getURL();
      if (failed || !serverOrigin() || originOf(url) !== serverOrigin()) return;
      // The page sees no Node, only the preload's interface (the smoke reads this line).
      const page = await contents.executeJavaScript("[typeof require, typeof process, typeof window.galleryDesktop, document.documentElement.classList.contains('desktop-frame')].join(' ')").catch(() => "? ? ? ?");
      const [requireType, processType, bridge, frame] = page.split(" ");
      log(`did-finish-load: ${originOf(url)}; page sees require=${requireType} process=${processType} galleryDesktop=${bridge}; title bar ${frame === "true" ? "the page's" : "not the page's"}`);
      // A workbench older than the app draws no title bar: the app's few rules (titlebar.cjs FALLBACK_CSS).
      // Only a page that has the preload's interface (the workbench): a document's own file at the top of a window (opaque) is not one.
      void titleBar.loaded(window, frame === "true" || bridge !== "object", () => !contents.isDestroyed() && contents.getURL() === url);
      if (env.GALLERY_DESKTOP_QUIT_AFTER_LOAD === "1") setTimeout(() => app.quit(), 500);
    });
    contents.on("render-process-gone", () => setImmediate(() => {
      tellSpares((each) => each.failed(window, "its page crashed"));
      reveal(window, "its page crashed"); // taken, and gone before its document was drawn: seen, as any window whose page crashed is
    }));
    titleBar.follow(window);
    contents.on("destroyed", () => {
      offlineShown.delete(id);
      addressTakers.delete(id);
      comingTo.delete(id);
      if (listening.delete(id)) refreshMenu();
    });
    window.on("closed", () => {
      targets.delete(window.id);
      onScreen.delete(window.id);
      tabGiven.delete(window.id);
      unmarkLoading(window.id);
      recent.remove(window.id);
      opening.forget(id);
      readyWindow(id, null); // the page that asked for one went with its window
      clearTimeout(unseen.get(window.id)?.timer);
      unseen.get(window.id)?.rest();
      unseen.delete(window.id);
      tellSpares((each) => each.gone(window));
      if (!galleryWindows().length) setImmediate(() => {
        endPrinting("no Gallery window is left");
        if (!galleryWindows().length) tellSpares((each) => each.drop("no Gallery window is left")); // the app quits with its last window (window-all-closed)
      });
      else spare?.soon();
    });
    if (!keptReady) adopt(window, place);
    window.on("closed", () => kinds.delete(window.id));
  }
  // What makes `window` one of the person's: its place kept as it moves (`place`, where it opened), in front of the others, asked
  // before it closes, in the session. A window made for the person as it is made; the one kept ready as a file takes it.
  function adopt(window, place) {
    const kind = kindOfWindow(window);
    (kind === "mini" ? miniState : windowState).follow(window, place);
    recent.add(window.id);
    if (kind === "main" && !restoring) forgetClosedMains(window.id);
    closing.follow(window);
    followSession(window, kind);
    spare?.soon();
  }
  // A main window made anew (not one of the session's opened again) while the session keeps one that is closed (the last main window
  // closed while a small window stayed open: forgetOnClose): that one is forgotten, as a window closed beside another always was, so
  // that the next start does not bring it back beside the new one.
  function forgetClosedMains(except) {
    const open = new Set(galleryWindows().map((each) => each.id));
    open.add(except);
    // Never the last start's that this one held: the person did not close them (session.cjs hold)
    const gone = closedMains(kept.windows(), open).filter(([id]) => !isHeld(id));
    for (const [id] of gone) kept.drop(id);
    if (gone.length) log(`session: ${gone.length} closed main window(s) forgotten: window ${except}, a main window, was made`);
  }

  // ---- the session (session.cjs, TB8) --------------------------------------------------------------------------------------------
  const ADDRESS_WAIT = 10_000; // ms the files' addresses wait for a page on its way to take them as tabs
  const placeNow = (window) => ({ bounds: window.getNormalBounds(), maximized: window.isMaximized(), fullScreen: window.isFullScreen() });
  // A window in the session: its #… on the server (read from the window, never from its page), its place and its kind (the small
  // window is kept in memory only: session.cjs), kept as they change; as it closes by itself it goes out of it when session.cjs
  // forgetOnClose says so: a small window always, a main window while another main window is still open (the app not quitting, the
  // session not ending). The last main window closed stays, as every window of a quit does: the app quits with it on Windows and
  // Linux, or a small window is left open, whose back arrow (desktop:to-main) opens it again with its tabs.
  function followSession(window, kind = "main") {
    const id = window.id;
    const contents = window.webContents;
    const note = () => {
      if (window.isDestroyed() || contents.isDestroyed()) return;
      const hash = hashOf(contents.getURL(), serverOrigin());
      if (hash || kept.has(id)) kept.put(id, { ...(hash ? { hash } : {}), place: placeNow(window), kind });
    };
    if (kind === "mini") kept.put(id, { place: placeNow(window), kind }); // its kind first, whatever its page hands in: never written
    let timer = null;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(note, 500);
    };
    for (const event of ["resize", "move", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) window.on(event, soon);
    contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => { if (isMainFrame) note(); });
    contents.on("did-navigate", note);
    window.on("close", () => {
      clearTimeout(timer);
      note();
    });
    window.on("session-end", () => {
      note();
      kept.flush();
    });
    window.on("closed", () => {
      clearTimeout(timer);
      // Files that waited for this window's page to take them as tabs: each a window of its own as before (not as the app quits)
      const held = waiting.get(id);
      waiting.delete(id);
      if (held) {
        clearTimeout(held.timer);
        if (!quitting && !closing.ending()) for (const each of held.urls) showAddress(each, "new");
      }
      startHashes.delete(id);
      handTabs.delete(id);
      const mainsLeft = windowsOf("main").filter((each) => each.id !== id).length;
      if (forgetOnClose(kind, { quitting: quitting || closing.ending(), mainsLeft })) kept.drop(id);
      else if (kind === "main" && !quitting && !closing.ending() && windowsOf("mini").length) log(`session: window ${id}, the last main window, kept: a small window is open (its back arrow opens it again)`);
    });
  }

  // The main windows of the last start (session.json), or those the session kept closed (restoreMains): each opened (only one: where
  // window.json says; more: each where it was) on about:blank, its active tab's #… loaded once the server answers (arrive), its tabs
  // kept for its page (takeTabs). The windows opened.
  let restoring = false; // a main window made now is one of the session's opened again (manage: it forgets no closed main window; openWindow: not 24 off)
  function restoreWindows(saved) {
    const opened = [];
    restoring = true;
    try {
      for (const each of saved) {
        const window = openWindowSafely(null, { at: saved.length > 1 ? each.place : null });
        if (!window) continue;
        kept.put(window.id, { ...each, kind: "main" });
        if (each.hash) startHashes.set(window.id, each.hash);
        if (each.tabs) handTabs.add(window.id);
        opened.push(window);
      }
    } finally {
      restoring = false;
    }
    if (opened.length) log(`session: ${opened.length} window(s) of the last start opened again (${saved.map((each) => each.tabs?.tabs.length ?? 0).join(", ")} tab(s))`);
    return opened;
  }
  // The address a window of the session opens on (its #… taken once), else the workbench's.
  const startOf = (window) => {
    const hash = startHashes.get(window.id);
    startHashes.delete(window.id);
    try {
      return hash ? new URL(hash, address).href : address;
    } catch {
      return address;
    }
  };

  // A PDF under way (pdf.cjs) once no Gallery window is left: no page is there to take it, and its hidden window would keep the app
  // from quitting until it was printed (window-all-closed waits for every window: up to pdf.cjs LONGEST). It goes: destroyed (no
  // beforeunload of the printed page's asked), its print ends as one not made.
  function endPrinting(why) {
    if (galleryWindows().length) return;
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || !isPrintWindow(window)) continue;
      log(`pdf: the PDF under way stopped (${why}): its window ${window.id} ended`);
      window.destroy();
    }
  }

  function showOffline(window, target, reason) {
    if (window.isDestroyed()) return;
    targets.set(window.id, target);
    const contents = window.webContents;
    const page = offlinePage({ words, reason, dark: nativeTheme.shouldUseDarkColors });
    titleBar.own(window, nativeTheme.shouldUseDarkColors);
    // Its address, as given and as Chromium keeps it: what askedBy takes for this window's offline page (restartServer).
    const given = offlineShown.get(contents.id) ?? new Set();
    given.add(page);
    offlineShown.set(contents.id, given);
    window.loadURL(page).then(() => { if (!contents.isDestroyed()) given.add(contents.mainFrame.url); }, () => {});
  }

  // A window, made where window.json says (the small window: window-mini.json); when that fails (a file no window can be made of), made
  // where a first one goes.
  function openWindowSafely(url, { at = null, placed = null, kind = "main", ready: keptReady = false } = {}) {
    try {
      return openWindow(url, { at, placed, kind, keptReady });
    } catch (error) {
      log(`window: not made where ${kind === "mini" ? "window-mini.json" : "window.json"} says, made where a first one goes:`, error);
      return openWindow(url, { fresh: true, kind, keptReady });
    }
  }

  // `at`: where a window of the session was (restoreWindows), checked against the screens as window.json is; `placed`: where it goes,
  // worked out already (desktop:open-window); `kind`: "main" or "mini" (the small window, where window-mini.json says, the first time
  // 880 by 760 on the screen the pointer is on). A main window opened beside others goes 24 down and right of window.json's place, but
  // not one of the session's opened again (restoring): the main window kept while the small window stayed open came back 24 off and
  // never maximized, a little further each time (the review of 052-desktop-windows).
  // `keptReady`: a window made ready (spare.cjs), shown by nothing here.
  function openWindow(url, { fresh = false, at = null, placed: given = null, kind = "main", keptReady = false } = {}) {
    const mini = kind === "mini";
    const state = mini ? miniState : windowState;
    const placed = given && !fresh ? given : at && !fresh ? state.placeAt(at) : state.place(!mini && !restoring && galleryWindows().length ? 24 : 0, { fresh });
    const window = makeWindow({ placed, version, test, show: showTesting, log, kind, unseen: keptReady });
    kinds.set(window.id, kindOf(kind));
    if (keptReady) log(`${mini ? "spare" : "tab window"}: window ${window.id} made, nobody's until a ${mini ? "file" : "tab"} takes it`);
    else log(`window ${window.id}: ${mini ? "the small window, " : ""}at ${placed.x},${placed.y} ${placed.width}x${placed.height}${placed.maximized ? ", maximized" : ""}${placed.fullScreen ? ", full screen" : ""}`);
    manage(window, placed, { ready: keptReady });
    if (url) window.loadURL(url).catch(() => {}); // a failure is did-fail-load's
    else {
      // Start the renderer in parallel with the server. Once its address is
      // verified, ask for the workbench without waiting for a blank page to
      // finish in every restored window. A superseded navigation is harmless (-3).
      window.loadURL("about:blank").catch(() => {});
    }
    return window;
  }

  // The options of a window a Gallery page opens (window.open, a link to open in a new tab): as the first one's.
  let popupPlace = null; // where the window newWindow made the options of goes (Electron makes it a few pixels off: settle)
  const newWindow = () => {
    const placed = windowState.place(24);
    popupPlace = placed;
    return { x: placed.x, y: placed.y, width: placed.width, height: placed.height, minWidth: 480, minHeight: 360, show: false, title: "Gallery",
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#191919" : "#ffffff", ...frameOptions(process.platform, nativeTheme.shouldUseDarkColors), webPreferences: webPreferences({ version, test }) };
  };

  // The server's answer, given to the windows: the first opens on it; the others come back to it (after the offline page, or
  // on its new port).
  async function arrive(answer) {
    if (!answer.ok) leaveSmallStart("the service did not start");
    // What is ready came from the server as it was: another is made of the one that answers now (a tab's when one is asked for again)
    tellSpares((each) => { each.drop("the service was started or found again"); each.reset(); });
    spare?.soon();
    const windows = galleryWindows().filter((window) => window.id !== smallStart); // that one loads its file's address (showAddress)
    if (!answer.ok) {
      for (const window of windows) showOffline(window, targets.get(window.id) ?? window.webContents.getURL() ?? address ?? "", answer.message);
      return;
    }
    const before = serverOrigin();
    address = answer.address;
    // A page's address on the server as it is now (the same page, the server perhaps on another port).
    const rebased = (url) => {
      try {
        const was = new URL(url);
        return originOf(url) ? new URL(`${was.pathname}${was.search}${was.hash}`, address).href : address;
      } catch {
        return address;
      }
    };
    for (const window of windows) {
      const current = window.webContents.getURL();
      // The page the app loads again gets its tabs back (takeTabs: those it sent, or the last start's)
      if (kept.tabsOf(window.id)) handTabs.add(window.id);
      if (targets.has(window.id)) {
        const target = targets.get(window.id);
        targets.delete(window.id);
        window.loadURL(target && originOf(target) ? rebased(target) : startOf(window)).catch(() => {});
      } else if (!current || current === "about:blank") window.loadURL(startOf(window)).catch(() => {});
      else if (before && before !== serverOrigin() && originOf(current) === before) window.loadURL(rebased(current)).catch(() => {});
      else handTabs.delete(window.id);
    }
  }

  let restarting = null;
  function restartServer() {
    restarting ??= server.ensure().then(async (answer) => {
      await arrive(answer);
      return answer.ok ? { ok: true, address: answer.address } : { ok: false, message: answer.message };
    }).finally(() => { restarting = null; });
    return restarting;
  }

  // ---- the menu ----------------------------------------------------------------------------------------------------------------
  let menuTimer = null;
  function refreshMenu() {
    if (!ready) return;
    clearImmediate(menuTimer);
    menuTimer = setImmediate(() => {
      const focused = frontWindow();
      const heard = (focused && !focused.isDestroyed() && listening.get(focused.webContents.id)) || new Set();
      Menu.setApplicationMenu(buildMenu({
        packaged: app.isPackaged, words, listens: (command) => heard.has(command),
        actions: {
          command: (command) => {
            const target = frontWindow();
            if (target && listening.get(target.webContents.id)?.has(command)) target.webContents.send("desktop:command", command);
          },
          startServer: () => void restartServer(),
          quitAndStop: () => { stopOnQuit = true; app.quit(); },
          openExternal: external,
          openFile: () => void chooseFiles(),
          // macOS: a link /usr/local/bin/gallery to the command the app carries (command.cjs).
          installCommand: () => void require("./command.cjs").installCommand({
            bin: path.join(own.bin, "gallery"), packaged: app.isPackaged, testing: test, words, log, tell: (text) => message({ type: "info", message: text }),
          }),
        },
      }));
    });
  }

  // ---- what the page may ask -----------------------------------------------------------------------------------------------------
  // Only the top page of a Gallery window whose real origin is the server's (WebFrameMain.origin: a document's own HTML file opened
  // at the top has the server's address and the origin "null"); restartServer also the app's own offline page that window was given.
  const askedBy = (event, { offline = false } = {}) => trustedSender(event.senderFrame, serverOrigin(), { offline: offline ? offlineShown.get(event.sender?.id) : null });
  ipcMain.handle("desktop:skill-command", event => askedBy(event) && app.isPackaged ? skillCommand(own) : null);
  ipcMain.handle("desktop:open-external", (event, url) => {
    if (!askedBy(event) || typeof url !== "string") return false;
    if (!pageMayOpen(url, env)) {
      log(`external: ${described(url)} refused (a page may open Gallery's pages on GitHub only)`);
      return false;
    }
    return external(url);
  });
  ipcMain.handle("desktop:restart-server", (event) => (askedBy(event, { offline: true }) ? restartServer() : { ok: false, message: "not asked by a Gallery page" }));
  // The window's buttons take the workbench's look (window.galleryDesktop.setTitleBar: the symbols' color, the top bar's height).
  ipcMain.on("desktop:title-bar", (event, options) => {
    if (!askedBy(event)) return;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window) titleBar.asked(window, options, event.sender.getZoomFactor());
  });
  // A PDF of an export's HTML, made in a hidden window of the app's own (pdf.cjs): where the server found no Chrome or Edge.
  let printer = null;
  ipcMain.handle("desktop:print-pdf", async (event, options) => {
    if (!askedBy(event)) return { ok: false, message: "not asked by a Gallery page" };
    printer ??= require("./pdf.cjs").createPrinter({ log, refused: require("./log.cjs").quiet(log) });
    try {
      return { ok: true, data: await printer.printPdf({ html: options?.html, paper: options?.paper, scale: options?.scale }) };
    } catch (error) {
      return { ok: false, message: words.printFailed.replace("{message}", () => error.message) };
    }
  });
  // Files dropped on the workbench (the preload: the drop the page did not take, of files of the system's): opened in that window.
  ipcMain.on("desktop:drop-files", (event, paths) => {
    if (!askedBy(event) || !Array.isArray(paths)) return;
    void opener?.open(paths.slice(0, 100), { window: BrowserWindow.fromWebContents(event.sender), how: "drop" });
  });
  // The window's tabs (TB8): kept for the next start (normalized: session.cjs), handed back to the page the app loaded again.
  ipcMain.on("desktop:save-tabs", (event, text) => {
    if (!askedBy(event) || typeof text !== "string" || Buffer.byteLength(text, "utf8") > MOST_TABS_BYTES) return;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || isPrintWindow(window) || isSpare(window)) return;
    let tabs = null;
    try {
      tabs = JSON.parse(text);
    } catch {
      return;
    }
    const hash = hashOf(event.sender.getURL(), serverOrigin());
    kept.put(window.id, { tabs, ...(hash ? { hash } : {}), place: placeNow(window) });
  });
  ipcMain.handle("desktop:take-tabs", (event) => {
    if (!askedBy(event)) return null;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || !handTabs.delete(window.id)) return null;
    return kept.tabsOf(window.id);
  });
  ipcMain.on("desktop:open-address-listen", (event, on) => {
    if (!askedBy(event)) return;
    const id = event.sender.id;
    if (on !== true) {
      addressTakers.delete(id);
      return;
    }
    if (comingTo.has(id)) return; // a page on its way out (loadOver): the next one listens for itself
    addressTakers.add(id);
    // What waited for this page (files opened while it was on its way): now, as tabs
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window) unmarkLoading(window.id);
    const held = window && waiting.get(window.id);
    if (!held) return;
    clearTimeout(held.timer);
    waiting.delete(window.id);
    const urls = [...(held.tab ? [held.tab] : []), ...held.urls];
    for (const url of urls) if (originOf(url) === serverOrigin()) event.sender.send("desktop:open-address", url);
    log(`open: window ${window.id}: its page opens the ${urls.length} address(es) that waited in tabs`);
  });
  // What a window's page shows (the preload's windowShows): one made ready stands with no document, listening; the small window a file
  // took has its document drawn. Said by any other window, nothing.
  ipcMain.on("desktop:window-shows", (event, what) => {
    if (!askedBy(event)) return;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return;
    if (what === "nothing" && addressTakers.has(event.sender.id)) tellSpares((each) => each.said(window, what));
    if (what === "document") reveal(window, "its document drawn");
  });
  ipcMain.on("desktop:listen", (event, command, on) => {
    if (!askedBy(event) || !PAGE_COMMANDS.includes(command)) return;
    const id = event.sender.id;
    const heard = listening.get(id) ?? new Set();
    if (on) heard.add(command);
    else heard.delete(command);
    listening.set(id, heard);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (on && command === "check-updates" && !isSpare(window)) offerUpdate(window);
    refreshMenu();
  });
  // ---- 0.5.2: the small window, a tab moved to another window (windows.cjs; docs/desktop.md "The small window") -------------------
  // A page may ask for a window to be opened on an address, or for an address in the main window, only the workbench's own on the
  // server (rules.cjs workbenchAddress: never another site, a document's own file or a route of the server's), once every
  // OPEN_EVERY ms a page and while there are fewer than MOST_WINDOWS Gallery windows; what is refused is logged (a page that asks again
  // and again does not fill the log: log.cjs quiet).
  const refusedWindow = require("./log.cjs").quiet(log);
  const pageAddress = (address, asked) => {
    const checked = workbenchAddress(address, serverOrigin());
    if (!checked.ok) refusedWindow(`window: ${asked} of ${described(address)} refused: ${checked.why}`);
    return checked.ok ? checked.address : null;
  };
  const mayOpen = (event, asked) => {
    if (!opening.take(event.sender.id)) {
      refusedWindow(`window: ${asked} refused: asked again within ${OPEN_EVERY} ms`);
      return false;
    }
    return true;
  };
  // The kind of the window a page is in, asked by the preload of a window made as the small one (it may be a main one by now: makeTabWindow).
  ipcMain.on("desktop:window-kind", (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    event.returnValue = window ? kindOfWindow(window) : "main";
  });
  // readyWindow(address): a tab of the page is on its way out of its window (the address its window waits on), or no longer (nothing).
  ipcMain.on("desktop:ready-window", (event, asked) => {
    if (!askedBy(event)) return;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || isPrintWindow(window) || isSpare(window)) return;
    if (!asked) return readyWindow(event.sender.id, null);
    const url = pageAddress(asked, "readyWindow");
    if (url && waits(url)) readyWindow(event.sender.id, url);
  });
  // openWindow(address, at): a main window of its own on the address, made by the app (never window.open: no opener, nothing of the
  // page's session storage copied, the editor's crash buffer's slot among it: the spec's 03 §4), not given the tabs of any (takeTabs:
  // null, the address's one tab). `at` (the page's screenX and screenY: a tab let go there) times the page's zoom is the screen's
  // point it opens at, on a screen whatever the point (windows.cjs placeAtPoint); without it, as a window a page opens (24 down and
  // right). The one made ready for a tab when there is one (takeTabSpare); either way it is on the screen at once, before its workbench
  // has painted.
  ipcMain.handle("desktop:open-window", (event, asked, at) => {
    if (!askedBy(event)) return false;
    const url = pageAddress(asked, "openWindow");
    if (!url || !mayOpen(event, "openWindow")) return false;
    if (galleryWindows().length >= MOST_WINDOWS) {
      refusedWindow(`window: openWindow refused: ${MOST_WINDOWS} Gallery windows are open`);
      return false;
    }
    const point = pointOf(at, event.sender.getZoomFactor());
    const size = windowState.place(0);
    const placed = (point && placeAtPoint(point, size, screen.getAllDisplays().map((display) => display.workArea))) || windowState.place(24);
    const ready = takeTabSpare(url, placed);
    const window = ready ?? openWindowSafely(url, { placed });
    if (!ready && window) bringForward(window);
    log(`window: openWindow: ${window ? `window ${window.id}` : "no window"}${point ? ` at the point ${point.x},${point.y}` : ""}${ready ? ", made ready" : ""}`);
    return Boolean(window);
  });
  // toMainWindow(address): the address in the main window (mainWindowFor: the one most recently used, else the session's opened
  // again with its tabs, else a new one), as a file is (showAddress: a tab where its page listens), that window brought forward.
  ipcMain.handle("desktop:to-main", (event, asked) => {
    if (!askedBy(event)) return false;
    const url = pageAddress(asked, "toMainWindow");
    if (!url || !mayOpen(event, "toMainWindow")) return false;
    const main = mainWindowFor(url);
    if (!main.window) return false;
    if (!main.given) showAddress(url, main.window);
    log(`window: toMainWindow: window ${main.window.id}${main.given ? " made for it" : ""}`);
    return true;
  });
  // closeWindow(): this window closed as its close button closes it (close.cjs asks its page first).
  ipcMain.on("desktop:close-window", (event) => {
    if (!askedBy(event)) return;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window && !window.isDestroyed() && !isPrintWindow(window)) window.close();
  });
  // 设置's 「从资源管理器打开的文件」: where the files the system hands over open ("tab" or "mini"), kept in desktop.json.
  ipcMain.handle("desktop:opened-files", (event) => (askedBy(event) ? openedFiles : null));
  ipcMain.handle("desktop:set-opened-files", (event, way) => {
    if (!askedBy(event) || !OPENED_FILES.includes(way)) return false;
    openedFiles = way;
    writeJson(files.state, { ...(readJson(files.state) ?? {}), openedFiles: way });
    log(`window: the files the system hands over open in ${way === "mini" ? "the small window" : "a tab of the main window"}`);
    if (way === "mini") {
      spare.reset();
      spare.soon();
    } else spare.drop("the files open in the main window again");
    return true;
  });

  // ---- quitting ------------------------------------------------------------------------------------------------------------------
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" || stopOnQuit) app.quit();
  });
  app.on("activate", () => {
    if (!ready || frontMain()) return;
    // macOS: the app runs on with no main window (none at all, or the small window alone); its last one (kept in the session as it
    // closed) opens again, its tabs with it, else a new one
    showMain();
  });
  app.on("browser-window-focus", (_event, window) => {
    if (window && kinds.has(window.id)) recent.use(window.id);
    refreshMenu();
  });
  app.on("before-quit", () => { quitting = true; });
  app.on("will-quit", (event) => {
    kept.flush();
    if (installer?.restarting() && !stopping) {
      // The normal close handler has flushed edits and accepted every window. Squirrel calls quit again.
      event.preventDefault();
      stopping = true;
      void (async () => {
        const running = await server.found();
        if (running?.ok && running.distribution === "desktop" && !await server.stop()) throw new Error("The Gallery service is still running.");
        if (!await installer.apply()) throw new Error("Could not start the installer.");
        if (process.platform === "win32") app.exit(0);
      })().catch(error => {
        log("update: " + error.message);
        installer.cancel();
        stopping = quitting = stopOnQuit = false;
        updateRequested = true;
        openWindowSafely(null);
        restartServer();
        message({ type: "warning", message: app.getLocale().startsWith("zh") ? "更新未完成。请重试或从发布页手动安装。" : "Update incomplete. Retry or install from the release page." });
      });
      return;
    }
    if (!stopOnQuit || stopping) return;
    // 退出并停止后台服务: the windows are closed (what they held is with the server); the server finishes and ends, then the app.
    event.preventDefault();
    stopping = true;
    server.stop().finally(() => app.exit(0));
  });
  app.on("quit", (_event, code) => log(`quit ${code}`));
  if (env.GALLERY_DESKTOP_TEST_QUIT) {
    const timer = setInterval(() => {
      let asked = null;
      try { asked = fs.readFileSync(env.GALLERY_DESKTOP_TEST_QUIT, "utf8").trim(); } catch { return; }
      clearInterval(timer);
      if (asked === "close") {
        log("close: every window, asked by the test");
        for (const window of galleryWindows()) window.close(); // a window printing a PDF has no close button
        return;
      }
      log("quit: asked by the test");
      app.quit();
    }, 200);
    timer.unref();
  }
  // While testing, GALLERY_DESKTOP_TEST_MENU=<file>: each time the file is there, the menu item whose id it names is pressed as a
  // person's click would (only when it is on, and once the app is ready: its menu made), and the file taken away; the log says which
  // and whether it was on: `test: menu <id>: on, pressed`, `off` (off, or the app not ready yet) or `no such item`. (D3 and D5 each
  // had one of these; one since D5 took main in, D3's words.)
  if (test && env.GALLERY_DESKTOP_TEST_MENU) {
    const timer = setInterval(() => {
      let id = null;
      try {
        id = fs.readFileSync(env.GALLERY_DESKTOP_TEST_MENU, "utf8").trim();
        fs.rmSync(env.GALLERY_DESKTOP_TEST_MENU, { force: true });
      } catch {
        return;
      }
      const item = ready ? Menu.getApplicationMenu()?.getMenuItemById(id) : null;
      const on = Boolean(item?.enabled);
      log(`test: menu ${id}: ${on ? "on, pressed" : !ready || item ? "off" : "no such item"}`);
      if (on) item.click();
    }, 200);
    timer.unref();
  }

  // While testing, GALLERY_DESKTOP_TEST_KEYS=<file>: the keys it names pressed on the first window (titlebar.cjs pressKeys).
  if (test && env.GALLERY_DESKTOP_TEST_KEYS) {
    const timer = setInterval(() => {
      let text = null;
      try {
        text = fs.readFileSync(env.GALLERY_DESKTOP_TEST_KEYS, "utf8");
        fs.rmSync(env.GALLERY_DESKTOP_TEST_KEYS, { force: true });
      } catch {
        return;
      }
      const window = galleryWindows()[0];
      if (window) titleBar.pressKeys(window, text);
    }, 200);
    timer.unref();
  }

  // A second start: its files are opened here (D5), this app's window brought forward (never while testing).
  app.on("second-instance", (_event, argv, cwd, additional) => {
    const said = Array.isArray(additional?.argv) ? additional.argv : argv;
    const target = requestedVersion(said);
    if (target) { requested = target; updateRequested = true; }
    const named = filesIn(said, { cwd: additional?.cwd ?? cwd, defaultApp: Boolean(process.defaultApp) });
    log(`second start: handed over${named.length ? `, ${named.length} file(s): ${named.join(", ")}` : ""}`);
    handFiles(named, "second start");
    if (!ready) return;
    offerUpdate(frontMain() ?? frontWindow());
    // Files: the window each goes to is brought forward as it is shown (showAddress), the small one among them, so that the main window
    // does not come forward first and then go behind it. None: the main window in front, or the session's opened again when only the
    // small window is open (or none), else a new one.
    if (!named.length) showMain();
  });

  app.whenReady().then(async () => {
    ready = true;
    words = wordsFor({ env, preferred: app.getPreferredSystemLanguages() });
    // The workbench's look as it last said it (desktop.json): the first window, its frame and buttons, as light or dark as the page.
    titleBar.setLook(state.look, "kept");
    windowState = createWindowState(files.window, log);
    // The small window's own place: the first time 880 by 760, centred on the screen the pointer is on
    miniState = createWindowState(files.miniWindow, log, { first: MINI_FIRST, home: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea });
    opener = require("./open.cjs").createOpener({ server, serverOrigin, show: showAddress, tell: tellNotOpened, words, log });
    secure({ serverOrigin, external, newWindow, opened: manage, test, log });
    const { createSpare } = require("./spare.cjs");
    const sparing = {
      log,
      // (while testing, GALLERY_DESKTOP_TEST_FREE_MB stands for the machine's free memory: what else runs on it decides nothing)
      ...(test && env.GALLERY_DESKTOP_TEST_FREE_MB ? { freeMemory: () => Number(env.GALLERY_DESKTOP_TEST_FREE_MB) * 1024 ** 2 } : {}),
      // The server the windows are on, when it answers now as its announcement says (nothing started)
      identity: async () => {
        const running = await server.found();
        return running?.ok && originOf(running.address) === serverOrigin() ? server.identity() : null;
      },
    };
    spare = createSpare({
      ...sparing,
      make: () => openWindowSafely(address, { kind: "mini", ready: true }),
      wanted: () => openedFiles === "mini" && answered && !quitting && Boolean(serverOrigin()) && galleryWindows().length > 0,
      busy: () => galleryWindows().some((window) => window.webContents.isLoading() || unseen.has(window.id)),
    });
    // The main window for a tab on its way out: made at once when a page says so, whatever else loads
    tabSpare = createSpare({
      ...sparing,
      name: "tab window",
      after: 0,
      again: 10_000,
      make: makeTabWindow,
      wanted: () => asking !== null && Date.now() < asking.until && answered && !quitting && Boolean(serverOrigin()) && galleryWindows().length > 0 && galleryWindows().length < MOST_WINDOWS,
    });
    // 检查更新… asks the app (desktop/main/updates.cjs, D4): GitHub by the updates' own way out (update-net.cjs), the app's version.
    const updateNet = require("./update-net.cjs").createUpdateNet({ net, session, env, log });
    const mac = process.platform === "darwin";
    const enabled = app.isPackaged && !test && !env.GALLERY_UPDATE_FEED &&
      (process.platform === "win32" || (mac && require("../package.json").gallerySigned === "yes"));
    installer = require("./install-update.cjs").createInstaller({
      version, enabled, dir: path.join(files.userData, "updates"), log, quit: () => app.quit(),
      fetchImpl: updateNet.fetch, updater: mac && enabled ? electron.autoUpdater : null,
    });
    require("./updates.cjs").registerUpdates({
      ipcMain, app, net: updateNet, trusted: (event) => askedBy(event), env,
      prepare: enabled ? latest => installer.request("download", latest) : null,
    });
    ipcMain.handle("gallery:install-update", (event, action, latest) => {
      if (!askedBy(event)) return { phase: "error", reason: "sender" };
      return installer.request(action, latest);
    });
    // 设置 › 文件关联: what opens each of Gallery's file types now, whether the system offers Gallery for them, and the page of its settings
    // that makes it the default (assoc.cjs, FA5).
    require("./assoc.cjs").registerAssoc({ ipcMain, app, trusted: (event) => askedBy(event), shell, log, test, env });
    // Files dragged out of the window (drag-out.cjs, 0.5.2): the paths checked against the registered folders, the system's drag started
    // only while the left button is held in that window; never while testing. Before the first window, so that its mouse is watched.
    require("./drag-out.cjs").registerDragOut({ ipcMain, app, webContents: electron.webContents, nativeImage: electron.nativeImage, trusted: (event) => askedBy(event), data, log, test });
    // macOS and Linux say the system is shutting down here (Windows says it to each window: close.cjs follow).
    if (process.platform !== "win32") closing.followShutdown(powerMonitor);
    // The crash buffer (localStorage) on disk within half a second, for an app ended by force (close.cjs keepStorage).
    closing.keepStorage();
    refreshMenu();
    log("ready");
    // The windows of the last start (session.json; a file that is no session: none), else one window. Files handed over for the small
    // window with Gallery not running: that window alone (0.5.4), the last start's held for the person's asking for Gallery
    // (showMain, the small window's back arrow) or for the next start.
    const last = kept.read();
    const alone = startsSmall({ files: pendingFiles.length, way: openedFiles }) ? openWindowSafely(null, { kind: "mini" }) : null;
    if (alone) {
      smallStart = alone.id;
      kept.hold(last);
      bringForward(alone);
      log(`window ${alone.id}: the small window alone, for ${pendingFiles.length} file(s): ${last.length} window(s) of the last start held`);
    } else if (!restoreWindows(last).length) openWindowSafely(null);
    if (askMove) {
      const moved = await askToMove();
      if (moved) return;
      first = server.ensure();
    }
    if (app.isPackaged && !test) {
      const record = path.join(files.userData, "installation.json");
      const previous = readJson(record);
      const installation = { resources: own.root, arch: process.arch, version };
      if (previous?.synced !== version) {
        writeJson(record, installation);
        // The packaged CLI, even when the server belongs to another distribution. No discovery of new agents.
        void server.run(["update", "--sync-skills", "--json"], { timeout: 45_000 }).then(result => {
          if (result.code !== 0) return log("update: Skill sync incomplete, retry on next launch");
          writeJson(record, { ...installation, synced: version });
        });
      } else if (previous.resources !== own.root || previous.arch !== process.arch) {
        writeJson(record, { ...installation, synced: version });
      }
    }
    const answer = await first;
    if (address === null) await arrive(answer); // the windows on the address before a named file's (open.cjs) is shown
    if (!answer.ok) log(`server: ${answer.message}`);
    answered = true;
    openFiles(process.platform === "darwin" ? "command line or Finder" : "command line");
  });

  async function askToMove() {
    const { response } = await dialog.showMessageBox({ type: "question", buttons: [words.move, words.dontMove], defaultId: 0, cancelId: 1, message: words.moveTitle, detail: words.moveBody });
    if (response === 0) {
      try {
        if (app.moveToApplicationsFolder()) return true;
      } catch (error) {
        log(`move: ${error.message}`);
      }
    }
    writeJson(files.state, { ...(readJson(files.state) ?? state), moveDeclined: true });
    return false;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  } catch {}
}
