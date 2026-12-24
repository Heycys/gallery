"use strict";
// A window made ready before it is wanted (0.5.4): nobody sees it, its workbench loaded and waiting with no document, so that what is
// given to it is shown as soon as it is drawn. A window made for it starts a process and loads the workbench first: 1.3 to 1.7 s.
// index.cjs has two of these, each by the same rules:
//   - the small window (docs/desktop.md "The small window kept ready"), with 设置's 「在独立小窗口打开」: kept all along, for a file the
//     system hands over;
//   - a main window (docs/desktop.md "The main window made ready for a tab"): only while a tab is on its way out of a window, for that tab.
//
// It is no window of the person's until something takes it: index.cjs galleryWindows leaves it out, and with it everything that counts,
// lists, asks or keeps the Gallery windows (the front window, the 20 at most, the session, closing, quitting). This module decides
// when there is one, and it is always one at most (what is said here of the setting and of files is the small window's):
//   - made once nothing has happened for `after` ms (a window made or closed, a file opened, a page of one done loading, the setting
//     set) and no window is loading,
//     while it is wanted (`wanted()`: the setting, a Gallery window open, the app not quitting), with `floor` bytes of memory free;
//   - ready once its page says it stands with no document (the workbench's state/spareWindow.ts; `said("nothing")`): a page that never
//     says so (a workbench older than the app) is let go of, and no other is made for that server;
//   - let go of when it is no longer wanted, when less than `least` bytes are free, when its page fails or crashes (three in a row and
//     no more are made until something changes), or when the server is another process than the one its workbench came from.
// No Electron is required here: index.cjs gives what makes a window, and tests/unit/desktop-spare.mjs runs it with stand-ins.
const os = require("node:os");

/** How long nothing must have happened before one is made (ms): what the person is doing comes first. */
const AFTER = 3000;
/** How soon a machine whose windows were loading is looked at again (ms). */
const SOON = 1000;
/** How often the memory is looked at, with one kept or none made for want of it (ms). */
const AGAIN = 60_000;
/** Free memory below which none is made, and below which the one kept is let go of (bytes; one takes about 50 MB). */
const FLOOR = 2 * 1024 ** 3;
const LEAST = 1024 ** 3;
/** How long its page has to say it stands ready (ms). */
const READY_WITHIN = 20_000;
/** Pages that failed in a row after which no more are made, until something changes (reset). */
const TRIES = 3;

/**
 * The memory a window could be given now (bytes). What Node calls free is that on Windows and Linux; on macOS it leaves out what holds
 * copies of files and what can be purged, so that a Mac with nothing to do has a few hundred MB "free": those are counted there
 * (`info`: Electron's process.getSystemMemoryInfo(), in KB).
 */
function availableMemory({ platform = process.platform, info = () => process.getSystemMemoryInfo(), free = os.freemem } = {}) {
  if (platform !== "darwin") return free();
  try {
    const said = info();
    const all = [said.free, said.fileBacked, said.purgeable].filter(Number.isFinite).reduce((sum, each) => sum + each, 0) * 1024;
    return Math.max(all, free());
  } catch {
    return free();
  }
}

/**
 * `make(identity)` makes the hidden window and has it load the workbench: the window, or null; `identity()` resolves to the running
 * server as one word (its port and process), or null when none answers; `wanted()`, `busy()` (a Gallery window is loading) as above;
 * `name` begins its lines in the log.
 */
function createSpare({ name = "spare", make, identity, wanted, busy = () => false, log = () => {}, freeMemory = availableMemory, timers = { setTimeout, clearTimeout }, now = () => Date.now(),
  after = AFTER, soonAfter = SOON, again = AGAIN, floor = FLOOR, least = LEAST, readyWithin = READY_WITHIN, tries = TRIES }) {
  let kept = null; // { window, server, ready, made, timer }
  let making = false;
  let timer = null;
  let failures = 0;
  let deaf = null; // the server whose workbench never said it stands ready
  let short = false; // said in the log: too little memory

  const alive = (window) => Boolean(window) && !window.isDestroyed();
  const is = (window) => kept !== null && window === kept.window;

  function schedule(ms) {
    timers.clearTimeout(timer);
    timer = timers.setTimeout(() => {
      timer = null;
      void look().catch((error) => log(`${name}:`, error));
    }, ms);
    timer?.unref?.();
  }
  /** Something happened (a window, a file, the setting): the wait for quiet starts again (`ms`: another wait than `after`). */
  const soon = (ms = after) => schedule(ms);

  function drop(why) {
    const was = kept;
    if (!was) return;
    kept = null; // before the window goes: its `closed` finds none of it kept
    timers.clearTimeout(was.timer);
    log(`${name}: window ${was.window.id} let go: ${why}`);
    if (alive(was.window)) was.window.destroy();
  }

  async function look() {
    if (!wanted()) return drop("not wanted");
    const free = freeMemory();
    if (kept) {
      if (free < least) drop(`${Math.round(free / 1024 ** 2)} MB of memory free`);
      return schedule(again);
    }
    if (making || failures >= tries) return;
    if (free < floor) {
      if (!short) log(`${name}: none made: ${Math.round(free / 1024 ** 2)} MB of memory free (${Math.round(floor / 1024 ** 2)} MB needed)`);
      short = true;
      return schedule(again);
    }
    short = false;
    if (busy()) return schedule(soonAfter);
    making = true;
    try {
      const server = await identity();
      if (!server || server === deaf) return;
      // What was so before the server was asked may not be now
      if (kept || !wanted() || busy()) return schedule(soonAfter);
      const window = make();
      if (!window) return failed(null, "no window made");
      kept = { window, server, ready: false, made: now(), timer: null };
      kept.timer = timers.setTimeout(() => {
        if (!is(window) || kept.ready) return;
        deaf = server;
        drop("its page never said it stands ready (a workbench older than the app)");
      }, readyWithin);
      kept.timer?.unref?.();
    } finally {
      making = false;
    }
  }

  /** What the page of `window` says of itself: "nothing" (it stands with no document, listening): ready. */
  function said(window, what) {
    if (!is(window) || what !== "nothing" || kept.ready) return;
    kept.ready = true;
    failures = 0;
    timers.clearTimeout(kept.timer);
    log(`${name}: window ${window.id} ready in ${now() - kept.made} ms`);
    schedule(again);
  }
  /** Its page is being replaced (it loads itself again: the language set in another window): not ready until it says so again. */
  function unready(window) {
    if (is(window)) kept.ready = false;
  }
  /** Its page did not load, or crashed. */
  function failed(window, why) {
    if (window && !is(window)) return;
    failures += 1;
    drop(why);
    if (failures >= tries) log(`${name}: ${failures} failed one after another: no more made for now`);
    else schedule(again);
  }
  /** `window` closed by something else (the app quitting). */
  function gone(window) {
    if (!is(window)) return;
    timers.clearTimeout(kept.timer);
    kept = null;
  }

  /**
   * The one kept, for a file (it is the caller's window from here on), or null when there is none ready, or its workbench came from
   * another server than `server` (identity's word for the one that answers now): that one is let go of. `early`: one whose workbench
   * is still on its way is given too (a tab's: the caller shows it as it is, its address waiting for the page).
   */
  function take(server, { early = false } = {}) {
    if (!kept) return null;
    const waited = kept.ready || early;
    if (!alive(kept.window) || !waited || kept.server !== server) {
      drop(!waited ? "a file came before it was ready" : "the server is another");
      return null;
    }
    const { window } = kept;
    timers.clearTimeout(kept.timer);
    kept = null;
    return window;
  }

  /** Something that failed may not now (another server, the setting set): counted anew. */
  function reset() {
    failures = 0;
    deaf = null;
  }

  return { is, soon, drop, said, unready, failed, gone, take, reset, window: () => kept?.window ?? null, ready: () => kept?.ready === true };
}

module.exports = { availableMemory, createSpare, AFTER, AGAIN, FLOOR, LEAST, READY_WITHIN, TRIES };
