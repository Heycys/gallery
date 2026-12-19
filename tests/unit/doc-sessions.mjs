import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { draftsGate, gateMark, handGrant, handOf, readWhy, stayWhy } from "../../src/shared/handover.mjs";
import { documentGate, keptPrefix, openTableViews, pendingPrefix, textLeftOf } from "../../src/editor/page/drafts.mjs";
import { answerTable } from "../../src/editor/page/data-view/table-here.mjs";
import { heldAsked } from "../../src/server/folder-source.mjs";
import { listenEditorTabs, listenTables, watchGate } from "../../src/editor/page/text-view/gate.mjs";
import { documentKey } from "../../src/shared/workspace-address.mjs";

// One view of a file writes at a time (B2; docs/workbench.md "Handing a file over"):
// - shared/handover.mjs: what a handover grants by the page's receipt (a page that edits nothing hands over everything), why it
//   reads or stays, the hand a frame is given read back, and each view's gate by the drafts this browser holds: the document view
//   reads while a closed source view's words wait, the source view while an editor tab is open or left words, so that two sets that
//   do not agree never both wait to be written;
// - editor/page/drafts.mjs documentGate and textLeftOf (the read-only document page's card), text-view/gate.mjs watchGate;
// - the server's ?hold= (folder-source.mjs heldAsked);
// - a CSV's or JSONL's raw lines beside its table (the split view's SV6): the raw view reads while a table of the file is open
//   (draftsGate "raw", `table-open`), the table answering on its own channel while it edits (data-view/table-here.mjs, Node's
//   BroadcastChannel standing in for the browser's), held read only it answers not; a table opening or going says so, and the raw
//   page's gate asks again at once (watchGate's `view` "raw", listenTables);
// - the workbench's state/doc-sessions.ts and state/handoff.ts, bundled with esbuild as the workbench bundles them, the toast
//   standing in, a page's session a stand-in connection: a face change asks the page with `hold`, stays on a card or words kept
//   nowhere (said, and the address not told 没有找到), waits for a batch on its way, hands "read" to the next page once and only for
//   a while.

const receipt = (outcome, extra = {}) => ({ outcome, version: "v1", stored: outcome !== "unstored", reason: "", text: null, name: null, ...extra });

// ---------- handGrant, readWhy, stayWhy ----------

assert.equal(handGrant(receipt("written")), "edit", "written with a version: edit");
assert.equal(handGrant(receipt("nothing")), "edit", "nothing with a version: edit");
assert.equal(handGrant(receipt("nothing", { version: null })), "read", "a page that edits and says no version: read");
assert.equal(handGrant(receipt("stored")), "read", "stored: read");
assert.equal(handGrant(receipt("held")), "stay", "a card: stay");
assert.equal(handGrant(receipt("unstored")), "stay", "kept nowhere: stay");
assert.equal(handGrant(receipt("unstored", { reason: "timeout" })), "stay", "no answer: stay");
assert.equal(handGrant(receipt("nothing", { version: null }), { editing: false }), "edit", "a page that edits nothing (the source view read only): edit, its null version no matter");
assert.equal(handGrant(receipt("held", { version: null }), { editing: false }), "edit", "a read-only page with a card of a closed page's words: edit");
assert.equal(handGrant(receipt("unstored", { reason: "timeout" }), { editing: false }), "edit", "a page that edits nothing and did not answer: edit");
assert.equal(handGrant(receipt("held"), { shown: false }), "edit", "no page of the file asked: edit");
assert.equal(readWhy(receipt("stored")), "stored");
assert.equal(readWhy(receipt("written", { version: null })), "version");
assert.equal(stayWhy(receipt("held")), "cards");
assert.equal(stayWhy(receipt("unstored", { reason: "timeout" })), "late");
assert.equal(stayWhy(receipt("unstored", { reason: "gone" })), "late");
assert.equal(stayWhy(receipt("unstored")), "lost");
assert.equal(stayWhy(receipt("unstored", { reason: "unkept", text: "字" })), "lost", "a text page's words the browser would not keep: lost");
// By the reason (the review's high): a page that stays keeps what it said on it, never said to be the browser's storage.
assert.equal(stayWhy(receipt("unstored", { reason: "cards" })), "cards", "a data page's cards (on the page): cards");
assert.equal(stayWhy(receipt("unstored", { reason: "unsure" })), "late", "words sent and not answered yet: late");
assert.equal(stayWhy(receipt("unstored", { reason: "waiting" })), "waiting", "words typed for a row not read yet: waiting");
assert.equal(stayWhy(receipt("unstored", { reason: "unsaved" })), "page", "a plain page's words not written, still on it: page");
assert.equal(stayWhy(receipt("unstored", { reason: "unsaved", text: "字" })), "page");

// ---------- handOf ----------

assert.deepEqual(handOf('{"grant":"read","why":"stored","from":"document"}'), { grant: "read", why: "stored" });
assert.deepEqual(handOf({ grant: "edit" }), { grant: "edit", why: null });
for (const bad of [null, "", "{", '{"grant":"stay"}', "[]", 3]) assert.equal(handOf(bad), null, `no hand of ${JSON.stringify(bad)}`);

// ---------- draftsGate ----------

const none = { editor: [], text: [] };
assert.deepEqual(draftsGate("source", none), { grant: "edit", why: null }, "the source view, nothing else: edits");
assert.deepEqual(draftsGate("document", none), { grant: "edit", why: null }, "the document view, nothing else: edits");
assert.deepEqual(draftsGate("source", none, { grant: "read", why: "stored" }), { grant: "read", why: "stored" }, "a hand of read reads");
assert.deepEqual(draftsGate("source", none, { grant: "read", why: null }), { grant: "read", why: "version" });
assert.deepEqual(draftsGate("source", { ...none, editorOpen: 1 }), { grant: "read", why: "editor-open" }, "an editor tab open (another window): the source reads");
assert.deepEqual(draftsGate("source", { editor: [{ open: true }], text: [] }), { grant: "read", why: "editor-open" });
assert.deepEqual(draftsGate("source", { editor: [{ open: false }], text: [] }), { grant: "read", why: "drafts" }, "an editor's crash buffer left: the source reads");
assert.deepEqual(draftsGate("document", { editor: [{ open: false }], text: [] }), { grant: "edit", why: null }, "its own buffers: the document view writes them");
assert.deepEqual(draftsGate("document", { editor: [], text: [{ open: false }] }), { grant: "read", why: "drafts" }, "a closed source view's words: the document view reads");
assert.deepEqual(draftsGate("document", { editor: [], text: [{ open: true }] }), { grant: "edit", why: null }, "an open text page's words are its own to write");
// Two sets that do not agree: never both written at once, and never a round from one view's button to the other's (the review's
// medium): the document view goes first (its crash buffer put back, merged by its base, cards where it cannot), the source view
// reading meanwhile; the source view's words wait for it (the document view held for them once its own are written).
const both = { editor: [{ open: false }], text: [{ open: false }] };
assert.deepEqual(draftsGate("document", both), { grant: "edit", why: "first" }, "both: the document view goes first");
assert.deepEqual(draftsGate("document", { editor: [{ open: true }], text: [{ open: false }] }), { grant: "edit", why: "first" }, "an editor tab of the file open with a buffer: the document view goes first too");
assert.deepEqual(draftsGate("source", both), { grant: "read", why: "drafts" }, "both: the source view reads, its line's button to a document view that edits");
assert.equal(gateMark(draftsGate("document", both)), "edit");
assert.equal(gateMark({ grant: "edit", why: null }), "edit");
assert.equal(gateMark({ grant: "read", why: "drafts" }), "read:drafts");
assert.equal(gateMark({ grant: "read", why: null }), "read:version");
// The raw lines (SV6): their other view is the table, of no crash buffer: a table open reads them, the editor's keys do not
assert.deepEqual(draftsGate("raw", { tableOpen: 0 }), { grant: "edit", why: null }, "no table open: the raw lines edit");
assert.deepEqual(draftsGate("raw", { tableOpen: 1 }), { grant: "read", why: "table-open" }, "a table open (here or another window): read");
assert.deepEqual(draftsGate("raw", { tableOpen: 2, editor: [{ open: false }], text: [{ open: false }] }), { grant: "read", why: "table-open" });
assert.deepEqual(draftsGate("raw", { editor: [{ open: true }], text: [], editorOpen: 1 }), { grant: "edit", why: null }, "an editor's tab or buffers are not a table's");
assert.deepEqual(draftsGate("raw", { tableOpen: 0 }, { grant: "read", why: "stored" }), { grant: "read", why: "stored" }, "a hand of read reads whatever");
assert.equal(gateMark(draftsGate("raw", { tableOpen: 1 })), "read:table-open");

// ---------- drafts.mjs: documentGate, textLeftOf ----------

function memory(entries = {}) {
  const map = new Map(Object.entries(entries));
  return { map, get: (key) => (map.has(key) ? map.get(key) : null), set: (key, value) => { map.set(key, value); return true; }, remove: (key) => { map.delete(key); }, keys: () => [...map.keys()] };
}
const locksOf = (ids) => ({ query: async () => ({ held: ids.map((id) => ({ name: `gallery-text-page:${id}` })), pending: [] }) });
const kept = (page, at, text) => JSON.stringify({ v: 1, slug: "doc", page, kind: "left", at, base: "h", after: "h2", text });
{
  const storage = memory({
    [`${keptPrefix("doc")}p1:left`]: kept("p1", 10, "源码视图旧的字"),
    [`${keptPrefix("doc")}p2:left`]: kept("p2", 20, "源码视图新的字"),
    [`${keptPrefix("doc")}p3:left`]: kept("p3", 30, "还开着的页面的字"),
    [`${keptPrefix("other")}p4:left`]: kept("p4", 40, "别的文档的"),
    [`${pendingPrefix("doc")}t1`]: "{}",
  });
  assert.deepEqual(await documentGate("doc", { storage, locks: locksOf(["p3"]) }), { grant: "read", why: "drafts" }, "closed pages' words: read");
  assert.deepEqual(await documentGate("other", { storage, locks: locksOf(["p4"]) }), { grant: "edit", why: null }, "an open page's: edit");
  assert.deepEqual(await documentGate("none", { storage, locks: locksOf([]) }), { grant: "edit", why: null }, "none: edit");
  // The editor's own crash buffers (its storage scoped to the folder: `own`): the document view goes first.
  const own = memory({ [`${pendingPrefix("doc")}t9`]: "{}", [`${pendingPrefix("other")}t8`]: "{}" });
  assert.deepEqual(await documentGate("doc", { storage, own, locks: locksOf(["p3"]) }), { grant: "edit", why: "first" }, "closed pages' words and its own buffers: edit, first");
  assert.deepEqual(await documentGate("doc", { storage, own: memory({ [`${pendingPrefix("other")}t8`]: "{}" }), locks: locksOf(["p3"]) }), { grant: "read", why: "drafts" }, "another document's buffer: read");
  const found = textLeftOf(storage, "doc", ["p3"]);
  assert.equal(found.any, true);
  assert.equal(found.left.text, "源码视图新的字", "the newest of a page no longer open (not the open page's)");
  assert.deepEqual([...found.left.held.keys()], [`${keptPrefix("doc")}p2:left`]);
  assert.deepEqual(textLeftOf(storage, "other", ["p4"]), { any: true, left: null }, "an open page's only: any, nothing to show");
  assert.deepEqual(textLeftOf(storage, "none", []), { any: false, left: null });
  assert.equal(textLeftOf(storage, "doc", null).left.text, "还开着的页面的字", "the browser cannot say which are open: all counted closed");
}

// ---------- the server's ?hold= ----------

const params = (query) => new URLSearchParams(query);
assert.deepEqual(heldAsked(params("hold=source&why=stored"), "source"), { from: "source", why: "stored" });
assert.deepEqual(heldAsked(params("hold=source&why=drafts"), "source"), { from: "source", why: "drafts" });
assert.deepEqual(heldAsked(params("hold=source&why=<b>"), "source"), { from: "source", why: "version" }, "a why it does not know: version");
assert.equal(heldAsked(params("hold=source"), "raw"), null, "a CSV's table: held by its own face alone");
assert.deepEqual(heldAsked(params("hold=raw&why=stored"), "raw"), { from: "raw", why: "stored" }, "a CSV's table held by its 原文 view (B4)");
assert.deepEqual(heldAsked(params("hold=source&why=split"), "source"), { from: "source", why: "version" }, "the split view holds no page any more (split-live: the pane beside follows): an old address's why=split unknown");
assert.equal(heldAsked(params("view=source"), "source"), null);
assert.equal(heldAsked(params("hold=source"), null), null, "a format with no source view");

// ---------- text-view/gate.mjs ----------

{
  const storage = memory();
  const seen = [];
  const root = { dataset: {} };
  let open = new Set(["t1"]);
  const target = new EventTarget();
  const watch = watchGate({ slug: "doc", storage, prefix: "", tabs: async () => open, every: 20, target, root, onChange: (gate) => seen.push(gateMark(gate)) });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  await settle();
  assert.equal(root.dataset.editGate, "read:editor-open", "an editor tab open: read");
  open = new Set();
  await settle();
  assert.equal(root.dataset.editGate, "edit", "the tab gone (asked again): edit");
  storage.set(`${pendingPrefix("doc")}t1`, "{}");
  target.dispatchEvent(Object.assign(new Event("storage"), { key: `${pendingPrefix("doc")}t1` }));
  await settle();
  assert.equal(root.dataset.editGate, "read:drafts", "a crash buffer written: read");
  assert.deepEqual(seen, ["read:editor-open", "edit", "read:drafts"], "told each change once");
  watch.stop();
  const handed = watchGate({ slug: "doc", hand: { grant: "read", why: "stored" }, storage: memory(), prefix: "", tabs: async () => new Set(), target, root });
  await settle();
  assert.equal(root.dataset.editGate, "read:stored", "a hand of read: read whatever the drafts");
  handed.stop();
}
{
  // the raw lines' gate (SV6): asks the tables, not the editor tabs; asked again at once as a table says it opened or went
  const root = { dataset: {} };
  let tables = new Set(["p1"]);
  let heard = null;
  let stopped = 0;
  const watch = watchGate({ slug: "doc", view: "raw", storage: memory(), prefix: "", tabs: async () => new Set(["editor"]), tables: async () => tables, listen: (_slug, fn) => { heard = fn; return () => { stopped += 1; }; }, every: 60000, target: new EventTarget(), root });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  await settle();
  assert.equal(root.dataset.editGate, "read:table-open", "a table open: the raw lines read");
  tables = new Set();
  heard();
  await settle();
  assert.equal(root.dataset.editGate, "edit", "the table said it went: asked again at once (no round of 2 s waited), edit");
  tables = new Set(["p2"]);
  await watch.soon(2, 5);
  assert.equal(root.dataset.editGate, "read:table-open", "soon(): asked again (the workbench lending a hand, split-role)");
  watch.stop();
  assert.equal(stopped, 1, "stopped listening");
  const source = watchGate({ slug: "doc", storage: memory(), prefix: "", tabs: async () => new Set(), tables: async () => new Set(["p1"]), listen: () => { throw new Error("the source view does not listen to tables"); }, listenEditors: () => () => {}, target: new EventTarget(), root });
  await settle();
  assert.equal(root.dataset.editGate, "edit", "the source view: the tables are not its other view");
  source.stop();
}
{
  // the split view (split-live): the source view hears the editor's tabs come and go (asked again at once); an editor tab that follows
  // (drafts.mjs openEditorTabs' follows: beside it in a split window) is open but holds nothing, nor do its crash buffers; a hand lent by
  // the workbench (the session's split-role: lend) holds till it lends again: read (the page follows) whatever is open, edit (it writes)
  // at once, then its own gate, which the following tab does not hold
  const root = { dataset: {} };
  let open = new Set();
  let heard = null;
  const storage = memory();
  const watch = watchGate({ slug: "doc", storage, prefix: "", tabs: async () => open, listen: () => { throw new Error("not tables"); }, listenEditors: (_slug, fn) => { heard = fn; return () => {}; }, every: 60000, target: new EventTarget(), root });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  await settle();
  assert.equal(root.dataset.editGate, "edit");
  open = new Set(["t1"]);
  heard();
  await settle();
  assert.equal(root.dataset.editGate, "read:editor-open", "an editor tab said it opened: asked again at once");
  open = new Set();
  heard();
  await settle();
  assert.equal(root.dataset.editGate, "edit", "it said it went: edit again");
  void watch.lend({ grant: "read", why: "split" });
  assert.equal(root.dataset.editGate, "read:split", "lent read: read at once (before any answer)");
  await watch.soon(2, 5);
  assert.equal(root.dataset.editGate, "read:split", "no editor tab: still lent");
  open = new Set(["t2"]);
  await watch.soon(2, 5);
  assert.equal(root.dataset.editGate, "read:split", "the editor beside it open and writing: still lent (it follows till told to write)");
  open = new Set();
  await watch.soon(2, 5);
  assert.equal(root.dataset.editGate, "read:split", "the editor gone: still lent (the workbench tells it to write)");
  // lent edit: edit at once, the following editor tab holding nothing (nor its crash buffer), one that writes holding it
  open = Object.assign(new Set(["t3"]), { follows: new Set(["t3"]) });
  storage.set(`${pendingPrefix("doc")}t3`, "{}");
  void watch.lend({ grant: "edit", why: "split" });
  assert.equal(root.dataset.editGate, "edit", "lent edit: edit at once");
  await watch.soon(2, 5);
  assert.equal(root.dataset.editGate, "edit", "the editor tab open follows: it holds nothing here");
  open = new Set(["t3"]);
  await watch.soon(1, 5);
  assert.equal(root.dataset.editGate, "read:editor-open", "the same tab writing again (no longer following): its own gate reads");
  open = Object.assign(new Set(["t3"]), { follows: new Set(["t3"]) });
  await watch.soon(1, 5);
  assert.equal(root.dataset.editGate, "edit");
  void watch.lend({ grant: "read", why: "split" });
  assert.equal(root.dataset.editGate, "read:split");
  await watch.lend(null);
  assert.equal(root.dataset.editGate, "edit", "lent nothing: dropped, its own gate");
  watch.stop();
  const raw = watchGate({ slug: "doc", view: "raw", storage: memory(), prefix: "", tabs: async () => new Set(), tables: async () => new Set(), listen: () => () => {}, listenEditors: () => { throw new Error("the raw lines do not listen to editors"); }, target: new EventTarget(), root });
  void raw.lend({ grant: "read", why: "split" });
  assert.equal(root.dataset.editGate, "read:split", "the raw lines: lent alike");
  await raw.soon(2, 5);
  assert.equal(root.dataset.editGate, "read:split");
  void raw.lend({ grant: "edit", why: "split" });
  assert.equal(root.dataset.editGate, "edit");
  raw.stop();
}
{
  // editor.mjs's channel heard (listenEditorTabs): a "here" said unasked (fresh) and a "gone"; an answer to "who" not
  const slug = "~fp-editors/doc";
  const said = [];
  const unlisten = listenEditorTabs(slug, () => said.push("heard"));
  const channel = new BroadcastChannel("gallery-edit:" + documentKey(slug));
  channel.postMessage({ type: "here", tab: "t1" });
  channel.postMessage({ type: "here", tab: "t1", fresh: true });
  channel.postMessage({ type: "gone", tab: "t1" });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(said, ["heard", "heard"], "told as it opened and as it went, not of an answer");
  channel.close();
  unlisten();
}
{
  // data-view/table-here.mjs over a BroadcastChannel: answers while it edits, not while held; says it opened, edits now, went
  const slug = "~fp-tables/doc";
  let edits = true;
  const said = [];
  const unlisten = listenTables(slug, () => said.push("heard"));
  const page = new EventTarget();
  const table = answerTable({ slug, edits: () => edits, page: "t1", target: page });
  assert.ok(table, "a channel");
  assert.deepEqual([...(await openTableViews(slug, 60))], ["t1"], "an open table answers");
  edits = false;
  assert.equal((await openTableViews(slug, 60)).size, 0, "held read only: it answers not (its raw lines write the words it waits for)");
  table.announce();
  edits = true;
  table.announce();
  assert.deepEqual([...(await openTableViews(slug, 60))], ["t1"]);
  page.dispatchEvent(new Event("pagehide"));
  assert.equal((await openTableViews(slug, 60)).size, 0, "the page hidden: gone");
  table.stop();
  assert.deepEqual(said, ["heard", "heard", "heard"], "told as it opened, as it edits again (not while held), as it went");
  assert.equal((await openTableViews("~fp-tables/other", 30)).size, 0, "another file's tables are not this one's");
  unlisten();
}

// ---------- the workbench: doc-sessions.ts, handoff.ts ----------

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
      'export * from "./src/workbench/app/state/doc-sessions.ts";',
      'export { faceChange, handFace, takeRefused } from "./src/workbench/app/state/handoff.ts";',
      'export { attachSession, detachSession } from "./src/workbench/app/session/sessionStore.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "doc-sessions-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs], define: { window: "globalThis.__docSessionsWindow" },
});
globalThis.__docSessionsWindow = { setTimeout, clearTimeout };
const wb = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const { HAND_FOR, docSessionsStore, faceChange, fileOfKey, handFace, handResult, handed, lastHand, stayWords, swapWords, takeHand, takeRefused, attachSession, detachSession } = wb;

const FOLDER = `fp-${"f".repeat(26)}`;
const ID = "a".repeat(26);
const ENTRY = `~${FOLDER}/${ID}`;
const doc = (face = null) => ({ kind: "document", slug: ENTRY, ...(face ? { face } : {}) });

assert.equal(fileOfKey(`${ENTRY}?view=source`), ID);
assert.equal(fileOfKey(ENTRY), ID);
assert.equal(faceChange(doc(), doc("source")), true, "document → source of one file");
assert.equal(faceChange(doc("source"), doc()), true);
assert.equal(faceChange(doc(), doc()), false, "the same view");
assert.equal(faceChange(doc(), { kind: "document", slug: `~${FOLDER}/${"b".repeat(26)}`, face: "source" }), false, "another file");
assert.equal(faceChange({ kind: "page", slug: "@home" }, doc("source")), false);
assert.equal(faceChange(null, doc("source")), false);

// handResult: the grant and why.
assert.deepEqual(handResult(receipt("stored")), { grant: "read", why: "stored" });
assert.deepEqual(handResult(receipt("held")), { grant: "stay", why: "cards" });
assert.deepEqual(handResult(receipt("nothing", { version: null }), { editing: false }), { grant: "edit", why: null });
assert.match(stayWords(receipt("held"), "document", "source"), /文档视图里还有卡片/);
assert.match(stayWords(receipt("unstored"), "document", "source"), /没能留下/);
assert.match(stayWords(receipt("unstored", { reason: "timeout" }), "source", "document"), /源码视图没有及时交出/);
for (const [reason, words] of [["cards", /卡片/], ["unsure", /稍等/], ["unsaved", /还在页面上/], ["waiting", /那一行/]]) {
  const said = stayWords(receipt("unstored", { reason }), "document", "source");
  assert.match(said, words, `${reason}: ${said}`);
  assert.doesNotMatch(said, /存储空间|没能留下/, `${reason}: never the storage`);
}

// takeHand: once, for a while.
handed(`${ENTRY}?view=source`, "document", "read", "stored");
assert.deepEqual(lastHand(ID), { ...lastHand(ID), view: "source", grant: "read", why: "stored" });
assert.deepEqual(takeHand(`${ENTRY}?view=source`), { grant: "read", why: "stored", from: "document" });
assert.equal(takeHand(`${ENTRY}?view=source`), null, "taken once");
handed(ENTRY, "source", "read", "stored");
assert.equal(takeHand(ENTRY, Date.now() + HAND_FOR + 1), null, "too late: none");
handed(ENTRY, "source", "edit", null);
assert.equal(takeHand(ENTRY), null, "edit: no hand (the page's own gate)");

// handFace with a page's session standing in (as connection.ts gives it).
function standIn({ flags = {}, replies = [] } = {}) {
  const asked = [];
  let listener = null;
  let snapshot = { connected: true, commands: ["prepare-close"], flags: { editing: true, pending: false, saving: false, offline: false, conflicts: 0, ...flags } };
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
      if (typeof reply === "function") return reply();
      return reply ? Promise.resolve(reply) : new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: "timeout" }), Math.min(within, 200)));
    },
    dispose() {},
  };
}
const failed = [];
async function check(name, run) {
  globalThis.__toasts = [];
  takeRefused();
  try {
    await run();
  } catch (error) {
    failed.push(`${name}: ${String(error.message).split("\n")[0]}`);
  } finally {
    detachSession();
    takeHand(ENTRY);
    takeHand(`${ENTRY}?view=source`);
  }
}
const ok = (outcome, extra = {}) => ({ ok: true, canClose: true, ...receipt(outcome, extra) });

await check("written: switched, the page asked with hold, no hand (the next page edits)", async () => {
  const conn = standIn({ replies: [ok("written")] });
  attachSession(ENTRY, conn);
  assert.equal(await handFace(doc(), doc("source")), true);
  assert.deepEqual(conn.asked, [{ name: "prepare-close", fields: { hold: true } }], "asked once, with hold (the page not readied to go)");
  assert.equal(takeHand(`${ENTRY}?view=source`), null);
  assert.equal(docSessionsStore.get().handing, null, "not handing any more");
  assert.equal(globalThis.__toasts.length, 0);
});
await check("a card: stays, said, the address told it was refused", async () => {
  attachSession(ENTRY, standIn({ replies: [ok("held")] }));
  assert.equal(await handFace(doc(), doc("source")), false);
  assert.match(globalThis.__toasts[0]?.message ?? "", /卡片/);
  assert.equal(takeRefused(), true);
  assert.equal(takeRefused(), false, "taken once");
  assert.equal(docSessionsStore.get().handing, null);
});
await check("words kept nowhere, given back: stays, with 下载成文件", async () => {
  attachSession(ENTRY, standIn({ replies: [{ ok: false, outcome: "unstored", version: null, stored: false, reason: "unsaved", text: "没存上的字", name: "page.txt" }] }));
  assert.equal(await handFace(doc(), doc("source")), false);
  assert.equal(globalThis.__toasts[0]?.action, "下载成文件");
});
await check("a plain page's words not written, still on it (hold): stays, said so, no download", async () => {
  attachSession(ENTRY, standIn({ replies: [{ ok: false, outcome: "unstored", version: null, stored: false, reason: "unsaved" }] }));
  assert.equal(await handFace(doc(), doc("source")), false);
  assert.match(globalThis.__toasts[0]?.message ?? "", /还在页面上/);
  assert.equal(globalThis.__toasts[0]?.action, undefined);
});
await check("a data page's cards (hold): stays, settle the card first", async () => {
  attachSession(ENTRY, standIn({ replies: [{ ok: false, outcome: "unstored", version: "3", stored: false, reason: "cards", count: 1 }] }));
  assert.equal(await handFace(doc(), doc("raw")), false);
  assert.match(globalThis.__toasts[0]?.message ?? "", /卡片/);
  assert.doesNotMatch(globalThis.__toasts[0]?.message ?? "", /存储空间/);
});
await check("stored with the server away: switched, the source handed read (stored)", async () => {
  attachSession(ENTRY, standIn({ flags: { offline: true, pending: true }, replies: [ok("stored")] }));
  assert.equal(await handFace(doc(), doc("source")), true);
  assert.deepEqual(takeHand(`${ENTRY}?view=source`), { grant: "read", why: "stored", from: "document" });
  assert.equal(lastHand(ID).grant, "read");
});
await check("a batch on its way: waited for, asked again, then edit", async () => {
  const conn = standIn({ flags: { pending: true }, replies: [ok("stored"), ok("nothing")] });
  attachSession(ENTRY, conn);
  setTimeout(() => conn.set({ flags: { pending: false } }), 100);
  const started = Date.now();
  assert.equal(await handFace(doc(), doc("source")), true);
  assert.ok(Date.now() - started >= 90, "it waited for the batch");
  assert.equal(conn.asked.length, 2, "asked again once written");
  assert.ok(conn.asked.every((each) => each.fields.hold === true), "both with hold");
  assert.equal(takeHand(`${ENTRY}?view=source`), null, "edit: no hand");
});
await check("the source view read only (editing false) answering nothing with no version: edit", async () => {
  attachSession(ENTRY, standIn({ flags: { editing: false }, replies: [ok("nothing", { version: null })] }));
  assert.equal(await handFace(doc("source"), doc()), true);
  assert.equal(takeHand(ENTRY), null, "the document view edits (its own gate weighs the drafts)");
});
await check("no page of the file shown: switched, nothing asked", async () => {
  const conn = standIn({ replies: [ok("held")] });
  attachSession(`~${FOLDER}/${"b".repeat(26)}`, conn);
  assert.equal(await handFace(doc(), doc("source")), true);
  assert.equal(conn.asked.length, 0);
});
await check("the split view's swap refused (split-live, state/splitHand.ts sayWhy): said why", async () => {
  const receipt = (outcome, reason = null) => ({ outcome, version: null, stored: outcome === "stored", reason, text: null, name: null });
  assert.match(swapWords(receipt("stored"), "document", "source"), /只留在这台电脑上/);
  assert.match(swapWords(receipt("held", "cards"), "document", "source"), /卡片/);
  assert.match(swapWords(receipt("unstored", "timeout"), "source", "document"), /没有及时交出/);
});
if (failed.length) {
  console.error(failed.join("\n"));
  process.exit(1);
}
console.log("doc-sessions: ok");
