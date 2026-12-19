import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

// The desktop app's closing (desktop/main/close.cjs; docs/desktop.md
// "Closing, quitting, shutting down"), with stand-ins for Electron's app, windows, ipcMain and dialog: a window's close and the app's
// quit held back while the page hands in what waits; closed at once when all of it is saved; the dialog when it is not (kept on this
// computer, lost, no answer in time), its 取消 keeping the window (the quit), 仍然关闭 closing it; while testing no dialog at all
// (GALLERY_DESKTOP_TEST_CONFIRM answers); a page that takes no part closed, its beforeunload asked as Chrome asks; an answer from
// another page or an untrusted sender ignored; the session ending: nothing asked, the storage flushed; keepStorage; a tab of the
// workbench closed (desktop:confirm-close: the same dialog and words on the asking window, its answer; while testing none). The window
// itself is desktop/tests/close.mjs's.

const require = createRequire(import.meta.url);
const { createClosing, closeAnswer, closeCase } = require("../../desktop/main/close.cjs");
const { WORDS } = require("../../desktop/main/words.cjs");

// ---------- the answers ----------

assert.deepEqual(closeAnswer({ saved: true, kept: false, reason: "" }), { saved: true, kept: true, reason: "" }, "saved: kept as well");
assert.deepEqual(closeAnswer({ saved: true, reason: "held" }), { saved: true, kept: true, reason: "held" }, "saved, its cards' words kept on this computer: the reason kept for the log");
assert.deepEqual(closeAnswer({ saved: false, kept: true, reason: "offline" }), { saved: false, kept: true, reason: "offline" });
assert.deepEqual(closeAnswer({ saved: false, reason: "un<kept>!" }), { saved: false, kept: false, reason: "unkept" }, "kept only when said; the reason a word");
assert.equal(closeAnswer(null), null);
assert.equal(closeAnswer({ saved: "yes" }), null, "no answer of the shape");
assert.equal(closeCase({ asked: false }), "go", "a page that takes no part");
assert.equal(closeCase({ asked: true, answer: { saved: true } }), "go");
assert.equal(closeCase({ asked: true, answer: { saved: false, kept: true } }), "kept");
assert.equal(closeCase({ asked: true, answer: { saved: false, kept: false } }), "lost");
assert.equal(closeCase({ asked: true, answer: null }), "silent", "no answer in time");
// The review of D3: a page that could not tell (the workbench's own wait ran out, words sent and not answered) is asked "perhaps",
// never told the words stay on this computer or are lost.
assert.equal(closeCase({ asked: true, answer: { saved: false, kept: true, reason: "timeout" } }), "silent", "the page's answer timed out in the workbench: perhaps");
assert.equal(closeCase({ asked: true, answer: { saved: false, kept: false, reason: "unsure" } }), "silent", "words sent, not answered: perhaps");
assert.equal(closeCase({ asked: true, answer: { saved: false, kept: false, reason: "cards" } }), "lost", "a data page's cards (kept nowhere): lost");
assert.equal(closeCase({ asked: true, answer: { saved: false, kept: false } }, { ending: true }), "go", "the session ending: never asked");

// ---------- stand-ins ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nextId = 1;
function makeWorld({ test = false, env = {}, within = 200, grace = 100, sessionHold = 0, galleryOnly = false } = {}) {
  const lines = [];
  const log = (...parts) => lines.push(parts.map(String).join(" "));
  const ipc = new Map();
  const ipcMain = { on: (channel, handler) => ipc.set(channel, handler), handle: (channel, handler) => ipc.set(channel, handler) };
  const windows = [];
  const BrowserWindow = { getAllWindows: () => windows.filter((window) => !window.destroyed) };
  const asked = []; // the dialogs shown: { window, options }
  let answer = 1; // the dialog's answer (1: 取消)
  const dialog = {
    showMessageBox: async (window, options) => { asked.push({ window, options }); return { response: answer }; },
    showMessageBoxSync: (window, options) => { asked.push({ window, options, sync: true }); return answer; },
  };
  const app = new EventEmitter();
  app.quits = 0;
  app.ended = false;
  // As Electron's: before-quit (preventable), then every window closed (a close kept cancels the quit), then the app ends.
  app.quit = () => {
    app.quits += 1;
    const event = { prevented: false, preventDefault() { this.prevented = true; } };
    app.emit("before-quit", event);
    if (event.prevented) return;
    for (const window of BrowserWindow.getAllWindows()) window.close();
    if (!BrowserWindow.getAllWindows().length) app.ended = true;
  };
  let flushed = 0;
  let cancelled = 0;
  const trusted = (event) => event.trusted !== false;
  // galleryOnly: the app's Gallery windows given as index.cjs gives them (galleryWindows: never a window printing a PDF).
  const closing = createClosing({ app, BrowserWindow, ipcMain, dialog, trusted, words: WORDS.zh, log, test, env, within, grace, sessionHold,
    flushStorage: () => { flushed += 1; }, onQuitCancelled: () => { cancelled += 1; },
    ...(galleryOnly ? { windows: () => BrowserWindow.getAllWindows().filter((window) => !window.print) } : {}) });
  // A window whose page answers prepare-close as `page(ask)` says (null: it never answers; undefined: it does not listen); `print`: a
  // hidden window printing a PDF (pdf.cjs), which index.cjs never follows.
  function makeWindow(page, { print = false } = {}) {
    const window = new EventEmitter();
    window.id = nextId++;
    window.destroyed = false;
    window.isDestroyed = () => window.destroyed;
    const contents = new EventEmitter();
    contents.id = window.id + 1000;
    contents.isDestroyed = () => window.destroyed;
    contents.isCrashed = () => false;
    contents.asks = [];
    contents.send = (channel, id, ask) => {
      assert.equal(channel, "desktop:prepare-close");
      contents.asks.push(ask);
      const reply = window.page?.(ask);
      if (reply === null) return; // never answers
      setTimeout(() => ipc.get("desktop:prepared")({ sender: contents, trusted: true }, id, reply), 5);
    };
    window.webContents = contents;
    window.page = page;
    // close(): Electron's close (preventable), then the page's beforeunload (`holds`: it would keep the page: will-prevent-unload).
    window.holds = false;
    window.close = () => {
      if (window.destroyed) return;
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      window.emit("close", event);
      if (event.prevented) return;
      if (window.holds) {
        const unload = { prevented: false, preventDefault() { this.prevented = true; } };
        contents.emit("will-prevent-unload", unload);
        if (!unload.prevented) return; // kept by its beforeunload
      }
      window.destroyed = true;
      window.emit("closed");
      contents.emit("destroyed");
    };
    window.print = print;
    windows.push(window);
    if (print) return window;
    closing.follow(window);
    if (page !== undefined) ipc.get("desktop:closing")({ sender: contents, trusted: true }, true);
    return window;
  }
  return { closing, app, makeWindow, ipc, lines, asked, setAnswer: (value) => { answer = value; }, flushed: () => flushed, cancelled: () => cancelled };
}
const until = async (test, ms = 2000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (test()) return true;
  return test();
};

// ---------- a window's close ----------

{
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: true, kept: true }));
  window.holds = true; // its beforeunload holds on too (the save just done): let go as decided
  window.close();
  assert.equal(window.destroyed, false, "the close is held back while the page is asked");
  assert.ok(await until(() => window.destroyed), "all of it saved: the window closes");
  assert.equal(world.asked.length, 0, "…with no dialog");
  assert.ok(window.webContents.asks[0].within === 200, "the page is given its time");
  assert.ok(world.lines.some((line) => /all of it saved/.test(line)) && world.lines.some((line) => /let go as decided/.test(line)));
}
{
  // Saved, its cards' words kept on this computer (the editor's held conflicts): closed, nothing asked, the log says so.
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: true, kept: true, reason: "held" }));
  window.close();
  assert.ok(await until(() => window.destroyed), "held: the window closes");
  assert.equal(world.asked.length, 0, "…nothing asked");
  assert.ok(world.lines.some((line) => /close: window \d+: nothing waits \(held: what its cards hold kept on this computer\)/.test(line)), "…the log does not say all of it saved");
}
{
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: false, kept: true, reason: "offline" }));
  window.close();
  await until(() => world.asked.length === 1);
  await sleep(30);
  assert.equal(world.asked.length, 1, "not saved: the dialog");
  assert.equal(world.asked[0].options.detail, WORDS.zh.unsavedKept, "…saying the words stay on this computer");
  assert.deepEqual(world.asked[0].options.buttons, [WORDS.zh.closeAnyway, WORDS.zh.cancel]);
  assert.equal(world.asked[0].options.cancelId, 1);
  assert.equal(window.destroyed, false, "取消: the window stays");
  world.setAnswer(0);
  window.holds = true;
  window.close();
  assert.ok(await until(() => window.destroyed), "asked again, 仍然关闭: it closes (its beforeunload let go)");
  assert.equal(world.asked.length, 2);
}
{
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: false, kept: false, reason: "unkept" }));
  window.close();
  await until(() => world.asked.length === 1);
  assert.equal(world.asked[0].options.detail, WORDS.zh.unsavedLost, "words kept nowhere: the dialog says they would be lost");
}
{
  const world = makeWorld({ within: 50, grace: 50 });
  const window = world.makeWindow(() => null);
  const started = Date.now();
  window.close();
  await until(() => world.asked.length === 1);
  assert.ok(Date.now() - started >= 95, "no answer: waited its time and the grace");
  assert.equal(world.asked[0].options.detail, WORDS.zh.unsavedSilent, "…then the dialog says it did not answer");
}
{
  const world = makeWorld({ test: true });
  const window = world.makeWindow(() => ({ saved: false, kept: true, reason: "offline" }));
  window.close();
  await until(() => world.lines.some((line) => /dialog unsaved/.test(line)));
  await sleep(30);
  assert.equal(world.asked.length, 0, "testing: no dialog shown");
  assert.ok(world.lines.some((line) => line === `dialog unsaved (kept) not shown (testing): answered ${WORDS.zh.cancel}`), "…the log says it answered 取消");
  assert.equal(window.destroyed, false);
  const closes = makeWorld({ test: true, env: { GALLERY_DESKTOP_TEST_CONFIRM: "close" } });
  const other = closes.makeWindow(() => ({ saved: false, kept: true }));
  other.close();
  assert.ok(await until(() => other.destroyed), "GALLERY_DESKTOP_TEST_CONFIRM=close: answered 仍然关闭");
}
{
  const world = makeWorld({ test: true });
  const window = world.makeWindow(undefined); // the offline page, a workbench without onPrepareClose
  window.close();
  assert.ok(await until(() => window.destroyed), "a page that takes no part: closed");
  assert.equal(window.webContents.asks.length, 0, "…never asked");
  const held = world.makeWindow(undefined);
  held.holds = true;
  held.close();
  await sleep(50);
  assert.equal(held.destroyed, false, "one whose beforeunload holds on: asked as Chrome asks (testing: 取消), kept");
  assert.ok(world.lines.some((line) => /dialog leave not shown \(testing\)/.test(line)));
}
{
  const world = makeWorld({ test: true, env: { GALLERY_DESKTOP_TEST_CONFIRM: "close" } });
  const window = world.makeWindow(() => ({ saved: true }));
  window.webContents.emit("will-prevent-unload", { preventDefault() { window.reloaded = true; } });
  assert.equal(window.reloaded, true, "a reload held by the page: 仍然离开 lets it go");
}
{
  // The review of D3, its #2: a reload (or a page that took no part in a close) is asked at once, the page never asked whether what
  // waits is kept (its storage full or off, a plain page's words edited in place, a data page's cards keep nothing): the dialog promises nothing.
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: false, kept: false, reason: "unkept" }));
  let left = false;
  window.webContents.emit("will-prevent-unload", { preventDefault() { left = true; } });
  assert.equal(world.asked.length, 1, "a reload held by the page: asked");
  assert.equal(world.asked[0].sync, true, "…at once (the unload waits on it)");
  assert.equal(world.asked[0].options.message, WORDS.zh.leaveTitle);
  assert.equal(left, false, "…取消 keeps the page");
  for (const words of [WORDS.zh, WORDS.en]) {
    assert.ok(!/留在这台电脑|写回|stay on this computer|written back/.test(words.leaveDetail), `the leave dialog promises nothing it was not told: ${words.leaveDetail}`);
    assert.ok(!/存储空间满了|storage is full/.test(words.unsavedLost), `the lost dialog gives no one reason for every case: ${words.unsavedLost}`);
  }
  assert.equal(world.asked[0].options.detail, WORDS.zh.leaveDetail);
}

// ---------- a tab of the workbench closed (TB5: the preload's confirmClose, state/tabGuard.ts) ----------

{
  // The page asked its document itself; the person asked here with the window's dialog, its words: 取消 false, 仍然关闭 true.
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: true }));
  const confirm = world.ipc.get("desktop:confirm-close");
  assert.equal(typeof confirm, "function", "desktop:confirm-close handled");
  assert.equal(await confirm({ sender: window.webContents, trusted: true }, "lost"), false, "取消: false");
  assert.equal(world.asked.length, 1, "the dialog shown");
  assert.equal(world.asked[0].window, window, "…on the page's window");
  assert.equal(world.asked[0].options.message, WORDS.zh.unsavedTitle);
  assert.equal(world.asked[0].options.detail, WORDS.zh.unsavedLost, "lost: the window's words for words kept nowhere");
  assert.deepEqual(world.asked[0].options.buttons, [WORDS.zh.closeAnyway, WORDS.zh.cancel], "仍然关闭, 取消");
  assert.equal(world.asked[0].options.cancelId, 1);
  assert.equal(window.destroyed, false, "…the window itself never closed");
  world.setAnswer(0);
  assert.equal(await confirm({ sender: window.webContents, trusted: true }, "silent"), true, "仍然关闭: true");
  assert.equal(world.asked[1].options.detail, WORDS.zh.unsavedSilent, "silent: the window's words for a page that could not tell");
  assert.equal(await confirm({ sender: window.webContents, trusted: true }, "kept<script>"), true);
  assert.equal(world.asked[2].options.detail, WORDS.zh.unsavedSilent, "anything else asked as silent");
  assert.equal(window.destroyed, false, "…nor now");
  // An untrusted sender: false, nothing shown.
  assert.equal(await confirm({ sender: window.webContents, trusted: false }, "lost"), false, "an untrusted sender: false");
  assert.equal(world.asked.length, 3, "…nothing shown");
  assert.ok(world.lines.some((line) => /close: a tab of window \d+: not all of it saved \(lost\), the person asked/.test(line)) && world.lines.some((line) => /close: a tab of window \d+: closed \(仍然关闭\)/.test(line)), "the log says so");
}
{
  // While testing: no dialog, answered as GALLERY_DESKTOP_TEST_CONFIRM says, as a window's close is.
  const world = makeWorld({ test: true });
  const window = world.makeWindow(() => ({ saved: true }));
  assert.equal(await world.ipc.get("desktop:confirm-close")({ sender: window.webContents, trusted: true }, "lost"), false, "testing: 取消");
  assert.equal(world.asked.length, 0, "…no dialog shown");
  assert.ok(world.lines.some((line) => line === `dialog unsaved (lost) not shown (testing): answered ${WORDS.zh.cancel}`), "…the log says it answered 取消");
  const closes = makeWorld({ test: true, env: { GALLERY_DESKTOP_TEST_CONFIRM: "close" } });
  const other = closes.makeWindow(() => ({ saved: true }));
  assert.equal(await closes.ipc.get("desktop:confirm-close")({ sender: other.webContents, trusted: true }, "silent"), true, "GALLERY_DESKTOP_TEST_CONFIRM=close: 仍然关闭");
  assert.equal(other.destroyed, false, "…the window not closed by it");
}

// ---------- answers that do not count ----------

{
  const world = makeWorld({ within: 80, grace: 40 });
  const window = world.makeWindow(() => null);
  const stranger = world.makeWindow(() => null);
  window.close();
  await sleep(10);
  const prepared = world.ipc.get("desktop:prepared");
  prepared({ sender: stranger.webContents, trusted: true }, 1, { saved: true });
  prepared({ sender: window.webContents, trusted: false }, 1, { saved: true });
  for (let id = 1; id < 20; id += 1) {
    prepared({ sender: stranger.webContents, trusted: true }, id, { saved: true });
    prepared({ sender: window.webContents, trusted: false }, id, { saved: true });
  }
  await until(() => world.asked.length === 1);
  assert.equal(world.asked[0].options.detail, WORDS.zh.unsavedSilent, "an answer of another page, or of an untrusted sender, is not this page's");
  // A page that registers from an untrusted sender is not asked.
  const quiet = world.makeWindow(undefined);
  world.ipc.get("desktop:closing")({ sender: quiet.webContents, trusted: false }, true);
  quiet.close();
  assert.ok(await until(() => quiet.destroyed) && quiet.webContents.asks.length === 0, "a page untrusted never takes part");
}
{
  const world = makeWorld();
  const window = world.makeWindow(() => null);
  window.webContents.emit("did-navigate", {}, "http://127.0.0.1:1/elsewhere");
  window.close();
  assert.ok(await until(() => window.destroyed) && window.webContents.asks.length === 0, "a page gone to another (its handler gone with it) is not asked");
}
{
  const world = makeWorld();
  const window = world.makeWindow(() => null);
  window.webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "http://nowhere.invalid/", true);
  window.close();
  assert.ok(await until(() => window.destroyed) && window.webContents.asks.length === 0, "a page Chromium's error page took the place of is not asked");
}
{
  // A navigation the app keeps from happening (will-navigate refused it, or gave it to the system's browser): it started, then
  // ended as aborted (-3) with no page committed. The page stays, and is asked (before desktop-nav it was forgotten as it started).
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: true }));
  window.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  window.webContents.emit("did-fail-load", {}, -3, "ERR_ABORTED", "https://example.com/", true);
  window.close();
  assert.ok(await until(() => window.destroyed) && window.webContents.asks.length === 1, "a page whose navigation was kept from happening is still asked");
}
{
  const world = makeWorld({ within: 1000 });
  const window = world.makeWindow(() => null);
  window.close();
  await sleep(20);
  window.webContents.emit("render-process-gone", {});
  assert.ok(await until(() => window.destroyed, 300), "the page crashed while asked: closed at once (its crash buffer has what waits)");
}

// ---------- quitting ----------

{
  const world = makeWorld();
  const first = world.makeWindow(() => ({ saved: true }));
  const second = world.makeWindow(() => ({ saved: false, kept: true, reason: "pending" }));
  world.app.quit();
  assert.equal(first.destroyed || second.destroyed, false, "quitting: held back while the pages are asked");
  await until(() => world.asked.length === 1);
  await sleep(30);
  assert.equal(world.asked[0].window, second, "the dialog is the window's whose words are not saved");
  assert.deepEqual(world.asked[0].options.buttons, [WORDS.zh.quitAnyway, WORDS.zh.cancel]);
  assert.ok(!first.destroyed && !second.destroyed && !world.app.ended, "取消: every window stays, the app runs on");
  assert.equal(world.cancelled(), 1, "…and 退出并停止后台服务 forgets the stopping");
  world.setAnswer(0);
  second.holds = true;
  world.app.quit();
  assert.ok(await until(() => world.app.ended), "仍然退出: the app quits");
  assert.ok(first.destroyed && second.destroyed);
  assert.equal(first.webContents.asks.length, 2, "each page asked once a quit");
}
{
  const world = makeWorld();
  world.app.quit();
  assert.equal(world.app.ended, true, "no window: the quit goes at once");
}
{
  // A hidden window printing a PDF (pdf.cjs, D5) is no Gallery window (index.cjs galleryWindows): a quit neither counts nor asks it,
  // and it closes with the rest.
  const world = makeWorld({ galleryOnly: true });
  const window = world.makeWindow(() => ({ saved: true }));
  const print = world.makeWindow(undefined, { print: true });
  world.app.quit();
  assert.ok(world.lines.some((line) => /^before-quit: 1 window\(s\) hand in what waits first$/.test(line)), `a quit asks the Gallery window alone (${world.lines.find((line) => line.startsWith("before-quit"))})`);
  assert.ok(await until(() => world.app.ended), "…and the app quits");
  assert.ok(window.destroyed && print.destroyed, "…every window closed, the print window too");
  assert.equal(window.webContents.asks.length, 1, "…the Gallery window's page asked once");
  assert.equal(print.webContents.asks.length, 0, "…the print window's never");
  assert.equal(world.asked.length, 0, "…nothing shown");
  // Only the print window left (macOS: the windows closed, the app runs on): the quit goes at once.
  const alone = makeWorld({ galleryOnly: true });
  alone.makeWindow(undefined, { print: true });
  alone.app.quit();
  assert.equal(alone.app.ended, true, "a print window alone: the quit goes at once, nothing asked");
  assert.ok(alone.lines.includes("before-quit"));
}

// ---------- the session ending ----------

{
  // The review of D3, its #1: Windows sends WM_ENDSESSION as soon as every program has answered WM_QUERYENDSESSION, and the app's
  // pages end with it, so the first query asks every page at once (what waits put in this browser's storage first: `ending`) and
  // holds its answer back a moment, the storage written to disk meanwhile.
  const world = makeWorld({ sessionHold: 160 });
  const window = world.makeWindow(() => ({ saved: false, kept: true }));
  const other = world.makeWindow(() => ({ saved: true }));
  const quiet = world.makeWindow(undefined); // takes no part: not asked
  const started = Date.now();
  window.emit("query-session-end", { reasons: ["logoff"] });
  const held = Date.now() - started;
  assert.ok(held >= 150 && held < 1500, `query-session-end: its answer held back a moment (${held} ms)`);
  assert.ok(world.flushed() >= 3, `…the storage written to disk again and again meanwhile (${world.flushed()})`);
  assert.deepEqual(window.webContents.asks, [{ within: 2500, ending: true }], "…every page asked at once, to put what waits in its storage first");
  assert.deepEqual(other.webContents.asks, [{ within: 2500, ending: true }], "…the other window's page too");
  assert.equal(quiet.webContents.asks.length, 0, "…not a page that takes no part");
  assert.ok(world.lines.some((line) => /session: held 160 ms/.test(line)));
  const flushedThen = world.flushed();
  await sleep(40);
  assert.ok(world.flushed() > flushedThen, "…again once the pages answered");
  const again = Date.now();
  other.emit("query-session-end", { reasons: ["logoff"] });
  assert.ok(Date.now() - again < 100 && other.webContents.asks.length === 1, "the next window's query: the pages asked already, not held again");
  assert.ok(world.lines.some((line) => /the pages asked already/.test(line)));
  window.holds = true;
  window.close();
  assert.equal(window.destroyed, true, "the session ending: a close is not held back, its beforeunload let go");
  assert.equal(world.asked.length, 0, "…nothing asked");
  const later = world.makeWindow(() => ({ saved: false, kept: true }));
  later.emit("session-end", { reasons: ["shutdown"] });
  world.app.quit();
  assert.equal(world.app.ended, true, "session-end: the quit goes at once");
  assert.ok(world.lines.some((line) => /session: session-end \(shutdown\)/.test(line)));
}
{
  const world = makeWorld();
  const window = world.makeWindow(() => ({ saved: false, kept: false }));
  const powerMonitor = new EventEmitter();
  world.closing.followShutdown(powerMonitor);
  const event = { prevented: false, preventDefault() { this.prevented = true; } };
  powerMonitor.emit("shutdown", event);
  assert.equal(event.prevented, true, "macOS shutdown: held back a moment");
  assert.ok(await until(() => world.app.ended), "…then the app quits, nothing asked");
  assert.equal(world.asked.length, 0);
  assert.equal(window.webContents.asks[0].within <= 2500, true, "…the pages given the shutdown's time");
  assert.equal(window.webContents.asks[0].ending, true, "…what waits put in their storage first");
}
{
  // keepStorage: the pages' storage (the crash buffer) written now and again, until stopped.
  const world = makeWorld();
  const stop = world.closing.keepStorage(10);
  assert.ok(await until(() => world.flushed() >= 3), "keepStorage: the storage written every so often");
  stop();
  const after = world.flushed();
  await sleep(40);
  assert.equal(world.flushed(), after, "…and no more once stopped");
}

console.log("desktop-close: ok");
