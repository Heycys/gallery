import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { savedState } from "../../src/editor/page/autosave.mjs";
import { draftsNow, draftsOf, keptPrefix, lostPlace, openEditorTabs, pendingPrefix, statePlace } from "../../src/editor/page/drafts.mjs";
import * as left from "../../src/editor/page/folder-left.mjs";
import { KEPT_PREFIX } from "../../src/editor/page/text-view/kept.mjs";
import { OUTCOMES, closeVerdictAfter, closeVerdictNow, grantOf, outcomeOf, receiptFor, receiptOf } from "../../src/shared/save-receipt.mjs";
import { hashOf } from "../../src/editor/source.mjs";
import { advance, open as openOn, page, play, server, stop, storage } from "./page-harness.mjs";

// The answer a page gives prepare-close (src/shared/save-receipt.mjs; docs/workbench.md "Workbench → document"): its outcome of five and the
// version it stands by, how each page makes it from what it knows, and how the workbench reads it (receiptOf), closes a desktop
// window by it (closeVerdictNow, closeVerdictAfter: every verdict the same as the close's before the receipt, for the pages'
// answers before it and after) and hands a file over (grantOf). The editor's own part runs over autosave.mjs and commit.mjs in
// jsdom (page-harness.mjs): its five outcomes, its version the server's. Then the workbench's handOver (guard.ts, bundled with
// esbuild over a stand-in connection): it finds the page by the file's id though the session goes by the sidebar's entry, and
// a page shown and not connected is waited for, never taken for none. Last, the drafts of both kinds of page (drafts.mjs,
// folder-left.mjs naming its keys as before). The browser scenarios are saveReceiptEditor and saveReceiptPages.

// ---------- outcomeOf: the five ----------
assert.deepEqual([...OUTCOMES], ["written", "stored", "held", "unstored", "nothing"]);
const table = [
  [{}, "nothing"],
  [{ waited: true }, "written"],
  [{ waited: true, left: true }, "stored"],
  [{ left: true, cards: true }, "held"],
  [{ left: true, stored: false }, "unstored"],
  [{ left: true, cards: true, stored: false }, "unstored"], // what loses words said first
  [{ waited: true, cards: true }, "written"], // nothing left: what it had on cards is gone from them
];
for (const [state, outcome] of table) assert.equal(outcomeOf(state), outcome, JSON.stringify(state));

// receiptFor: what the page answered before, with outcome, version and stored.
assert.deepEqual(receiptFor({}, null), { ok: true, outcome: "nothing", version: null, stored: true });
assert.deepEqual(receiptFor({ waited: true }, "v1", { canClose: true }), { ok: true, canClose: true, outcome: "written", version: "v1", stored: true });
assert.deepEqual(receiptFor({ left: true, stored: false }, "v1", { ok: false, reason: "unkept", text: "字", name: "a.txt" }), { ok: false, reason: "unkept", text: "字", name: "a.txt", outcome: "unstored", version: "v1", stored: false });

// ---------- receiptOf: the workbench's reading ----------
const VERSION = { source: "h:0123456789abcdef", interpretation: "i:1", location: "1", grant: "g:1" };
assert.deepEqual(receiptOf({ ok: true, outcome: "written", version: VERSION, stored: true }), { outcome: "written", version: VERSION, stored: true, reason: "", text: null, name: null }, "a new answer as it says");
assert.deepEqual(receiptOf({ ok: false, outcome: "unstored", version: null, stored: false, reason: "unkept", text: "字", name: "a.txt" }), { outcome: "unstored", version: null, stored: false, reason: "unkept", text: "字", name: "a.txt" });
assert.equal(receiptOf({ ok: true, outcome: "held", stored: true }).version, null, "no version said: null");
// Answers with no outcome (pages older than their workbench), and none at all.
const old = [
  [{ ok: true, canClose: true, stored: true }, "stored", true], // the editor's: what is not in the file kept (it may be all in it)
  [{ ok: true, canClose: true, stored: false }, "unstored", false],
  [{ ok: true, stored: true }, "stored", true], // a text page's, a read-only page's
  [{ ok: true }, "unstored", false], // a data page's, a web page's, a custom page's: it says nothing of what it keeps
  [{ ok: false, reason: "unkept", text: "字", name: "a.txt" }, "unstored", false],
  [{ ok: false, reason: "cards", count: 1, text: "第 2 行：字", name: "a.csv.txt" }, "unstored", false],
  [{ ok: false, reason: "unsaved", text: "字", name: "page.txt" }, "unstored", false],
  [{ ok: false, reason: "unsure" }, "unstored", false],
  [{ ok: false, reason: "timeout" }, "unstored", false],
  [{ ok: false, reason: "gone" }, "unstored", false],
  [{ ok: false, reason: "slug", slug: "another" }, "unstored", false], // a command for another document's page
  [{ ok: false, reason: "error", message: "x" }, "unstored", false], // one that threw
  [{ ok: true, outcome: "saved", stored: true }, "stored", true], // an outcome that is none of the five: as an old answer
  [null, "unstored", false],
  ["text", "unstored", false],
];
for (const [reply, outcome, stored] of old) {
  const receipt = receiptOf(reply);
  assert.deepEqual([receipt.outcome, receipt.stored, receipt.version], [outcome, stored, null], JSON.stringify(reply));
}

// ---------- the close: every verdict as before ----------
// closeReport as it was before the receipt (src/workbench/app/session/guard.ts up to 2026-12-14): its verdict for the page's
// reply `said`, `webEditing`, and the session's state after its wait (`after`).
function before(said, webEditing, after) {
  const reason = String(said?.reason ?? "");
  if (reason === "unkept" || reason === "unsaved" || reason === "cards" || reason === "unsure" || (reason === "timeout" && webEditing)) return { saved: false, kept: false, reason };
  const stored = said?.stored === true;
  if (!after.pending) {
    if (!(after.conflicts > 0)) return { saved: true, kept: true, reason: "" };
    return stored ? { saved: true, kept: true, reason: "held" } : { saved: false, kept: false, reason: "conflicts" };
  }
  return { saved: false, kept: stored, reason: reason === "timeout" ? "timeout" : after.offline ? "offline" : "pending" };
}
const now = (said, webEditing, after) => {
  const receipt = receiptOf(said);
  return closeVerdictNow(receipt, { webEditing }) ?? closeVerdictAfter(receipt, after);
};
const afters = [];
for (const pending of [false, true]) for (const offline of [false, true]) for (const conflicts of [0, 1]) afters.push({ pending, offline, conflicts });
// The old answers: the same verdict in every state.
for (const [reply] of old) for (const webEditing of [false, true]) for (const after of afters) {
  assert.deepEqual(now(reply, webEditing, after), before(reply, webEditing, after), JSON.stringify({ reply, webEditing, after }));
}
// The pages' answers now, each beside the one it gave before in the same moment: the same verdict in each state that moment can
// be followed by (a page that says nothing is left has no card and nothing pending; one with cards, cards).
const may = (outcome, after) => (outcome === "written" || outcome === "nothing" ? !after.pending && after.conflicts === 0 : outcome === "held" ? after.conflicts > 0 : true);
const pairs = [
  // the editor's page (editor.mjs): nothing, written, stored (offline), unstored (the crash buffer refused), held (a conflict),
  // held and unstored
  [{ ok: true, canClose: true, stored: true }, receiptFor({}, "v", { canClose: true })],
  [{ ok: true, canClose: true, stored: true }, receiptFor({ waited: true }, "v", { canClose: true })],
  [{ ok: true, canClose: true, stored: true }, receiptFor({ waited: true, left: true }, "v", { canClose: true })],
  [{ ok: true, canClose: true, stored: false }, receiptFor({ waited: true, left: true, stored: false }, "v", { canClose: true })],
  [{ ok: true, canClose: true, stored: true }, receiptFor({ left: true, cards: true }, "v", { canClose: true })],
  [{ ok: true, canClose: true, stored: false }, receiptFor({ left: true, cards: true, stored: false }, "v", { canClose: true })],
  // a plain text page (text-view/index.mjs): nothing, written, held, still on its way, the browser refusing
  [{ ok: true, stored: true }, receiptFor({}, VERSION)],
  [{ ok: true, stored: true }, receiptFor({ waited: true }, VERSION)],
  [{ ok: true, stored: true }, receiptFor({ waited: true, left: true, cards: true }, VERSION)],
  [{ ok: true, stored: true }, receiptFor({ waited: true, left: true }, VERSION)],
  [{ ok: false, reason: "unkept", text: "字", name: "a.txt" }, receiptFor({ waited: true, left: true, stored: false }, VERSION, { ok: false, reason: "unkept", text: "字", name: "a.txt" })],
  // a text past 20 MB (stream.mjs), a read-only page (folder-page.mjs): nothing, or a card of what a closed page left
  [{ ok: true, stored: true }, receiptFor({}, null)],
  [{ ok: true, stored: true }, receiptFor({ left: true, cards: true }, null)],
  // a CSV or JSONL page (data-view/index.mjs): nothing, written, cards, a write still out
  [{ ok: true }, receiptFor({}, "d1")],
  [{ ok: true }, receiptFor({ waited: true }, "d1")],
  [{ ok: false, reason: "cards", count: 1, text: "第 2 行：字", name: "a.txt" }, receiptFor({ waited: true, left: true, cards: true, stored: false }, "d1", { ok: false, reason: "cards", count: 1, text: "第 2 行：字", name: "a.txt" })],
  [{ ok: true }, receiptFor({ waited: true, left: true, stored: false }, "d1")],
  // a web page (web-page.mjs): nothing waits (or the words edited in place written), its words not saved given back, sent and not answered
  [{ ok: true }, receiptFor({}, null)],
  [{ ok: true }, receiptFor({ waited: true }, null)],
  [{ ok: false, reason: "unsaved", text: "字", name: "page.txt" }, receiptFor({ left: true, stored: false }, VERSION, { ok: false, reason: "unsaved", text: "字", name: "page.txt" })],
  [{ ok: false, reason: "unsure" }, receiptFor({ left: true, stored: false }, null, { ok: false, reason: "unsure" })],
  // a custom page (custom-page.mjs)
  [{ ok: true }, receiptFor({}, null)],
];
for (const [was, is] of pairs) for (const webEditing of [false, true]) for (const after of afters) {
  if (!may(is.outcome, after)) continue;
  const then = before(was, webEditing, after);
  const verdict = now(is, webEditing, after);
  // The data page and the web page said nothing of what they keep: a moment of theirs that ends with nothing pending and
  // nothing on a card is saved either way; `kept` differs only where nothing is (written, nothing).
  assert.deepEqual(verdict, then, JSON.stringify({ was, is, webEditing, after }));
}
// A close with no page: saved (guard.ts answers NO_PAGE's, nothing).
assert.deepEqual(closeVerdictAfter(receiptOf({ ok: true, outcome: "nothing", stored: true }), {}), { saved: true, kept: true, reason: "" });

// ---------- grantOf: the handover ----------
const grants = [
  [{ outcome: "written", version: "v" }, "edit"],
  [{ outcome: "nothing", version: VERSION }, "edit"],
  [{ outcome: "written", version: null }, "read"], // no version to stand by: the next view edits nothing
  [{ outcome: "nothing", version: null }, "read"],
  [{ outcome: "stored", version: "v" }, "read"],
  [{ outcome: "held", version: "v" }, "stay"],
  [{ outcome: "unstored", version: "v" }, "stay"],
];
for (const [receipt, grant] of grants) assert.equal(grantOf(receipt), grant, JSON.stringify(receipt));
assert.equal(grantOf(receiptOf({ ok: false, reason: "timeout" })), "stay", "no answer: stay");
assert.equal(grantOf(receiptOf({ ok: true, canClose: true, stored: true })), "read", "an old editor page: its words may be in this browser only");

// ---------- the editor's page: its five outcomes over autosave (as editor.mjs's prepare-close makes them) ----------
const SOURCE = page(`  <section class="doc-section" aria-labelledby="a">
    <h2 id="a">第一章</h2>
    <p>甲段落，写的是开头。</p>
    <p>乙段落，写的是中间。</p>
  </section>
`);
// prepare-close's answer as editor.mjs makes it: what waited, then a flush (the server's answer, or its time up), then the state.
async function prepareClose(t) {
  const waited = savedState(t.autosave.state).left;
  const flushed = t.autosave.flush();
  await advance(1000);
  await Promise.race([flushed, Promise.resolve()]);
  t.autosave.store();
  const state = t.autosave.state;
  return receiptFor({ waited, ...savedState(state) }, state.version ?? null, { canClose: true });
}
play();
try {
  assert.deepEqual(savedState(undefined), { left: false, cards: false, stored: true }, "a page that does not edit: nothing left");

  // nothing: the version it opened on.
  let t = openOn(server(SOURCE));
  let receipt = await prepareClose(t);
  assert.deepEqual([receipt.outcome, receipt.version, receipt.stored], ["nothing", hashOf(SOURCE), true], JSON.stringify(receipt));

  // written: the version the commit's answer said, the file's.
  t.text("甲段落").textContent = "甲段落，读者改的。";
  t.change();
  receipt = await prepareClose(t);
  assert.ok(t.net.file.includes("甲段落，读者改的。"), "written");
  assert.deepEqual([receipt.outcome, receipt.version, receipt.stored], ["written", hashOf(t.net.file), true], JSON.stringify(receipt));
  receipt = await prepareClose(t);
  assert.deepEqual([receipt.outcome, receipt.version], ["nothing", hashOf(t.net.file)], "asked again: nothing waits, the same version");

  // stored: the server away, the words in the crash buffer.
  t.net.mode = "offline";
  t.text("乙段落").textContent = "乙段落，没连上时改的。";
  t.change();
  receipt = await prepareClose(t);
  assert.deepEqual([receipt.outcome, receipt.stored], ["stored", true], JSON.stringify(receipt));
  assert.ok(JSON.stringify(t.buffer()).includes("没连上时改的"), "in the crash buffer");
  assert.equal(receipt.version, hashOf(t.net.file), "the version it last knew");

  // unstored: the browser refusing the buffer too.
  t.local.failing = true;
  t.text("乙段落").textContent = "乙段落，存不下的字。";
  t.change();
  receipt = await prepareClose(t);
  assert.deepEqual([receipt.outcome, receipt.stored], ["unstored", false], JSON.stringify(receipt));
  assert.equal(grantOf(receipt), "stay");
  t.local.failing = false;
  t.net.mode = "deliver";
  await t.autosave.flush();
  await advance(3000);
  receipt = await prepareClose(t);
  assert.deepEqual([receipt.outcome, receipt.version], ["nothing", hashOf(t.net.file)], "the server back: all of it written");
  assert.ok(t.net.file.includes("乙段落，存不下的字。"));

  // held: the same words changed in the file meanwhile, the card's words kept in the crash buffer.
  t = openOn(server(SOURCE));
  t.text("甲段落").textContent = "甲段落（读者）。";
  t.net.file = t.net.file.replace("甲段落，写的是开头。", "甲段落（AI）。");
  t.change(true);
  await advance(3000);
  assert.equal(t.conflicts.length, 1, "a conflict");
  receipt = await prepareClose(t);
  assert.deepEqual([receipt.outcome, receipt.stored], ["held", true], JSON.stringify(receipt));
  assert.ok(JSON.stringify(t.buffer()).includes("读者"), "its words in the crash buffer");
  assert.equal(grantOf(receipt), "stay");
} finally {
  stop();
}

// ---------- handOver: the workbench's strict handover (guard.ts) ----------
// guard.ts with sessionStore.ts as the workbench bundles them, the toast and React standing in. The session goes by the page's key,
// a folder document's sidebar entry (~fp-<folder id>/<file id>: ReportView's attachSession); handOver is given the file's id.
const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /components\/Toast$/ }, () => ({ path: "toast", namespace: "stub" }));
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
      loader: "js",
      contents: args.path === "toast" ? "export const toast = (...told) => { (globalThis.__handoverToasts ??= []).push(told); return 0; };" : "export const useSyncExternalStore = () => undefined;",
    }));
  },
};
const bundled = await build({
  stdin: {
    contents: 'export * from "./src/workbench/app/session/guard.ts";\nexport { attachSession, detachSession } from "./src/workbench/app/session/sessionStore.ts";\n',
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "handover-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs],
});
const guard = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
// A page's session as connection.ts gives it, standing in for a frame: `replies` answer prepare-close one by one (none left: no
// answer, a timeout at the command's time, as connection.ts ends one); `set` says a new snapshot (connected, flags).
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
    command(name, _fields, within) {
      asked.push(name);
      const reply = replies.shift();
      return reply ? Promise.resolve(reply) : new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: "timeout" }), within));
    },
    dispose() {},
  };
}
const FOLDER = `fp-${"f".repeat(26)}`;
const FILE = `d7k2${"a".repeat(22)}`;
const OTHER = "e".repeat(26);
const ENTRY = `~${FOLDER}/${FILE}`;
const WITHIN = 400;
const written = (version) => ({ ok: true, canClose: true, outcome: "written", version, stored: true });
const STORED = { ok: true, canClose: true, outcome: "stored", version: "v1", stored: true };
const later = (ms, fn) => setTimeout(fn, ms);
const failed = [];
async function check(name, run) {
  try {
    await run();
  } catch (error) {
    failed.push(`${name}: ${"actual" in error ? `got ${JSON.stringify(error.actual)}` : String(error.message).split("\n")[0]}`);
  } finally {
    guard.detachSession();
  }
}
const shape = (given, conn) => ({ asked: conn.asked.length, grant: given.grant, outcome: given.receipt.outcome, version: given.receipt.version });

await check("by the file's id, the page shown under its entry: asked, written → edit", async () => {
  const conn = standIn({ replies: [written("v2")] });
  guard.attachSession(ENTRY, conn);
  const given = await guard.handOver(FILE, "source", WITHIN);
  assert.deepEqual(shape(given, conn), { asked: 1, grant: "edit", outcome: "written", version: "v2" });
  assert.deepEqual([given.fileId, given.to], [FILE, "source"]);
});
await check("by the file's id: a card → stay", async () => {
  const conn = standIn({ replies: [{ ok: true, canClose: true, outcome: "held", version: "v1", stored: true }] });
  guard.attachSession(ENTRY, conn);
  assert.deepEqual(shape(await guard.handOver(FILE, "source", WITHIN), conn), { asked: 1, grant: "stay", outcome: "held", version: "v1" });
});
await check("by the file's id: stored, its save then done → asked again, the version written → edit", async () => {
  const conn = standIn({ flags: { pending: true }, replies: [STORED, written("v3")] });
  guard.attachSession(ENTRY, conn);
  later(50, () => conn.set({ flags: { pending: false } }));
  assert.deepEqual(shape(await guard.handOver(FILE, "source", WITHIN), conn), { asked: 2, grant: "edit", outcome: "written", version: "v3" });
});
await check("by the file's id: stored, still saving at the end → read", async () => {
  const conn = standIn({ flags: { pending: true }, replies: [STORED] });
  guard.attachSession(ENTRY, conn);
  assert.deepEqual(shape(await guard.handOver(FILE, "source", WITHIN), conn), { asked: 1, grant: "read", outcome: "stored", version: "v1" });
});
await check("by an entry of the file's, under the folder it moved from: the same page", async () => {
  const conn = standIn({ replies: [written("v4")] });
  guard.attachSession(ENTRY, conn);
  assert.deepEqual(shape(await guard.handOver(`~fp-${"g".repeat(26)}/${FILE}`, "source", WITHIN), conn), { asked: 1, grant: "edit", outcome: "written", version: "v4" });
});
await check("another file shown: not asked, edit with no version", async () => {
  const conn = standIn({ replies: [written("v5")] });
  guard.attachSession(ENTRY, conn);
  assert.deepEqual(shape(await guard.handOver(OTHER, "source", WITHIN), conn), { asked: 0, grant: "edit", outcome: "nothing", version: null });
});
await check("no page: edit with no version", async () => {
  const given = await guard.handOver(FILE, "source", WITHIN);
  assert.deepEqual([given.grant, given.receipt.outcome, given.receipt.version], ["edit", "nothing", null]);
});
await check("shown, not connected (reloading itself), connecting meanwhile: waited for and asked", async () => {
  const conn = standIn({ connected: false, replies: [written("v6")] });
  guard.attachSession(ENTRY, conn);
  later(50, () => conn.set({ connected: true }));
  assert.deepEqual(shape(await guard.handOver(FILE, "source", WITHIN), conn), { asked: 1, grant: "edit", outcome: "written", version: "v6" });
});
await check("shown under its entry, never connected in time: stay, no version", async () => {
  const conn = standIn({ connected: false, replies: [written("v7")] });
  guard.attachSession(ENTRY, conn);
  const given = await guard.handOver(ENTRY, "source", 150);
  assert.deepEqual(shape(given, conn), { asked: 0, grant: "stay", outcome: "unstored", version: null });
  assert.equal(given.receipt.reason, "timeout");
});
await check("shown, not connected, another page shown meanwhile: stay", async () => {
  const conn = standIn({ connected: false });
  guard.attachSession(ENTRY, conn);
  later(50, () => guard.attachSession(`~${FOLDER}/${OTHER}`, standIn()));
  const given = await guard.handOver(FILE, "source", WITHIN);
  assert.deepEqual([given.grant, given.receipt.reason, given.receipt.version], ["stay", "gone", null]);
});
await check("words given back: stay, and no toast (the page stays)", async () => {
  globalThis.__handoverToasts = [];
  const conn = standIn({ replies: [{ ok: false, outcome: "unstored", version: null, stored: false, reason: "unkept", text: "字", name: "a.txt" }] });
  guard.attachSession(ENTRY, conn);
  assert.deepEqual(shape(await guard.handOver(FILE, "source", WITHIN), conn), { asked: 1, grant: "stay", outcome: "unstored", version: null });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(globalThis.__handoverToasts, []);
});
assert.deepEqual(failed, [], `handOver:\n${failed.join("\n")}`);

// ---------- the drafts of both kinds of page ----------
// folder-left.mjs names the editor's keys as before (drafts.mjs's own).
assert.equal(left.pendingPrefix, pendingPrefix);
assert.equal(left.statePlace, statePlace);
assert.equal(left.lostPlace, lostPlace);
assert.equal(left.openEditorTabs, openEditorTabs);
assert.equal(keptPrefix("demo"), `${KEPT_PREFIX}demo:`, "a text page's kept words");
const local = storage();
local.set(`${pendingPrefix("demo")}t1`, "{}");
local.set(`${pendingPrefix("demo")}t2`, "{}");
local.set(statePlace("demo", "t1"), "{}");
local.set(`${keptPrefix("demo")}p1:left`, "{}");
local.set(`${keptPrefix("demo")}p2:taken-1`, "{}");
local.set(`${pendingPrefix("other")}t3`, "{}");
local.set(`${keptPrefix("other")}p3:left`, "{}");
let drafts = draftsOf(local, "demo", { editorTabs: new Set(["t2"]), textPages: new Set(["p2"]) });
assert.deepEqual(drafts, {
  editor: [{ key: `${pendingPrefix("demo")}t1`, tab: "t1", open: false }, { key: `${pendingPrefix("demo")}t2`, tab: "t2", open: true }],
  text: [{ key: `${keptPrefix("demo")}p1:left`, page: "p1", open: false }, { key: `${keptPrefix("demo")}p2:taken-1`, page: "p2", open: true }],
  lost: false,
}, JSON.stringify(drafts));
local.set(lostPlace("demo"), "[]");
drafts = draftsOf(local, "demo");
assert.ok(drafts.lost && drafts.editor.every((one) => !one.open) && drafts.text.every((one) => !one.open), "none known open; the lost list");
assert.deepEqual(draftsOf(local, "none"), { editor: [], text: [], lost: false }, "another document's: none");
// As the browser says now: no BroadcastChannel answer from any tab, no Web Locks (none open).
const asked = await draftsNow(local, "demo", { wait: 10, locks: null });
assert.deepEqual([asked.editor.length, asked.text.length, asked.editor.some((one) => one.open), asked.text.some((one) => one.open)], [2, 2, false, false], JSON.stringify(asked));

console.log("save-receipt: ok");
