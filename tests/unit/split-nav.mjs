import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

// The moves of a window of two panes (src/workbench/app/state/splitNav.ts; docs/workbench.md "Split view, moves and tabs"), bundled with
// esbuild as the workbench bundles them, over the real tabs, split, sessions and leaving (tabs.ts, split.ts, panes.ts, guard.ts),
// navigation.ts a stand-in (navStore, showFocused and openInPane, what splitNav asks of it), each page's session a stand-in
// connection, the panes a jsdom document:
// - focusPane: the two panes' targets, the active tab, what is open and the session move together, nobody asked to leave; one pane or
//   the pane that has the focus: nothing;
// - closeSide, unsplit: that page asked once and its side taken back only once it answered; what is open the other pane's document
//   before the page is asked (never nothing open); its tab kept with its receipt; its frame inert meanwhile, the keyboard in the other
//   page; not closed twice; another document opened there meanwhile kept;
// - leaveBeside: the other pane's page asked when it shows what is named, the focus pane's never, one pane nothing;
// - paneBeside, savedIn (a conversion and its 撤销, workspace/commands.ts savedFirst): the page of the pane named asked to save, that
//   one alone, nobody asked to leave; its save refused: false; that pane showing another document: nothing asked, true;
// - keysTo: the keyboard out of the pane that lost the focus, into the other's page, never out of an input or a dialog;
// - toSide, focusSide (the entries, SV5): the side "open to the side" opens on (the right alone, while split the pane without the focus: it can
//   be the left one); 聚焦左侧、右侧 by what is on the left now (swapped too), the keyboard with the focus, already there: only the keyboard, one pane: nothing;
// - to the right (the owner's 2026-12-28): what 向右分屏… picks opens in the right column whichever has the focus; splitTabRight, a tab to the
//   right and its nearest neighbour (left, else right) on the left; moveTabAcross, a tab dragged to the other strip: the shown one goes with its
//   page (the slots change sides, its page never asked), the page it takes the place of asked once; the last tab of its side: one pane, its own;
// - a tab of the other pane whose key changes (its file in another folder): its target follows, its page asked; the tab closed: one pane;
// - one file twice (SV6): openToSide of another view of what is shown opens it beside; the focus pane leaving the tab both panes show
//   (another file opened in it): the other pane keeps its view, nobody asked to leave, the tab's view the other pane's.
// - the writer follows the focus (split-live, state/splitHand.ts watchSplitRoles, editHere, splitRoleFor): a file's two views side by
//   side, both pages listing split-role: the pane without the focus hands in (prepare-close with hold, its frame inert only for the final check), is told
//   split-role follow, then the focus pane split-role write with the receipt's version (and written, the receipt's written: none for a
//   page that edits nothing); the focus moved (back and forth, each move
//   looked at once the stores are written): the same the other way, once a move, nothing asked twice; stored, held, unstored from a page
//   that edits: nothing swapped, said under the pane pressed in, that pane told to follow on, the frame usable again, the focus moving
//   about leaving it so till the page asks again (edit-here); a page that edits nothing: swapped whatever it said; a page that lists no
//   split-role (a read-only source): nobody told anything; no longer beside (the split collapsed): the page told to follow told to write,
//   no version; a frame made for the pane that follows (splitRoleFor) starts following.

const dom = new JSDOM(`<!doctype html><body><input id="find"><div class="report-panes">
<div class="report-pane" data-pane="a"><div class="report-view" data-pane="a"><iframe class="report-frame" tabindex="0"></iframe></div></div>
<div class="report-pane" data-pane="b"><div class="report-view" data-pane="b"><iframe class="report-frame" tabindex="0"></iframe></div><button id="there">x</button></div>
</div></body>`, { url: "http://127.0.0.1/" });
const before = ["window", "document", "HTMLElement", "HTMLIFrameElement", "getComputedStyle"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
for (const [name] of before) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: dom.window[name] });

const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /components\/Toast$/ }, () => ({ path: "toast", namespace: "stub" }));
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onResolve({ filter: /\/navigation$/ }, () => ({ path: "navigation", namespace: "stub" }));
    on.onResolve({ filter: /\/tabOpen$/ }, () => ({ path: "tabOpen", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
      loader: "js",
      resolveDir: fileURLToPath(new URL("../../src/workbench/app/state/", import.meta.url)),
      contents: args.path === "toast" ? "export const toast = (message, options = {}) => { (globalThis.__toasts ??= []).push({ message, ...options }); return 1; };"
        : args.path === "tabOpen" ? "export const openInNewTab = () => { throw new Error('unexpected new tab'); };"
        : args.path === "navigation" ? `import { createStore } from "../lib/store";
export const navStore = createStore({ current: null, revealNonce: 0 });
export const showFocused = (current, from) => { navStore.set({ current, revealNonce: 0 }); (globalThis.__shown ??= []).push({ current, from }); };
export const openInPane = (target, pane, options) => { (globalThis.__opened ??= []).push({ target, pane, ...options }); return Promise.resolve(true); };`
        : "export const useSyncExternalStore = () => undefined;",
    }));
  },
};
const bundled = await build({
  stdin: {
    contents: [
      'export * from "./src/workbench/app/state/splitNav.ts";',
      'export { sceneOf } from "./src/workbench/app/features/sidebar/splitDrop.ts";',
      'export { navStore } from "./src/workbench/app/state/navigation";',
      'export { docTabs } from "./src/workbench/app/state/tabs.ts";',
      'export { SINGLE, splitStore } from "./src/workbench/app/state/split.ts";',
      'export { attachSession, detachSession, focusSession, sessionStore } from "./src/workbench/app/session/panes.ts";',
      'export { savedIn } from "./src/workbench/app/session/guard.ts";',
      'export { IDLE } from "./src/workbench/app/session/protocol.ts";',
      'export { editHere, splitRoleFor, watchSplitRoles } from "./src/workbench/app/state/splitHand.ts";',
      'export { docSessionsStore } from "./src/workbench/app/state/doc-sessions.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "split-nav-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs], define: { "import.meta.env.DEV": "false" },
});
const wb = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const { IDLE, SINGLE, splitStore, docTabs, navStore, sessionStore, attachSession, detachSession, focusSession, focusPane, openToSide, swapSides, closeSide, unsplit, leaveBeside, paneBeside, savedIn, keysTo, toSide, focusSide, openToRight, canSplitRight, splitTabRight, moveTabAcross, editHere, splitRoleFor, watchSplitRoles, docSessionsStore } = wb;

const folder = `fp-${"a".repeat(26)}`;
const other = `fp-${"b".repeat(26)}`;
const entry = (letter, inside = folder) => `~${inside}/${letter.repeat(26)}`;
const doc = (slug) => ({ kind: "document", slug });
const [X, Y, Z] = [entry("x"), entry("y"), entry("z")];
// A page's session: prepare-close answered with `outcome`, held back until `answer()` when `wait`; save (Ctrl+S's) answered `save`.
function page(outcome = "written", { wait = false, save = { ok: true, outcome: "saved" } } = {}) {
  const conn = {
    asked: 0, saved: 0, disposed: 0, answer: () => {},
    subscribe(listener) { listener({ connected: true, commands: ["prepare-close", "save"], flags: { ...IDLE } }); return () => {}; },
    command(name) {
      if (name === "save") { conn.saved += 1; return Promise.resolve(save); }
      if (name !== "prepare-close") return Promise.resolve({ ok: true });
      conn.asked += 1;
      const reply = { ok: true, canClose: true, outcome, version: "v1", stored: outcome !== "unstored" };
      return wait ? new Promise((resolve) => { conn.answer = () => resolve(reply); }) : Promise.resolve(reply);
    },
    dispose() { conn.disposed += 1; },
  };
  return conn;
}
const idOf = (slug) => docTabs.store.get().tabs.find((tab) => tab.target.slug === slug)?.id ?? null;
const frameOf = (pane) => document.querySelector(`.report-view[data-pane="${pane}"] > iframe`);
const keys = () => document.activeElement?.closest(".report-pane")?.dataset.pane ?? (document.activeElement?.id || null);
// 甲 (X) with the focus in slot a, Y in slot b, Z a tab behind.
function twoPanes(a = page(), b = page()) {
  splitStore.set(SINGLE);
  for (const tab of [...docTabs.store.get().tabs]) docTabs.close(tab.id);
  for (const pane of ["a", "b"]) { detachSession(undefined, { pane }); frameOf(pane).inert = false; }
  focusSession("a");
  document.activeElement?.blur();
  globalThis.__shown = [];
  globalThis.__opened = [];
  docTabs.open(doc(X));
  docTabs.open(doc(Z), "new");
  docTabs.open(doc(Y), "new");
  docTabs.open(doc(X), "activate");
  navStore.set({ current: doc(X), revealNonce: 0 });
  attachSession(X, a, { pane: "a" });
  attachSession(Y, b, { pane: "b" });
  splitStore.set({ focus: "a", other: { pane: "b", tab: idOf(Y), target: doc(Y) }, left: "a", ratio: 0.4, folded: false });
  return { a, b };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

// ---------- the focus ----------
{
  const { a, b } = twoPanes();
  assert.equal(focusPane("a"), false, "the pane that has the focus: nothing");
  assert.equal(focusPane("b"), true);
  // each pane its own tabs (item 88): X and Z (behind it) were the focused pane's, they go with it to the other pane
  assert.deepEqual(splitStore.get(), { focus: "b", other: { pane: "a", tab: idOf(X), target: doc(X), tabs: [idOf(X), idOf(Z)] }, left: "a", ratio: 0.4, folded: false }, "the two panes' targets changed places, the side and the ratio not");
  assert.equal(docTabs.store.get().active, idOf(Y), "the tab the pane shows is the active one");
  assert.deepEqual(navStore.get().current, doc(Y), "and what is open");
  assert.equal(sessionStore.get().slug, Y, "and the session");
  assert.equal(a.asked + b.asked, 0, "nobody asked to leave");
  assert.equal(globalThis.__shown.at(-1).from, idOf(X), "the window's step taken over from the tab that had the focus");
  splitStore.set(SINGLE);
  assert.equal(focusPane("b"), false, "one pane: nothing");
}

// ---------- to the side ----------
{
  // A row opens the document view. The blue box must agree with the single-tab rule even when the source has focus.
  const opens = (entry, pane) => wb.sceneOf(entry, false, () => false).panes.find(each => each.pane === pane)?.opens;
  twoPanes();
  const source = { ...doc(X), face: "source" };
  docTabs.open(source, "activate");
  navStore.set({ current: source, revealNonce: 0 });
  assert.equal(opens(X, "a"), true, "the source's own pane can switch back to the document");
  assert.equal(opens(X, "b"), false, "no drop beside the same file's source in a second tab");
  splitStore.set(SINGLE);
  assert.equal(opens(X, "a"), false, "one pane, multiple tabs: no blue box for the document beside its source");
  assert.equal(await openToSide(doc(X)), false);
  assert.equal(opens(Y, "a"), true, "another document can still open beside the source");
  docTabs.close(idOf(Y));
  docTabs.close(idOf(Z));
  assert.equal(opens(X, "a"), true, "one tab: the same file's two views can open together again");
  assert.equal(await openToSide(doc(X)), true);
}
{
  twoPanes();
  assert.equal(await openToSide(doc(Z)), true);
  assert.deepEqual(globalThis.__opened, [{ target: doc(Z), pane: "b", intent: "new", fresh: false }], "while split: in the pane without the focus");
  assert.equal(await openToSide(doc(X)), true, "what the focus pane shows: there already");
  assert.equal(globalThis.__opened.length, 1);
  // Item 4: sharing the current tab between two panes requires exactly one tab.
  assert.equal(await openToSide({ ...doc(X), face: "source" }), false, "no paired source with multiple tabs");
  assert.equal(globalThis.__opened.length, 1, "the other pane did not change");
  assert.equal(await openToSide({ ...doc(Y), face: "source" }), true, "another view of what the other pane shows: there (its pane changes views)");
  assert.deepEqual(globalThis.__opened.at(-1), { target: { ...doc(Y), face: "source" }, pane: "b", fresh: false });
  splitStore.set(SINGLE);
  assert.equal(await openToSide(doc(X)), false, "one pane, the document it shows: nothing");
  assert.equal(await openToSide({ ...doc(X), face: "raw" }), false, "one pane but still multiple tabs");
  docTabs.close(idOf(Y));
  docTabs.close(idOf(Z));
  assert.equal(await openToSide({ ...doc(X), face: "raw" }), true, "one pane, another view of the document it shows: in the free slot, beside it");
  assert.deepEqual(globalThis.__opened.at(-1), { target: { ...doc(X), face: "raw" }, pane: "b", intent: "new", fresh: false });
  assert.equal(await openToSide(doc(Y)), true);
  assert.deepEqual(globalThis.__opened.at(-1), { target: doc(Y), pane: "b", intent: "new", fresh: false }, "one pane: the free slot");
  // a browser splits as the desktop app does (the user's 2026-12-17, item 45): nothing here asks which it is
  assert.equal(globalThis.__opened.length, 4);
  twoPanes();
  assert.equal(swapSides(), true);
  assert.equal(splitStore.get().left, "b");
  assert.equal(splitStore.get().ratio, 0.6);
}

// ---------- to the right, across ----------
{
  // 向右分屏…: always the right column.
  twoPanes();
  assert.equal(await openToRight(doc(entry("w"))), true);
  assert.deepEqual(globalThis.__opened.at(-1), { target: doc(entry("w")), pane: "b", intent: "new", fresh: false });
  focusPane("b");
  await openToRight(doc(entry("w")));
  assert.equal(globalThis.__opened.at(-1).pane, "b", "the focus on the right: still the right");
  swapSides();
  await openToRight(doc(entry("w")));
  assert.equal(globalThis.__opened.at(-1).pane, "a", "the sides swapped: the slot that is on the right now");
}
{
  // One column: the tab pressed on the right, its left neighbour on the left; the shown one's page not asked, its slot the right one.
  const { a } = twoPanes();
  splitStore.set(SINGLE);
  const x = idOf(X);
  const order = docTabs.store.get().tabs.map((tab) => tab.id);
  assert.ok(order.every((id) => canSplitRight(id)), "each can go");
  assert.equal(await splitTabRight(x), true);
  const next = order[order.indexOf(x) - 1] ?? order[order.indexOf(x) + 1];
  let now = splitStore.get();
  assert.deepEqual([now.focus, now.other.pane, now.left, now.other.tab, now.ratio], ["a", "b", "b", next, 0.5], "it on the right in its own slot, its nearest on the left");
  assert.equal(a.asked, 0, "its page not asked to leave");
  assert.deepEqual(navStore.get().current, doc(X));
  for (const id of order.filter((each) => each !== x)) docTabs.close(id);
  splitStore.set(SINGLE);
  assert.equal(canSplitRight(x), false, "one tab: nothing to stand on the left");
  assert.equal(await splitTabRight(x), false);
}
{
  // Split, the shown tab of a side with another: it goes with its page.
  const { a, b } = twoPanes();
  assert.equal(canSplitRight(idOf(Y)), false, "on the right already");
  assert.equal(await moveTabAcross(idOf(X), { before: idOf(Y) }), true);
  const now = splitStore.get();
  assert.deepEqual([now.focus, now.left, now.other.pane, now.other.tab, now.other.tabs, now.ratio], ["a", "b", "b", idOf(Z), undefined, 0.4], "the slots changed sides, the widths kept: X on the right in its own, Z on the left");
  assert.equal(a.asked, 0, "X's page never asked to leave");
  assert.equal(b.asked, 1, "Y's, whose place it took, asked once");
  const order = docTabs.store.get().tabs.map((tab) => tab.id);
  assert.equal(order.indexOf(idOf(X)) + 1, order.indexOf(idOf(Y)), "dropped before Y");
}
{
  // The last tab of its side: the split ends, the one column its own, every tab in one strip.
  const { a, b } = twoPanes();
  assert.equal(await moveTabAcross(idOf(Y), { before: idOf(X) }), true);
  assert.equal(splitStore.get().other, null);
  assert.deepEqual([splitStore.get().focus, navStore.get().current], ["b", doc(Y)], "Y shown, in the slot it was");
  assert.deepEqual([a.asked, b.asked], [1, 0], "X's page asked, Y's never");
  assert.equal(docTabs.store.get().tabs[0].target.slug, Y, "first in the strip");
  assert.equal(docTabs.store.get().tabs.length, 3);
  assert.equal(await moveTabAcross(idOf(X)), false, "one column: nowhere to go");
}
{
  // One behind its side: opened in the other column (openInPane), what its own side shows stays.
  twoPanes();
  assert.equal(await moveTabAcross(idOf(Z), { before: null }), true);
  assert.deepEqual(globalThis.__opened.at(-1), { target: doc(Z), pane: "b", intent: "new" });
  assert.equal(docTabs.store.get().tabs.at(-1).target.slug, Z, "last in the strip");
}

// ---------- closing a side ----------
{
  // The side with the focus, the keyboard in its page: the other document open before the page is asked, the side there until it answers.
  const { a, b } = twoPanes(page("stored", { wait: true }), page());
  frameOf("a").focus();
  const opened = [];
  const stop = navStore.subscribe(() => opened.push(navStore.get().current?.slug ?? null));
  const closing = closeSide("a");
  assert.equal(a.asked, 1);
  assert.deepEqual(navStore.get().current, doc(Y), "what is open: the other pane's");
  assert.equal(splitStore.get().other?.pane, "a", "its side still there, its page not answered yet");
  assert.equal(frameOf("a").inert, true, "taking nothing more");
  assert.equal(keys(), "b", "the keyboard in the other page");
  assert.equal(await closeSide("a"), false, "not closed twice");
  a.answer();
  assert.equal(await closing, true);
  stop();
  assert.deepEqual(splitStore.get(), { ...SINGLE, focus: "b", left: "b" }, "one pane, in the slot it was");
  assert.deepEqual(opened, [Y], "never nothing open");
  assert.equal(a.asked, 1, "asked once");
  assert.equal(b.asked, 0, "the other never");
  assert.equal(docTabs.store.get().tabs.find((tab) => tab.target.slug === X)?.left, "stored", "its tab kept, with what it was left with");
  assert.equal(docTabs.store.get().tabs.length, 3);
}
{
  // The split undone: the side without the focus; the keyboard stays where it is.
  const { a, b } = twoPanes();
  frameOf("a").focus();
  assert.equal(await unsplit(), true);
  assert.deepEqual(splitStore.get(), SINGLE);
  assert.equal(a.asked, 0);
  assert.equal(b.asked, 1);
  assert.equal(keys(), "a");
  assert.equal(docTabs.store.get().active, idOf(X));
  assert.equal(await unsplit(), false, "one pane: nothing");
  assert.equal(await closeSide("a"), false);
}
{
  // Another document opened in the side as its page leaves: that one stays; closing its tab instead: one pane already.
  const { b } = twoPanes(page(), page("written", { wait: true }));
  const closing = closeSide("b");
  splitStore.set((state) => ({ ...state, other: { pane: "b", tab: idOf(Z), target: doc(Z) } }));
  b.answer();
  assert.equal(await closing, true, "the page meant is gone");
  assert.equal(splitStore.get().other?.tab, idOf(Z), "the one opened since kept");
  assert.equal(frameOf("b").inert, false, "and usable");
  const later = twoPanes(page(), page("written", { wait: true }));
  const shut = closeSide("b");
  docTabs.close(idOf(Y));
  assert.equal(splitStore.get().other, null, "its tab closed meanwhile: one pane at once");
  later.b.answer();
  assert.equal(await shut, true);
}

// ---------- leaving the other pane's page ----------
{
  const { a, b } = twoPanes();
  await leaveBeside((shown) => shown.slug === X);
  assert.equal(a.asked + b.asked, 0, "the focus pane's: not asked here");
  await leaveBeside((shown) => shown.slug === Y);
  assert.equal(b.asked, 1);
  assert.equal(a.asked, 0);
  assert.equal(splitStore.get().other?.tab, idOf(Y), "the split as it was");
  splitStore.set(SINGLE);
  await leaveBeside(() => true);
  assert.equal(a.asked, 0, "one pane: nobody");
}

// ---------- saving the page a pane shows ----------
{
  const { a, b } = twoPanes(page(), page("written", { save: { ok: false, outcome: "busy" } }));
  assert.equal(paneBeside((shown) => shown.slug === Y), "b", "the other pane shows it");
  assert.equal(paneBeside((shown) => shown.slug === X), null, "the focus pane's is not beside");
  assert.equal(await savedIn("a", X, 50), true, "saved");
  assert.deepEqual([a.saved, b.saved], [1, 0], "the page of that pane alone asked to save");
  assert.equal(await savedIn("b", Y, 50), false, "its save refused: false (and nothing converted)");
  assert.deepEqual([a.saved, b.saved], [1, 1]);
  assert.equal(await savedIn("b", X, 50), true, "that pane shows another document: nothing to save");
  assert.deepEqual([a.saved, b.saved], [1, 1]);
  assert.equal(a.asked + b.asked, 0, "nobody asked to leave");
  assert.equal(splitStore.get().other?.tab, idOf(Y), "the split as it was");
  splitStore.set(SINGLE);
  assert.equal(paneBeside(() => true), null, "one pane: none beside");
}

// ---------- the keyboard ----------
{
  twoPanes();
  frameOf("a").focus();
  focusPane("b");
  keysTo("b");
  assert.equal(keys(), "b", "out of the pane that lost the focus, into the other's page");
  document.getElementById("find").focus();
  focusPane("a");
  keysTo("a");
  assert.equal(keys(), "find", "never out of an input");
  document.getElementById("there").focus(); // a button in pane b, the focus back on a
  frameOf("a").setAttribute("data-pending", "");
  keysTo("a");
  assert.equal(keys(), null, "no page there yet: only out of the other pane");
  frameOf("a").removeAttribute("data-pending");
  keysTo("a");
  assert.equal(keys(), null, "nothing had the keyboard and no caret in the page: left alone");
}

// ---------- the entries: which side, which pane ----------
{
  splitStore.set(SINGLE);
  assert.equal(toSide(), "right", "one pane: a new pane opens on the right");
  twoPanes(); // the focus in slot a on the left, slot b on the right
  assert.equal(toSide(), "right", "split, the focus on the left: the other pane is the right one");
  focusPane("b");
  assert.equal(toSide(), "left", "the focus on the right: \"open to the side\" opens the left pane, and says so");
  swapSides();
  assert.equal(toSide(), "right", "the sides swapped: the pane without the focus is on the right again");
}
{
  // 聚焦左侧、右侧: the pane that is on that side now, wherever the slots are; the keyboard with it.
  const { a, b } = twoPanes();
  frameOf("a").focus();
  assert.equal(focusSide("right"), true);
  assert.equal(splitStore.get().focus, "b", "the right pane (slot b) has the focus");
  assert.equal(keys(), "b", "and the keyboard");
  assert.equal(a.asked + b.asked, 0, "nobody asked to leave");
  assert.equal(focusSide("left"), true);
  assert.equal(splitStore.get().focus, "a");
  assert.equal(navStore.get().current.slug, X, "what is open follows");
  swapSides();
  assert.equal(focusSide("left"), true, "swapped: the left side is slot b");
  assert.equal(splitStore.get().focus, "b");
  assert.equal(focusSide("left"), true, "the pane that has the focus already: only the keyboard goes there");
  assert.equal(splitStore.get().focus, "b");
  splitStore.set(SINGLE);
  assert.equal(focusSide("left"), false, "one pane: nothing");
}

// ---------- the other pane's tab ----------
{
  const { a, b } = twoPanes();
  docTabs.follow(Y, entry("y", other));
  assert.deepEqual(splitStore.get().other.target, doc(entry("y", other)), "its file in another folder: the pane follows its tab");
  assert.equal(b.asked, 1, "the old page asked to leave");
  assert.equal(a.asked, 0);
  await tick();
  docTabs.close(idOf(entry("y", other)));
  assert.equal(splitStore.get().other, null, "its tab gone: one pane");
}

// ---------- one file twice (SV6) ----------
{
  // X's source in the focus pane (slot b), its document view in slot a: one tab in both panes
  const { a, b } = twoPanes();
  docTabs.close(idOf(Y));
  docTabs.close(idOf(Z));
  const shared = idOf(X);
  docTabs.open({ ...doc(X), face: "source" }, "activate");
  splitStore.set({ focus: "b", other: { pane: "a", tab: shared, target: doc(X) }, left: "a", ratio: 0.5, folded: false });
  navStore.set({ current: { ...doc(X), face: "source" }, revealNonce: 0 });
  focusSession("b");
  assert.equal(splitStore.get().other.tab, shared, "both panes show the one tab");
  // the focus pane goes to Z's tab (as goTo's ownIntent opens it: a new tab, the shared one left to the other pane)
  docTabs.open(doc(Z), "new");
  assert.deepEqual(splitStore.get().other, { pane: "a", tab: shared, target: doc(X) }, "the other pane goes on showing the document view");
  assert.deepEqual(docTabs.store.get().tabs.find((tab) => tab.id === shared).target, doc(X), "the tab's view made the other pane's");
  assert.equal(a.asked + b.asked, 0, "nobody asked to leave (no page of the other pane changed)");
  // the focus back on the document view: its tab, the address of it
  assert.equal(focusPane("a"), true);
  assert.equal(docTabs.store.get().active, shared);
  assert.deepEqual(navStore.get().current, doc(X));
  assert.deepEqual(splitStore.get().other.target, doc(Z));
}

// ---------- the writer follows the focus (split-live) ----------
{
  const source = (target) => ({ ...target, face: "source" });
  // A page of one of X's two views: prepare-close answered with `outcome` (its flags editing or not); what it was asked kept in order.
  // `sent`: when its last write went out (its prepare-close's sent: a source's, a raw lines'); `writeWait`: split-role write answered
  // once the promise it gives resolves (the frame's inert at the time kept: inertAtWrite).
  function viewPage(outcome = "written", { editing = true, commands = ["prepare-close", "split-role"], offline = false, sent = undefined, writeWait = null } = {}) {
    const conn = {
      calls: [], disposed: 0, inertAtAsk: [], inertAtWrite: null,
      subscribe(listener) { listener({ connected: true, commands, flags: { ...IDLE, editing, offline } }); return () => {}; },
      command(name, fields = {}) {
        conn.calls.push({ name, fields });
        if (name === "split-role" && fields.role === "write" && writeWait) return writeWait().then(() => ({ ok: true, role: fields.role }));
        if (name === "split-role") return Promise.resolve({ ok: true, role: fields.role });
        if (name !== "prepare-close") return Promise.resolve({ ok: true });
        conn.inertAtAsk.push(conn.frame?.inert ?? null);
        return Promise.resolve({ ok: true, canClose: true, outcome, version: "v1", stored: outcome !== "unstored", ...(outcome === "held" ? { reason: "cards" } : {}), ...(sent !== undefined ? { sent } : {}) });
      },
      dispose() { conn.disposed += 1; },
    };
    return conn;
  }
  const said = (conn) => conn.calls.map((call) => (call.name === "split-role" ? `${call.fields.role}${call.fields.role === "write" ? `:${call.fields.version ?? "-"}${call.fields.written ? ":written" : ""}` : ""}` : `${call.name}${call.fields.hold ? ":hold" : ""}`));
  watchSplitRoles();
  // X's document view in slot a, its source in slot b, the focus on `focus`: one tab in both panes (as SV6's)
  async function beside(doc0 = viewPage(), src = viewPage(), focus = "a") {
    splitStore.set(SINGLE);
    for (const tab of [...docTabs.store.get().tabs]) docTabs.close(tab.id);
    for (const pane of ["a", "b"]) { detachSession(undefined, { pane }); frameOf(pane).inert = false; frameOf(pane).removeAttribute("src"); frameOf(pane).removeAttribute("data-split-role"); }
    await tick();
    focusSession(focus);
    docTabs.open(doc(X));
    const targets = { a: doc(X), b: source(doc(X)) };
    const other = focus === "a" ? "b" : "a";
    navStore.set({ current: targets[focus], revealNonce: 0 });
    doc0.frame = frameOf("a");
    src.frame = frameOf("b");
    attachSession(X, doc0, { pane: "a" });
    attachSession(X, src, { pane: "b" });
    splitStore.set({ focus, other: { pane: other, tab: idOf(X), target: targets[other] }, left: "a", ratio: 0.5, folded: false });
    globalThis.__toasts = [];
    await tick();
    await tick();
    return { doc0, src };
  }
  {
    // side by side, the focus on the document view: the source hands in and follows, the document view told to write
    const { doc0, src } = await beside();
    assert.deepEqual(said(src), ["prepare-close:hold", "prepare-close:hold", "follow"], "the source saved, rechecked, then told to follow");
    assert.deepEqual(src.inertAtAsk, [false, true], "the frame accepts input while saving, then locks for the last check");
    assert.deepEqual(said(doc0), ["write:v1:written"], "the document view told to write, with the receipt's version and that the source wrote as it handed in (the news of it maybe still on its way)");
    assert.equal(frameOf("b").getAttribute("data-split-role"), "follow", "the source's frame marked: a page loading there follows");
    assert.equal(frameOf("a").hasAttribute("data-split-role"), false);
    assert.equal(frameOf("b").inert, false, "the frame usable again");
    assert.equal(docSessionsStore.get().handing, null, "the handover over");
    assert.equal(globalThis.__toasts.length, 0, "nothing said");
    assert.equal(splitRoleFor("b", `${X}?view=source`), "follow", "a page made for the source's pane follows");
    assert.equal(splitRoleFor("a", X), null, "one made for the focus pane writes");
    assert.equal(splitRoleFor("b", Y), null, "one of another file writes");
    // the focus moved to the source, and back, and again: each move once, the pane left handing in first
    for (const [pane, from, to] of [["b", doc0, src], ["a", src, doc0], ["b", doc0, src]]) {
      from.calls.length = 0;
      to.calls.length = 0;
      assert.equal(focusPane(pane), true);
      await tick();
      await tick();
      assert.deepEqual(said(from), ["prepare-close:hold", "prepare-close:hold", "follow"], `the focus on ${pane}: the other pane handed in and follows`);
      assert.deepEqual(said(to), ["write:v1:written"], `the focus on ${pane}: it writes`);
    }
    // the page that follows asks (its reader pressed there) while the focus is already there: nothing asked again
    doc0.calls.length = 0;
    src.calls.length = 0;
    editHere("b");
    await tick();
    assert.deepEqual([said(doc0), said(src)], [[], []], "already its: nothing asked");
  }
  // A write completed while still accepting input. The second receipt decides whether to pass and which version to show.
  for (const last of ["nothing", "held"]) {
    const src = viewPage(last);
    const answer = src.command;
    src.command = async (name, fields) => {
      const reply = await answer(name, fields);
      if (name !== "prepare-close") return reply;
      return src.inertAtAsk.length === 1 ? { ok: true, outcome: "written", version: "v1" } : { ...reply, version: "v2" };
    };
    const { doc0 } = await beside(viewPage(), src);
    assert.deepEqual(src.inertAtAsk, [false, true]);
    assert.equal(frameOf("b").inert, false);
    assert.equal(docSessionsStore.get().handing, null);
    if (last === "nothing") {
      assert.deepEqual(said(doc0), ["write:v2:written"], "wait for the earlier write but show the last confirmed version");
    } else {
      assert.deepEqual(said(src), ["prepare-close:hold", "prepare-close:hold"], "a late conflict keeps the source in charge");
      assert.deepEqual(said(doc0), ["follow"]);
      assert.match(globalThis.__toasts[0].message, /卡片/);
    }
  }
  {
    // the source wrote just before the press (its receipt nothing, its last batch sent 200 ms ago: the news of it maybe not yet at the
    // document view): written, since that batch went; one sent long ago: not written, since the swap's start (always told)
    const sentAt = Date.now() - 200;
    const { doc0 } = await beside(viewPage(), viewPage("nothing", { sent: sentAt }), "b");
    doc0.calls.length = 0;
    const startedAt = Date.now();
    assert.equal(focusPane("a"), true);
    await tick();
    await tick();
    const write = doc0.calls.find((call) => call.name === "split-role");
    assert.deepEqual([write?.fields.role, write?.fields.written, write?.fields.since], ["write", true, sentAt], "written, since the source's last batch went");
    const { doc0: again } = await beside(viewPage(), viewPage("nothing", { sent: Date.now() - 60000 }), "b");
    again.calls.length = 0;
    assert.equal(focusPane("a"), true);
    await tick();
    await tick();
    const late = again.calls.find((call) => call.name === "split-role");
    assert.equal(late?.fields.written, false, "a batch sent a minute ago: not written");
    assert.ok(late?.fields.since >= startedAt, "since told all the same (the swap's start)");
    // the source's first answer stored (a batch on its way), its second nothing: written (guard.ts handOver's wrote)
    let asks = 0;
    const storedFirst = viewPage("nothing");
    const plain = storedFirst.command;
    storedFirst.command = (name, fields) => {
      if (name === "prepare-close" && asks++ === 0) { storedFirst.calls.push({ name, fields }); return Promise.resolve({ ok: true, outcome: "stored", version: "v1", stored: true }); }
      return plain(name, fields);
    };
    const { doc0: third } = await beside(viewPage(), storedFirst, "b");
    third.calls.length = 0;
    assert.equal(focusPane("a"), true);
    for (let at = 0; at < 6; at++) await tick();
    const after = third.calls.find((call) => call.name === "split-role");
    assert.equal(after?.fields.written, true, "stored first, nothing then: written");
  }
  {
    // the pane left usable as soon as it answered it follows, the pane pressed still taking the right (its write not answered yet)
    let release = () => {};
    const waiting = viewPage("written", { writeWait: () => new Promise((resolve) => { release = resolve; }) });
    const { src } = await beside(waiting, viewPage(), "b");
    src.calls.length = 0;
    assert.equal(focusPane("a"), true);
    await tick();
    await tick();
    assert.deepEqual(said(src), ["prepare-close:hold", "prepare-close:hold", "follow"]);
    assert.equal(frameOf("b").inert, false, "the source usable again before the document view answered");
    assert.equal(docSessionsStore.get().handing !== null, true, "the handover still going on");
    release();
    await tick();
    await tick();
    assert.equal(docSessionsStore.get().handing, null);
  }
  for (const [outcome, words] of [["stored", /只留在这台电脑上/], ["held", /卡片/], ["unstored", /没写进文件/]]) {
    // the document view's words not in the file (offline: a stored receipt not asked again): nothing swapped, said under the source's
    // pane, which follows on
    const { doc0: refusing, src } = await beside(viewPage(outcome, { offline: true }));
    refusing.calls.length = 0;
    src.calls.length = 0;
    assert.equal(focusPane("b"), true);
    await tick();
    await tick();
    assert.deepEqual(said(refusing), ["prepare-close:hold"], `${outcome}: the document view asked, never told to follow`);
    assert.deepEqual(said(src), ["follow"], `${outcome}: the source told to follow on (its page says what was typed)`);
    assert.equal(frameOf("a").inert, false, `${outcome}: the document view usable again`);
    assert.equal(globalThis.__toasts.length, 1);
    assert.match(globalThis.__toasts[0].message, words);
    assert.equal(globalThis.__toasts[0].pane, "b", "said under the pane pressed in");
    // anything else written meanwhile (a pane's state, the sessions): left so, nothing asked again
    refusing.calls.length = 0;
    src.calls.length = 0;
    docSessionsStore.set({ ...docSessionsStore.get() });
    await tick();
    await tick();
    assert.deepEqual([said(refusing), said(src)], [[], []], `${outcome}: nothing asked again by itself`);
    // the source's page asks again (a press there): tried again
    editHere("b");
    await tick();
    await tick();
    assert.deepEqual(said(refusing), ["prepare-close:hold"], `${outcome}: asked again at the page's word`);
    // the focus back on the document view and then on the source again: tried again
    refusing.calls.length = 0;
    assert.equal(focusPane("a"), true);
    await tick();
    assert.equal(focusPane("b"), true);
    await tick();
    await tick();
    assert.deepEqual(said(refusing), ["prepare-close:hold"], `${outcome}: the focus back and forth, asked again`);
  }
  {
    // a document view that edits nothing (read only itself): nothing to hand over, swapped whatever its receipt
    const { doc0, src } = await beside(viewPage("held", { editing: false }));
    src.calls.length = 0;
    doc0.calls.length = 0;
    assert.equal(focusPane("b"), true);
    await tick();
    await tick();
    assert.deepEqual(said(doc0), ["prepare-close:hold", "follow"]);
    assert.deepEqual(said(src), ["write:v1"]);
  }
  {
    const { src } = await beside(viewPage(), viewPage(), "b");
    src.calls.length = 0;
    assert.equal(await closeSide("b"), true, "close paired source after handover");
    assert.equal(splitStore.get().other, null);
    assert.deepEqual(navStore.get().current, doc(X));
    assert.deepEqual(said(src), ["prepare-close:hold", "prepare-close:hold", "follow", "prepare-close"], "the file was handed over before closing");
  }
  for (const outcome of ["held", "stored", "unstored"]) {
    await beside(viewPage(), viewPage(outcome, { offline: true }), "b");
    assert.equal(await closeSide("b"), false, `${outcome}: source kept until the edit is in the file`);
    assert.equal(splitStore.get().other?.pane, "a");
    assert.deepEqual(navStore.get().current, source(doc(X)), "source still active");
    assert.equal(frameOf("b").inert, false, "source still usable");
  }
  {
    // a source that does not take part (a Gallery document's, read only: no split-role): nobody told anything, as the focus moves
    const { doc0, src } = await beside(viewPage(), viewPage("nothing", { editing: false, commands: ["prepare-close"] }));
    assert.equal(focusPane("b"), true);
    await tick();
    await tick();
    assert.deepEqual([said(doc0), said(src)], [[], []], "nobody asked or told");
    assert.equal(splitRoleFor("a", X), null, "nor does a page loading beside it follow");
  }
  {
    // The other pane closes: the surviving follower gets the right to write, no version.
    const { doc0, src } = await beside();
    assert.equal(frameOf("b").getAttribute("data-split-role"), "follow");
    src.calls.length = 0;
    doc0.calls.length = 0;
    assert.equal(await closeSide("a"), true);
    await tick();
    await tick();
    assert.deepEqual(said(src), ["write:-"], "the surviving source told to write, no version");
    assert.deepEqual(said(doc0), ["prepare-close"], "the closed document gets no new role");
    assert.equal(frameOf("b").hasAttribute("data-split-role"), false);
  }
  splitStore.set(SINGLE);
  for (const pane of ["a", "b"]) { detachSession(undefined, { pane }); frameOf(pane).inert = false; frameOf(pane).removeAttribute("src"); frameOf(pane).removeAttribute("data-split-role"); }
}

// The globals as the next unit finds them (run.mjs imports them one after another).
for (const [name, was] of before) { if (was) Object.defineProperty(globalThis, name, was); else delete globalThis[name]; }
for (const name of ["__shown", "__opened", "__toasts"]) delete globalThis[name];
dom.window.close();
console.log("split-nav: ok");
