import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { grantOf } from "../../src/shared/save-receipt.mjs";
import {
  GRANTS, HAND_FOR, NO_PAGE, NO_VIEW, askHand, askViews, createDocSessions, createStore, createViewSessions, docKey, parseDocKey,
  sameVersion, worseGrant,
} from "../../src/shared/view-sessions.mjs";

// A document's session and its views (src/shared/view-sessions.mjs; docs/folders.md "Sessions and views"):
// - the cases of tests/unit/pane-sessions.mjs that are the panes' (src/workbench/app/session/panes.ts), run again on an instance made
//   as the workbench's would be (views a and b, its empty state, the key said as `slug`), each with the same result: one view step for
//   step as the old sessionStore (the same states said, as often, the same page attached and disposed), the facade following the
//   focus, a handle staying with the view and the page it was bound on and dead once that page is replaced, a handle pinned as an ask
//   starts, a handover asking every view that shows the document and taking the worst grant;
// - the cases of tests/unit/doc-sessions.mjs that are the handover's (state/doc-sessions.ts, state/handoff.ts handFace), the same:
//   what each receipt grants and why, a hand of read taken once and only for a while, and a face change asking the page with `hold`,
//   staying on a card or words kept nowhere, waiting for a batch on its way, handing read to the next view;
// - then what is new: a document's key (two workspaces' one path two sessions, two hosts' one file two, a path never part of it), one
//   writer among a host's panels and its handover's three grants, a claim while a handover is under way, a stale or dead writer, the
//   view handed to gone, requests on their way and a late answer, a recovery draft, views made and dropped, each view's own place;
// - a handover decided elsewhere (`handed`, the workbench's state/doc-sessions.ts): recorded as handOver records the same grant.

const IDLE = { editing: false, pending: false, saving: false, offline: false, conflicts: 0, unfit: 0, changed: false };
const NO_SESSION = { slug: null, connected: false, commands: [], flags: IDLE };
// An instance as the workbench's panes would be: its fixed panes, its empty state, its key said as `slug`.
const workbench = () => createViewSessions({ views: ["a", "b"], empty: NO_SESSION, stateOf: (snapshot, slug) => ({ ...snapshot, slug }) });

// A page's session as the workbench's connection.ts gives it (tests/unit/pane-sessions.mjs's stand-in): any number of listeners;
// `replies` answer prepare-close one by one (a function: its promise; none left: no answer, a timeout at the command's time);
// `set(change)` says a new snapshot; what was asked and how often it was disposed are kept.
function standIn(name, { connected = true, flags = {}, replies = [], focus, commands = ["prepare-close", "save"], most = Infinity } = {}) {
  const asked = [];
  const listeners = new Set();
  let snapshot = { connected, commands, flags: { ...IDLE, ...flags }, ...(focus ? { focus } : {}) };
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
      if (typeof reply === "function") return reply();
      return reply ? Promise.resolve(reply) : new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: "timeout" }), Math.min(within, most)));
    },
    dispose() { conn.disposed += 1; },
    get listening() { return listeners.size; },
  };
  return conn;
}
const receipt = (outcome, extra = {}) => ({ ok: true, canClose: true, outcome, version: "v1", stored: outcome !== "unstored", ...extra });
const prepared = (conn) => conn.asked.filter((one) => one.name === "prepare-close");
const WITHIN = 300;

const failed = [];
async function check(name, run) {
  try {
    await run();
  } catch (error) {
    failed.push(`${name}: ${String(error.message).split("\n")[0]}`);
  }
}

// The focused view's command and wait, as sessionStore.ts makes them of the facade.
const commandOf = (vs) => (name, fields, timeout) => {
  const conn = vs.connection();
  return conn ? conn.command(name, fields, timeout) : Promise.resolve({ ok: false, reason: "offline" });
};
function waitFacade(vs, test, timeout) {
  return new Promise((resolve) => {
    if (test(vs.facade.get())) { resolve(true); return; }
    const timer = setTimeout(() => { unsub(); resolve(false); }, timeout);
    const unsub = vs.facade.subscribe(() => {
      if (!test(vs.facade.get())) return;
      clearTimeout(timer);
      unsub();
      resolve(true);
    });
  });
}

// ---------- the store ----------

await check("createStore: said once per change, never for the value it holds, fn or value", async () => {
  const store = createStore(1);
  let said = 0;
  const stop = store.subscribe(() => { said += 1; });
  store.set(1);
  store.set((n) => n + 1);
  store.set(2);
  store.set(3);
  assert.deepEqual([store.get(), said], [3, 2]);
  stop();
  store.set(4);
  assert.equal(said, 2, "not said after unsubscribing");
});

// ---------- the views: tests/unit/pane-sessions.mjs's cases ----------

// src/workbench/app/session/sessionStore.ts before the panes (2026-12-15), as JavaScript (pane-sessions.mjs's copy).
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

await check("one view: every state said, as often, the same page attached and disposed as the old sessionStore", async () => {
  const vs = workbench();
  const old = oldSessionStore();
  const page = (name, options) => {
    const base = standIn(name, options);
    const face = (who) => ({ name, subscribe: base.subscribe, command: base.command, dispose: () => { face.disposed[who] += 1; } });
    face.disposed = { old: 0, now: 0 };
    return { base, old: face("old"), now: face("now"), get disposed() { return face.disposed; } };
  };
  let saidOld = 0;
  let saidNow = 0;
  const stopOld = old.subscribe(() => { saidOld += 1; });
  const stopNow = vs.facade.subscribe(() => { saidNow += 1; });
  const A = page("A", { connected: false });
  const B = page("B");
  const both = (step, run) => {
    run();
    assert.deepEqual(vs.facade.get(), old.get(), `${step}: the state`);
    assert.equal(saidNow, saidOld, `${step}: said as often`);
    assert.equal(vs.connection()?.name ?? null, old.attached()?.name ?? null, `${step}: the page attached`);
    assert.equal(vs.focused(), "a", `${step}: the one view`);
    assert.deepEqual(vs.state("a"), vs.facade.get(), `${step}: view a's state is the facade's`);
  };
  const ops = [
    ["attach A (loading)", () => { old.attachSession("~A", A.old); vs.attach(undefined, "~A", A.now); }],
    ["A ready", () => A.base.set({ connected: true, title: "a" })],
    ["A typing", () => A.base.set({ flags: { pending: true } })],
    ["A saved", () => A.base.set({ flags: { pending: false } })],
    ["A gone from its frame", () => A.base.set({ connected: false, title: undefined })],
    ["A back", () => A.base.set({ connected: true, title: "a" })],
    ["B, A kept", () => { old.attachSession("~B", B.old, { keepPrevious: true }); vs.attach(undefined, "~B", B.now, { keepPrevious: true }); }],
    ["detach A: not attached", () => { old.detachSession("~A"); vs.detach(undefined, { key: "~A" }); }],
    ["B titled", () => B.base.set({ title: "b" })],
    ["A again", () => { old.attachSession("~A", A.old); vs.attach(undefined, "~A", A.now); }],
    ["detach A", () => { old.detachSession("~A"); vs.detach(undefined, { key: "~A" }); }],
    ["detach: nothing", () => { old.detachSession(); vs.detach(); }],
    ["A, kept on detach", () => { old.attachSession("~A", A.old); vs.attach(undefined, "~A", A.now); }],
    ["detach A kept", () => { old.detachSession(undefined, { keep: true }); vs.detach(undefined, { keep: true }); }],
  ];
  for (const [step, run] of ops) both(step, run);
  assert.deepEqual(A.disposed, { old: 1, now: 1 }, "A disposed once by each, kept once by each");
  assert.deepEqual(B.disposed, { old: 1, now: 1 }, "B disposed once by each");
  assert.equal(A.base.listening, 0, "nothing listens to A");
  stopOld();
  stopNow();
});

await check("one view: command, can, isPending, waitFor are its page's", async () => {
  const vs = workbench();
  const command = commandOf(vs);
  assert.deepEqual(await command("save"), { ok: false, reason: "offline" }, "no page: offline");
  const A = standIn("A", { flags: { pending: true } });
  vs.attach(undefined, "~A", A);
  assert.equal(vs.connection(), A);
  assert.equal(vs.isPending(), true);
  assert.equal(vs.anyPending(), true);
  assert.equal(vs.can("save"), true);
  assert.deepEqual(await command("save"), { ok: true });
  assert.deepEqual(A.asked.map((one) => one.name), ["save"]);
  setTimeout(() => A.set({ flags: { pending: false } }), 30);
  assert.equal(await waitFacade(vs, (state) => !vs.isPending(state), 500), true);
  assert.equal(vs.anyPending(), false);
  assert.equal(await waitFacade(vs, () => false, 30), false, "the time up");
  assert.equal(await vs.waitFor("a", () => false, 30), false, "a view's wait: the time up");
  assert.deepEqual(vs.shown(), ["a"]);
});

await check("two views: the facade mirrors the focused view and follows the focus", async () => {
  const vs = workbench();
  const command = commandOf(vs);
  const A = standIn("A");
  const B = standIn("B", { flags: { pending: true } });
  vs.attach(undefined, "~A", A);
  vs.attach("b", "~B", B);
  assert.equal(vs.facade.get().slug, "~A");
  assert.equal(vs.state("b").slug, "~B");
  assert.deepEqual(vs.shown(), ["a", "b"], "the focused one first");
  let said = 0;
  const stop = vs.facade.subscribe(() => { said += 1; });
  B.set({ title: "b" });
  assert.equal(said, 0, "the other view's change: not in the facade");
  assert.equal(vs.state("b").title, "b");
  assert.equal(vs.isPending(), false, "the focused view waits on nothing");
  assert.equal(vs.anyPending(), true, "…the other does");
  assert.equal(vs.connection(), A);
  vs.focus("b");
  assert.equal(said, 1, "the focus moved: said once");
  assert.equal(vs.facade.get(), vs.state("b"), "the facade is view b's");
  assert.equal(vs.store("b").get(), vs.state("b"), "its store holds it");
  assert.equal(vs.focused(), "b");
  assert.deepEqual(vs.shown(), ["b", "a"]);
  assert.equal(vs.connection(), B);
  assert.equal(vs.isPending(), true);
  await command("save");
  assert.deepEqual(B.asked.map((one) => one.name), ["save"], "the command to the focused view's page");
  assert.equal(A.asked.length, 0);
  A.set({ title: "a2" });
  assert.equal(said, 1, "view a's change: not in the facade now");
  B.set({ flags: { pending: false } });
  assert.equal(said, 2);
  assert.equal(vs.anyPending(), false);
  vs.focus("b");
  assert.equal(said, 2, "the same focus: nothing said");
  vs.detach();
  assert.equal(vs.facade.get(), NO_SESSION, "the focused view's page detached: no page");
  assert.equal(vs.state("a").slug, "~A");
  assert.equal(B.disposed, 1);
  stop();
});

await check("a handle bound on a view: its commands go there after the focus moved", async () => {
  const vs = workbench();
  const A = standIn("A", { focus: { caret: { block: null, text: "", line: 3, column: 1, version: "h1" }, selection: null } });
  const B = standIn("B");
  vs.attach(undefined, "~A", A);
  vs.attach("b", "~B", B);
  const here = vs.bind();
  assert.deepEqual([here.view, here.key, here.version], ["a", "~A", "h1"]);
  vs.focus("b");
  assert.equal(here.alive(), true);
  assert.equal(here.state().slug, "~A", "its state is view a's, the focus elsewhere");
  assert.equal(here.can("save"), true);
  assert.deepEqual(await here.command("save"), { ok: true });
  assert.deepEqual(A.asked.map((one) => one.name), ["save"], "to the page it was bound on");
  assert.equal(B.asked.length, 0, "not to the focused view's");
  const there = vs.bind("b");
  assert.deepEqual([there.view, there.key, there.version], ["b", "~B", null], "no version said: null");
});

await check("a handle's page replaced (attached anew, detached): gone, never sent on, waitFor false", async () => {
  const vs = workbench();
  const A = standIn("A");
  vs.attach(undefined, "~A", A);
  const here = vs.bind();
  const waiting = here.waitFor(() => false, 2000);
  const A2 = standIn("A2");
  vs.attach(undefined, "~A", A2);
  assert.equal(await waiting, false, "the wait ends as the page goes");
  assert.equal(here.alive(), false);
  assert.deepEqual(await here.command("save"), { ok: false, reason: "gone" });
  assert.equal(A2.asked.length, 0, "never to the new page");
  assert.equal(await here.waitFor(() => true, 2000), false, "waitFor: false at once");
  assert.equal(here.state(), NO_SESSION);
  assert.equal(here.can("save"), false);
  const again = vs.bind();
  vs.detach();
  assert.equal(again.alive(), false, "detached: dead");
  assert.deepEqual(await again.command("save"), { ok: false, reason: "gone" });
});

await check("a handle's page gone from its frame and another come in its place (the same connection): gone", async () => {
  const vs = workbench();
  const B = standIn("B");
  vs.attach("b", "~B", B);
  const there = vs.bind("b");
  const loading = standIn("L", { connected: false });
  vs.attach(undefined, "~L", loading);
  const early = vs.bind();
  loading.set({ connected: true });
  assert.equal(early.alive(), true, "bound while its page loaded: alive once it is ready");
  B.set({ connected: false });
  B.set({ connected: true });
  assert.equal(there.alive(), false);
  assert.deepEqual(await there.command("save"), { ok: false, reason: "gone" });
  assert.equal(B.asked.length, 0);
  assert.equal(vs.bind("b").alive(), true, "a handle bound now: the page now");
});

await check("a handle: waitFor true when its view's state comes, whatever the focus; a view with no page: offline", async () => {
  const vs = workbench();
  const A = standIn("A", { flags: { pending: true } });
  const B = standIn("B");
  vs.attach(undefined, "~A", A);
  vs.attach("b", "~B", B);
  const here = vs.bind();
  vs.focus("b");
  setTimeout(() => A.set({ flags: { pending: false } }), 30);
  assert.equal(await here.waitFor((state) => !vs.isPending(state), 1000), true);
  assert.equal(await here.waitFor(() => false, 30), false, "the time up");
  vs.detach("b");
  const none = vs.bind("b");
  assert.equal(none.alive(), false);
  assert.deepEqual(await none.command("save"), { ok: false, reason: "offline" });
});

await check("by view, pinned at the start: an ask of view b and a wait on its state, the focus moving meanwhile", async () => {
  // pane-sessions.mjs "leaveReport and closeReport by pane": the guard binds the pane it asks as it starts.
  const vs = workbench();
  const A = standIn("A", { replies: [receipt("written")] });
  const B = standIn("B", { flags: { pending: true }, replies: [receipt("stored"), receipt("written", { version: "v2" })] });
  vs.attach(undefined, "~A", A);
  vs.attach("b", "~B", B);
  assert.equal((await vs.bind("b").command("prepare-close", {}, WITHIN)).outcome, "stored");
  assert.equal(prepared(A).length, 0, "view a not asked");
  assert.equal(prepared(B).length, 1);
  setTimeout(() => B.set({ flags: { pending: false } }), 40);
  const pinned = vs.bind("b");
  const asking = pinned.command("prepare-close", {}, 1000);
  vs.focus("b");
  vs.focus("a");
  assert.equal((await asking).outcome, "written");
  assert.equal(await pinned.waitFor((state) => !vs.isPending(state) || state.flags.offline, 1000), true, "view b's state waited for");
  assert.equal(prepared(A).length, 0);
  assert.equal((await vs.bind().command("prepare-close", {}, WITHIN)).outcome, "written", "no view: the focused one");
  assert.equal(prepared(A).length, 1);
});

const FOLDER = `fp-${"f".repeat(26)}`;
const FILE = "d".repeat(26);
const ENTRY = `~${FOLDER}/${FILE}`;

await check("askViews: the document shown in the other view only: that view asked, with hold", async () => {
  const vs = workbench();
  const A = standIn("A", { replies: [receipt("written", { version: "v9" })] });
  const B = standIn("B", { replies: [receipt("written", { version: "v2" })] });
  vs.attach(undefined, `~${FOLDER}/${"e".repeat(26)}`, A);
  vs.attach("b", ENTRY, B);
  const given = await askViews(vs, ENTRY, { within: WITHIN });
  assert.deepEqual([given.grant, given.receipt.version, given.asked, given.view], ["edit", "v2", true, "b"]);
  assert.equal(prepared(A).length, 0);
  assert.deepEqual(prepared(B).map((one) => one.fields), [{ hold: true }]);
});

await check("askViews: shown in both views: both asked, the worse grant; a view given: that one alone; none: edit, not asked", async () => {
  const vs = workbench();
  const A = standIn("A", { replies: [receipt("written", { version: "v2" }), receipt("written", { version: "v2" })] });
  const B = standIn("B", { flags: { pending: true, offline: true }, replies: [receipt("stored")] });
  vs.attach(undefined, ENTRY, A);
  vs.attach("b", ENTRY, B);
  const given = await askViews(vs, ENTRY, { within: WITHIN });
  assert.deepEqual([given.grant, given.receipt.outcome, given.view], ["read", "stored", "b"], "view b's stored: read");
  assert.equal(prepared(A).length, 1);
  assert.equal(prepared(B).length, 1);
  const alone = await askViews(vs, ENTRY, { within: WITHIN, view: "a" });
  assert.deepEqual([alone.grant, alone.receipt.version], ["edit", "v2"]);
  assert.equal(prepared(B).length, 1, "view b not asked again");
  vs.detach("b");
  vs.detach("a");
  const none = await askViews(vs, ENTRY, { within: WITHIN });
  assert.deepEqual([none.grant, none.asked, none.receipt.outcome, none.view], ["edit", false, "nothing", null], "no view shows it");
  assert.equal(none.receipt, NO_PAGE);
  // By the key's own rule (the workbench's: the file id in the entry), a function of the key.
  vs.attach("b", `${ENTRY}?view=source`, standIn("S", { replies: [receipt("held")] }));
  const byFile = await askViews(vs, (key) => typeof key === "string" && key.startsWith(ENTRY), { within: WITHIN });
  assert.deepEqual([byFile.grant, byFile.view], ["stay", "b"]);
});

await check("askHand: a page not connected waited for, then asked; gone meanwhile: gone; never connected: timeout", async () => {
  const vs = workbench();
  const L = standIn("L", { connected: false, replies: [receipt("written", { version: "v4" })] });
  vs.attach(undefined, ENTRY, L);
  setTimeout(() => L.set({ connected: true }), 30);
  const late = await askHand(vs.bind(), { within: WITHIN });
  assert.deepEqual([late.receipt.outcome, late.receipt.version, late.asked], ["written", "v4", true]);
  const M = standIn("M", { connected: false });
  vs.attach(undefined, ENTRY, M);
  const going = askHand(vs.bind(), { within: WITHIN });
  vs.attach(undefined, ENTRY, standIn("N"));
  const gone = await going;
  assert.deepEqual([gone.receipt.reason, grantOf(gone.receipt)], ["gone", "stay"], "another page in its place");
  assert.equal(prepared(M).length, 0);
  vs.attach(undefined, ENTRY, standIn("O", { connected: false }));
  const never = await askHand(vs.bind(), { within: 60 });
  assert.deepEqual([never.receipt.reason, grantOf(never.receipt)], ["timeout", "stay"]);
  assert.deepEqual(await askHand(vs.bind("b")), { receipt: NO_PAGE, asked: false }, "a view with no page: not asked");
});

// ---------- the handover: tests/unit/doc-sessions.mjs's cases ----------

const shape = (outcome, extra = {}) => ({ outcome, version: "v1", stored: outcome !== "unstored", reason: "", text: null, name: null, ...extra });

await check("handOver: what each receipt grants and why (handGrant, readWhy, stayWhy)", async () => {
  const grants = [
    [shape("written"), {}, "edit", null, "written with a version: edit"],
    [shape("nothing"), {}, "edit", null, "nothing with a version: edit"],
    [shape("nothing", { version: null }), {}, "read", "version", "a page that edits and says no version: read"],
    [shape("stored"), {}, "read", "stored", "stored: read"],
    [shape("held"), {}, "stay", "cards", "a card: stay"],
    [shape("unstored"), {}, "stay", "lost", "kept nowhere: stay"],
    [shape("unstored", { reason: "timeout" }), {}, "stay", "late", "no answer: stay"],
    [shape("unstored", { reason: "gone" }), {}, "stay", "late", "gone: stay"],
    [shape("nothing", { version: null }), { editing: false }, "edit", null, "a page that edits nothing: edit, its null version no matter"],
    [shape("held", { version: null }), { editing: false }, "edit", null, "a read-only page with a card of a closed page's words: edit"],
    [shape("unstored", { reason: "timeout" }), { editing: false }, "edit", null, "a page that edits nothing and did not answer: edit"],
    [shape("held"), { shown: false }, "edit", null, "no page of the file asked: edit"],
    [shape("unstored", { reason: "unkept", text: "字" }), {}, "stay", "lost", "a text page's words the browser would not keep: lost"],
    [shape("unstored", { reason: "cards" }), {}, "stay", "cards", "a data page's cards (on the page): cards"],
    [shape("unstored", { reason: "unsure" }), {}, "stay", "late", "words sent and not answered yet: late"],
    [shape("unstored", { reason: "waiting" }), {}, "stay", "waiting", "words typed for a row not read yet: waiting"],
    [shape("unstored", { reason: "unsaved" }), {}, "stay", "page", "a plain page's words not written, still on it: page"],
    [{ ok: false, reason: "timeout" }, {}, "stay", "late", "a reply of no answer read as receiptOf reads it"],
  ];
  for (const [given, options, grant, why, said] of grants) {
    const docs = createDocSessions();
    const result = docs.handOver("k", "document", "source", given, options);
    assert.deepEqual([result.grant, result.why], [grant, why], said);
    assert.ok(GRANTS.includes(result.grant));
    assert.equal(docs.writerOf("k"), grant === "edit" ? "source" : null, `${said}: the writer`);
    if (grant === "edit") assert.equal(docs.get("k").version, options.editing === false || options.shown === false ? given.version ?? null : "v1", `${said}: the version`);
  }
});

await check("takeHand: once, for a while; an edit gives none; lastHand", async () => {
  let clock = 1000;
  const docs = createDocSessions({ now: () => clock });
  docs.handOver("k", "document", "source", shape("stored"));
  assert.deepEqual({ ...docs.lastHand("k"), at: 0 }, { view: "source", from: "document", grant: "read", why: "stored", at: 0 });
  assert.deepEqual(docs.takeHand("k", "source"), { grant: "read", why: "stored", from: "document" });
  assert.equal(docs.takeHand("k", "source"), null, "taken once");
  docs.handOver("k", "source", "document", shape("stored"));
  assert.equal(docs.takeHand("k", "document", clock + HAND_FOR + 1), null, "too late: none");
  docs.handOver("k", "source", "document", shape("stored"));
  docs.handOver("k", "source", "document", shape("written"));
  assert.equal(docs.takeHand("k", "document"), null, "edit: no hand (the page's own gate)");
  assert.equal(docs.lastHand("k").grant, "edit");
  assert.equal(docs.lastHand("none"), null);
});

await check("handed: a grant decided elsewhere (the workbench's B2) recorded as handOver records it, refusing nothing", async () => {
  let clock = 1000;
  const docs = createDocSessions({ now: () => clock });
  // As handOver would of the same receipts: the same session, the same last, the same hand.
  for (const [receipt, grant, why] of [[shape("stored"), "read", "stored"], [shape("nothing", { version: null }), "read", "version"], [shape("written"), "edit", null]]) {
    const by = createDocSessions({ now: () => clock });
    const said = by.handOver("k", "document", "source", receipt);
    const mine = createDocSessions({ now: () => clock });
    const last = mine.handed("k", "document", "source", { grant, why, version: receipt.version });
    assert.deepEqual([said.grant, said.why], [grant, why]);
    assert.deepEqual(last, by.lastHand("k"), `${grant} ${why}: its last`);
    assert.deepEqual(mine.get("k"), by.get("k"), `${grant} ${why}: the session`);
    assert.deepEqual(mine.takeHand("k", "source"), by.takeHand("k", "source"), `${grant} ${why}: the hand`);
  }
  // A hand of read, once, within handFor of the moment given.
  assert.deepEqual(docs.handed("f", "document", "f?view=source", { grant: "read", why: "stored", at: 5 }), { view: "f?view=source", from: "document", grant: "read", why: "stored", at: 5 });
  assert.deepEqual(docs.takeHand("f", "f?view=source", 5 + HAND_FOR), { grant: "read", why: "stored", from: "document" });
  assert.equal(docs.takeHand("f", "f?view=source", 5), null, "taken once");
  docs.handed("f", "source", "f", { grant: "read", why: "stored" });
  assert.equal(docs.lastHand("f").at, 1000, "at: now by default");
  assert.equal(docs.takeHand("f", "f", clock + HAND_FOR + 1), null, "too late: none");
  // An edit takes the hand back and moves the writer, at the version given (none by default).
  docs.handed("f", "source", "f", { grant: "read", why: "stored" });
  docs.handed("f", "source", "f", { grant: "edit" });
  assert.equal(docs.takeHand("f", "f"), null, "edit: no hand");
  assert.deepEqual([docs.writerOf("f"), docs.get("f").version], ["f", null]);
  docs.handed("f", "f", "f?view=source", { grant: "edit", version: "v9" });
  assert.deepEqual([docs.writerOf("f"), docs.get("f").version], ["f?view=source", "v9"]);
  // Refusing nothing: a live writer neither from nor to, a handover of others under way.
  docs.claimWriter("w", "x");
  docs.beginHand("w", "x", "z");
  assert.equal(docs.handed("w", "document", "y", { grant: "read", why: "version" }).view, "y");
  assert.deepEqual(docs.takeHand("w", "y"), { grant: "read", why: "version", from: "document" });
  assert.equal(docs.writerOf("w"), "x", "the writer kept");
  assert.deepEqual(docs.get("w").handing, { from: "x", to: "z", at: 1000 }, "another handover still under way");
  docs.handed("w", "x", "z", { grant: "edit" });
  assert.equal(docs.get("w").handing, null, "its own handover ended");
  // Any other grant moves nothing, makes nothing.
  assert.equal(docs.handed("s", "document", "y", { grant: "stay", why: "cards" }), null);
  assert.equal(docs.handed("s", "document", "y", {}), null);
  assert.equal(docs.get("s"), null);
  assert.throws(() => docs.handed("s", "document", null, { grant: "read" }), TypeError);
});

// handFace (state/handoff.ts) made of the views and the sessions: the focused page's editing read as it starts, the document's
// views asked (askViews, with hold), the sessions' handOver of the worst receipt.
async function handFace(vs, docs, key, from, to, within = 5000) {
  const editing = vs.facade.get().flags.editing !== false;
  docs.beginHand(key, from, to);
  const given = await askViews(vs, key, { within });
  return docs.handOver(key, from, to, given.receipt, { editing, shown: given.asked });
}
const ok = (outcome, extra = {}) => ({ ok: true, canClose: true, ...shape(outcome, extra) });
const faced = (options = {}) => standIn("P", { ...options, flags: { editing: true, ...options.flags }, commands: ["prepare-close"], most: 200 });
const KEY = docKey({ host: "workbench", workspace: FOLDER, provider: "file", id: FILE });

await check("handFace: written: handed, the page asked with hold, no hand (the next view edits)", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  const conn = faced({ replies: [ok("written")] });
  vs.attach(undefined, KEY, conn);
  const result = await handFace(vs, docs, KEY, "document", "source");
  assert.equal(result.grant, "edit");
  assert.deepEqual(conn.asked, [{ name: "prepare-close", fields: { hold: true } }], "asked once, with hold");
  assert.equal(docs.takeHand(KEY, "source"), null);
  assert.equal(docs.get(KEY).handing, null, "not handing any more");
});
await check("handFace: a card: stays (cards), not handing any more", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  vs.attach(undefined, KEY, faced({ replies: [ok("held")] }));
  const result = await handFace(vs, docs, KEY, "document", "source");
  assert.deepEqual([result.grant, result.why], ["stay", "cards"]);
  assert.equal(docs.get(KEY).handing, null);
  assert.equal(docs.lastHand(KEY), null, "a stay moves nothing");
});
await check("handFace: words kept nowhere, given back: stays, the words in the receipt", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  vs.attach(undefined, KEY, faced({ replies: [{ ok: false, outcome: "unstored", version: null, stored: false, reason: "unsaved", text: "没存上的字", name: "page.txt" }] }));
  const result = await handFace(vs, docs, KEY, "document", "source");
  assert.deepEqual([result.grant, result.why, result.receipt.text, result.receipt.name], ["stay", "page", "没存上的字", "page.txt"]);
});
await check("handFace: a plain page's words not written, still on it (hold): stays, no words", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  vs.attach(undefined, KEY, faced({ replies: [{ ok: false, outcome: "unstored", version: null, stored: false, reason: "unsaved" }] }));
  const result = await handFace(vs, docs, KEY, "document", "source");
  assert.deepEqual([result.grant, result.why, result.receipt.text], ["stay", "page", null]);
});
await check("handFace: a data page's cards (hold): stays, settle the card first", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  vs.attach(undefined, KEY, faced({ replies: [{ ok: false, outcome: "unstored", version: "3", stored: false, reason: "cards", count: 1 }] }));
  const result = await handFace(vs, docs, KEY, "document", "raw");
  assert.deepEqual([result.grant, result.why], ["stay", "cards"]);
});
await check("handFace: stored with the server away: handed, the next view handed read (stored)", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  vs.attach(undefined, KEY, faced({ flags: { offline: true, pending: true }, replies: [ok("stored")] }));
  const result = await handFace(vs, docs, KEY, "document", "source");
  assert.equal(result.grant, "read");
  assert.deepEqual(docs.takeHand(KEY, "source"), { grant: "read", why: "stored", from: "document" });
  assert.equal(docs.lastHand(KEY).grant, "read");
});
await check("handFace: a batch on its way: waited for, asked again, then edit", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  const conn = faced({ flags: { pending: true }, replies: [ok("stored"), ok("nothing")] });
  vs.attach(undefined, KEY, conn);
  setTimeout(() => conn.set({ flags: { pending: false } }), 100);
  const started = Date.now();
  const result = await handFace(vs, docs, KEY, "document", "source");
  assert.equal(result.grant, "edit");
  assert.ok(Date.now() - started >= 90, "it waited for the batch");
  assert.equal(conn.asked.length, 2, "asked again once written");
  assert.ok(conn.asked.every((each) => each.fields.hold === true), "both with hold");
  assert.equal(docs.takeHand(KEY, "source"), null, "edit: no hand");
});
await check("handFace: the source view read only (editing false) answering nothing with no version: edit", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  vs.attach(undefined, KEY, faced({ flags: { editing: false }, replies: [ok("nothing", { version: null })] }));
  const result = await handFace(vs, docs, KEY, "source", "document");
  assert.equal(result.grant, "edit");
  assert.equal(docs.takeHand(KEY, "document"), null, "the document view edits (its own gate weighs the drafts)");
});
await check("handFace: no page of the document shown: handed, nothing asked", async () => {
  const vs = workbench();
  const docs = createDocSessions();
  const conn = faced({ replies: [ok("held")] });
  vs.attach(undefined, docKey({ host: "workbench", workspace: FOLDER, provider: "file", id: "b".repeat(26) }), conn);
  const result = await handFace(vs, docs, KEY, "document", "source");
  assert.equal(result.grant, "edit");
  assert.equal(conn.asked.length, 0);
});

// ---------- a document's key ----------

await check("docKey: two workspaces' one path are two sessions; two hosts' one file two; a path never part of it", async () => {
  const one = docKey({ host: "h1", workspace: "w1", provider: "file", id: "f1", path: "docs/report.md" });
  const two = docKey({ host: "h1", workspace: "w2", provider: "file", id: "f2", path: "docs/report.md" });
  assert.notEqual(one, two, "the same path in two workspaces");
  assert.notEqual(docKey({ host: "h1", workspace: "w1", provider: "file", id: "f1" }), docKey({ host: "h2", workspace: "w1", provider: "file", id: "f1" }), "two hosts");
  assert.notEqual(docKey({ host: "h1", workspace: "w1", provider: "file", id: "x" }), docKey({ host: "h1", workspace: "w2", provider: "file", id: "x" }), "one id in two workspaces");
  assert.notEqual(docKey({ host: "h1", provider: "snapshot", id: "x" }), docKey({ host: "h1", provider: "buffer", id: "x" }), "two providers");
  assert.equal(one, docKey({ host: "h1", workspace: "w1", provider: "file", id: "f1", path: "elsewhere.md" }), "the path is not read");
  assert.equal(docKey({ host: "h", provider: "buffer", id: "b" }), docKey({ host: "h", workspace: "", provider: "buffer", id: "b" }));
  assert.equal(docKey({ host: "h", provider: "buffer", id: "b" }), docKey({ host: "h", workspace: null, provider: "buffer", id: "b" }));
  assert.notEqual(docKey({ host: "a/b", workspace: "c", provider: "p", id: "i" }), docKey({ host: "a", workspace: "b/c", provider: "p", id: "i" }), "a slash in a part");
  assert.notEqual(docKey({ host: "a%2Fb", workspace: "c", provider: "p", id: "i" }), docKey({ host: "a/b", workspace: "c", provider: "p", id: "i" }), "a part already escaped");
  for (const parts of [{ host: "宿主", workspace: "工作区 1", provider: "file", id: "a:b/c%d" }, { host: "h", provider: "snapshot", id: "x" }]) {
    const read = parseDocKey(docKey(parts));
    assert.deepEqual(read, { workspace: null, ...parts }, `read back ${JSON.stringify(parts)}`);
  }
  for (const bad of [null, 3, "", "doc/h//p", "doc/h/w/p/i/x", "x/h/w/p/i", "doc/%41/w/p/i", "doc/%E0/w/p/i", "doc//w/p/i"]) assert.equal(parseDocKey(bad), null, `none of ${JSON.stringify(bad)}`);
  for (const bad of [{}, { host: "", provider: "p", id: "i" }, { host: "h", provider: "p" }, { host: "h", provider: "p", id: 3 }, { host: "h", workspace: 3, provider: "p", id: "i" }]) {
    assert.throws(() => docKey(bad), TypeError, `refused: ${JSON.stringify(bad)}`);
  }
  // Two sessions: one writer each, the views of one never asked for the other.
  const vs = createViewSessions();
  const docs = createDocSessions();
  const P1 = standIn("P1", { replies: [receipt("written", { version: "w1v" })] });
  const P2 = standIn("P2", { replies: [receipt("written", { version: "w2v" })] });
  vs.attach("p1", one, P1);
  vs.attach("p2", two, P2);
  assert.equal(docs.claimWriter(one, "p1").grant, "edit");
  assert.equal(docs.claimWriter(two, "p2").grant, "edit", "the other workspace's own writer");
  assert.deepEqual(vs.showing(one), ["p1"]);
  const given = await askViews(vs, one, { within: WITHIN });
  assert.deepEqual([given.view, given.receipt.version], ["p1", "w1v"]);
  assert.equal(prepared(P2).length, 0, "the other workspace's page not asked");
});

// ---------- one writer among a host's panels ----------

// Three panels of one document (a host's SDK): the first opened writes, the others read; 在这里编辑 on one asks the writer
// (prepare-close with hold) and hands over by its receipt.
function panels(replies) {
  const vs = createViewSessions();
  const docs = createDocSessions({ alive: (view) => vs.ids().includes(view) });
  const key = docKey({ host: "h1", workspace: "w1", provider: "file", id: "f1" });
  const conns = {};
  for (const id of ["p1", "p2", "p3"]) {
    conns[id] = standIn(id, { replies: replies[id] ?? [], most: 200 });
    vs.attach(id, key, conns[id]);
  }
  return { vs, docs, key, conns };
}
async function editHere(vs, docs, key, to, within = WITHIN) {
  const from = docs.writerOf(key);
  if (!docs.beginHand(key, from, to)) return { grant: "stay", why: "handing" };
  const given = await askViews(vs, key, { view: from, within });
  return docs.handOver(key, from, to, given.receipt, { shown: given.asked });
}

await check("one writer: the first claims edit, the others read (writer); a claim while handing reads (handing)", async () => {
  const { vs, docs, key } = panels({});
  assert.deepEqual(docs.claimWriter(key, "p1"), { grant: "edit", why: null, writer: "p1" });
  assert.deepEqual(docs.claimWriter(key, "p2"), { grant: "read", why: "writer", writer: "p1" });
  assert.deepEqual(docs.claimWriter(key, "p1"), { grant: "edit", why: null, writer: "p1" }, "the writer again: edit");
  assert.equal(docs.beginHand(key, "p1", "p2"), true);
  assert.equal(docs.beginHand(key, "p1", "p3"), false, "one handover at a time");
  assert.equal(docs.beginHand(key, "p1", "p2"), true, "the same one again");
  assert.deepEqual(docs.claimWriter(key, "p3"), { grant: "read", why: "handing", writer: "p1" });
  assert.deepEqual({ ...docs.get(key).handing, at: 0 }, { from: "p1", to: "p2", at: 0 });
  const other = docs.handOver(key, "p1", "p3", receipt("written"));
  assert.deepEqual([other.grant, other.why, docs.writerOf(key)], ["stay", "handing", "p1"], "another handover than the one under way");
  docs.endHand(key);
  assert.equal(docs.get(key).handing, null);
  assert.equal(vs.showing(key).length, 3);
});

await check("one writer, handed over: stay (a card), read (words in a draft alone), edit (written)", async () => {
  const { vs, docs, key, conns } = panels({ p1: [receipt("held"), receipt("stored", { version: "v2" }), receipt("written", { version: "v3" })] });
  conns.p1.set({ flags: { offline: true } });
  docs.claimWriter(key, "p1");
  const stay = await editHere(vs, docs, key, "p2");
  assert.deepEqual([stay.grant, stay.why, stay.writer], ["stay", "cards", "p1"], "a card on the writer: nothing moves");
  assert.equal(docs.takeHand(key, "p2"), null);
  assert.equal(docs.get(key).handing, null, "the handover over");
  const read = await editHere(vs, docs, key, "p2");
  assert.deepEqual([read.grant, read.why, read.writer], ["read", "stored", "p1"], "words in its draft alone: p2 reads, p1 still writes");
  assert.deepEqual(docs.takeHand(key, "p2"), { grant: "read", why: "stored", from: "p1" });
  assert.deepEqual(docs.claimWriter(key, "p2"), { grant: "read", why: "writer", writer: "p1" });
  conns.p1.set({ flags: { offline: false } });
  const edit = await editHere(vs, docs, key, "p2");
  assert.deepEqual([edit.grant, edit.why, edit.writer, edit.version], ["edit", null, "p2", "v3"], "all written: p2 writes at v3");
  assert.deepEqual(prepared(conns.p1).map((one) => one.fields), [{ hold: true }, { hold: true }, { hold: true }], "the writer asked each time, with hold");
  assert.equal(prepared(conns.p2).length + prepared(conns.p3).length, 0, "no reader asked");
  assert.deepEqual(docs.claimWriter(key, "p1"), { grant: "read", why: "writer", writer: "p2" }, "p1 reads now");
  assert.deepEqual({ ...docs.lastHand(key), at: 0 }, { view: "p2", from: "p1", grant: "edit", why: null, at: 0 });
});

await check("one writer: a stale handover (another writes now) stays; the writer gone: a claim takes it; handed to a view gone: stays", async () => {
  const { vs, docs, key } = panels({ p2: [receipt("written", { version: "v5" })] });
  docs.claimWriter(key, "p2");
  const stale = docs.handOver(key, "p1", "p3", receipt("written", { version: "v4" }));
  assert.deepEqual([stale.grant, stale.why, docs.writerOf(key)], ["stay", "writer", "p2"], "p1 is not the writer: ask p2");
  const nobody = docs.handOver(key, null, "p3", NO_PAGE, { shown: false });
  assert.deepEqual([nobody.grant, nobody.why], ["stay", "writer"], "nobody asked while p2 writes");
  vs.drop("p2");
  assert.equal(vs.ids().includes("p2"), false);
  assert.deepEqual(docs.claimWriter(key, "p3"), { grant: "edit", why: null, writer: "p3" }, "a writer that is gone holds nothing");
  vs.drop("p1");
  const toGone = docs.handOver(key, "p3", "p1", receipt("written", { version: "v6" }));
  assert.deepEqual([toGone.grant, toGone.why, docs.writerOf(key)], ["stay", "gone", "p3"]);
  assert.equal(docs.release(key, "p3"), true);
  assert.equal(docs.writerOf(key), null);
  assert.equal(docs.release(key, "p3"), false, "released once");
  assert.deepEqual(docs.claimWriter(key, "p3"), { grant: "edit", why: null, writer: "p3" });
  docs.beginHand(key, "p3", "p4");
  docs.release(key, "p4");
  assert.equal(docs.get(key).handing, null, "the view handed to let go: the handover with it");
  assert.throws(() => docs.claimWriter(key, null), TypeError);
  assert.throws(() => docs.claimWriter("", "p1"), TypeError);
});

// ---------- requests on their way, a recovery draft ----------

await check("requests: counted in order; a late answer never takes the version back; answered twice: not known; a handover confirms over them", async () => {
  const docs = createDocSessions();
  const key = docKey({ host: "h1", workspace: "w1", provider: "file", id: "f1" });
  const r1 = docs.sent(key, "r1", { view: "p1", gen: 1 });
  const r2 = docs.sent(key, "r2", { view: "p1", gen: 2 });
  assert.deepEqual([r1.seq, r2.seq, docs.get(key).inflight], [1, 2, 2]);
  assert.equal(docs.sent(key, "r2", { view: "p1", gen: 2 }).sends, 2, "sent again: one request, sent twice");
  assert.equal(docs.get(key).inflight, 2);
  assert.deepEqual(docs.answered(key, "r2", { version: "v2" }), { known: true, newest: true, version: "v2", view: "p1", gen: 2 });
  assert.deepEqual(docs.answered(key, "r1", { version: "v1" }), { known: true, newest: false, version: "v2", view: "p1", gen: 1 }, "the older answer late: v2 stands");
  assert.deepEqual(docs.answered(key, "r2", { version: "v9" }), { known: false, newest: false, version: "v2" }, "answered already");
  assert.equal(docs.get(key).version, "v2");
  assert.deepEqual(docs.inflight(key), []);
  docs.sent(key, "r3", { view: "p1", gen: 3 });
  docs.handOver(key, "p1", "p2", receipt("written", { version: "v3" }));
  assert.equal(docs.get(key).version, "v3");
  assert.deepEqual(docs.answered(key, "r3", { version: "v2b" }), { known: true, newest: false, version: "v3", view: "p1", gen: 3 }, "sent before the handover: its receipt's version stands");
  docs.sent(key, "r4", { view: "p2", gen: 1 });
  docs.confirm(key, "v4-read");
  assert.equal(docs.get(key).version, "v4-read");
  assert.equal(docs.answered(key, "r4", { version: "v5" }).newest, true, "a request still on its way confirms a later one");
  assert.equal(docs.answered(key, "r5", {}).known, false, "never sent");
  assert.deepEqual(docs.answered("no-such", "r1"), { known: false, newest: false, version: null });
  assert.throws(() => docs.sent(key, ""), TypeError);
});

await check("a recovery draft: restore when its base is the version now (objects in any order), compare when not, none without one", async () => {
  const docs = createDocSessions({ now: () => 77 });
  const key = docKey({ host: "h1", workspace: "w1", provider: "file", id: "f1" });
  assert.equal(docs.recovery(key), null);
  const base = { content: "c1", meta: "m1", place: "p1", path: "docs/a.md" };
  const draft = docs.keepDraft(key, { base, view: "p1", text: "读者的字" });
  assert.deepEqual(draft, { base, view: "p1", text: "读者的字", at: 77 });
  assert.equal(docs.get(key).draft, draft);
  const same = docs.recovery(key, { path: "docs/a.md", place: "p1", meta: "m1", content: "c1" });
  assert.deepEqual([same.act, same.draft.text], ["restore", "读者的字"]);
  assert.equal(docs.recovery(key, { ...base, content: "c2" }).act, "compare", "written since: compare, never over it");
  assert.equal(docs.recovery(key, null).act, "compare", "no version known: compare");
  docs.confirm(key, { ...base });
  assert.equal(docs.recovery(key).act, "restore", "the version held by default");
  assert.equal(docs.dropDraft(key), true);
  assert.equal(docs.dropDraft(key), false);
  assert.equal(docs.recovery(key), null);
  assert.equal(sameVersion("v1", "v1"), true);
  assert.equal(sameVersion("v1", "v2"), false);
  assert.equal(sameVersion(null, null), false, "none is no version");
  assert.equal(sameVersion({ a: 1 }, "x"), false);
  assert.equal(sameVersion({ a: { b: 1, c: 2 } }, { a: { c: 2, b: 1 } }), true);
});

await check("the sessions' store: a new object at each change, each session frozen; sweep lets go of the empty ones", async () => {
  let clock = 0;
  const docs = createDocSessions({ now: () => clock });
  const states = [];
  docs.store.subscribe(() => states.push(docs.store.get()));
  docs.claimWriter("k1", "p1");
  docs.claimWriter("k1", "p2");
  docs.sent("k2", "r1");
  assert.equal(states.length, 2, "said as something changed alone (the read claim changes nothing)");
  assert.notEqual(states[0], states[1]);
  assert.equal(states[0].k1, states[1].k1, "a session not changed: the same object");
  assert.ok(Object.isFrozen(docs.get("k1")) && Object.isFrozen(docs.store.get()));
  assert.equal(docs.get("none"), null);
  docs.handOver("k3", "a", "b", receipt("stored"));
  assert.deepEqual(docs.sweep(), [], "a writer, a request, a hand still good: nothing let go");
  docs.release("k1", "p1");
  docs.answered("k2", "r1");
  clock = HAND_FOR + 1;
  assert.deepEqual(docs.sweep().sort(), ["k1", "k2", "k3"]);
  assert.deepEqual(docs.keys(), []);
  assert.deepEqual(docs.store.get(), {});
  docs.keepDraft("k4", { base: "v1" });
  assert.deepEqual(docs.sweep(), [], "a draft kept");
  assert.equal(docs.close("k4"), true);
  assert.equal(docs.close("k4"), false);
});

// ---------- views made and dropped, each view's own place ----------

await check("views made as they come: the first focused; drop moves the focus to the first left; none, the empty state", async () => {
  const vs = createViewSessions();
  assert.equal(vs.focused(), null);
  assert.equal(vs.facade.get(), NO_VIEW);
  assert.deepEqual(vs.shown(), []);
  assert.throws(() => vs.attach(undefined, "k", standIn("X")), TypeError, "no view given, none focused");
  const X = standIn("X");
  const Y = standIn("Y");
  vs.attach("x", "k1", X);
  assert.equal(vs.focused(), "x");
  assert.deepEqual(vs.facade.get(), { ...vs.state("x") }, "the first view focused");
  assert.equal(vs.facade.get().key, "k1", "the key in its state");
  vs.attach("y", "k2", Y);
  assert.deepEqual(vs.shown(), ["x", "y"]);
  vs.focus("y");
  assert.deepEqual(vs.shown(), ["y", "x"]);
  const onY = vs.bind();
  assert.equal(vs.drop("y"), true);
  assert.equal(Y.disposed, 1);
  assert.equal(onY.alive(), false, "a handle of a view dropped: dead");
  assert.equal(vs.focused(), "x");
  assert.equal(vs.facade.get(), vs.state("x"));
  assert.equal(vs.drop("y"), false);
  assert.equal(vs.drop("x", { keep: true }), true);
  assert.equal(X.disposed, 0, "kept: not disposed");
  assert.equal(vs.focused(), null);
  assert.equal(vs.facade.get(), NO_VIEW);
  assert.deepEqual(vs.ids(), []);
  assert.deepEqual(await vs.bind("x").command("save"), { ok: false, reason: "offline" });
  assert.equal(await vs.bind("x").waitFor(() => true, 10), false);
  vs.focus("z");
  assert.deepEqual([vs.focused(), vs.ids()], ["z", ["z"]], "focusing a view makes it");
});

await check("each view's own place: kept across its pages, apart from the other's, gone as it is dropped; versionOf of a host's state", async () => {
  const vs = createViewSessions();
  vs.attach("p1", "k", standIn("A"));
  vs.attach("p2", "k", standIn("B"));
  assert.equal(vs.place("p1"), null);
  vs.keep("p1", { scroll: 120, kind: "source" });
  vs.keep("p1", { selection: { start: 3, end: 5 }, zoom: 1.25 });
  vs.keep("p2", { scroll: 7, kind: "rendered" });
  vs.detach("p1");
  vs.attach("p1", "k", standIn("A2"));
  assert.deepEqual(vs.place("p1"), { scroll: 120, kind: "source", selection: { start: 3, end: 5 }, zoom: 1.25 });
  assert.deepEqual(vs.place("p2"), { scroll: 7, kind: "rendered" });
  assert.ok(Object.isFrozen(vs.place("p1")));
  vs.drop("p1");
  assert.equal(vs.place("p1"), null);
  vs.attach("p3", "k", standIn("C", { focus: undefined }));
  const host = standIn("H");
  vs.attach("p4", "k", host);
  host.set({ version: "sha-1" });
  assert.equal(vs.bind("p4").version, "sha-1", "a host's page says its version itself");
  assert.equal(vs.bind("p3").version, null);
});

await check("worseGrant: stay over read over edit, the first of the worst; none: null", async () => {
  assert.equal(worseGrant([]), null);
  const results = [{ grant: "edit", n: 1 }, { grant: "read", n: 2 }, { grant: "read", n: 3 }, { grant: "edit", n: 4 }];
  assert.equal(worseGrant(results).n, 2);
  assert.equal(worseGrant([...results, { grant: "stay", n: 5 }]).n, 5);
});

assert.deepEqual(failed, [], `view-sessions:\n${failed.join("\n")}`);
console.log("view-sessions: ok");
