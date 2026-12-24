import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// A tab moved to another window (src/workbench/app/state/windowHandoff.ts; docs/workbench.md "Moving a tab to another window"; the 0.5.2
// windows plan 2.1, spec 03 §4), bundled with esbuild as the workbench bundles it, over the real tabs, split, panes, recall and doc
// sessions (tabs.ts, split.ts, session/panes.ts, recall.ts, doc-sessions.ts: moveWords, handResult), the toast a stand-in, the
// navigation the handoff asks of (closeTab, hashOf, navStore, tabGone), splitNav's viewIn and the workspace's store stand-ins,
// session/guard.ts's handOver a stand-in answering what the case sets; localStorage, location and history stand-ins, Node's own
// BroadcastChannel (one process: the test speaks as the other window):
// - the record: its id's shape, what is read back (kinds, key shapes, a place past 2048 bytes dropped, the title cut, expired either
//   way, bad JSON, another id, a hash with control characters), swept when expired or broken and kept while fresh; the address's id;
// - the window it leaves: edit → the record written (its hash the address's after the id, its target, title, place read from the
//   pane, the receipt's version), opened at `${origin}${pathname}?handoff=<id>#…`, hello then taken → the tab closed (navigation's
//   closeTab), 'moved', the record gone, the tab drawn moving meanwhile and not after; read (stored, no version) and stay (cards,
//   late, waiting, page, lost) → nothing opened, the tab kept, said with moveWords' words (下载成文件 where the page gave its words);
//   open saying no → kept, 没能打开; no hello → kept, the record gone, a browser's tab offering 在新标签页打开 (which moves it again),
//   another opener not; failed → kept; taken after its time → not closed; a second move while one moves, a tab shown in both panes,
//   a tab not there → refused; a tab not shown left with words kept (stored, held) → kept, one left with none → moved (nobody asked);
//   an extension's entry → moved, nobody asked; another file opened in the tab while it waits (a sidebar row replacing it) → moved,
//   that tab not closed; a window made ready while the tab is on its way out (readyNewWindow): the record written, the shell asked on
//   ?waiting=<id>#…, the same record used as it moves when nothing changed since, a new one when the version or the place did; given
//   up (unreadyNewWindow), a page of one's own, words not handed in, no shell for it;
// - the window it goes to: no id, a record not there, expired, of another hash → null (its own address's ?handoff= taken off all the
//   same); a record read → hello at once, the record gone, ?handoff= off (the # kept), the place handed to recall.ts, taken once the
//   pane's session of that file connects (a document's key in another folder too); opened as nothing (no tab) → failed missing; its
//   page never connecting → failed timeout; a window just loaded (no open given): taken once the workbench opened it.

const win = (globalThis.__handoffWindow = {});
const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /components\/Toast$/ }, () => ({ path: "toast", namespace: "stub" }));
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onResolve({ filter: /session\/guard$/ }, () => ({ path: "guard", namespace: "stub" }));
    on.onResolve({ filter: /\/navigation$/ }, () => ({ path: "navigation", namespace: "stub" }));
    on.onResolve({ filter: /\/splitNav$/ }, () => ({ path: "splitNav", namespace: "stub" }));
    on.onResolve({ filter: /early\/taken$/ }, () => ({ path: "early", namespace: "stub" }));
    on.onResolve({ filter: /workspace\/store$/ }, () => ({ path: "workspace", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
      loader: "js",
      resolveDir: fileURLToPath(new URL("../../src/workbench/app/state/", import.meta.url)),
      contents: args.path === "toast" ? "export const toast = (message, options = {}) => { (globalThis.__toasts ??= []).push({ message, ...options }); return 1; };"
        : args.path === "guard" ? `export const CLOSE_WITHIN = 5000;
export const downloadWords = (words, name) => { (globalThis.__downloads ??= []).push({ words, name }); };
export const handOver = async (fileId, to, within) => { (globalThis.__handed ??= []).push({ fileId, to, within }); return globalThis.__hand; };`
        : args.path === "navigation" ? `import { createStore } from "../lib/store";
import { docTabs } from "./tabs";
export const navStore = createStore({ current: null, revealNonce: 0 });
export const hashOf = (target) => target.kind === "page" ? "#@" + target.slug : "#" + target.slug + (target.face ? "?view=" + target.face : "");
export const tabGone = (target) => Boolean(globalThis.__gone?.(target));
export const closeTab = async (id) => { (globalThis.__closed ??= []).push(id); if (docTabs.store.get().tabs.length < 2) return false; docTabs.close(id); return true; };`
        : args.path === "early" ? "export const keepEarly = (id) => { (globalThis.__early ??= []).push(id); };"
        : args.path === "splitNav" ? "export const viewIn = (pane) => globalThis.__views?.[pane] ?? null;"
        : args.path === "workspace" ? `import { createStore } from "../lib/store";
export const workspaceStore = createStore({ status: "ready" });`
        : "export const useSyncExternalStore = () => undefined;",
    }));
  },
};

// The browser's: localStorage (a Map behind it, refusing a write while `full`), location, history.
const area = new Map();
const local = {
  full: false,
  getItem: (key) => (area.has(key) ? area.get(key) : null),
  setItem: (key, value) => { if (local.full) throw new Error("QuotaExceededError"); area.set(key, String(value)); },
  removeItem: (key) => void area.delete(key),
  key: (index) => [...area.keys()][index] ?? null,
  get length() { return area.size; },
};
const place = { origin: "http://127.0.0.1:4100", pathname: "/", search: "", hash: "" };
const before = ["localStorage", "location", "history"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: local });
Object.defineProperty(globalThis, "location", { configurable: true, writable: true, value: place });
Object.defineProperty(globalThis, "history", { configurable: true, writable: true, value: {
  state: null,
  replaceState(state, _title, url) {
    const next = new URL(url, `${place.origin}${place.pathname}`);
    Object.assign(place, { pathname: next.pathname, search: next.search, hash: next.hash });
    this.state = state;
  },
} });

const bundled = await build({
  stdin: {
    contents: [
      'export * from "./src/workbench/app/state/windowHandoff.ts";',
      'export { docTabs, tabKey, MOST_TITLE } from "./src/workbench/app/state/tabs.ts";',
      'export { SINGLE, splitStore } from "./src/workbench/app/state/split.ts";',
      'export { attachSession, detachSession, focusSession } from "./src/workbench/app/session/panes.ts";',
      'export { leftView } from "./src/workbench/app/state/recall.ts";',
      'export { moveWords } from "./src/workbench/app/state/doc-sessions.ts";',
      'export { navStore } from "./src/workbench/app/state/navigation";',
      'export { workspaceStore } from "./src/workbench/app/workspace/store";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "window-handoff-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs],
  define: { window: "globalThis.__handoffWindow", "import.meta.env.DEV": "false" },
});
const handoff = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const {
  CHANNEL, HANDOFF_TIMES, RECORD_PREFIX, dropHandoff, handoffIdOf, moveToWindow, movingStore, newHandoffId, openBrowserTab, openMainWindow, openNewWindow, readyNewWindow, unreadyNewWindow,
  readHandoff, recordOf, sameHash, sweepHandoffs, takeHandoff, writeHandoff,
  docTabs, tabKey, MOST_TITLE, SINGLE, splitStore, attachSession, detachSession, focusSession, leftView, moveWords, navStore, workspaceStore,
} = handoff;

HANDOFF_TIMES.hello = 300;
HANDOFF_TIMES.taken = 600;

const FOLDER = `fp-${"f".repeat(26)}`;
const OTHER_FOLDER = `fp-${"g".repeat(26)}`;
const entry = (letter, folder = FOLDER) => `~${folder}/${letter.repeat(26)}`;
const A = entry("a");
const B = entry("b");
const C = entry("c");
const doc = (slug) => ({ kind: "document", slug });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A page's session as connection.ts gives it: its snapshot (editing unless said), never asked here (handOver is a stand-in).
function standIn({ connected = true, editing = true } = {}) {
  let listener = null;
  let snapshot = { connected, commands: ["prepare-close"], flags: { editing, pending: false, saving: false, offline: false, conflicts: 0, unfit: 0, changed: false } };
  return {
    set(change) { snapshot = { ...snapshot, ...change }; listener?.(snapshot); },
    subscribe(fn) { listener = fn; fn(snapshot); return () => { listener = null; }; },
    command: () => new Promise(() => {}),
    dispose() {},
  };
}
const receipt = (outcome, extra = {}) => ({ outcome, version: outcome === "written" || outcome === "nothing" ? "v7" : null, stored: outcome !== "unstored", reason: "", text: null, name: null, ...extra });

// The window's tabs made afresh: `slugs` (or targets) in order, `active` the active one, its page's session `conn` in pane a.
function tabsOf(list, active, conn = standIn()) {
  const targets = list.map((one) => (typeof one === "string" ? doc(one) : one));
  docTabs.restore({ v: 1, active: list.indexOf(active), tabs: targets.map((target) => ({ ...target, title: `${target.slug.slice(-3)}.md` })) });
  detachSession();
  const shown = targets[list.indexOf(active)];
  if (conn) attachSession(shown.kind === "page" ? `@${shown.slug}` : shown.slug, conn);
}
const idOf = (slug) => docTabs.store.get().tabs.find((tab) => tab.target.slug === slug).id;
const slugs = () => docTabs.store.get().tabs.map((tab) => tab.target.slug);
const records = () => [...area.keys()].filter((key) => key.startsWith(RECORD_PREFIX));

// The other window: it listens on the channel and says what `script` tells it for the record's id once the opener is called.
function otherWindow({ hello = true, end = "taken", helloAfter = 10, endAfter = 30, why } = {}) {
  const opened = [];
  const open = async (address) => {
    opened.push(address);
    const id = new URL(address).searchParams.get("handoff");
    const line = new BroadcastChannel(CHANNEL);
    opened.record = readHandoff(id);
    (async () => {
      if (hello) { await sleep(helloAfter); line.postMessage({ type: "hello", id }); }
      if (end) { await sleep(endAfter); line.postMessage({ type: end, id, ...(why ? { why } : {}) }); }
      await sleep(20);
      line.close();
    })();
    return true;
  };
  return { open, opened };
}

const fresh = () => {
  globalThis.__toasts = [];
  globalThis.__handed = [];
  globalThis.__early = [];
  globalThis.__closed = [];
  globalThis.__downloads = [];
  globalThis.__views = {};
  globalThis.__gone = null;
  globalThis.__hand = { fileId: "x", to: "window", grant: "edit", receipt: receipt("written"), asked: true };
  area.clear();
  local.full = false;
  delete win.galleryDesktop;
  win.open = () => { throw new Error("unexpected window.open"); };
  Object.assign(place, { pathname: "/", search: "", hash: "" });
  navStore.set({ current: null, revealNonce: 0 });
  workspaceStore.set({ status: "ready" });
};

const failed = [];
async function check(name, run) {
  fresh();
  try {
    await run();
  } catch (error) {
    failed.push(`${name}: ${String(error.message).split("\n")[0]}`);
  } finally {
    splitStore.set(SINGLE);
    focusSession("a");
    detachSession();
    detachSession(undefined, { pane: "b" });
    movingStore.set(null);
  }
}
const lastToast = () => globalThis.__toasts.at(-1) ?? null;

// ---------- the record ----------

await check("ids and the address's id", () => {
  const id = newHandoffId();
  assert.match(id, /^[a-z2-7]{20}$/);
  assert.notEqual(newHandoffId(), id);
  assert.equal(handoffIdOf(`?handoff=${id}`), id);
  assert.equal(handoffIdOf(`?present=1&handoff=${id}`), id);
  for (const bad of ["", "?handoff=", "?handoff=short", `?handoff=${id.toUpperCase()}`, `?handoff=${id}!`, `?handoff=${"a".repeat(65)}`]) assert.equal(handoffIdOf(bad), null, bad);
});

await check("what is read back", () => {
  const id = newHandoffId();
  const now = 1_000_000;
  const good = { v: 1, id, at: now, hash: `~${FOLDER}/${"b".repeat(26)}`, target: doc(B), title: "b.md", view: { x: 0, y: 40, unit: "p1", offset: 3 }, version: "v7" };
  assert.deepEqual(recordOf(good, id, now), good);
  assert.deepEqual(recordOf({ ...good, target: { kind: "document", slug: B, face: "source" } }, id, now).target, { kind: "document", slug: B, face: "source" });
  assert.deepEqual(recordOf({ ...good, target: { kind: "page", slug: "home" } }, id, now).target, { kind: "page", slug: "home" });
  // the place past MOST_VIEW (2048 bytes) dropped, the record kept; a place not finite dropped
  assert.equal(recordOf({ ...good, view: { x: 0, y: 1, pad: "x".repeat(2100) } }, id, now).view, null);
  assert.equal(recordOf({ ...good, view: { x: 0, y: Infinity } }, id, now).view, null);
  // the title cut to MOST_TITLE characters, control characters gone
  const long = recordOf({ ...good, title: "字".repeat(MOST_TITLE + 30) }, id, now).title;
  assert.equal(Array.from(long).length, MOST_TITLE);
  assert.ok(long.endsWith("…"));
  assert.equal(recordOf({ ...good, title: "a\u0000b" }, id, now).title, "a b");
  assert.equal(recordOf({ ...good, version: 7 }, id, now).version, null);
  // expired either way, other kinds and shapes, another id, a hash with control characters
  assert.equal(recordOf(good, id, now + HANDOFF_TIMES.record + 1), null, "expired");
  assert.equal(recordOf(good, id, now - HANDOFF_TIMES.record - 1), null, "written in the future");
  for (const bad of [null, [], "x", { ...good, v: 2 }, { ...good, id: newHandoffId() }, { ...good, at: "now" }, { ...good, hash: "" }, { ...good, hash: "a\u0001b" }, { ...good, hash: "x".repeat(4097) },
    { ...good, target: { kind: "folder", slug: B } }, { ...good, target: { kind: "document", slug: "../etc" } }, { ...good, target: { kind: "page", slug: "Home Page" } }, { ...good, target: null }]) {
    assert.equal(recordOf(bad, id, now), null, JSON.stringify(bad)?.slice(0, 80));
  }
  // read from the storage: bad JSON, nothing there
  area.set(RECORD_PREFIX + id, "{oops");
  assert.equal(readHandoff(id), null);
  assert.equal(readHandoff(newHandoffId()), null);
  assert.ok(writeHandoff({ ...good, at: Date.now() }));
  assert.equal(readHandoff(id).title, "b.md");
  dropHandoff(id);
  assert.equal(area.size, 0);
  local.full = true;
  assert.equal(writeHandoff({ ...good, at: Date.now() }), false, "the storage full");
  // the hash: as the window's address says it, encoded or not
  const record = recordOf({ ...good, hash: "@首页" }, id, now);
  assert.ok(sameHash("#%40%E9%A6%96%E9%A1%B5", record) && sameHash("#@首页", record) && !sameHash("#@other", record));
  // kept as written (the leaving window decoded it once): a file's name with %41 in it (fileHash encodes the path) still the
  // address's, not decoded a second time into another name
  const file = recordOf({ ...good, target: { kind: "file", slug: `~${FOLDER}/a%41.png` }, hash: `~${FOLDER}?file=a%41.png` }, id, now);
  assert.equal(file.hash, `~${FOLDER}?file=a%41.png`);
  assert.ok(sameHash(`#~${FOLDER}?file=a%2541.png`, file) && !sameHash(`#~${FOLDER}?file=aA.png`, file));
  assert.equal(recordOf({ ...good, hash: "#@首页" }, id, now).hash, "@首页", "a # in front taken off");
});

await check("swept: the expired and the broken, the fresh kept", () => {
  const [fresh, old, broken] = [newHandoffId(), newHandoffId(), newHandoffId()];
  const one = (id, at) => ({ v: 1, id, at, hash: "@home", target: { kind: "page", slug: "home" }, title: "", view: null, version: null });
  writeHandoff(one(fresh, Date.now()));
  writeHandoff(one(old, Date.now() - HANDOFF_TIMES.record - 5));
  area.set(RECORD_PREFIX + broken, "not json");
  area.set("gallery-workbench:tabs", "{}");
  sweepHandoffs();
  assert.deepEqual(records(), [RECORD_PREFIX + fresh]);
  assert.ok(area.has("gallery-workbench:tabs"), "nothing else touched");
});

// ---------- the window it leaves ----------

await check("edit: written, opened, hello, taken: closed, moved", async () => {
  tabsOf([A, B, C], B);
  globalThis.__views = { a: { x: 0, y: 320, top: "p4", unit: "p4", offset: 2 } };
  const other = otherWindow();
  const moving = [];
  const stop = movingStore.subscribe(() => moving.push(movingStore.get()));
  const id = idOf(B);
  const outcome = await moveToWindow(id, { open: other.open });
  stop();
  assert.equal(outcome, "moved");
  assert.equal(other.opened.length, 1);
  const url = new URL(other.opened[0]);
  assert.equal(`${url.origin}${url.pathname}`, "http://127.0.0.1:4100/");
  assert.match(url.searchParams.get("handoff"), /^[a-z2-7]{20}$/);
  assert.equal(decodeURIComponent(url.hash), `#${B}`);
  const record = other.opened.record;
  assert.deepEqual(record.target, doc(B));
  assert.equal(record.title, "bbb.md");
  assert.deepEqual(record.view, { x: 0, y: 320, top: "p4", unit: "p4", offset: 2 }, "the place the pane's page gave");
  assert.equal(record.version, "v7", "the receipt's version");
  assert.equal(record.hash, B);
  assert.deepEqual(globalThis.__handed.map(({ fileId, to }) => [fileId, to]), [[B, "window"]]);
  assert.deepEqual(globalThis.__closed, [id], "its tab closed once taken");
  assert.deepEqual(slugs(), [A, C], "the others kept in their order");
  assert.deepEqual(records(), [], "the record gone");
  assert.equal(moving[0], id, "drawn moving while it moves");
  assert.equal(moving.at(-1), null, "and not after");
  assert.equal(globalThis.__toasts.length, 0, "nothing said");
});

await check("read and stay: not moved, said why", async () => {
  const cases = [
    [receipt("stored"), "先不移到新窗口：「bbb.md」还有改动只留在这台电脑上"],
    [receipt("written", { version: null }), "先不移到新窗口：「bbb.md」的页面说不出它存到了哪一版"],
    [receipt("held"), "先不移到新窗口：「bbb.md」里还有卡片上的改动没定"],
    [receipt("unstored", { reason: "timeout" }), "先不移到新窗口：「bbb.md」没有及时交出还在保存的改动"],
    [receipt("unstored", { reason: "waiting" }), "先不移到新窗口：「bbb.md」里有字还在等那一行读进来"],
    [receipt("unstored", { reason: "unsaved", text: "没存的字", name: "b.md" }), "先不移到新窗口：「bbb.md」里有字没能写进文件"],
    [receipt("unstored", { reason: "unkept" }), "先不移到新窗口：「bbb.md」里有字没写进文件，这个浏览器也没能留下它们"],
  ];
  for (const [given, words] of cases) {
    globalThis.__toasts = [];
    tabsOf([A, B, C], B);
    globalThis.__hand = { fileId: B, to: "window", grant: "x", receipt: given, asked: true };
    const other = otherWindow();
    assert.equal(await moveToWindow(idOf(B), { open: other.open }), "kept", words);
    assert.equal(other.opened.length, 0, `${words}: nothing opened`);
    assert.deepEqual(slugs(), [A, B, C]);
    assert.ok(lastToast()?.message.startsWith(words), `${words} / ${lastToast()?.message}`);
    assert.equal(Boolean(lastToast().action), given.text !== null, "下载成文件 only with the page's words");
    assert.deepEqual(records(), []);
    assert.equal(movingStore.get(), null);
  }
  globalThis.__toasts.at(-1)?.onAction?.();
  assert.deepEqual(globalThis.__downloads, []);
  // a page not editing has no grant to give: moved whatever it said
  tabsOf([A, B, C], B, standIn({ editing: false }));
  globalThis.__hand = { fileId: B, to: "window", grant: "x", receipt: receipt("stored"), asked: true };
  assert.equal(await moveToWindow(idOf(B), { open: otherWindow().open }), "moved");
});

await check("moveWords for the other places", () => {
  assert.ok(moveWords(receipt("stored"), "read", "主窗口", "x").startsWith("先不移到主窗口：「x」"));
  assert.ok(moveWords(receipt("held"), "stay", "新标签页", "y").startsWith("先不移到新标签页：「y」"));
});

await check("open says no: kept, said", async () => {
  tabsOf([A, B, C], B);
  const asked = [];
  assert.equal(await moveToWindow(idOf(B), { open: async (address) => { asked.push(address); return false; } }), "kept");
  assert.equal(asked.length, 1);
  assert.deepEqual(slugs(), [A, B, C]);
  assert.equal(lastToast()?.message, "没能打开新窗口。");
  assert.deepEqual(records(), [], "its record taken back");
  assert.deepEqual(globalThis.__closed, []);
});

await check("the storage full: kept, nothing opened", async () => {
  tabsOf([A, B, C], B);
  local.full = true;
  const other = otherWindow();
  assert.equal(await moveToWindow(idOf(B), { open: other.open }), "kept");
  assert.equal(other.opened.length, 0);
  assert.equal(lastToast()?.message, "没能打开新窗口。");
});

await check("no hello: kept; a browser's tab offers 在新标签页打开, which moves it again", async () => {
  tabsOf([A, B, C], B);
  const quiet = otherWindow({ hello: false, end: null });
  assert.equal(await moveToWindow(idOf(B), { open: quiet.open, label: "新窗口" }), "kept");
  assert.equal(lastToast()?.message, "新窗口没有打开，「bbb.md」留在这里。");
  assert.equal(lastToast()?.action, undefined, "no button for a window of the app's");
  assert.deepEqual(records(), []);
  assert.deepEqual(slugs(), [A, B, C]);
  // the browser's tab: the opener calls window.open with noopener, which says nothing of a block
  const opened = [];
  win.open = (address, name, features) => { opened.push({ address, name, features }); return null; };
  assert.equal(await moveToWindow(idOf(B), { open: openBrowserTab() }), "kept");
  assert.equal(opened.length, 1);
  assert.equal(opened[0].name, "_blank");
  assert.equal(opened[0].features, "noopener");
  assert.equal(lastToast()?.message, "新标签页没有打开，「bbb.md」留在这里。");
  assert.equal(lastToast()?.action, "在新标签页打开");
  // its button: a new press, the window opened this time, the tab moved
  win.open = (address) => { opened.push({ address }); void otherWindow().open(address); return null; };
  lastToast().onAction();
  await sleep(150);
  assert.equal(opened.length, 2);
  assert.deepEqual(slugs(), [A, C], "moved by the button");
});

await check("failed, or taken too late: kept", async () => {
  tabsOf([A, B, C], B);
  assert.equal(await moveToWindow(idOf(B), { open: otherWindow({ end: "failed", why: "missing" }).open }), "kept");
  assert.equal(lastToast()?.message, "新窗口没能接管「bbb.md」，标签留在这里。");
  assert.deepEqual(slugs(), [A, B, C]);
  assert.equal(await moveToWindow(idOf(B), { open: otherWindow({ endAfter: HANDOFF_TIMES.taken + 200 }).open }), "kept");
  await sleep(300);
  assert.deepEqual(globalThis.__closed, [], "a taken after its time closes nothing");
  assert.deepEqual(slugs(), [A, B, C]);
});

await check("refused: a second move while one moves, a tab in both panes, a tab not there", async () => {
  tabsOf([A, B, C], B);
  const first = moveToWindow(idOf(B), { open: otherWindow({ endAfter: 120 }).open });
  assert.equal(await moveToWindow(idOf(C), { open: otherWindow().open }), "refused");
  assert.equal(await first, "moved");
  assert.equal(await moveToWindow("t999", { open: otherWindow().open }), "refused");
  // one file's two views side by side (SV6): the tab shown in both panes
  tabsOf([A, C], C);
  splitStore.set({ focus: "a", other: { pane: "b", tab: idOf(C), target: { kind: "document", slug: C, face: "source" } }, left: "a", ratio: 0.5, folded: false });
  const other = otherWindow();
  assert.equal(await moveToWindow(idOf(C), { open: other.open }), "refused");
  assert.equal(other.opened.length, 0);
  assert.ok(lastToast()?.message.startsWith("先取消并排，再移到新窗口"));
});

await check("a tab not shown: by what it was left with", async () => {
  tabsOf([A, B, C], A);
  docTabs.noteLeft(B, "stored");
  docTabs.noteLeft(C, "held");
  const other = otherWindow();
  assert.equal(await moveToWindow(idOf(B), { open: other.open }), "kept");
  assert.ok(lastToast()?.message.includes("只留在这台电脑上"));
  assert.equal(await moveToWindow(idOf(C), { open: other.open }), "kept");
  assert.ok(lastToast()?.message.includes("卡片上的改动"));
  assert.equal(other.opened.length, 0);
  assert.deepEqual(globalThis.__handed, [], "no page asked: its page is gone");
  tabsOf([A, B, C], A);
  assert.equal(await moveToWindow(idOf(C), { open: other.open }), "moved");
  assert.equal(other.opened.record.view, null);
  assert.deepEqual(slugs(), [A, B]);
});

await check("a tab not shown keeps the place it holds; an extension's entry asks nobody", async () => {
  tabsOf([A, B, C], A);
  docTabs.keepView(B, { x: 0, y: 900 });
  const other = otherWindow();
  assert.equal(await moveToWindow(idOf(B), { open: other.open }), "moved");
  assert.deepEqual(other.opened.record.view, { x: 0, y: 900 });
  const ext = { kind: "extension", slug: "~inbox/today" };
  tabsOf([A, ext], A);
  assert.equal(await moveToWindow(idOf(ext.slug), { open: other.open }), "moved");
  assert.deepEqual(globalThis.__handed, []);
  assert.deepEqual(other.opened.record.target, ext);
});

await check("the last tab: moved, not closed (the window keeps one)", async () => {
  tabsOf([B], B);
  assert.equal(await moveToWindow(idOf(B), { open: otherWindow().open }), "moved");
  assert.deepEqual(slugs(), [B]);
});

await check("another file opened in the tab while it waits: moved, that tab not closed", async () => {
  tabsOf([A, B, C], B);
  const D = entry("d");
  const other = otherWindow({ helloAfter: 10, endAfter: 150 });
  const id = idOf(B);
  const open = async (address) => {
    const said = await other.open(address);
    setTimeout(() => docTabs.open(doc(D), "replace"), 60); // a sidebar row in the active tab: the same tab id, D in it
    return said;
  };
  assert.equal(await moveToWindow(id, { open }), "moved");
  assert.deepEqual(globalThis.__closed, [], "nothing closed");
  assert.deepEqual(slugs(), [A, D, C], "D's tab kept where B's was");
});

await check("the openers", async () => {
  const asked = [];
  win.galleryDesktop = { openWindow: async (address, at) => { asked.push(["window", address, at]); return true; }, toMainWindow: async (address) => { asked.push(["main", address]); return false; } };
  assert.equal(await openNewWindow({ x: 10, y: 20 })("http://x/#a"), true);
  assert.equal(await openMainWindow()("http://x/#b"), false);
  assert.deepEqual(asked, [["window", "http://x/#a", { x: 10, y: 20 }], ["main", "http://x/#b"]]);
  assert.equal(openNewWindow().where, "新窗口");
  assert.equal(openMainWindow().where, "主窗口");
  assert.equal(openBrowserTab().where, "新标签页");
  // a shell older than the workbench: window.open as before (no noopener), no main window
  win.galleryDesktop = {};
  const opened = [];
  win.open = (...args) => { opened.push(args); return {}; };
  assert.equal(await openNewWindow()("http://x/#c"), true);
  assert.deepEqual(opened, [["http://x/#c", "_blank"]]);
  assert.equal(await openMainWindow()("http://x/#d"), false);
  win.galleryDesktop = { openWindow: async () => { throw new Error("gone"); } };
  assert.equal(await openNewWindow()("http://x/#e"), false);
});

// The shell's readyWindow: what it was asked.
const readying = () => {
  const asked = [];
  win.galleryDesktop = { readyWindow: (address) => asked.push(address) };
  return asked;
};
const waitingId = (address) => new URL(address).searchParams.get("waiting");

await check("a window made ready: the record written first, and used as the tab moves", async () => {
  tabsOf([A, B, C], B);
  globalThis.__views = { a: { x: 0, y: 320 } };
  const asked = readying();
  await readyNewWindow(idOf(B));
  assert.equal(asked.length, 1);
  const id = waitingId(asked[0]);
  assert.equal(decodeURIComponent(new URL(asked[0]).hash), `#${B}`, "its window begins the document");
  const written = readHandoff(id);
  assert.deepEqual([written.target, written.view, written.version], [doc(B), { x: 0, y: 320 }, "v7"]);
  assert.deepEqual(slugs(), [A, B, C], "nothing moved yet");
  const other = otherWindow();
  assert.equal(await moveToWindow(idOf(B), { open: other.open }), "moved");
  assert.equal(new URL(other.opened[0]).searchParams.get("handoff"), id, "the same handoff: what that window began is what it shows");
  assert.equal(globalThis.__handed.length, 2, "the page asked again as it moves");
  assert.deepEqual(records(), []);
  unreadyNewWindow();
  assert.equal(asked.length, 1, "it went with the tab: nothing to give up");
});

await check("a window made ready, then words saved or the place moved: a new record", async () => {
  for (const change of [() => { globalThis.__hand = { ...globalThis.__hand, receipt: receipt("written", { version: "v8" }) }; }, () => { globalThis.__views = { a: { x: 0, y: 700 } }; }]) {
    fresh();
    globalThis.__views = { a: { x: 0, y: 320 } };
    tabsOf([A, B, C], B);
    const asked = readying();
    await readyNewWindow(idOf(B));
    change();
    const other = otherWindow();
    assert.equal(await moveToWindow(idOf(B), { open: other.open }), "moved");
    const id = new URL(other.opened[0]).searchParams.get("handoff");
    assert.notEqual(id, waitingId(asked[0]), "not the one its window began with");
    assert.equal(other.opened.record.id, id);
    assert.deepEqual(records(), [], "neither record left");
  }
});

await check("a window made ready and given up; what is made ready without its document; no shell for it", async () => {
  tabsOf([A, B, C, { kind: "page", slug: "home" }], B);
  const asked = readying();
  await readyNewWindow(idOf(B));
  unreadyNewWindow();
  assert.deepEqual([asked.length, asked[1], records()], [2, null, []]);
  unreadyNewWindow();
  assert.equal(asked.length, 2, "once");
  // given up while the page was still asked: no window asked for
  const slow = readyNewWindow(idOf(B));
  unreadyNewWindow();
  await slow;
  assert.deepEqual([asked.length, asked[2], records()], [3, null, []]);
  // a page of one's own, and a document whose words are not all in its file: the workbench alone
  await readyNewWindow(idOf("home"));
  assert.equal(new URL(asked[3]).search + new URL(asked[3]).hash, "?waiting=1");
  globalThis.__hand = { fileId: B, to: "window", grant: "x", receipt: receipt("stored"), asked: true };
  await readyNewWindow(idOf(B));
  assert.equal(new URL(asked[4]).search + new URL(asked[4]).hash, "?waiting=1");
  assert.equal(globalThis.__toasts.length, 0, "nothing said until it is let go");
  assert.equal(await moveToWindow(idOf(B), { open: otherWindow().open }), "kept");
  unreadyNewWindow(true);
  assert.equal(asked[5], null, "not moved: its window is not wanted any more");
  // a browser, a shell older than the workbench: nothing asked of anyone
  for (const shell of [undefined, {}]) {
    win.galleryDesktop = shell;
    globalThis.__handed = [];
    await readyNewWindow(idOf(B));
    unreadyNewWindow(true);
    assert.deepEqual([globalThis.__handed, records()], [[], []]);
  }
});

// ---------- the window it goes to ----------

// What the other side hears for `id` on the channel.
function hear(id) {
  const heard = [];
  const line = new BroadcastChannel(CHANNEL);
  line.onmessage = (event) => { if (event.data?.id === id) heard.push(event.data); };
  return { heard, close: () => line.close() };
}
const recordFor = (target, view = null, extra = {}) => {
  const id = newHandoffId();
  const hash = target.kind === "page" ? `@${target.slug}` : target.slug;
  writeHandoff({ v: 1, id, at: Date.now(), hash, target, title: "t", view, version: "v1", ...extra });
  return { id, hash };
};
async function until(test, within = 2000) {
  const end = Date.now() + within;
  while (Date.now() < end) { if (test()) return true; await sleep(20); }
  return test();
}

await check("nothing to take: null, the address's ?handoff= taken off all the same", async () => {
  assert.equal(takeHandoff("", "#x"), null);
  Object.assign(place, { search: "?handoff=abcdefghijklmnopqrst&present=1", hash: "#x" });
  assert.equal(takeHandoff(place.search, place.hash), null, "no record");
  assert.equal(place.search, "?present=1");
  assert.equal(place.hash, "#x");
  const old = recordFor(doc(B), null, { at: Date.now() - HANDOFF_TIMES.record - 10 });
  assert.equal(takeHandoff(`?handoff=${old.id}`, `#${B}`, async () => {}), null, "expired");
  const other = recordFor(doc(B));
  const ears = hear(other.id);
  assert.equal(takeHandoff(`?handoff=${other.id}`, `#${C}`, async () => {}), null, "another document's address");
  await sleep(60);
  ears.close();
  assert.deepEqual(ears.heard, [], "nothing said");
  assert.deepEqual(records(), [], "the records taken away");
});

await check("opened as a tab of this window: hello, the place handed on, taken once its page connects", async () => {
  tabsOf([A], A);
  const view = { x: 0, y: 480, unit: "p9", offset: 4 };
  const { id, hash } = recordFor(doc(B), view);
  const ears = hear(id);
  const conn = standIn({ connected: false });
  let opened = 0;
  const taking = takeHandoff(`?handoff=${id}`, `#${encodeURIComponent(hash)}`, async () => {
    opened += 1;
    docTabs.open(doc(B), "new");
    detachSession();
    attachSession(B, conn);
  });
  assert.ok(taking, "taken");
  assert.deepEqual(records(), [], "the record gone at once");
  assert.deepEqual(leftView(tabKey(doc(B))), view, "the place handed to recall.ts");
  assert.deepEqual(globalThis.__early, [id], "the page this window began ahead is kept for it alone");
  await taking;
  assert.equal(opened, 1);
  assert.ok(await until(() => ears.heard.length >= 1));
  assert.deepEqual(ears.heard[0], { type: "hello", id });
  await sleep(150);
  assert.equal(ears.heard.length, 1, "not taken before its page connects");
  conn.set({ connected: true });
  assert.ok(await until(() => ears.heard.length === 2), JSON.stringify(ears.heard));
  assert.deepEqual(ears.heard[1], { type: "taken", id });
  ears.close();
});

await check("its file in another folder now: taken by its file id", async () => {
  tabsOf([A], A);
  const { id, hash } = recordFor(doc(B));
  const ears = hear(id);
  const moved = entry("b", OTHER_FOLDER);
  await takeHandoff(`?handoff=${id}`, `#${hash}`, async () => { docTabs.open(doc(moved), "new"); detachSession(); attachSession(moved, standIn()); });
  assert.ok(await until(() => ears.heard.some((one) => one.type === "taken")), JSON.stringify(ears.heard));
  ears.close();
});

await check("opened as nothing: failed missing; its page never connecting: failed timeout", async () => {
  tabsOf([A], A);
  let { id, hash } = recordFor(doc(B));
  let ears = hear(id);
  await takeHandoff(`?handoff=${id}`, `#${hash}`, async () => {});
  assert.ok(await until(() => ears.heard.length === 2));
  assert.deepEqual(ears.heard[1], { type: "failed", id, why: "missing" });
  ears.close();
  ({ id, hash } = recordFor(doc(C)));
  ears = hear(id);
  await takeHandoff(`?handoff=${id}`, `#${hash}`, async () => { docTabs.open(doc(C), "new"); detachSession(); attachSession(C, standIn({ connected: false })); });
  assert.ok(await until(() => ears.heard.length === 2, HANDOFF_TIMES.taken + 1000));
  assert.deepEqual(ears.heard[1], { type: "failed", id, why: "timeout" });
  ears.close();
});

await check("a window just loaded: its own address, taken once the workbench opened it", async () => {
  docTabs.restore({ v: 1, active: 0, tabs: [{ kind: "page", slug: "home" }] });
  docTabs.close(docTabs.store.get().tabs[0].id);
  detachSession();
  workspaceStore.set({ status: "loading" });
  const { id, hash } = recordFor({ kind: "page", slug: "notes" }, { x: 0, y: 30 });
  Object.assign(place, { search: `?handoff=${id}`, hash: `#${hash}` });
  const ears = hear(id);
  const taking = takeHandoff(place.search, place.hash);
  assert.ok(taking);
  assert.equal(place.search, "", "?handoff= off the address");
  assert.equal(place.hash, "#@notes", "the # kept");
  assert.deepEqual(leftView("@notes"), { x: 0, y: 30 });
  await sleep(100);
  workspaceStore.set({ status: "ready" });
  docTabs.open({ kind: "page", slug: "notes" }, "new");
  navStore.set({ current: { kind: "page", slug: "notes" }, revealNonce: 1 });
  attachSession("@notes", standIn());
  await taking;
  assert.ok(await until(() => ears.heard.length === 2), JSON.stringify(ears.heard));
  assert.deepEqual(ears.heard.map((one) => one.type), ["hello", "taken"]);
  ears.close();
});

for (const [name, descriptor] of before) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else delete globalThis[name];
}
delete globalThis.__handoffWindow;
assert.deepEqual(failed, [], `window-handoff:\n${failed.join("\n")}`);
console.log("window-handoff: ok");
