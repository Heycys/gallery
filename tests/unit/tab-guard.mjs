import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Closing a tab with no words lost (src/workbench/app/state/tabGuard.ts closeGuarded, TB5; docs/workbench.md "Closing a tab"),
// bundled with esbuild as the workbench bundles it (tabs.ts, session/guard.ts, sessionStore.ts), the toast, the dialog and React
// standing in, a page's session a stand-in connection, the desktop app's confirmClose a stand-in on win.galleryDesktop:
// - its cases read as the desktop app's window close reads them (desktop/main/close.cjs closeCase), answer for answer;
// - a tab not active closed at once, its page never asked, what it was left with said (stored, held: 重新打开);
// - the active one: its page asked once, quietly; all in the file or kept on this computer, closed (the neighbour shown first),
//   nothing asked; some in neither, or not known, the person asked (lost, silent): 取消 keeps the tab, 仍然关闭 closes it; the
//   desktop app's dialog where there is one, the workbench's own (the same words) where it is missing or fails;
// - the reader gone to another tab while it was asked: closed as one not active; the tab given another document meanwhile (a
//   replace: the sidebar, a link, the way back), even its own again, or while the reader is asked: the close dropped, that document
//   kept, the tab drawn as before at once and closable afresh (the first close not undoing the second's mark); a second close while
//   it closes: none; the last tab never;
// - split in two panes (state/split.ts; SV4): the tab shown in the other pane asks that pane's page as the active one asks its own
//   (lost, silent: the reader asked; 取消 keeps it and the split), then its side closed (closeSide, navigation.ts's: the split gone,
//   the other pane alone) before it is; the focused pane's tab likewise, no neighbour switched to, when it is the only one of its
//   pane (item 88: each pane its own tabs), else its neighbour in that pane shown, the split kept; one tab in both panes: both pages
//   asked, the worse answer taken, the other side closed, then as one pane; a tab in neither pane: closed at once.

const require = createRequire(import.meta.url);
const { closeAnswer, closeCase } = require("../../desktop/main/close.cjs");

// The bundle's `window` (the shell's galleryDesktop is read off it) is a stand-in of its own: no global window for the units after.
const win = (globalThis.__tabGuardWindow = {});
const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /components\/Toast$/ }, () => ({ path: "toast", namespace: "stub" }));
    on.onResolve({ filter: /components\/Dialog$/ }, () => ({ path: "dialog", namespace: "stub" }));
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
      loader: "js",
      contents: args.path === "toast" ? "export const toast = (message, options = {}) => { (globalThis.__toasts ??= []).push({ message, ...options }); return 1; };"
        : args.path === "dialog" ? "export const choose = (options) => { (globalThis.__chosen ??= []).push(options); return Promise.resolve(globalThis.__choice ?? 'cancel'); };"
        : "export const useSyncExternalStore = () => undefined;",
    }));
  },
};
const bundled = await build({
  stdin: {
    contents: [
      'export * from "./src/workbench/app/state/tabGuard.ts";',
      'export { docTabs } from "./src/workbench/app/state/tabs.ts";',
      'export { attachSession, detachSession } from "./src/workbench/app/session/sessionStore.ts";',
      'export { focusSession } from "./src/workbench/app/session/panes.ts";',
      'export { SINGLE, splitStore } from "./src/workbench/app/state/split.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "tab-guard-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs], define: { window: "globalThis.__tabGuardWindow" },
});
const guard = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const { docTabs, closeGuarded, closeCaseOf, closingStore, confirmClose, attachSession, detachSession, focusSession, splitStore, SINGLE } = guard;

// ---------- its cases: as the desktop app's window close reads the same answers ----------

for (const verdict of [
  { saved: true, kept: true, reason: "" },
  { saved: true, kept: true, reason: "held" },
  { saved: false, kept: true, reason: "offline" },
  { saved: false, kept: true, reason: "pending" },
  { saved: false, kept: false, reason: "offline" },
  { saved: false, kept: false, reason: "unkept" },
  { saved: false, kept: false, reason: "unsaved" },
  { saved: false, kept: false, reason: "cards" },
  { saved: false, kept: false, reason: "conflicts" },
  { saved: false, kept: false, reason: "unsure" },
  { saved: false, kept: true, reason: "timeout" },
  { saved: false, kept: false, reason: "timeout" },
]) assert.equal(closeCaseOf(verdict), closeCase({ asked: true, answer: closeAnswer(verdict) }), `the case of ${JSON.stringify(verdict)} as a window's close reads it`);

// ---------- stand-ins ----------

const FOLDER = `fp-${"f".repeat(26)}`;
const entry = (letter) => `~${FOLDER}/${letter.repeat(26)}`;
const A = entry("a");
const B = entry("b");
const C = entry("c");
const D = entry("d");
const doc = (slug) => ({ kind: "document", slug });

// A page's session as connection.ts gives it: `replies` answer prepare-close one by one (none left: it never answers, a timeout at
// the command's time); set(change) says a new snapshot.
function standIn({ connected = true, flags = {}, replies = [] } = {}) {
  const asked = [];
  let listener = null;
  let snapshot = { connected, commands: ["prepare-close"], flags: { pending: false, saving: false, offline: false, conflicts: 0, ...flags } };
  return {
    asked,
    set(change) {
      snapshot = { ...snapshot, ...change, flags: { ...snapshot.flags, ...change.flags } };
      listener?.(snapshot);
    },
    subscribe(fn) { listener = fn; fn(snapshot); return () => { listener = null; }; },
    command(name, fields, within) {
      asked.push({ name, fields });
      const reply = replies.shift();
      return reply ? Promise.resolve(reply) : new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: "timeout" }), within));
    },
    dispose() {},
  };
}
const receipt = (outcome, extra = {}) => ({ ok: true, canClose: true, outcome, version: "v1", stored: outcome !== "unstored", ...extra });

// The window's tabs made afresh: `slugs` opened in order, the active one `active`; the page shown that one's, `conn` its session.
function tabsOf(slugs, active, conn) {
  docTabs.restore({ v: 1, active: slugs.indexOf(active), tabs: slugs.map((slug) => ({ kind: "document", slug, title: `${slug.slice(-3)}.md` })) });
  detachSession();
  if (conn) attachSession(active, conn);
}
// navigation.ts's switchTab as the guard is given it: the tab made active, its page shown (`next`: its session), the page left
// asked as goTo asks it (leaveReport: here a reply noted on the tab left, as goTo's noteLeft notes it).
function switcher({ next = null, leftWith = null } = {}) {
  const calls = [];
  const switchTo = async (id) => {
    calls.push(id);
    const from = docTabs.active();
    const tab = docTabs.store.get().tabs.find((item) => item.id === id);
    if (!tab) return false;
    docTabs.open(tab.target, "activate");
    if (from && leftWith) docTabs.noteLeft(from.target.slug, leftWith);
    detachSession();
    if (next) attachSession(tab.target.slug, next);
    return true;
  };
  return { calls, switchTo };
}
const reopened = [];
const reopen = (tab) => reopened.push(tab.target.slug);
const shell = (answer, { throws = false } = {}) => {
  const asked = [];
  win.galleryDesktop = { confirmClose: async (which) => { asked.push(which); if (throws) throw new Error("no bridge"); return answer; } };
  return asked;
};
const slugs = () => docTabs.store.get().tabs.map((tab) => tab.target.slug);
const activeSlug = () => docTabs.active()?.target.slug ?? null;
const idOf = (slug) => docTabs.store.get().tabs.find((tab) => tab.target.slug === slug).id;
const fresh = () => {
  globalThis.__toasts = [];
  globalThis.__chosen = [];
  globalThis.__choice = "cancel";
  reopened.length = 0;
  delete win.galleryDesktop;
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
  }
}
const WITHIN = 300;

// Split: the focused pane (slot a) shows `focus`'s page (`here`), the other (slot b) `other`'s (`there`); of one file in two faces
// when they are the same tab (`face`: the other pane's). closeSide as navigation.ts gives it (state/splitNav.ts): that side's page
// left (its answer noted on its tab), the focus moved to the other pane first when it is the focused one, then one pane alone.
// aside: the other pane's own tabs (item 88: each pane its own tabs, split.ts groupOf), the other one's always among them; none: only it
function splitOf(focus, other, here, there, { face = null, aside = null } = {}) {
  attachSession(focus, here);
  attachSession(other, there, { pane: "b" });
  splitStore.set({ focus: "a", other: { pane: "b", tab: idOf(other), target: { kind: "document", slug: other, ...(face ? { face } : {}) }, ...(aside ? { tabs: aside.map(idOf) } : {}) }, left: "a", ratio: 0.5, folded: false });
}
function sides({ leftWith = null } = {}) {
  const calls = [];
  const closeSide = async (pane) => {
    calls.push(pane);
    const split = splitStore.get();
    if (!split.other) return false;
    const leaving = pane === split.focus ? docTabs.active().target.slug : split.other.target.slug;
    if (pane === split.focus) {
      const was = docTabs.active();
      splitStore.set({ ...split, focus: split.other.pane, other: { pane: split.focus, tab: was.id, target: { ...was.target } } });
      docTabs.open(docTabs.store.get().tabs.find((tab) => tab.id === split.other.tab).target, "activate");
      focusSession(split.other.pane);
    }
    if (leftWith) docTabs.noteLeft(leaving, leftWith);
    splitStore.set({ ...SINGLE, focus: splitStore.get().focus, left: splitStore.get().focus });
    detachSession(undefined, { pane });
    return true;
  };
  return { calls, closeSide };
}

// ---------- a tab not active ----------

await check("a tab not active: closed at once, its page never asked, nothing said of a tab left with all of it written", async () => {
  const conn = standIn({ replies: [receipt("written")] });
  tabsOf([A, B, C], B, conn);
  const nav = switcher();
  assert.equal(await closeGuarded(idOf(A), { ...nav, reopen, within: WITHIN }), true);
  assert.deepEqual(slugs(), [B, C]);
  assert.equal(activeSlug(), B, "the active one stays");
  assert.equal(conn.asked.length, 0, "the page shown not asked");
  assert.equal(nav.calls.length, 0, "nothing switched");
  assert.equal(globalThis.__toasts.length, 0);
});
await check("a tab not active left with words only on this computer: said, with 重新打开", async () => {
  tabsOf([A, B], B, standIn());
  docTabs.noteLeft(A, "stored");
  assert.equal(await closeGuarded(idOf(A), { ...switcher(), reopen, within: WITHIN }), true);
  assert.equal(globalThis.__toasts.length, 1);
  const [told] = globalThis.__toasts;
  assert.match(told.message, /「aaa\.md」还有修改没写进文件，留在这台电脑上/);
  assert.equal(told.action, "重新打开");
  told.onAction();
  assert.deepEqual(reopened, [A], "重新打开: it, again");
});
await check("a tab not active left with cards: said; with words kept nowhere (said as it was left): nothing more", async () => {
  tabsOf([A, B, C], B, standIn());
  docTabs.noteLeft(A, "held");
  docTabs.noteLeft(C, "unstored");
  assert.equal(await closeGuarded(idOf(A), { ...switcher(), reopen, within: WITHIN }), true);
  assert.equal(await closeGuarded(idOf(C), { ...switcher(), reopen, within: WITHIN }), true);
  assert.equal(globalThis.__toasts.length, 1);
  assert.match(globalThis.__toasts[0].message, /「aaa\.md」有冲突待处理/);
});

// ---------- the active tab ----------

await check("active, all of it written: asked once (quietly), the neighbour on its right shown, closed, nothing asked or said", async () => {
  const conn = standIn({ replies: [receipt("written")] });
  tabsOf([A, B, C], B, conn);
  const nav = switcher();
  const closing = closeGuarded(idOf(B), { ...nav, reopen, within: WITHIN });
  assert.ok(closingStore.get().has(idOf(B)), "marked closing while asked");
  assert.equal(await closing, true);
  assert.deepEqual(conn.asked.map((each) => each.name), ["prepare-close"]);
  assert.deepEqual(slugs(), [A, C]);
  assert.equal(activeSlug(), C, "the one on its right");
  assert.equal(closingStore.get().size, 0, "no longer closing");
  assert.equal(globalThis.__toasts.length, 0, "nothing said");
});
await check("active, the last on the right: its left neighbour", async () => {
  tabsOf([A, B, C], C, standIn({ replies: [receipt("nothing")] }));
  assert.equal(await closeGuarded(idOf(C), { ...switcher(), reopen, within: WITHIN }), true);
  assert.equal(activeSlug(), B);
});
await check("active, its save on its way: waited for, closed once in the file", async () => {
  const conn = standIn({ flags: { pending: true }, replies: [receipt("stored")] });
  tabsOf([A, B], B, conn);
  const asked = shell(false);
  setTimeout(() => conn.set({ flags: { pending: false } }), 120);
  const started = Date.now();
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), reopen, within: 2000 }), true);
  assert.ok(Date.now() - started >= 100, "waited for the save");
  assert.deepEqual(asked, [], "nothing asked");
  assert.deepEqual(slugs(), [A]);
});
await check("active, the server away (kept on this computer): closed, nothing asked, said with 重新打开", async () => {
  const conn = standIn({ flags: { pending: true, offline: true }, replies: [receipt("stored")] });
  tabsOf([A, B], B, conn);
  const asked = shell(false);
  assert.equal(await closeGuarded(idOf(B), { ...switcher({ leftWith: "stored" }), reopen, within: WITHIN }), true);
  assert.deepEqual(asked, []);
  assert.deepEqual(slugs(), [A]);
  assert.equal(globalThis.__toasts.length, 1);
  assert.match(globalThis.__toasts[0].message, /「bbb\.md」还有修改没写进文件/);
  assert.equal(globalThis.__toasts[0].action, "重新打开");
});
await check("active, cards whose words are kept (held): closed, nothing asked, said", async () => {
  const conn = standIn({ flags: { conflicts: 1 }, replies: [receipt("held")] });
  tabsOf([A, B], B, conn);
  const asked = shell(false);
  assert.equal(await closeGuarded(idOf(B), { ...switcher({ leftWith: "held" }), reopen, within: WITHIN }), true);
  assert.deepEqual(asked, []);
  assert.match(globalThis.__toasts[0]?.message ?? "", /「bbb\.md」有冲突待处理/);
});
await check("active, words in neither (the editor's buffer refused, the server away): asked lost; 取消 keeps it", async () => {
  const conn = standIn({ flags: { pending: true, offline: true }, replies: [receipt("unstored")] });
  tabsOf([A, B], B, conn);
  const asked = shell(false);
  const nav = switcher();
  assert.equal(await closeGuarded(idOf(B), { ...nav, reopen, within: WITHIN }), false, "取消: not closed");
  assert.deepEqual(asked, ["lost"]);
  assert.deepEqual(slugs(), [A, B]);
  assert.equal(activeSlug(), B, "still the active one");
  assert.equal(nav.calls.length, 0, "nothing switched");
  assert.equal(closingStore.get().size, 0, "no longer closing");
  assert.equal(globalThis.__toasts.length, 0, "nothing said (the page still there, its words on it)");
});
await check("active, words in neither: 仍然关闭 closes it", async () => {
  const conn = standIn({ flags: { pending: true, offline: true }, replies: [receipt("unstored")] });
  tabsOf([A, B], B, conn);
  const asked = shell(true);
  assert.equal(await closeGuarded(idOf(B), { ...switcher({ leftWith: "unstored" }), reopen, within: WITHIN }), true);
  assert.deepEqual(asked, ["lost"]);
  assert.deepEqual(slugs(), [A]);
  assert.equal(globalThis.__toasts.length, 0, "nothing more said here (the words gone as asked)");
});
await check("active, a text page's words its browser would not keep (unkept): asked lost at once", async () => {
  const conn = standIn({ replies: [{ ok: false, outcome: "unstored", version: null, stored: false, reason: "unkept", text: "字", name: "a.txt" }] });
  tabsOf([A, B], B, conn);
  const asked = shell(false);
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), reopen, within: 2000 }), false);
  assert.deepEqual(asked, ["lost"]);
  assert.equal(globalThis.__toasts.length, 0, "quiet: no 下载成文件 while the page is still there");
});
await check("active, no answer while a save waits: asked silent", async () => {
  const conn = standIn({ flags: { pending: true } });
  tabsOf([A, B], B, conn);
  const asked = shell(false);
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), reopen, within: WITHIN }), false);
  assert.deepEqual(asked, ["silent"]);
});
await check("no confirmClose (an app older than its workbench): the workbench's own dialog, the same words; 取消, then 仍然关闭", async () => {
  const conn = standIn({ flags: { pending: true, offline: true }, replies: [receipt("unstored"), receipt("unstored")] });
  tabsOf([A, B], B, conn);
  win.galleryDesktop = {};
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), reopen, within: WITHIN }), false);
  assert.equal(globalThis.__chosen.length, 1);
  const [asked] = globalThis.__chosen;
  assert.equal(asked.title, "还有修改没存进文件");
  assert.match(asked.message, /^刚改的字还没写进文件，也没有存在这台电脑上。/);
  assert.deepEqual(asked.actions.map((action) => action.label), ["取消", "仍然关闭"]);
  assert.equal(asked.cancelId, "cancel");
  globalThis.__choice = "close";
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), reopen, within: WITHIN }), true);
  assert.deepEqual(slugs(), [A]);
});
await check("confirmClose failing (the bridge gone): the workbench's own dialog", async () => {
  tabsOf([A, B], B, standIn({ flags: { pending: true, offline: true }, replies: [receipt("unstored")] }));
  const asked = shell(true, { throws: true });
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), reopen, within: WITHIN }), false);
  assert.deepEqual(asked, ["lost"]);
  assert.equal(globalThis.__chosen.length, 1, "asked by the workbench's dialog");
});
await check("silent words in the workbench's own dialog", async () => {
  assert.equal(await confirmClose("silent"), false);
  assert.match(globalThis.__chosen[0].message, /^页面没有及时回答/);
});

// ---------- while it closes ----------

await check("the reader gone to another tab while its page was asked: closed as a tab not active, nothing asked", async () => {
  const conn = standIn({ flags: { pending: true, offline: true }, replies: [new Promise(() => {})] });
  conn.command = (name) => {
    conn.asked.push({ name });
    return new Promise((resolve) => setTimeout(() => resolve(receipt("unstored")), 120));
  };
  tabsOf([A, B], B, conn);
  const asked = shell(false);
  const nav = switcher({ leftWith: "unstored" });
  const closing = closeGuarded(idOf(B), { ...nav, reopen, within: WITHIN });
  await nav.switchTo(idOf(A));
  assert.equal(await closing, true);
  assert.deepEqual(asked, [], "not asked: its page is gone");
  assert.deepEqual(slugs(), [A]);
});
// The tab given another document while its page was asked (a plain click in the sidebar, a link, the way back: goTo's replace lands
// in the active tab, the one closing): the close dropped, the document the reader opened kept in the tab, drawn as before at once.
const later = (ms, reply) => new Promise((resolve) => setTimeout(() => resolve(reply), ms));
await check("the tab given another document while its page was asked: the close dropped, that document stays, drawn as before at once", async () => {
  const conn = standIn({ flags: { pending: true, offline: true } });
  conn.command = (name) => { conn.asked.push({ name }); return later(150, receipt("unstored")); };
  tabsOf([A, B], B, conn);
  const asked = shell(true);
  const nav = switcher();
  const id = idOf(B);
  const closing = closeGuarded(id, { ...nav, reopen, within: WITHIN });
  assert.ok(closingStore.get().has(id), "drawn closing while asked");
  docTabs.open(doc(C), "replace");
  assert.deepEqual(slugs(), [A, C], "C in the tab closing, as a replace puts it");
  assert.equal(closingStore.get().has(id), false, "drawn as before the moment it shows another document");
  assert.equal(await closing, false, "the close dropped");
  assert.deepEqual(slugs(), [A, C], "the document the reader opened still open");
  assert.equal(activeSlug(), C, "…and shown");
  assert.deepEqual(asked, [], "nothing asked of the page before");
  assert.equal(nav.calls.length, 0, "nothing switched");
  assert.equal(globalThis.__toasts.length, 0, "nothing said");
});
await check("given another document and then its own again while asked: still dropped (the answer was the page before's)", async () => {
  const conn = standIn();
  conn.command = (name) => { conn.asked.push({ name }); return later(150, receipt("written")); };
  tabsOf([A, B], B, conn);
  const id = idOf(B);
  const closing = closeGuarded(id, { ...switcher(), reopen, within: WITHIN });
  docTabs.open(doc(C), "replace");
  docTabs.open(doc(B), "replace");
  assert.deepEqual(slugs(), [A, B]);
  assert.equal(await closing, false, "dropped");
  assert.deepEqual(slugs(), [A, B], "its tab still there");
});
await check("given another document while the reader is asked: dropped whatever the answer", async () => {
  const conn = standIn({ flags: { pending: true, offline: true }, replies: [receipt("unstored")] });
  tabsOf([A, B], B, conn);
  win.galleryDesktop = { confirmClose: async () => { docTabs.open(doc(C), "replace"); return true; } };
  const nav = switcher();
  assert.equal(await closeGuarded(idOf(B), { ...nav, reopen, within: WITHIN }), false, "仍然关闭 said of the page before: dropped");
  assert.deepEqual(slugs(), [A, C]);
  assert.equal(nav.calls.length, 0);
});
await check("a close of the document given to the tab, started while the first still waits: its own, not undone by the first", async () => {
  const first = standIn();
  first.command = (name) => { first.asked.push({ name }); return later(150, receipt("written")); };
  tabsOf([A, B], B, first);
  const id = idOf(B);
  const dropped = closeGuarded(id, { ...switcher(), reopen, within: 2000 });
  docTabs.open(doc(C), "replace");
  detachSession();
  const second = standIn();
  second.command = (name) => { second.asked.push({ name }); return later(400, receipt("written")); };
  attachSession(C, second);
  const closing = closeGuarded(id, { ...switcher(), reopen, within: 2000 });
  assert.ok(closingStore.get().has(id), "the second close: drawn closing");
  assert.equal(await dropped, false, "the first dropped");
  assert.ok(closingStore.get().has(id), "…still drawn closing for the second");
  assert.equal(await closeGuarded(id, { ...switcher(), reopen, within: 2000 }), false, "a third while the second waits: none");
  assert.equal(await closing, true, "the second closes it");
  assert.deepEqual(slugs(), [A]);
  assert.equal(second.asked.length, 1, "C's page asked once");
  assert.equal(closingStore.get().size, 0);
});
await check("the reader back on it while its neighbour was being shown: not closed (the tab and its page the ones shown)", async () => {
  tabsOf([A, B], B, standIn({ replies: [receipt("written")] }));
  const id = idOf(B);
  const nav = switcher();
  const switchTo = async (to) => {
    await nav.switchTo(to);
    docTabs.open(doc(B), "activate");
    return true;
  };
  assert.equal(await closeGuarded(id, { switchTo, reopen, within: WITHIN }), false);
  assert.deepEqual(slugs(), [A, B], "its tab still there");
  assert.equal(activeSlug(), B, "…and the active one");
  assert.equal(closingStore.get().size, 0);
});
await check("a second close while it closes: none; the last tab, a tab not there: never", async () => {
  const conn = standIn({ flags: { pending: true }, replies: [receipt("stored")] });
  tabsOf([A, B], B, conn);
  setTimeout(() => conn.set({ flags: { pending: false } }), 100);
  const first = closeGuarded(idOf(B), { ...switcher(), reopen, within: 2000 });
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), reopen, within: 2000 }), false, "a second close of it: none");
  assert.equal(await first, true);
  assert.equal(conn.asked.length, 1, "asked once");
  assert.equal(await closeGuarded(idOf(A), { ...switcher(), reopen, within: WITHIN }), false, "the last tab: never");
  assert.equal(await closeGuarded("t999", { ...switcher(), reopen, within: WITHIN }), false, "no such tab");
});

// ---------- split in two panes ----------

await check("split: the tab in the other pane asks that pane's page, its side closed, then it, the focused pane's tab untouched", async () => {
  const here = standIn({ replies: [receipt("written")] });
  const there = standIn({ replies: [receipt("written")] });
  tabsOf([A, B, C], A, null);
  splitOf(A, B, here, there);
  const nav = switcher();
  const side = sides();
  const closing = closeGuarded(idOf(B), { ...nav, ...side, reopen, within: WITHIN });
  assert.ok(closingStore.get().has(idOf(B)), "drawn closing while asked");
  assert.equal(await closing, true);
  assert.equal(there.asked.length, 1, "the other pane's page asked");
  assert.equal(here.asked.length, 0, "the focused pane's not");
  assert.deepEqual(side.calls, ["b"], "its side closed");
  assert.equal(nav.calls.length, 0, "nothing switched");
  assert.deepEqual(slugs(), [A, C]);
  assert.equal(activeSlug(), A);
  assert.equal(splitStore.get().other, null, "one pane");
  assert.equal(globalThis.__toasts.length, 0);
});
await check("split: the other pane's tab with words in neither: asked lost; 取消 keeps it and the split, 仍然关闭 closes both", async () => {
  const there = standIn({ flags: { pending: true, offline: true }, replies: [receipt("unstored"), receipt("unstored")] });
  tabsOf([A, B], A, null);
  splitOf(A, B, standIn(), there);
  let asked = shell(false);
  const side = sides({ leftWith: "unstored" });
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), ...side, reopen, within: WITHIN }), false, "取消");
  assert.deepEqual(asked, ["lost"]);
  assert.deepEqual(slugs(), [A, B]);
  assert.equal(side.calls.length, 0, "no side closed");
  assert.notEqual(splitStore.get().other, null, "still split");
  asked = shell(true);
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), ...side, reopen, within: WITHIN }), true, "仍然关闭");
  assert.deepEqual(asked, ["lost"]);
  assert.deepEqual(slugs(), [A]);
  assert.deepEqual(side.calls, ["b"]);
});
await check("split: the focused pane's tab, the only one of its pane: its side closed, the other pane's tab the one left, no neighbour switched to", async () => {
  const here = standIn({ replies: [receipt("written")] });
  const there = standIn();
  tabsOf([A, B, C], A, null);
  splitOf(A, C, here, there, { aside: [B, C] });
  const nav = switcher();
  const side = sides();
  assert.equal(await closeGuarded(idOf(A), { ...nav, ...side, reopen, within: WITHIN }), true);
  assert.equal(here.asked.length, 1, "its own page asked");
  assert.equal(there.asked.length, 0);
  assert.deepEqual(side.calls, ["a"]);
  assert.equal(nav.calls.length, 0, "not the neighbour (B): the other pane's");
  assert.deepEqual(slugs(), [B, C]);
  assert.equal(activeSlug(), C, "the other pane's tab");
  assert.equal(splitStore.get().other, null);
});
await check("split: the focused pane's tab with another of its pane's own: the split kept, its neighbour in that pane shown (item 88)", async () => {
  const here = standIn({ replies: [receipt("written")] });
  const there = standIn();
  tabsOf([A, C, B, D], A, null);
  splitOf(A, C, here, there, { aside: [C, D] });
  const nav = switcher();
  const side = sides();
  assert.equal(await closeGuarded(idOf(A), { ...nav, ...side, reopen, within: WITHIN }), true);
  assert.equal(here.asked.length, 1, "its own page asked");
  assert.equal(there.asked.length, 0);
  assert.equal(side.calls.length, 0, "no side closed");
  assert.deepEqual(nav.calls, [idOf(B)], "B, the neighbour in its pane (not C next to it, the other pane's)");
  assert.deepEqual(slugs(), [C, B, D]);
  assert.equal(activeSlug(), B);
  assert.notEqual(splitStore.get().other, null, "still split");
});
await check("split: the other pane's words kept on this computer: closed, said with 重新打开", async () => {
  const there = standIn({ flags: { pending: true, offline: true }, replies: [receipt("stored")] });
  tabsOf([A, B], A, null);
  splitOf(A, B, standIn(), there);
  const asked = shell(false);
  assert.equal(await closeGuarded(idOf(B), { ...switcher(), ...sides({ leftWith: "stored" }), reopen, within: WITHIN }), true);
  assert.deepEqual(asked, []);
  assert.match(globalThis.__toasts[0]?.message ?? "", /「bbb\.md」还有修改没写进文件/);
  assert.equal(globalThis.__toasts[0]?.action, "重新打开");
});
await check("split: one tab in both panes (its two views): both pages asked, the worse one's case; its side closed, then its neighbour shown", async () => {
  const here = standIn({ replies: [receipt("written")] });
  const there = standIn({ flags: { pending: true, offline: true }, replies: [receipt("unstored")] });
  tabsOf([A, B], A, null);
  splitOf(A, A, here, there, { face: "source" });
  const asked = shell(true);
  const nav = switcher();
  const side = sides();
  assert.equal(await closeGuarded(idOf(A), { ...nav, ...side, reopen, within: WITHIN }), true);
  assert.equal(here.asked.length, 1);
  assert.equal(there.asked.length, 1);
  assert.deepEqual(asked, ["lost"], "the other view's words: lost, though this one's are written");
  assert.deepEqual(side.calls, ["b"], "the other side closed first");
  assert.equal(nav.calls.length, 1, "then as one pane: its neighbour shown");
  assert.equal(activeSlug(), B);
  assert.deepEqual(slugs(), [B]);
});
await check("split: a tab in neither pane: closed at once, no page asked, the split kept", async () => {
  const here = standIn();
  const there = standIn();
  tabsOf([A, B, C], A, null);
  splitOf(A, B, here, there);
  const side = sides();
  assert.equal(await closeGuarded(idOf(C), { ...switcher(), ...side, reopen, within: WITHIN }), true);
  assert.equal(here.asked.length + there.asked.length, 0);
  assert.equal(side.calls.length, 0);
  assert.notEqual(splitStore.get().other, null, "still split");
  assert.deepEqual(slugs(), [A, B]);
});
await check("split: its tab given another document while its page was asked: dropped, the split kept", async () => {
  const there = standIn();
  there.command = (name) => { there.asked.push({ name }); return later(150, receipt("written")); };
  tabsOf([A, B], A, null);
  splitOf(A, B, standIn(), there);
  const side = sides();
  const id = idOf(B);
  const closing = closeGuarded(id, { ...switcher(), ...side, reopen, within: WITHIN });
  docTabs.open(doc(B), "activate");
  docTabs.open(doc(C), "replace");
  docTabs.open(doc(A), "activate");
  assert.equal(await closing, false);
  assert.equal(side.calls.length, 0);
  assert.equal(closingStore.get().size, 0);
});

assert.deepEqual(failed, [], `tab-guard:\n${failed.join("\n")}`);
console.log("tab-guard: ok");
