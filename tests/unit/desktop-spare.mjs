import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// The small window the desktop app keeps ready (0.5.4; desktop/main/spare.cjs, docs/desktop.md "The small window kept ready"), with no
// Electron, its clock, its memory and its windows stand-ins: when one is made (nothing happening, no window loading, the setting, room in
// the memory), when it counts as ready (its page says so), when it is let go of, and that a file gets it only while the server
// that answers is the one its workbench came from; and the main window made ready for a tab (index.cjs tabSpare), by the same rules
// with no wait. The app itself: desktop/tests/windows.mjs, desktop/tests/spare.mjs, desktop/tests/tab-window.mjs.

const require = createRequire(import.meta.url);
const { availableMemory, createSpare, AFTER, AGAIN, FLOOR, LEAST, READY_WITHIN, TRIES } = require("../../desktop/main/spare.cjs");
const GB = 1024 ** 3;
assert.deepEqual([AFTER, FLOOR, LEAST], [3000, 2 * GB, GB]);

// A clock whose timers run as `to` moves it on; between two of them what was awaited goes on (the server is asked before one is made).
function clock() {
  let at = 0;
  let serial = 0;
  const waiting = new Map();
  const rest = () => new Promise((resolve) => setImmediate(resolve));
  return {
    now: () => at,
    timers: {
      setTimeout: (run, ms) => { serial += 1; waiting.set(serial, { run, due: at + ms }); return serial; },
      clearTimeout: (id) => waiting.delete(id),
    },
    async to(end) {
      for (;;) {
        const [id, next] = [...waiting.entries()].filter(([, each]) => each.due <= end).sort((a, b) => a[1].due - b[1].due)[0] ?? [];
        if (!next) break;
        waiting.delete(id);
        at = next.due;
        next.run();
        await rest();
      }
      at = end;
      await rest();
    },
  };
}
function setting(more = {}, options = {}) {
  const time = clock();
  const now = { wanted: true, busy: false, free: 8 * GB, server: "8080/1", ...more };
  const made = [];
  const lines = [];
  const spare = createSpare({
    make: () => {
      if (now.makes === false) return null;
      const window = { id: made.length + 1, gone: false, isDestroyed: () => window.gone, destroy: () => { window.gone = true; spare.gone(window); } };
      made.push(window);
      return window;
    },
    identity: async () => now.server,
    wanted: () => now.wanted,
    busy: () => now.busy,
    freeMemory: () => now.free,
    log: (...said) => lines.push(said.join(" ")),
    timers: time.timers,
    now: time.now,
    ...options,
  });
  return { time, now, made, lines, spare };
}
const alive = (made) => made.filter((window) => !window.gone).map((window) => window.id);

// ---------- made once nothing has happened for 3 s ----------
{
  const { time, made, spare } = setting();
  await time.to(10_000);
  assert.equal(made.length, 0, "nothing said: none made by itself");
  spare.soon();
  await time.to(12_000);
  spare.soon(); // something else happened: the wait starts again
  await time.to(14_999);
  assert.equal(made.length, 0, "3 s from the last thing that happened, not from the first");
  await time.to(15_000);
  assert.deepEqual(alive(made), [1]);
  assert.equal(spare.is(made[0]), true, "it is the one kept (index.cjs leaves it out of the Gallery windows)");
  assert.equal(spare.is({}), false);
  assert.equal(spare.take("8080/1") !== null, false, "not ready yet: a file does not get it");
  assert.deepEqual(alive(made), [], "…and a window half loaded is let go of, the file's own made in its place");
}
// ---------- ready, taken, the next one ----------
{
  const { time, made, spare } = setting();
  spare.soon();
  await time.to(3000);
  spare.said({}, "nothing");
  spare.said(made[0], "document");
  assert.equal(spare.ready(), false, "another window's word, or another word, does not make it ready");
  spare.said(made[0], "nothing");
  assert.equal(spare.ready(), true);
  spare.soon();
  await time.to(400_000);
  assert.deepEqual(alive(made), [1], "one at most, however often it is looked at");
  assert.equal(spare.take("8080/1"), made[0], "a file gets it");
  assert.equal(spare.is(made[0]), false, "from here on the person's");
  assert.equal(spare.take("8080/1"), null, "once");
  spare.said(made[0], "nothing");
  spare.failed(made[0], "crashed");
  spare.drop("anything");
  assert.equal(made[0].gone, false, "nothing said of it later takes the person's window away");
  spare.soon();
  await time.to(403_000);
  assert.deepEqual(alive(made), [1, 2], "the next is made once it is quiet again");
  // Its page loads itself again (another window set the language): not ready until it says so again
  spare.said(made[1], "nothing");
  spare.unready(made[1]);
  assert.equal(spare.ready(), false);
  spare.said(made[1], "nothing");
  assert.equal(spare.take("8080/1"), made[1]);
}
// ---------- a main window for a tab on its way out: made at once, given as it is, let go of when the tab is back ----------
{
  const { time, now, made, lines, spare } = setting({ wanted: false }, { name: "tab window", after: 0 });
  now.wanted = true;
  spare.soon();
  await time.to(0);
  assert.deepEqual(alive(made), [1], "made at once");
  assert.equal(spare.take("8080/2", { early: true }), null, "never of another server's workbench");
  assert.deepEqual(alive(made), []);
  spare.soon();
  await time.to(1);
  assert.equal(spare.ready(), false);
  assert.equal(spare.take("8080/1", { early: true }), made[1], "the tab let go before its workbench is there: given all the same");
  await time.to(READY_WITHIN + 100);
  assert.equal(made[1].gone, false, "nothing more is asked of it");
  spare.soon();
  await time.to(READY_WITHIN + 200);
  spare.said(made[2], "nothing");
  now.wanted = false; // the tab back in its window
  spare.soon(5000);
  await time.to(READY_WITHIN + 5100);
  assert.deepEqual(alive(made), [2, 3], "a while later still there");
  await time.to(READY_WITHIN + 5300);
  assert.deepEqual(alive(made), [2]);
  assert.ok(lines.every((line) => line.startsWith("tab window: ")), lines.join(" | "));
}
// ---------- the server another process, or none ----------
{
  const { time, now, made, spare } = setting();
  spare.soon();
  await time.to(3000);
  spare.said(made[0], "nothing");
  assert.equal(spare.take("8080/2"), null, "a server started anew: its workbench may be another");
  assert.deepEqual(alive(made), []);
  now.server = null;
  spare.soon();
  await time.to(10_000);
  assert.equal(made.length, 1, "no server answers: none made");
  now.server = "8080/2";
  spare.soon();
  await time.to(13_000);
  spare.said(made[1], "nothing");
  assert.equal(spare.take(null), null, "no server known now: not given");
}
// ---------- not wanted: the setting, the last window closed, the app quitting ----------
{
  const { time, now, made, spare } = setting({ wanted: false });
  spare.soon();
  await time.to(5000);
  assert.equal(made.length, 0);
  now.wanted = true;
  spare.soon();
  await time.to(8000);
  assert.deepEqual(alive(made), [1]);
  spare.drop("the setting");
  assert.deepEqual(alive(made), [], "let go of at once when told");
  spare.soon();
  await time.to(11_000);
  now.wanted = false;
  spare.soon();
  await time.to(14_000);
  assert.deepEqual([made.length, alive(made).length], [2, 0], "and when it is looked at and no longer wanted");
  spare.drop("again"); // none: nothing
}
// ---------- windows loading, wanted no more while the server was asked ----------
{
  const { time, now, made, spare } = setting({ busy: true });
  spare.soon();
  await time.to(20_000);
  assert.equal(made.length, 0, "a window is loading: waited for");
  now.busy = false;
  await time.to(21_000);
  assert.deepEqual(alive(made), [1]);
}
// ---------- the memory ----------
{
  const { time, now, made, lines, spare } = setting({ free: 2 * GB - 1 });
  spare.soon();
  await time.to(3000 + 3 * AGAIN);
  assert.equal(made.length, 0, "less than 2 GB free: none");
  assert.equal(lines.filter((line) => /none made: 2048 MB of memory free/.test(line)).length, 1, lines.join(" | "));
  now.free = 2 * GB;
  await time.to(3000 + 4 * AGAIN);
  assert.deepEqual(alive(made), [1], "made by itself once there is room");
  spare.said(made[0], "nothing");
  now.free = 1.5 * GB;
  await time.to(3000 + 6 * AGAIN);
  assert.deepEqual(alive(made), [1], "kept between 1 and 2 GB (its own memory among what is used)");
  now.free = LEAST - 1;
  await time.to(3000 + 8 * AGAIN);
  assert.deepEqual([made.length, alive(made).length], [1, 0], "let go of below 1 GB, none made again");
}
// ---------- a page that fails, one that never says it stands ready ----------
{
  const { time, made, lines, spare } = setting();
  spare.soon();
  for (let turn = 1; turn <= TRIES; turn += 1) {
    await time.to(3000 + (turn - 1) * AGAIN);
    assert.equal(made.length, turn, `try ${turn}`);
    spare.failed(made.at(-1), "its page crashed");
    assert.deepEqual(alive(made), []);
  }
  await time.to(3000 + 10 * AGAIN);
  spare.soon();
  await time.to(3000 + 12 * AGAIN);
  assert.equal(made.length, TRIES, "three in a row: no more for now");
  assert.ok(lines.some((line) => /3 failed one after another/.test(line)));
  spare.reset(); // the server came back, the setting set
  spare.soon();
  await time.to(3003 + 13 * AGAIN);
  assert.equal(made.length, TRIES + 1, "tried again once something changed");
}
{
  const { time, now, made, spare } = setting();
  spare.soon();
  await time.to(3000 + READY_WITHIN);
  assert.deepEqual([made.length, alive(made).length], [1, 0], "a workbench older than the app never says it: let go of");
  spare.soon();
  await time.to(100_000);
  assert.equal(made.length, 1, "and none made again of that server");
  now.server = "8080/9";
  spare.soon();
  await time.to(104_000);
  assert.equal(made.length, 2, "another server's is tried");
}
{
  const { time, now, made, spare } = setting({ makes: false });
  spare.soon();
  await time.to(3000);
  now.makes = true;
  await time.to(3000 + AGAIN);
  assert.deepEqual(alive(made), [1], "a window that could not be made: tried again a minute later");
}
// ---------- the memory of a Mac ----------
{
  const info = () => ({ total: 16 * 1024 ** 2, free: 300 * 1024, fileBacked: 4 * 1024 ** 2, purgeable: 700 * 1024 }); // KB
  const free = () => 0.3 * GB;
  assert.equal(availableMemory({ platform: "darwin", info, free }), 4 * GB + 1000 * 1024 ** 2, "what holds copies of files and what can be purged is to be had too");
  assert.equal(availableMemory({ platform: "darwin", info: () => ({ free: 3 * 1024 ** 2 }), free }), 3 * GB, "an Electron that does not say those");
  assert.equal(availableMemory({ platform: "darwin", info: () => { throw new Error("none"); }, free }), 0.3 * GB);
  for (const platform of ["win32", "linux"]) assert.equal(availableMemory({ platform, info, free }), 0.3 * GB, platform);
}

console.log("desktop-spare: ok");
