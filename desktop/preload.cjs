"use strict";
// The one thing a page in the desktop app gets of the app: window.galleryDesktop (docs/desktop.md "The page's interface"). It runs in
// the top page of a Gallery window only (never in a document's frame), sandboxed, with no Node: it reads nothing and runs nothing
// itself, it asks the main process, which checks who asks (the top frame, the server's real origin, or the app's offline page).
//
// The workbench is the server's, and the server may be a newer Gallery than this app (an npm package newer than the desktop app
// serves both): the workbench uses only what is here and does as in a browser where something is missing. So nothing here is ever
// changed or taken away; what a later version adds raises apiVersion.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const said = (name) => process.argv.find((word) => word.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
const listening = new Map(); // command → the page's handlers

ipcRenderer.on("desktop:command", (_event, command) => {
  for (const handler of listening.get(command) ?? []) {
    try {
      handler();
    } catch (error) {
      console.error(error);
    }
  }
});

// A page whose origin is opaque is no Gallery page: a document's own HTML file, sent with a CSP sandbox at an address on the
// server's origin, opened at the top of a window. It gets nothing (the main process refuses it too: it judges the real origin). The
// app's own offline page, a data: page, is the one opaque page that has the interface (restartServer).
const opaque = globalThis.origin === "null" && location.protocol !== "data:";

// ---- D5 (stage D5: desktop/main/pdf.cjs, desktop/main/open.cjs) ---------------------------------------------------------------
// printPdf: a PDF the app makes itself where the server found no Chrome or Edge (apiVersion stays 1: the workbench asks for it by
// name, typeof … === "function"). Files of the system's dropped on the workbench (a drop no part of the page took: the import
// dialog's takes its own, a document's frame never gets here) are opened as 文件 › 打开文件… opens them; only a drop the person made
// (isTrusted), with no dialog of the page's open, and only their paths go to the main process, which checks each.
const desktopFiles = {
  /**
   * A PDF of `html` (an export's offline HTML, the server's own answer to the export as HTML) on `paper` ("A4", "A3", "Letter",
   * "Legal", "Tabloid") at `scale` (0.1–2), as the server's PDF export prints it: resolves to its bytes (a Uint8Array), or rejects
   * with an Error a person reads.
   */
  printPdf: async (options) => {
    const answer = await ipcRenderer.invoke("desktop:print-pdf", { html: String(options?.html ?? ""), paper: String(options?.paper ?? "A4"), scale: Number(options?.scale ?? 1) });
    if (!answer?.ok) throw new Error(String(answer?.message ?? "no PDF"));
    return answer.data;
  },
};
if (!opaque && /^https?:$/.test(location.protocol)) {
  const holdsFiles = (event) => event.isTrusted && Array.from(event.dataTransfer?.types ?? []).includes("Files");
  window.addEventListener("dragover", (event) => {
    if (!holdsFiles(event) || event.defaultPrevented) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("drop", (event) => {
    if (!holdsFiles(event) || event.defaultPrevented) return;
    event.preventDefault();
    if (document.querySelector('[aria-modal="true"]')) return;
    const paths = Array.from(event.dataTransfer.files, (file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return "";
      }
    }).filter(Boolean);
    if (paths.length) ipcRenderer.send("desktop:drop-files", paths);
  });
}
// -----------------------------------------------------------------------------------------------------------------------------------

// ---- D3: closing (desktop/main/close.cjs; docs/desktop.md "Closing, quitting, shutting down") ----------------------------------
// The main process asks the page before its window closes, the app quits or the system ends the session ("desktop:prepare-close",
// an id and { within, ending }); the page's handler answers, and the answer goes back as "desktop:prepared" with the same id. A page
// with no handler is never asked (it said nothing on "desktop:closing").
let closingHandler = null;
ipcRenderer.on("desktop:prepare-close", async (_event, id, ask) => {
  const within = Number.isFinite(ask?.within) ? ask.within : 5000;
  const ending = ask?.ending === true;
  let answer = null;
  try {
    answer = closingHandler ? await closingHandler(ending ? { within, ending } : { within }) : null;
  } catch (error) {
    console.error(error);
    answer = { saved: false, kept: false, reason: "error" };
  }
  // Only the three words the main process reads, as plain values.
  const plain = answer && typeof answer === "object"
    ? { saved: answer.saved === true ? true : answer.saved === false ? false : null, kept: answer.kept === true, reason: typeof answer.reason === "string" ? answer.reason.slice(0, 32) : "" }
    : null;
  ipcRenderer.send("desktop:prepared", id, plain);
});
const closing = {
  /**
   * Before this window closes, the app quits or the system ends the session, `handler({ within, ending })` is asked to hand in what
   * the page still waits to save, within `within` ms (`ending`: the system ends the session, the page ends a moment later: what is
   * not in its file put in this browser's storage first); it resolves to { saved: true } (all of it in its file) or { saved: false,
   * kept, reason } (`kept`: what is not in its file stays on this computer). Not saved, the app asks the person before it closes.
   * One handler: a later one takes its place. Returns the function that stops it.
   */
  onPrepareClose: (handler) => {
    if (typeof handler !== "function") throw new TypeError("onPrepareClose(handler): handler is not a function");
    closingHandler = handler;
    ipcRenderer.send("desktop:closing", true);
    return () => {
      if (closingHandler !== handler) return;
      closingHandler = null;
      ipcRenderer.send("desktop:closing", false);
    };
  },
  /**
   * Asks the person, as a window's close does (the same dialog, the same words, the same answer while testing), whether to close
   * a part of the page whose words are not all in their file: a tab of the workbench (TB5). `which` is "lost" (some of them neither
   * in their file nor on this computer) or "silent" (the page could not tell). Resolves true for 仍然关闭, false for 取消. Added
   * alongside apiVersion 1 (the workbench asks for it by name, and asks with its own dialog where it is missing).
   */
  confirmClose: (which) => ipcRenderer.invoke("desktop:confirm-close", which === "lost" ? "lost" : "silent").then((answer) => answer === true),
};

// ---- the window's title bar (desktop/main/titlebar.cjs; docs/desktop.md "The title bar") -------------------------------------------
// On Windows and macOS the window has no title bar of the system's: the page's top bar is it (its empty parts drag the window, the
// window's buttons are drawn over one end of it: `env(titlebar-area-*)`, navigator.windowControlsOverlay). `titleBar` says so, and
// setTitleBar tells the app the look the buttons should take. Added after apiVersion 1 was out, alongside it (nothing above changed).
const frame = {
  /**
   * "overlay": the page draws the window's title bar, the window's buttons over its top bar (Windows: the right end; macOS: the
   * traffic lights at the left); "native": the system's title bar is there (Linux), the page draws none.
   */
  titleBar: said("gallery-title-bar") === "overlay" ? "overlay" : "native",
  /**
   * The look of the window's buttons: { symbolColor: "#rrggbb" (the color of their symbols, the page's light or dark look),
   * height: the top bar's height in CSS pixels (both Windows only), theme: "light", "dark" or "system" (the page's look, which
   * the app takes for its own: the window's frame, the menus; Windows and macOS), menu: true when the page has a menu of its own for a
   * right click on what drags the window (Windows, where the system's window menu came up there and the page heard nothing: it gets a
   * `contextmenu` instead) }. Elsewhere nothing happens.
   */
  setTitleBar: (options) => {
    const text = (value) => (typeof value === "string" ? value.slice(0, 16) : undefined);
    const plain = options && typeof options === "object" ? { symbolColor: text(options.symbolColor), height: Number(options.height), theme: text(options.theme), menu: options.menu === true } : null;
    if (plain) ipcRenderer.send("desktop:title-bar", plain);
  },
};

// ---- TB8: the window's tabs kept across a restart, files opened as tabs (desktop/main/session.cjs; docs/desktop.md "Tabs kept
// across a restart") ----------------------------------------------------------------------------------------------------------------
// Added alongside apiVersion 1 (the workbench asks for each by name; without them a restart opens one tab, and a file opened from the
// system takes the window's address as before). What the page sends is JSON text of at most MOST_TABS_BYTES; the main process checks
// who sends it and normalizes it, and never reads a word of it as a path.
const MOST_TABS_BYTES = 256 * 1024;
let addressHandler = null;
ipcRenderer.on("desktop:open-address", (_event, address) => {
  if (!addressHandler || typeof address !== "string") return;
  try {
    addressHandler(address);
  } catch (error) {
    console.error(error);
  }
});
const windowTabs = {
  /**
   * This window's tabs as they are now ({ v, active, tabs: [{ kind, slug, face?, title?, view? }] }: the workbench's state/tabs.ts
   * serialize), kept for the next start of the app. Returns whether they were sent (false: not JSON, or larger than 256 KB).
   */
  saveTabs: (saved) => {
    let text = "";
    try {
      text = JSON.stringify(saved ?? null);
    } catch {
      return false;
    }
    if (typeof text !== "string" || new TextEncoder().encode(text).length > MOST_TABS_BYTES) return false;
    ipcRenderer.send("desktop:save-tabs", text);
    return true;
  },
  /** Resolves to this window's tabs as the app kept them (the last start's, or what this window last sent), or null. */
  takeTabs: () => ipcRenderer.invoke("desktop:take-tabs").then((answer) => (answer && typeof answer === "object" ? answer : null), () => null),
  /**
   * `handler(address)` is given the address of a file opened from the system (文件 › 打开文件…, a second start, a drop, Finder) in
   * this window, to open in a tab (the workbench's own address, its #… naming the document); while nothing listens the window's
   * address is changed to it instead. One handler: a later one takes its place. Returns the function that stops listening.
   */
  onOpenAddress: (handler) => {
    if (typeof handler !== "function") throw new TypeError("onOpenAddress(handler): handler is not a function");
    addressHandler = handler;
    ipcRenderer.send("desktop:open-address-listen", true);
    return () => {
      if (addressHandler !== handler) return;
      addressHandler = null;
      ipcRenderer.send("desktop:open-address-listen", false);
    };
  },
};

// ---- FA5, 0.5.2: 设置 › 文件关联 (desktop/main/assoc.cjs; docs/desktop.md "Opening files from the system") ---------------------------------
// What the system opens Gallery's kinds of files with now, whether it offers Gallery for them, and a way to its settings page where the
// person makes Gallery the default. Added alongside apiVersion 1 (the workbench asks for each by name). Nothing the page sends is more
// than the language its page speaks and the file its active tab shows; the main process checks who asks.
const fileAssociation = {
  /**
   * Resolves to { platform, registered: true | false | null, types: [{ ext, name, icon }], canOpenSettings, defaults }: whether this app
   * is among the programs the system offers for Gallery's files (the installer's registration on Windows, the package's Info.plist on
   * macOS; false for an app run from source), the files, each type named in `language` ("zh" or "en"), whether there is a settings
   * page to open, and what the system opens each extension with now (`defaults`: { ok, exts: { [ext]: { type, app: { name, gallery } |
   * null, offered } }, file }, null where nothing is asked). `file`, a whole path (macOS only: the app that opens that very file, which
   * may be its own choice). Only reads. Null when the main process does not answer.
   */
  fileTypes: (language, file) => ipcRenderer.invoke("desktop:file-types", typeof language === "string" ? language.slice(0, 16) : "", typeof file === "string" ? file.slice(0, 4096) : null).then((answer) => (answer && typeof answer === "object" ? answer : null), () => null),
  /**
   * Opens the system's Settings page that lists Gallery's file types (Windows: 设置 › 应用 › 默认应用 for Gallery), where the person
   * makes Gallery the default for any of them; Gallery changes no default itself. Resolves to whether the page was handed over (false:
   * nothing to open, on macOS and where Gallery is not registered).
   */
  openDefaultApps: () => ipcRenderer.invoke("desktop:open-default-apps").then((answer) => answer === true, () => false),
};

// ---- import-pictures: 导入 by a file's path (docs/desktop.md "The page's interface", "Importing a file with its pictures") ----------
// The real path of a file the person dropped on the page or chose in its file dialog (webUtils.getPathForFile; "" for a File the page
// made itself, or one no file of the disk holds), for the workbench's 导入 to hand the server a Markdown or HTML file by its path, so
// that the server reads the pictures it names beside it (src/transfer/disk-pictures.mjs: its folder and the folders in it alone, the
// route's token and origin as every import's). Added alongside apiVersion 1 (the workbench asks for it by name; without it, or with
// no path, the file is uploaded as a browser's is).
const importPaths = {
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
};

// ---- 0.5.2: the small window, a tab moved to another window (desktop/main/windows.cjs; docs/desktop.md "The small window") -------
// Added with apiVersion 3, alongside the rest (nothing above changed; the workbench asks for each by name, and does as before where
// one is missing). The window's kind is the main process's, given as it made the window (--gallery-window): the page cannot change it.
// An address the page gives is the workbench's own on the server or nothing (the main process checks it: rules.cjs workbenchAddress).
const asAddress = (address) => (typeof address === "string" ? address.slice(0, 8193) : "");
const asPoint = (at) => (at && typeof at === "object" ? { x: Number(at.x), y: Number(at.y) } : null);
const windowKinds = {
  /** "main" (a window with the sidebar) or "mini" (the small window the system's files open in when 设置 says so). */
  // (a window made as the small one, kept ready, may be a main one by the time this page loads: 0.5.4, index.cjs makeTabWindow)
  windowKind: said("gallery-window") === "mini" && ipcRenderer.sendSync("desktop:window-kind") === "mini" ? "mini" : "main",
  /**
   * Opens a main window of its own on `address` (the workbench's own on the server: its origin, the path /, its ?… and #…), made by
   * the app with nothing of this page's (no opener, an empty session storage). `at` ({ x, y }: the page's screenX and screenY, a tab let
   * go there) is where it opens (on a screen whatever the point); without it, as a window a page opens. Resolves to whether it was made
   * (false: another address, asked again within half a second, or 20 Gallery windows open).
   */
  openWindow: (address, at) => ipcRenderer.invoke("desktop:open-window", asAddress(address), asPoint(at)).then((answer) => answer === true, () => false),
  /**
   * Shows `address` (as openWindow's) in the main window: the one most recently used; none open, the last one closed opened again with
   * its tabs, else a new one; given as a file is (a tab where the workbench listens, onOpenAddress), the window brought forward.
   * Resolves to whether it was given.
   */
  toMainWindow: (address) => ipcRenderer.invoke("desktop:to-main", asAddress(address)).then((answer) => answer === true, () => false),
  /** Closes this window as its close button does (the page is asked first: onPrepareClose). */
  closeWindow: () => {
    ipcRenderer.send("desktop:close-window");
  },
  /** Resolves to where the files the system hands over open: "tab" (a tab of the main window) or "mini" (the small window). */
  openedFiles: () => ipcRenderer.invoke("desktop:opened-files").then((answer) => (answer === "mini" ? "mini" : "tab"), () => "tab"),
  /** Sets it ("tab" or "mini"; anything else is refused), kept by the app for its next starts. Resolves to whether it was set. */
  setOpenedFiles: (way) => ipcRenderer.invoke("desktop:set-opened-files", way === "mini" || way === "tab" ? way : "").then((answer) => answer === true, () => false),
};

// ---- 0.5.4: the small window kept ready (desktop/main/spare.cjs; docs/desktop.md "The small window kept ready") ----------------------
// Added with apiVersion 5, alongside the rest (nothing above changed; the workbench asks for it by name).
const spareWindow = {
  /**
   * What this window shows now, said by a small window's page: "nothing" (it stands with no document, listening with onOpenAddress: a
   * window kept ready may be given a file) or "document" (what it was given is drawn: a window waiting for that is shown). Anything
   * else is not sent; a page that never says either is shown and left as before.
   */
  windowShows: (what) => {
    if (what === "nothing" || what === "document") ipcRenderer.send("desktop:window-shows", what);
  },
  /**
   * A tab is on its way out of this window (dragged to the window's edge, its menu open), so that a main window is made ready for it
   * now, unseen, on `address` (as openWindow's, with ?waiting=… in it: the workbench opens nothing there until it is given an address);
   * or no longer (null: back in the window, Esc, the menu closed). openWindow then takes that one. Said for nothing, it costs a window
   * nobody sees for some seconds. Added with apiVersion 6 (docs/desktop.md "The main window made ready for a tab").
   */
  readyWindow: (address) => {
    ipcRenderer.send("desktop:ready-window", asAddress(address));
  },
};

// ---- 0.5.2: files dragged out of the window (desktop/main/drag-out.cjs; docs/desktop.md "Dragging files out") ---------------------
// Added with apiVersion 4, alongside the rest (nothing above changed; the workbench asks for both by name and, where one is missing,
// does as in a browser: a row dragged out of the window fades and nothing leaves). The page gives paths alone; the main process
// checks each against the registered folders and starts the system's drag only while the left button is held in this window.
const MOST_DRAGGED = 500;
const fileDrags = {
  /**
   * As a drag of the sidebar starts: the whole paths of what it carries (at most 500, each at most 4096 characters) checked for a drag
   * out of the window. Resolves to { id, paths } (the real paths the system's drag will carry, kept 60 s) or { refused, name? }
   * (why, and the last name of the path refused); null when the main process does not answer.
   */
  prepareFileDrag: (paths) => {
    const given = Array.isArray(paths) ? paths.slice(0, MOST_DRAGGED + 1).map((each) => (typeof each === "string" ? each.slice(0, 4097) : "")) : [];
    return ipcRenderer.invoke("desktop:prepare-file-drag", given).then((answer) => (answer && typeof answer === "object" ? answer : null), () => null);
  },
  /**
   * As the pointer leaves the window with the button held: the system's drag of what prepareFileDrag checked (its `id`). Resolves to
   * { ended: true } once it is over (Windows), { started: true } as it starts (macOS), or { refused } when it did not start; null when
   * the main process does not answer.
   */
  startFileDrag: (id) => ipcRenderer.invoke("desktop:start-file-drag", typeof id === "string" ? id.slice(0, 64) : "").then((answer) => (answer && typeof answer === "object" ? answer : null), () => null),
};

if (!opaque) contextBridge.exposeInMainWorld("galleryDesktop", {
  ...desktopFiles, // D5
  ...importPaths, // import-pictures
  ...closing, // D3
  ...frame, // the title bar
  ...windowTabs, // TB8
  ...fileAssociation, // FA5
  ...windowKinds, // 0.5.2's windows
  ...fileDrags, // 0.5.2's drag out
  ...spareWindow, // 0.5.4's small window kept ready
  /** The shape of this interface: 1 is the first (0.5.0), 2 added skillCommand, 3 the windows' six (0.5.2), 4 the drag out's two (0.5.2), 5 windowShows (0.5.4), 6 readyWindow (0.5.4). Only ever raised, as functions are added. */
  apiVersion: 6,
  /** The installed app supplies a command string for the clipboard, never a shell execution API. */
  skillCommand: () => ipcRenderer.invoke("desktop:skill-command").then(value => typeof value === "string" ? value : null, () => null),
  /** The desktop app's own version (the server's may be newer: GET /__gallery/about says that one). */
  version: said("gallery-desktop-version"),
  /** "win32", "darwin" or "linux". */
  platform: process.platform,
  /** The chip the app is built for: "x64" or "arm64" (the installer to download is chosen by it). */
  arch: process.arch,
  /**
   * Opens one of Gallery's pages on GitHub (https://github.com/Heycys/gallery/…: a release, an installer to download) in the
   * system's browser; resolves to whether it was given (any other address: false).
   */
  openExternal: (url) => ipcRenderer.invoke("desktop:open-external", String(url)),
  /**
   * Whether there is a newer Gallery for this app (desktop/main/updates.cjs; docs/desktop.md "Check for updates"): { now: true } asks
   * GitHub at once, without it the answer of the last day is given. Resolves to what GET /__gallery/updates answers.
   */
  checkUpdates: (options) => ipcRenderer.invoke("gallery:check-updates", { now: Boolean(options?.now) }),
  installUpdate: (action, latest) => ipcRenderer.invoke("gallery:install-update", action, latest),
  /**
   * Starts the background service when it does not run (it was stopped, it could not start), and brings the windows back to it:
   * resolves to { ok: true, address } or { ok: false, message }.
   */
  restartServer: () => ipcRenderer.invoke("desktop:restart-server"),
  /**
   * Listens for a command of the app's menu: "new-document", "add-folder", "check-updates", "go-back", "go-forward", "quick-open", and the
   * window's tabs' "new-tab", "reopen-tab", "close-tab", "next-tab", "prev-tab", and the split view's "split-right", "swap-split", "close-split", "focus-left", "focus-right". The item is on only while the page listens for it. Returns the function
   * that stops listening.
   */
  onCommand: (command, handler) => {
    const name = String(command);
    if (typeof handler !== "function") throw new TypeError("onCommand(command, handler): handler is not a function");
    const handlers = listening.get(name) ?? new Set();
    listening.set(name, handlers);
    handlers.add(handler);
    if (handlers.size === 1) ipcRenderer.send("desktop:listen", name, true);
    return () => {
      if (!handlers.delete(handler) || handlers.size) return;
      listening.delete(name);
      ipcRenderer.send("desktop:listen", name, false);
    };
  },
});
