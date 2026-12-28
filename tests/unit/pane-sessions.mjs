import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

// One session for each pane of a window (src/workbench/app/session/panes.ts, guard.ts, frames.ts; docs/workbench.md "One session
// for each pane"), bundled with esbuild as the workbench bundles them, the toast and React standing in, a page's session a
// stand-in connection:
// - one pane (the window as it always was): sessionStore, attachSession and detachSession step for step as before (the old
//   sessionStore.ts, kept below in JavaScript): the same states said, as often, the same connection attached and disposed;
//   closeWindow is closeReport, verdict and toast;
// - two panes: sessionStore mirrors the focused one and follows the focus; command, attachedConnection and isPending are the
//   focused pane's, anyPending any pane's;
// - a handle (bindFocused, bindPane) stays with the pane and the page it was bound on: the focus gone elsewhere, its commands
//   still go to that page; that page replaced (attached anew, detached, or gone from its frame) it is dead: gone, never sent on
//   to the new page, waitFor false at once or as it happens;
// - closeWindow asks every pane at once, once each, and answers the worse (as desktop/main/close.cjs closeCase reads it: go,
//   kept, silent, lost; the outcome written < nothing < stored < held < unstored), saying one toast, the focused pane's first;
//   both pages still attached after it (取消 keeps them);
// - leaveReport, closeReport and handOver by pane; handOver asks every pane that shows the file and takes the worst grant;
// - paneFrame, paneOfFrame, paneAtPoint on a jsdom document;
// - the connection to a frame's page (session/connection.ts): a state handed over at once (the event gallery-session: a find's field
//   asked to take the focus) is there before the messages still on their way, and an older one of those does not undo it.

const require = createRequire(import.meta.url);
const { closeAnswer, closeCase } = require("../../desktop/main/close.cjs");

const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /components\/Toast$/ }, () => ({ path: "toast", namespace: "stub" }));
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
      loader: "js",
      contents: args.path === "toast" ? "export const toast = (message, options = {}) => { (globalThis.__toasts ??= []).push({ message, ...options }); return 1; };"
        : "export const useSyncExternalStore = () => undefined;",
    }));
  },
};
const bundled = await build({
  stdin: {
    contents: [
      'export * from "./src/workbench/app/session/panes.ts";',
      'export { attachedConnection, command, waitForSession } from "./src/workbench/app/session/sessionStore.ts";',
      'export { CLOSE_WITHIN, closeCaseOf, closeReport, closeWindow, handOver, leaveReport, worseVerdict } from "./src/workbench/app/session/guard.ts";',
      'export { paneAtPoint, paneFrame, paneOfFrame } from "./src/workbench/app/session/frames.ts";',
      'export { IDLE } from "./src/workbench/app/session/protocol.ts";',
      'export { connectFrame } from "./src/workbench/app/session/connection.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "pane-sessions-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs],
});
const wb = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const {
  IDLE, NO_SESSION, sessionStore, attachSession, detachSession, focusSession, focusedPane, paneState, paneStore, paneConnection, panesShown,
  isPending, anyPending, can, bindFocused, bindPane, attachedConnection, command, waitForSession,
  closeReport, closeWindow, closeCaseOf, worseVerdict, handOver, leaveReport, paneFrame, paneOfFrame, paneAtPoint, connectFrame,
} = wb;

// ---------- stand-ins ----------

// A page's session as connection.ts gives it: any number of listeners (the old store and the new one both follow one in the
// comparison below); `replies` answer prepare-close one by one (none left: no answer, a timeout at the command's time);
// `set(change)` says a new snapshot; what was asked and whether it was disposed are kept.
function standIn(name, { connected = true, flags = {}, replies = [], focus } = {}) {
  const asked = [];
  const listeners = new Set();
  let snapshot = { connected, commands: ["prepare-close", "save"], flags: { ...IDLE, ...flags }, ...(focus ? { focus } : {}) };
  const conn = {
    name,
    asked,
    disposed: 0,
    set(change) {
      snapshot = { ...snapshot, ...change, flags: { ...snapshot.flags, ...change.flags } };
      for (const fn of [...listeners]) fn(snapshot);
    },
    subscribe(fn) { listeners.add(fn); fn(snapshot); return () => { listeners.delete(fn); }; },
    command(command, fields, within = 10000) {
      asked.push({ name: command, fields });
      if (command !== "prepare-close") return Promise.resolve({ ok: true });
      const reply = replies.shift();
      return reply ? Promise.resolve(reply) : new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: "timeout" }), within));
    },
    dispose() { conn.disposed += 1; },
    get listening() { return listeners.size; },
  };
  return conn;
}
const receipt = (outcome, extra = {}) => ({ ok: true, canClose: true, outcome, version: "v1", stored: outcome !== "unstored", ...extra });
const prepared = (conn) => conn.asked.filter((one) => one.name === "prepare-close");

const failed = [];
async function check(name, run) {
  globalThis.__toasts = [];
  try {
    await run();
  } catch (error) {
    failed.push(`${name}: ${String(error.message).split("\n")[0]}`);
  } finally {
    focusSession("a");
    detachSession(undefined, { pane: "a" });
    detachSession(undefined, { pane: "b" });
  }
}
const WITHIN = 300;

// ---------- one pane: as the old sessionStore.ts ----------

// src/workbench/app/session/sessionStore.ts before the panes (2026-12-15), as JavaScript.
function oldSessionStore() {
  const initial = { slug: null, connected: false, commands: [], flags: IDLE };
  let state = initial;
  const listeners = new Set();
  const set = (value) => { if (Object.is(value, state)) return; state = value; listeners.forEach((fn) => fn()); };
  let current = null;
  function detachSession(slug, { keep = false } = {}) {
    if (!current || (slug && current.slug !== slug)) return;
    current.unsubscribe();
    if (!keep) current.conn.dispose();
    current = null;
    set(initial);
  }
  function attachSession(slug, conn, { keepPrevious = false } = {}) {
    detachSession(undefined, { keep: keepPrevious });
    const unsubscribe = conn.subscribe((snapshot) => set({ ...snapshot, slug }));
    current = { slug, conn, unsubscribe };
  }
  return { get: () => state, subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, attachSession, detachSession, attached: () => current?.conn ?? null };
}

await check("one pane: every state said, as often, the same page attached and disposed as the old sessionStore", async () => {
  const old = oldSessionStore();
  // Each store gets its own face of one page (a dispose counted for each), both listening to the one page.
  const page = (name, options) => {
    const base = standIn(name, options);
    const face = (who) => ({ name, subscribe: base.subscribe, command: base.command, dispose: () => { face.disposed[who] += 1; } });
    face.disposed = { old: 0, now: 0 };
    return { base, old: face("old"), now: face("now"), get disposed() { return face.disposed; } };
  };
  let saidOld = 0;
  let saidNow = 0;
  const stopOld = old.subscribe(() => { saidOld += 1; });
  const stopNow = sessionStore.subscribe(() => { saidNow += 1; });
  const A = page("A", { connected: false });
  const B = page("B");
  const both = (step, run) => {
    run();
    assert.deepEqual(sessionStore.get(), old.get(), `${step}: the state`);
    assert.equal(saidNow, saidOld, `${step}: said as often`);
    assert.equal(attachedConnection()?.name ?? null, old.attached()?.name ?? null, `${step}: the page attached`);
    assert.equal(focusedPane(), "a", `${step}: the one pane`);
    assert.deepEqual(paneState("a"), sessionStore.get(), `${step}: pane a's state is the store's`);
  };
  const ops = [
    ["attach A (loading)", () => { old.attachSession("~A", A.old); attachSession("~A", A.now); }],
    ["A ready", () => A.base.set({ connected: true, title: "a" })],
    ["A typing", () => A.base.set({ flags: { pending: true } })],
    ["A saved", () => A.base.set({ flags: { pending: false } })],
    ["A gone from its frame", () => A.base.set({ connected: false, title: undefined })],
    ["A back", () => A.base.set({ connected: true, title: "a" })],
    ["B, A kept", () => { old.attachSession("~B", B.old, { keepPrevious: true }); attachSession("~B", B.now, { keepPrevious: true }); }],
    ["detach A: not attached", () => { old.detachSession("~A"); detachSession("~A"); }],
    ["B titled", () => B.base.set({ title: "b" })],
    ["A again", () => { old.attachSession("~A", A.old); attachSession("~A", A.now); }],
    ["detach A", () => { old.detachSession("~A"); detachSession("~A"); }],
    ["detach: nothing", () => { old.detachSession(); detachSession(); }],
    ["A, kept on detach", () => { old.attachSession("~A", A.old); attachSession("~A", A.now); }],
    ["detach A kept", () => { old.detachSession(undefined, { keep: true }); detachSession(undefined, { keep: true }); }],
  ];
  for (const [step, run] of ops) both(step, run);
  assert.deepEqual(A.disposed, { old: 1, now: 1 }, "A disposed once by each, kept once by each");
  assert.deepEqual(B.disposed, { old: 1, now: 1 }, "B disposed once by each");
  assert.equal(A.base.listening, 0, "nothing listens to A");
  stopOld();
  stopNow();
});

await check("one pane: command, can, isPending, waitForSession are its page's", async () => {
  assert.deepEqual(await command("save"), { ok: false, reason: "offline" }, "no page: offline");
  const A = standIn("A", { flags: { pending: true } });
  attachSession("~A", A);
  assert.equal(attachedConnection(), A);
  assert.equal(isPending(), true);
  assert.equal(anyPending(), true);
  assert.equal(can("save"), true);
  assert.deepEqual(await command("save"), { ok: true });
  assert.deepEqual(A.asked.map((one) => one.name), ["save"]);
  setTimeout(() => A.set({ flags: { pending: false } }), 30);
  assert.equal(await waitForSession((state) => !isPending(state), 500), true);
  assert.equal(anyPending(), false);
  assert.equal(await waitForSession(() => false, 30), false, "the time up");
  assert.deepEqual(panesShown(), ["a"]);
});

// One pane: closeWindow is closeReport, its verdict and its toast, for every kind of answer.
const answers = [
  ["written", () => ({ replies: [receipt("written")] })],
  ["nothing", () => ({ replies: [receipt("nothing", { version: null })] })],
  ["stored, saved meanwhile", () => ({ flags: { pending: true }, replies: [receipt("stored")], after: (conn) => setTimeout(() => conn.set({ flags: { pending: false } }), 40) })],
  ["stored, offline", () => ({ flags: { pending: true, offline: true }, replies: [receipt("stored")] })],
  ["held, cards standing", () => ({ flags: { conflicts: 1 }, replies: [receipt("held")] })],
  ["unstored, unkept, words given back", () => ({ replies: [receipt("unstored", { reason: "unkept", text: "lost words", name: "a.txt" })] })],
  ["unstored, cards", () => ({ replies: [receipt("unstored", { reason: "cards", text: null })] })],
  ["unsure", () => ({ replies: [receipt("written", { reason: "unsure" })] })],
  ["no answer", () => ({ replies: [] })],
];
for (const [name, make] of answers) {
  await check(`one pane, ${name}: closeWindow is closeReport`, async () => {
    const run = async (close) => {
      globalThis.__toasts = [];
      const { after, ...options } = make();
      const conn = standIn("A", options);
      attachSession("~A", conn);
      after?.(conn);
      const verdict = await close();
      const toasts = globalThis.__toasts.map(({ message, action, tone }) => ({ message, action, tone }));
      detachSession();
      return { verdict, toasts, asked: prepared(conn).map((one) => one.fields) };
    };
    const before = await run(() => closeReport(WITHIN, { ending: name === "written" }));
    const now = await run(() => closeWindow(WITHIN, { ending: name === "written" }));
    assert.deepEqual(now, before);
  });
}
await check("no page: closeWindow says all of it saved", async () => {
  assert.deepEqual(await closeWindow(WITHIN), { saved: true, kept: true, reason: "", outcome: "nothing" });
});

// ---------- two panes: the store follows the focus ----------

await check("two panes: sessionStore mirrors the focused pane and follows the focus", async () => {
  const A = standIn("A");
  const B = standIn("B", { flags: { pending: true } });
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  assert.equal(sessionStore.get().slug, "~A");
  assert.equal(paneState("b").slug, "~B");
  assert.deepEqual(panesShown(), ["a", "b"], "the focused one first");
  let said = 0;
  const stop = sessionStore.subscribe(() => { said += 1; });
  B.set({ title: "b" });
  assert.equal(said, 0, "the other pane's change: not in the store");
  assert.equal(paneState("b").title, "b");
  assert.equal(isPending(), false, "the focused pane waits on nothing");
  assert.equal(anyPending(), true, "…the other does");
  assert.equal(attachedConnection(), A);
  focusSession("b");
  assert.equal(said, 1, "the focus moved: said once");
  assert.equal(sessionStore.get(), paneState("b"), "the store is pane b's");
  assert.equal(focusedPane(), "b");
  assert.deepEqual(panesShown(), ["b", "a"]);
  assert.equal(attachedConnection(), B);
  assert.equal(isPending(), true);
  await command("save");
  assert.deepEqual(B.asked.map((one) => one.name), ["save"], "the command to the focused pane's page");
  assert.equal(A.asked.length, 0);
  A.set({ title: "a2" });
  assert.equal(said, 1, "pane a's change: not in the store now");
  B.set({ flags: { pending: false } });
  assert.equal(said, 2);
  assert.equal(anyPending(), false);
  focusSession("b");
  assert.equal(said, 2, "the same focus: nothing said");
  // the focused pane's page detached: the store says no page; the other pane's stays
  detachSession();
  assert.equal(sessionStore.get(), NO_SESSION);
  assert.equal(paneState("a").slug, "~A");
  assert.equal(B.disposed, 1);
  stop();
});

// ---------- handles ----------

await check("a handle bound on a pane: its commands go there after the focus moved", async () => {
  const A = standIn("A", { focus: { caret: { block: null, text: "", line: 3, column: 1, version: "h1" }, selection: null } });
  const B = standIn("B");
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  const here = bindFocused();
  assert.deepEqual([here.pane, here.slug, here.version], ["a", "~A", "h1"]);
  focusSession("b");
  assert.equal(here.alive(), true);
  assert.equal(here.state().slug, "~A", "its state is pane a's, the focus elsewhere");
  assert.equal(here.can("save"), true);
  assert.deepEqual(await here.command("save"), { ok: true });
  assert.deepEqual(A.asked.map((one) => one.name), ["save"], "to the page it was bound on");
  assert.equal(B.asked.length, 0, "not to the focused pane's");
  const there = bindPane("b");
  assert.deepEqual([there.pane, there.slug, there.version], ["b", "~B", null], "no version said: null");
});

await check("a handle's page replaced (attached anew, detached): gone, never sent on, waitFor false", async () => {
  const A = standIn("A");
  attachSession("~A", A);
  const here = bindFocused();
  const waiting = here.waitFor(() => false, 2000);
  const A2 = standIn("A2");
  attachSession("~A", A2); // the same document shown again (a reload swaps in a new frame)
  assert.equal(await waiting, false, "the wait ends as the page goes");
  assert.equal(here.alive(), false);
  assert.deepEqual(await here.command("save"), { ok: false, reason: "gone" });
  assert.equal(A2.asked.length, 0, "never to the new page");
  assert.equal(await here.waitFor(() => true, 2000), false, "waitFor: false at once");
  assert.equal(here.state(), NO_SESSION);
  assert.equal(here.can("save"), false);
  const again = bindFocused();
  detachSession();
  assert.equal(again.alive(), false, "detached: dead");
  assert.deepEqual(await again.command("save"), { ok: false, reason: "gone" });
});

await check("a handle's page gone from its frame and another come in its place (the same connection): gone", async () => {
  const B = standIn("B");
  attachSession("~B", B, { pane: "b" });
  const there = bindPane("b");
  const loading = standIn("L", { connected: false });
  attachSession("~L", loading);
  const early = bindFocused();
  loading.set({ connected: true });
  assert.equal(early.alive(), true, "bound while its page loaded: alive once it is ready");
  B.set({ connected: false });
  B.set({ connected: true });
  assert.equal(there.alive(), false);
  assert.deepEqual(await there.command("save"), { ok: false, reason: "gone" });
  assert.equal(B.asked.length, 0);
  assert.equal(bindPane("b").alive(), true, "a handle bound now: the page now");
});

await check("a handle: waitFor true when its pane's state comes, whatever the focus; a pane with no page: offline", async () => {
  const A = standIn("A", { flags: { pending: true } });
  const B = standIn("B");
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  const here = bindFocused();
  focusSession("b");
  setTimeout(() => A.set({ flags: { pending: false } }), 30);
  assert.equal(await here.waitFor((state) => !isPending(state), 1000), true);
  assert.equal(await here.waitFor(() => false, 30), false, "the time up");
  detachSession(undefined, { pane: "b" });
  const none = bindPane("b");
  assert.equal(none.alive(), false);
  assert.deepEqual(await none.command("save"), { ok: false, reason: "offline" });
});

// ---------- leaving and closing by pane ----------

await check("leaveReport and closeReport by pane: the pane given, pinned at the start", async () => {
  const A = standIn("A", { replies: [receipt("written")] });
  const B = standIn("B", { flags: { pending: true }, replies: [receipt("stored"), receipt("written", { version: "v2" })] });
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  assert.equal((await leaveReport(WITHIN, { pane: "b" })).outcome, "stored");
  assert.equal(prepared(A).length, 0, "pane a not asked");
  assert.equal(prepared(B).length, 1);
  setTimeout(() => B.set({ flags: { pending: false } }), 40);
  const closing = closeReport(1000, { pane: "b", quiet: true });
  focusSession("b");
  focusSession("a");
  assert.deepEqual(await closing, { saved: true, kept: true, reason: "", outcome: "written" }, "pane b's state waited for");
  assert.equal(prepared(A).length, 0);
  assert.equal((await leaveReport(WITHIN)).outcome, "written", "no pane: the focused one");
  assert.equal(prepared(A).length, 1);
});

// What the shell makes of a verdict (close.cjs).
const shellCase = (verdict) => closeCase({ asked: true, answer: closeAnswer(verdict) });
const RANK = { go: 0, kept: 1, silent: 2, lost: 3 };

const verdicts = [
  { saved: true, kept: true, reason: "", outcome: "written" },
  { saved: true, kept: true, reason: "", outcome: "nothing" },
  { saved: true, kept: true, reason: "held", outcome: "held" },
  { saved: false, kept: true, reason: "offline", outcome: "stored" },
  { saved: false, kept: true, reason: "pending", outcome: "stored" },
  { saved: false, kept: false, reason: "offline", outcome: "written" },
  { saved: false, kept: false, reason: "unkept", outcome: "unstored" },
  { saved: false, kept: false, reason: "cards", outcome: "unstored" },
  { saved: false, kept: false, reason: "conflicts", outcome: "held" },
  { saved: false, kept: false, reason: "unsure", outcome: "written" },
  { saved: false, kept: true, reason: "timeout", outcome: "unstored" },
  { saved: false, kept: false, reason: "timeout", outcome: "unstored" },
];
await check("worseVerdict: the shell reads the worse of the two, either way round", async () => {
  for (const one of verdicts) {
    assert.equal(closeCaseOf(one), shellCase(one), `closeCaseOf ${JSON.stringify(one)} as close.cjs reads it`);
    for (const two of verdicts) {
      const merged = worseVerdict([one, two]);
      const want = RANK[shellCase(one)] >= RANK[shellCase(two)] ? shellCase(one) : shellCase(two);
      assert.equal(shellCase(merged), want, `${JSON.stringify(one)} + ${JSON.stringify(two)}`);
      assert.equal(shellCase(worseVerdict([two, one])), want, "either way round");
      assert.equal(merged.saved, one.saved && two.saved);
      assert.equal(merged.kept, one.kept && two.kept);
    }
  }
  assert.deepEqual(worseVerdict([verdicts[0], verdicts[2]]), { saved: true, kept: true, reason: "held", outcome: "held" }, "written and held: held");
  assert.equal(worseVerdict([verdicts[0], verdicts[6]]).outcome, "unstored");
  assert.equal(worseVerdict([verdicts[1], verdicts[0]]).outcome, "nothing", "written < nothing");
  assert.deepEqual(worseVerdict([]), { saved: true, kept: true, reason: "", outcome: "nothing" });
});

await check("closeWindow, two panes: written and held → held (saved, nothing asked of the reader)", async () => {
  const A = standIn("A", { replies: [receipt("written")] });
  const B = standIn("B", { flags: { conflicts: 1 }, replies: [receipt("held")] });
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  const verdict = await closeWindow(WITHIN);
  assert.deepEqual(verdict, { saved: true, kept: true, reason: "held", outcome: "held" });
  assert.equal(shellCase(verdict), "go");
  assert.equal(prepared(A).length, 1, "pane a asked once");
  assert.equal(prepared(B).length, 1, "pane b asked once");
});

await check("closeWindow, two panes: one unstored (kept nowhere) → lost; one toast, with 下载成文件", async () => {
  const A = standIn("A", { replies: [receipt("written")] });
  const B = standIn("B", { replies: [receipt("unstored", { reason: "unkept", text: "lost words", name: "b.txt" })] });
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  const verdict = await closeWindow(WITHIN);
  assert.equal(shellCase(verdict), "lost");
  assert.equal(verdict.outcome, "unstored");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(globalThis.__toasts.length, 1, "said once");
  assert.equal(globalThis.__toasts[0].action, "下载成文件", "the other pane's words offered");
});

await check("closeWindow, two panes with something to say each: the focused pane's toast, once", async () => {
  const A = standIn("A", { replies: [receipt("unstored", { reason: "unsaved", text: "web words", name: "a.html" })] });
  const B = standIn("B", { replies: [receipt("unstored", { reason: "unkept", text: "lost words", name: "b.txt" })] });
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  focusSession("b");
  await closeWindow(WITHIN);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(globalThis.__toasts.length, 1);
  assert.match(globalThis.__toasts[0].message, /这个浏览器存不下它们/, "pane b's (focused) words, not pane a's web page");
  assert.match(globalThis.__toasts[0].detail ?? "", /「a\.html」/, "…and pane a's said under it: 下载成文件 downloads both");
  assert.equal(globalThis.__toasts[0].action, "下载成文件");
});

await check("closeWindow, two panes: one that cannot say and one with words → the words' toast, with 下载成文件", async () => {
  const A = standIn("A", { replies: [receipt("unstored", { reason: "unsure" })] });
  const B = standIn("B", { replies: [receipt("unstored", { reason: "cards", text: "card words", name: "t.csv" })] });
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  await closeWindow(WITHIN);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(globalThis.__toasts.length, 1);
  assert.match(globalThis.__toasts[0].message, /卡片上还有修改没写进文件/, "what can be downloaded first");
  assert.equal(globalThis.__toasts[0].action, "下载成文件");
  assert.equal(globalThis.__toasts[0].detail, undefined, "only one to download");
});

await check("closeWindow, two panes: no answer from one → silent; kept and lost → lost; ending sent to both", async () => {
  {
    const A = standIn("A", { flags: { pending: true }, replies: [] });
    const B = standIn("B", { flags: { pending: true, offline: true }, replies: [receipt("stored")] });
    attachSession("~A", A);
    attachSession("~B", B, { pane: "b" });
    const verdict = await closeWindow(WITHIN, { ending: true });
    assert.equal(shellCase(verdict), "silent", JSON.stringify(verdict));
    assert.deepEqual(prepared(A).map((one) => one.fields), [{ ending: true }]);
    assert.deepEqual(prepared(B).map((one) => one.fields), [{ ending: true }]);
  }
  detachSession(undefined, { pane: "a" });
  detachSession(undefined, { pane: "b" });
  {
    const A = standIn("A", { flags: { pending: true, offline: true }, replies: [receipt("stored")] });
    const B = standIn("B", { replies: [receipt("unstored", { reason: "cards", text: null })] });
    attachSession("~A", A);
    attachSession("~B", B, { pane: "b" });
    const verdict = await closeWindow(WITHIN);
    assert.equal(shellCase(verdict), "lost");
    assert.equal(verdict.kept, false);
  }
});

await check("closeWindow then 取消: both pages still attached, neither disposed, both still answer", async () => {
  const A = standIn("A", { flags: { pending: true, offline: true }, replies: [receipt("stored")] });
  const B = standIn("B", { flags: { pending: true, offline: true }, replies: [receipt("stored")] });
  attachSession("~A", A);
  attachSession("~B", B, { pane: "b" });
  const verdict = await closeWindow(WITHIN);
  assert.equal(shellCase(verdict), "kept");
  assert.equal(paneConnection("a"), A);
  assert.equal(paneConnection("b"), B);
  assert.deepEqual([A.disposed, B.disposed], [0, 0]);
  A.set({ flags: { pending: false, offline: false } });
  B.set({ flags: { pending: false, offline: false } });
  assert.deepEqual(await command("save"), { ok: true });
  assert.deepEqual(await bindPane("b").command("save"), { ok: true });
  assert.equal(anyPending(), false);
});

// ---------- handing a file over ----------

const FOLDER = `fp-${"f".repeat(26)}`;
const FILE = "d".repeat(26);
const ENTRY = `~${FOLDER}/${FILE}`;

await check("handOver: the file shown in the other pane only: that pane asked", async () => {
  const A = standIn("A", { replies: [receipt("written", { version: "v9" })] });
  const B = standIn("B", { replies: [receipt("written", { version: "v2" })] });
  attachSession(`~${FOLDER}/${"e".repeat(26)}`, A);
  attachSession(ENTRY, B, { pane: "b" });
  const given = await handOver(FILE, "source", WITHIN);
  assert.deepEqual([given.grant, given.receipt.version, given.asked], ["edit", "v2", true]);
  assert.equal(prepared(A).length, 0);
  assert.deepEqual(prepared(B).map((one) => one.fields), [{ hold: true }]);
});

await check("handOver: the file shown in both panes: both asked, the worse grant; a pane given: that one alone", async () => {
  const A = standIn("A", { replies: [receipt("written", { version: "v2" }), receipt("written", { version: "v2" })] });
  const B = standIn("B", { flags: { pending: true, offline: true }, replies: [receipt("stored")] });
  attachSession(ENTRY, A);
  attachSession(ENTRY, B, { pane: "b" });
  const given = await handOver(FILE, "source", WITHIN);
  assert.deepEqual([given.grant, given.receipt.outcome], ["read", "stored"], "pane b's stored: read");
  assert.equal(prepared(A).length, 1);
  assert.equal(prepared(B).length, 1);
  const alone = await handOver(FILE, "source", WITHIN, { pane: "a" });
  assert.deepEqual([alone.grant, alone.receipt.version], ["edit", "v2"]);
  assert.equal(prepared(B).length, 1, "pane b not asked again");
  detachSession(undefined, { pane: "b" });
  detachSession(undefined, { pane: "a" });
  const none = await handOver(FILE, "source", WITHIN);
  assert.deepEqual([none.grant, none.asked, none.receipt.outcome], ["edit", false, "nothing"], "no pane shows it");
});

// ---------- the frames ----------

await check("paneFrame, paneOfFrame, paneAtPoint: by the pane's report area", async () => {
  const dom = new JSDOM(`<!doctype html><main>
    <div class="report-view" data-pane="a"><iframe class="report-frame" data-pending data-warm id="warm"></iframe><iframe class="report-frame" id="a1"></iframe><iframe class="report-frame" data-pending id="next"></iframe></div>
    <div class="report-view" data-pane="b"><iframe class="report-frame" id="b1"></iframe></div>
    <iframe class="report-frame" id="loose"></iframe></main>`);
  const { document, HTMLIFrameElement } = dom.window;
  const saved = { document: globalThis.document, HTMLIFrameElement: globalThis.HTMLIFrameElement };
  Object.assign(globalThis, { document, HTMLIFrameElement });
  try {
    const at = (id) => document.getElementById(id);
    assert.equal(paneFrame(), at("a1"), "the focused pane's shown frame (not the kept one, not the one loading)");
    assert.equal(paneFrame("b"), at("b1"));
    focusSession("b");
    assert.equal(paneFrame(), at("b1"), "the focus moved");
    focusSession("a");
    assert.equal(paneOfFrame(at("a1")), "a");
    assert.equal(paneOfFrame(at("b1")), "b");
    assert.equal(paneOfFrame(at("next")), null, "loading");
    assert.equal(paneOfFrame(at("warm")), null, "kept");
    assert.equal(paneOfFrame(at("loose")), null, "outside a pane");
    assert.equal(paneOfFrame(document.querySelector("main")), null, "not a frame");
    assert.equal(paneOfFrame(null), null);
    document.elementFromPoint = (x) => (x < 100 ? at("a1") : x < 200 ? document.querySelector('[data-pane="b"]') : document.querySelector("main"));
    assert.equal(paneAtPoint(50, 10), "a");
    assert.equal(paneAtPoint(150, 10), "b");
    assert.equal(paneAtPoint(250, 10), null);
    document.querySelector('[data-pane="b"]').remove();
    assert.equal(paneFrame("b"), null, "no such pane");
  } finally {
    Object.assign(globalThis, saved);
  }
});

await check("a state handed over at once, the messages before it still on their way", () => {
  const { window } = new JSDOM("<!doctype html><iframe></iframe>", { url: "http://127.0.0.1/" });
  const saved = { window: globalThis.window, location: globalThis.location };
  Object.assign(globalThis, { window, location: window.location });
  try {
    const frame = window.document.querySelector("iframe");
    const envelope = { protocol: "gallery/session", v: 2, slug: "doc" };
    const post = (fields) => window.dispatchEvent(new window.MessageEvent("message", { source: frame.contentWindow, origin: window.location.origin, data: { ...envelope, ...fields } }));
    const atOnce = (fields) => frame.dispatchEvent(new window.CustomEvent("gallery-session", { detail: { ...envelope, ...fields } }));
    const conn = connectFrame(frame, { slug: "doc", onReady() {}, onKey() {}, onNotice() {} });
    let now = null;
    let said = 0;
    conn.subscribe((snapshot) => { now = snapshot; said += 1; });
    const bar = (focus) => ({ views: [], tools: [], facts: [], ...(focus ? { find: { words: "", hint: "", focus } } : {}) });
    const state = (turn, focus) => ({ type: "state", title: "t", state: IDLE, bar: bar(focus), ...(turn ? { turn } : {}) });
    atOnce(state(2, 5));
    assert.equal(now.connected, false, "a page not heard of yet: nothing");
    assert.equal(now.bar, undefined);
    post({ type: "ready", commands: [], title: "t", state: IDLE, bar: bar(0) });
    atOnce(state(2, 5));
    assert.equal(now.bar.find.focus, 5, "there as the event is over");
    const before = said;
    post(state(1, 0));
    post(state(2, 5));
    assert.equal(now.bar.find?.focus, 5, "the state before it, heard after it, does not close the field");
    assert.equal(said, before, "nor is the same one said twice");
    post(state(3, 0));
    assert.equal(now.bar.find, undefined, "the next one counts");
    post({ type: "ready", commands: [], title: "t", state: IDLE, bar: bar(0) });
    post(state(1, 7));
    assert.equal(now.bar.find.focus, 7, "another page counts from its own first");
    post(state(0, 0));
    assert.equal(now.bar.find, undefined, "a page that does not number its states is heard as ever");
    conn.dispose();
    atOnce(state(9, 9));
    assert.equal(now.bar.find, undefined, "let go of: nothing");
  } finally {
    Object.assign(globalThis, saved);
  }
});

assert.equal(paneStore("a").get(), NO_SESSION, "every pane left empty");
assert.deepEqual(failed, [], `pane-sessions:\n${failed.join("\n")}`);
console.log("pane-sessions: ok");
