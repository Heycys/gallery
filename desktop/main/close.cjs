"use strict";
// Closing a window, quitting the app, the system ending the session (docs/desktop.md "Closing, quitting, shutting down"; plan 1.6,
// stage D3): what the open document still waits to save is handed in first, and nothing typed is lost unsaid.
//
//   - A window's close (its button, 关闭窗口, the taskbar's 关闭窗口, Ctrl+W) is held back (`close`'s preventDefault) while its
//     page is asked (`desktop:prepare-close`, the preload's onPrepareClose: the workbench's session/guard.ts closeReport) to hand in
//     what waits, for PREPARE_WITHIN at most; then
//       - saved (nothing waits): the window closes;
//       - not saved (the server stopped, the file kept busy, no answer in time): a dialog says so, and whether the words stay on this
//         computer (the editor's crash buffer, written back when the document opens again) or would be lost; 仍然关闭 closes, 取消
//         keeps the window (while testing nothing is shown: GALLERY_DESKTOP_TEST_CONFIRM=close answers 仍然关闭, anything else 取消,
//         and the log says so);
//       - a page that does not take part (the offline page, a page of another Gallery that has no onPrepareClose): it closes, and its
//         own beforeunload decides (below).
//   - Quitting (⌘Q, the menu's 退出, 退出并停止后台服务, the test's): `before-quit` is held back the same way while every window's page is
//     asked at once; one 取消 keeps them all, and the app runs on.
//   - A tab of the workbench closed (its ×, Ctrl/⌘+W with tabs): the workbench asks its document itself as above, and where some
//     words are in neither their file nor this computer, or it cannot tell, it asks the person through this same dialog
//     ("desktop:confirm-close", the preload's confirmClose): its words, its answer while testing.
//   - Electron shows no dialog for a page's beforeunload, it quietly keeps the page (`will-prevent-unload`): during a close decided
//     above, or the session ending, the page is let go (its crash buffer has what waits); otherwise (a reload, a page that took no part)
//     the app asks as Chrome would ("leave this page?"), a dialog that answers 取消 while testing.
//   - Words kept and never handed in (the app ended by force, a crash): the editor's crash buffer, in localStorage, which the app
//     has Chromium write to disk every STORAGE_EVERY (keepStorage), not a few seconds after it changed.
//   - The system ending the session: on Windows the first window's `query-session-end` asks every page at once to put what waits in
//     this browser's storage first (the crash buffer) and then hand it in, and holds its answer back SESSION_HOLD while that storage
//     is written to disk (no dialog, never "this app is preventing shutdown"); `session-end` writes it again. Windows sends
//     WM_ENDSESSION as soon as every program has answered, and the app's pages end with it (Chromium ends its child processes then:
//     measured, the review of D3, its #1), so what a page has not handed in by then is what its crash buffer has. On macOS and Linux
//     powerMonitor's `shutdown` holds the shutdown back for SHUTDOWN_WITHIN while the pages hand in what waits, then quits.
//
//   - A hidden window printing a PDF (pdf.cjs, D5) is no Gallery window: none of the above asks it or waits for it (`windows`), and
//     index.cjs ends it once the last Gallery window has closed (a PDF nobody is left to take; it would keep the app from quitting).
//
// No Electron is required here: index.cjs passes what it uses, and tests/unit/desktop-close.mjs runs it with stand-ins.

/** How long a page has to hand in what waits as its window closes or the app quits (ms): more than a switch of documents' 1.5 s. */
const PREPARE_WITHIN = 5000;
/** The same as the system ends the session: within what Windows and macOS give an app before they end it. */
const SHUTDOWN_WITHIN = 2500;
/** How much longer than its time the main process waits for the page's answer (the message both ways, a page busy a moment). */
const GRACE = 1500;
/** How long a query-session-end counts as the session ending (another program may cancel it): no dialog meanwhile. */
const QUERY_ENDING_MS = 60_000;
/**
 * How long the first query-session-end holds its answer back (ms), the storage written to disk every SESSION_FLUSH_EVERY meanwhile,
 * while the pages put what waits in it: Windows sends WM_ENDSESSION as soon as every program has answered, and the pages end with it.
 * Well within the 5 s after which Windows says a program holds the shutdown up; the main process does nothing else meanwhile.
 */
const SESSION_HOLD = 600;
const SESSION_FLUSH_EVERY = 50;
/**
 * How often the pages' storage is written to disk (keepStorage): Chromium writes localStorage, where the editor keeps its crash
 * buffer, a few seconds after a change, so an app ended by force (or a crash) a second after typing lost the words it had kept
 * (desktop/tests/close.mjs case 4, before this).
 */
const STORAGE_EVERY = 500;

/**
 * A page's answer as the main process takes it: { saved: true } (nothing waits: all of it in its file), { saved: false, kept,
 * reason } (some of it is not in its file; `kept`: it stays on this computer, the editor's crash buffer), or null (no answer of that
 * shape: taken as not known).
 */
function closeAnswer(raw) {
  if (!raw || typeof raw !== "object") return null;
  const reason = typeof raw.reason === "string" ? raw.reason.replace(/[^\w-]/g, "").slice(0, 32) : "";
  // Saved with a reason: nothing waits, and what the page's cards hold it keeps on this computer (`held`): said so in the log.
  if (raw.saved === true) return { saved: true, kept: true, reason };
  if (raw.saved !== false) return null;
  return { saved: false, kept: raw.kept === true, reason };
}
/** Answers that say the page cannot tell (`timeout`: it did not answer in its time; `unsure`: words sent, their answer not come). */
const UNSURE = new Set(["timeout", "unsure"]);

/**
 * What a close does with what the page said (`said`: prepare()'s): "go" (closed: nothing waits, or the page takes no part, or the
 * session is ending), else the dialog's case: "kept" (not all of it in its file, all of it on this computer), "lost" (some of it in
 * neither), "silent" (no answer in time).
 */
function closeCase(said, { ending = false } = {}) {
  if (ending || !said?.asked) return "go";
  if (!said.answer) return "silent";
  if (said.answer.saved) return "go";
  if (UNSURE.has(said.answer.reason)) return "silent";
  return said.answer.kept ? "kept" : "lost";
}

/**
 * The closing of the app's windows. `app`, `BrowserWindow`, `ipcMain`, `dialog`, `powerMonitor` are Electron's (powerMonitor only
 * once ready); `trusted(event)` the app's sender check (index.cjs askedBy); `words` the dialog's (words.cjs; or a function giving them); `flushStorage()` writes
 * the pages' storage to disk now; `onQuitCancelled()` when a quit was kept back (退出并停止后台服务 then forgets the stopping);
 * `windows()` the app's Gallery windows (index.cjs galleryWindows: never a hidden window printing a PDF, pdf.cjs, which has no page
 * to ask and is no window of the person's), the windows a quit, the session ending and a shutdown ask (every window when not given).
 * Returns { follow(window) } (every Gallery window, as it is made), `ending()`.
 */
function createClosing({ app, BrowserWindow, ipcMain, dialog, trusted, words, log, test = false, env = process.env, flushStorage = () => {}, onQuitCancelled = () => {},
  windows = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed()),
  within = PREPARE_WITHIN, shutdownWithin = SHUTDOWN_WITHIN, grace = GRACE, sessionHold = SESSION_HOLD, clock = Date.now }) {
  const listening = new Set(); // web contents ids whose page listens (onPrepareClose)
  const asked = new Map(); // ask id → { contents id, finish }
  const passed = new Map(); // window id → "decided" (closed as decided: its beforeunload let go) or "unknown" (its page took no part)
  const running = new Map(); // window id → the close under way
  let serial = 0;
  let quitPassedUntil = 0; // a quit decided: let through until then (a quit something else kept back is asked again after)
  let quitting = null;
  let endingUntil = 0;
  let endingAsked = -Infinity; // when the pages were last asked as the session ends (the first window's query-session-end)
  const ending = () => clock() < endingUntil;
  const wordsNow = () => (typeof words === "function" ? words() : words); // the words of the language read once ready

  ipcMain.on("desktop:closing", (event, on) => {
    if (!trusted(event)) return;
    if (on === true) listening.add(event.sender.id);
    else listening.delete(event.sender.id);
  });
  ipcMain.on("desktop:prepared", (event, id, raw) => {
    const waiting = asked.get(id);
    if (!waiting || waiting.contents !== event.sender?.id || !trusted(event)) return;
    // null: the page has no handler (any more): it takes no part, as one never asked.
    waiting.finish(raw == null ? { asked: false } : { asked: true, answer: closeAnswer(raw) });
  });
  // A tab of the workbench closed with words not all in their file (the preload's confirmClose; the workbench's state/tabGuard.ts):
  // the page asked its own document already, and asks the person here as a window's close asks, the same dialog and words
  // (`which`: "lost" or "silent"; anything else is "silent"), answered as GALLERY_DESKTOP_TEST_CONFIRM says while testing. Only a
  // trusted page is answered, false for any other (nothing shown).
  ipcMain.handle?.("desktop:confirm-close", async (event, which) => {
    if (!trusted(event)) return false;
    const window = windows().find((each) => !each.isDestroyed() && each.webContents === event.sender) ?? null;
    const kind = which === "lost" ? "lost" : "silent";
    log(`close: a tab of window ${window?.id ?? "?"}: not all of it saved (${kind}), the person asked`);
    const go = await ask(window, "close", kind);
    log(`close: a tab of window ${window?.id ?? "?"}: ${go ? "closed (仍然关闭)" : "kept open (取消)"}`);
    return go;
  });

  /**
   * Asks `window`'s page to hand in what waits, within `time` ms (`ending`: the session ends, what waits put in this browser's
   * storage first): { asked: false } (it takes no part), { asked: true, answer } (null: no answer in time).
   */
  function prepare(window, time = within, { ending: endingNow = false } = {}) {
    if (!window || window.isDestroyed()) return Promise.resolve({ asked: false });
    const windowId = window.id;
    const contents = window.webContents;
    if (contents.isDestroyed() || !listening.has(contents.id) || contents.isCrashed?.()) return Promise.resolve({ asked: false });
    const id = ++serial;
    const started = clock();
    return new Promise((resolve) => {
      const finish = (said) => {
        if (!asked.has(id)) return;
        asked.delete(id);
        clearTimeout(timer);
        log(`close: window ${windowId}: ${said.asked ? (said.answer ? (said.answer.saved ? (said.answer.reason ? `nothing waits (${said.answer.reason}: what its cards hold kept on this computer)` : "all of it saved") : `not all of it saved (${said.answer.reason || "?"}, ${said.answer.kept ? "kept on this computer" : "not kept"})`) : "no answer in time") : "its page went"} after ${clock() - started} ms`);
        resolve(said);
      };
      const timer = setTimeout(() => finish({ asked: true, answer: null }), time + grace);
      asked.set(id, { contents: contents.id, finish });
      try {
        contents.send("desktop:prepare-close", id, endingNow ? { within: time, ending: true } : { within: time });
      } catch {
        finish({ asked: false });
      }
    });
  }
  // The asks of a page that went (crashed, navigated, closed): answered as taking no part.
  function forget(contentsId) {
    listening.delete(contentsId);
    for (const [, waiting] of asked) if (waiting.contents === contentsId) waiting.finish({ asked: false });
  }

  /** The dialog of a close or a quit (`kind`) that `closeCase` says is to ask: resolves true for 仍然关闭 (仍然退出). */
  async function ask(window, kind, which) {
    const words = wordsNow();
    const buttons = [kind === "quit" ? words.quitAnyway : words.closeAnyway, words.cancel];
    const detail = which === "kept" ? words.unsavedKept : which === "lost" ? words.unsavedLost : words.unsavedSilent;
    if (test) {
      const go = env.GALLERY_DESKTOP_TEST_CONFIRM === "close";
      log(`dialog unsaved (${which}) not shown (testing): answered ${go ? buttons[0] : buttons[1]}`);
      return go;
    }
    const options = { type: "warning", buttons, defaultId: 1, cancelId: 1, noLink: true, message: words.unsavedTitle, detail };
    const { response } = await (window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
    return response === 0;
  }

  /** Whether `window` may close now (asked, answered, perhaps the dialog); marks it passed when it may. */
  async function settle(window, kind, time = within) {
    const id = window.id;
    const said = await prepare(window, time);
    const which = closeCase(said, { ending: ending() });
    if (which !== "go" && !(await ask(window, kind, which))) {
      log(`close: window ${id}: kept open (取消)`);
      return false;
    }
    if (!window.isDestroyed()) {
      passed.set(id, said.asked ? "decided" : "unknown");
      // A pass left from a close that never happened (something else kept the window) is not taken by a later one.
      setTimeout(() => { if (!window.isDestroyed()) passed.delete(id); }, 15_000).unref?.();
    }
    return true;
  }

  /** Every Gallery window, as it is made (index.cjs manage). */
  function follow(window) {
    const id = window.id;
    const contents = window.webContents;
    const contentsId = contents.id;
    window.on("close", (event) => {
      if (passed.has(id) || ending()) return;
      event.preventDefault();
      if (running.has(id)) return;
      const close = settle(window, "close").then((go) => {
        running.delete(id);
        if (go && !window.isDestroyed()) window.close();
      }, (error) => {
        running.delete(id);
        log(`close: window ${id}:`, error);
      });
      running.set(id, close);
    });
    contents.on("will-prevent-unload", (event) => {
      const pass = passed.get(id);
      if (pass === "decided" || ending()) {
        log(`close: window ${id}: its page held on to it (something waits), let go as decided`);
        event.preventDefault();
        return;
      }
      // A page that took no part in a close, or another unload (a reload): asked as Chrome asks, at once (the unload waits on it).
      const words = wordsNow();
      const buttons = [words.leaveAnyway, words.cancel];
      let go = false;
      if (test) {
        go = env.GALLERY_DESKTOP_TEST_CONFIRM === "close";
        log(`dialog leave not shown (testing): answered ${go ? buttons[0] : buttons[1]}`);
      } else {
        go = dialog.showMessageBoxSync(window, { type: "warning", buttons, defaultId: 1, cancelId: 1, noLink: true, message: words.leaveTitle, detail: words.leaveDetail }) === 0;
      }
      if (go) event.preventDefault();
      else {
        log(`close: window ${id}: its page kept (取消)`);
        quitPassedUntil = 0;
      }
    });
    // The page replaced by another (the top frame's navigation committed, or Chromium's error page in its place). Not as a navigation
    // starts: one the app keeps from happening (security.cjs will-navigate: another site, a document's own file) leaves the page where
    // it is, still listening, and a close then still asks it.
    contents.on("did-navigate", () => forget(contentsId));
    contents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) forget(contentsId);
    });
    contents.on("render-process-gone", () => forget(contentsId));
    contents.on("destroyed", () => forget(contentsId));
    window.on("closed", () => {
      passed.delete(id);
      running.delete(id);
    });
    // The system ending the session (Windows): every page asked at once (the first window's query: Windows asks the windows one
    // after another, and sends WM_ENDSESSION, which ends the pages, as soon as the last has answered), the storage written to disk
    // while the answer is held back a moment (SESSION_HOLD), never so long that Windows would say the app holds the shutdown up.
    window.on("query-session-end", (event) => {
      endingUntil = Math.max(endingUntil, clock() + QUERY_ENDING_MS);
      const now = clock();
      const first = now - endingAsked > shutdownWithin + grace;
      log(`session: query-session-end (${(event?.reasons ?? []).join(", ") || "?"}): ${first ? "the pages put what waits in this computer's storage and hand it in, nothing asked" : "the pages asked already"}`);
      if (!first) return;
      endingAsked = now;
      flush();
      const open = windows().filter((each) => !each.isDestroyed() && !each.webContents.isDestroyed() && listening.has(each.webContents.id));
      for (const each of open) void prepare(each, shutdownWithin, { ending: true }).then(flush);
      if (open.length) hold(sessionHold);
    });
    window.on("session-end", (event) => {
      endingUntil = Infinity;
      log(`session: session-end (${(event?.reasons ?? []).join(", ") || "?"})`);
      flush();
    });
  }
  function flush() {
    try {
      flushStorage();
    } catch (error) {
      log("close: storage not flushed:", error);
    }
  }
  // The main process held for `ms` (nothing else of it runs: the pages and the storage go on in their own processes and threads),
  // the storage written to disk every SESSION_FLUSH_EVERY.
  function hold(ms) {
    if (!(ms > 0)) return;
    const cell = new Int32Array(new SharedArrayBuffer(4));
    const end = Date.now() + ms;
    for (let left = ms; left > 0; left = end - Date.now()) {
      Atomics.wait(cell, 0, 0, Math.min(SESSION_FLUSH_EVERY, left));
      flush();
    }
    log(`session: held ${ms} ms, the storage written to disk meanwhile`);
  }

  // ---- quitting ---------------------------------------------------------------------------------------------------------------
  app.on("before-quit", (event) => {
    const open = windows().filter((window) => !window.isDestroyed() && !passed.has(window.id));
    if (clock() < quitPassedUntil || ending() || !open.length) {
      log("before-quit");
      return;
    }
    event.preventDefault();
    if (quitting) return;
    log(`before-quit: ${open.length} window(s) hand in what waits first`);
    quitting = (async () => {
      const said = await Promise.all(open.map((window) => prepare(window)));
      for (const [index, window] of open.entries()) {
        const which = closeCase(said[index], { ending: ending() });
        if (which !== "go" && !(await ask(window, "quit", which))) return false;
      }
      for (const [index, window] of open.entries()) if (!window.isDestroyed()) passed.set(window.id, said[index].asked ? "decided" : "unknown");
      return true;
    })().then((go) => {
      quitting = null;
      if (!go) {
        log("quit: kept back (取消)");
        for (const window of open) if (!window.isDestroyed()) passed.delete(window.id);
        onQuitCancelled();
        return;
      }
      quitPassedUntil = clock() + 15_000;
      app.quit();
    }, (error) => {
      quitting = null;
      log("quit:", error);
      onQuitCancelled();
    });
  });

  /** macOS, Linux: the system shuts down (powerMonitor's `shutdown`, once ready): held back while the pages hand in what waits, then quit. */
  function followShutdown(powerMonitor) {
    powerMonitor.on("shutdown", (event) => {
      endingUntil = Infinity;
      event.preventDefault();
      log("session: shutdown: the pages hand in what waits, then quit");
      const open = windows().filter((window) => !window.isDestroyed());
      Promise.all(open.map((window) => prepare(window, shutdownWithin, { ending: true }))).finally(() => {
        flush();
        quitPassedUntil = Infinity;
        app.quit();
      });
    });
  }

  /** Writes the pages' storage to disk every STORAGE_EVERY from now (once ready: the session is not there before). */
  function keepStorage(every = STORAGE_EVERY) {
    const timer = setInterval(() => {
      try {
        flushStorage();
      } catch {}
    }, every);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  return { follow, followShutdown, keepStorage, prepare, ending };
}

module.exports = { createClosing, closeAnswer, closeCase, PREPARE_WITHIN, SHUTDOWN_WITHIN, GRACE, SESSION_HOLD };
