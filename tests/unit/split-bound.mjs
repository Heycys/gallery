import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { cleanReport } from "../../src/shared/presence.mjs";
import { createPresence, describeTab } from "../../src/workbench/presence.mjs";
import { statusLines } from "../../src/cli/status.mjs";

// What a pane started stays with that pane, and a split window reports each pane (SV8 of the split view, docs/workbench.md
// "What a pane started stays with that pane", "A split window reports each pane"), without a browser:
// - session/presence.ts over the real pane stores and split store (the workspace's api, the toast and React standing in, fetch
//   caught): one report as before with one pane (no pane, no aside); split, one a pane by its slot (b's name the tab's with an r),
//   the other pane's first, `pane` on both, `aside` and no `focused` on the other's; the focus moved, the one clicked into
//   touched and focused and the names unchanged; folded, the other not visible; the side closed, its name gone and the one
//   left as before;
// - cleanReport keeping `pane` ("left", "right") and `aside` (true) alone; createPresence listing the focused pane's first of a
//   tie; describeTab passing both on; statusLines saying 分屏的另一侧显示着 and the focused pane's side;
// - the annotations' actions (features/annotate/annotate.ts) bound to the pane they started in: 复制批注 asked of the left page,
//   the focus moved to the right one while it answers, the clipboard and the toast the left pane's; that page replaced, gone and
//   never sent to the new one; 撤销 of a clear refreshing each pane that shows the document;
// - the history dialog's pane (features/history/followPane.ts): the same document loaded again in its pane not a change, another one
//   there moving it to the other pane that shows the document, or gone when none does; a pane that never showed it not followed.

const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /components\/Toast$/ }, () => ({ path: "toast", namespace: "stub" }));
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onResolve({ filter: /workspace\/api$/ }, () => ({ path: "api", namespace: "stub" }));
    on.onResolve({ filter: /workspace\/store$/ }, () => ({ path: "store", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
      loader: "js",
      contents: {
        toast: "export const toast = (message, options = {}) => { (globalThis.__toasts ??= []).push({ message, ...options }); return 1; };",
        react: "export const useSyncExternalStore = () => undefined;",
        api: "export const editToken = async () => 'token'; export const restoreAnnotationsDraft = async () => ({ ok: true });",
        store: "export const draftParts = () => null;",
      }[args.path],
    }));
  },
};

// The globals this file sets, put back at its end (kit:check runs every unit file in one process).
const saved = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch, navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator") };
const dom = new JSDOM("<!doctype html><main></main>", { url: "http://127.0.0.1:4400/", pretendToBeVisual: true });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
let windowFocused = true;
dom.window.document.hasFocus = () => windowFocused;
const posted = [];
globalThis.fetch = async (url, init) => {
  posted.push({ url: String(url), body: JSON.parse(init.body) });
  return { json: async () => ({ ok: true }) };
};
const written = [];
Object.defineProperty(dom.window.navigator, "clipboard", { value: { writeText: async (text) => { written.push(text); } }, configurable: true });

const bundled = await build({
  stdin: {
    contents: [
      'export * from "./src/workbench/app/session/panes.ts";',
      'export { presenceName, startPresence } from "./src/workbench/app/session/presence.ts";',
      'export { splitStore, SINGLE } from "./src/workbench/app/state/split.ts";',
      'export { copyAnnotations, deleteAnnotations } from "./src/workbench/app/features/annotate/annotate.ts";',
      'export { IDLE } from "./src/workbench/app/session/protocol.ts";',
      'export { followPane } from "./src/workbench/app/features/history/followPane.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "split-bound-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs],
});
const wb = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const { IDLE, SINGLE, attachSession, detachSession, focusSession, presenceName, splitStore, startPresence, copyAnnotations, deleteAnnotations, followPane } = wb;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A page's session as connection.ts gives it: `answers` reply to a command by its name (a function of its fields, or a value),
// after `delay` ms; what was asked is kept.
function standIn(name, { commands = ["annotations", "annotate", "save"], answers = {}, delay = 0, title = name } = {}) {
  const asked = [];
  const listeners = new Set();
  let snapshot = { connected: true, commands, flags: { ...IDLE }, title };
  return {
    name,
    asked,
    set(change) {
      snapshot = { ...snapshot, ...change };
      for (const fn of [...listeners]) fn(snapshot);
    },
    subscribe(fn) { listeners.add(fn); fn(snapshot); return () => { listeners.delete(fn); }; },
    async command(command, fields) {
      asked.push({ name: command, fields });
      if (delay) await sleep(delay);
      const answer = answers[command];
      return typeof answer === "function" ? answer(fields) : answer ?? { ok: true };
    },
    dispose() {},
  };
}
const split = (focus, { left = "a", folded = false } = {}) => splitStore.set({ focus, other: { pane: focus === "a" ? "b" : "a", tab: "t2", target: { kind: "document", slug: "x" } }, left, ratio: 0.5, folded });
const reports = () => posted.splice(0).map((one) => one.body);
const named = (list, tab) => list.find((one) => one.tab === tab);

const failed = [];
async function check(name, run) {
  globalThis.__toasts = [];
  try {
    await run();
  } catch (error) {
    failed.push(`${name}: ${String(error.message).split("\n").slice(0, 6).join(" ")}`);
  } finally {
    focusSession("a");
    splitStore.set(SINGLE);
    detachSession(undefined, { pane: "a" });
    detachSession(undefined, { pane: "b" });
  }
}

// ---------- presence ----------

const A = presenceName("a");
const B = presenceName("b");
await check("presence names", async () => {
  assert.match(A, /^w[a-z0-9]{4,39}$/);
  assert.equal(B, `${A}r`, "b's name is the tab's with an r");
  const long = "w".repeat(40);
  assert.equal(presenceName("b", long).length, 40, "cut to 40");
  assert.ok(presenceName("b", long).endsWith("r"));
  assert.equal(presenceName("a", long), long);
});

await check("presence by pane", async () => {
  const stop = startPresence();
  try {
    attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb", standIn("甲"), { pane: "a" });
    await sleep(450);
    let said = reports();
    assert.equal(said.length, 1, "one pane: one report");
    assert.equal(said[0].tab, A);
    assert.equal(said[0].focused, true);
    assert.equal(said[0].visible, true);
    assert.equal("pane" in said[0], false, "no pane with one pane");
    assert.equal("aside" in said[0], false);

    // Split: the other pane opened in b and the focus kept in a.
    split("a");
    attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccc", standIn("乙"), { pane: "b" });
    await sleep(450);
    said = reports();
    assert.deepEqual(said.map((one) => one.tab), [B, A], "the other pane's first, the focused pane's last");
    assert.equal(named(said, A).pane, "left");
    assert.equal(named(said, A).focused, true);
    assert.equal("aside" in named(said, A), false, "the focused pane is not aside");
    assert.equal(named(said, B).pane, "right");
    assert.equal(named(said, B).aside, true);
    assert.equal(named(said, B).focused, false, "focused is the focused pane's alone");
    assert.equal(named(said, B).visible, true);
    assert.equal(named(said, B).touched, true, "b showing a document it did not show is used");

    // The focus moved to b: the names stay, b touched and focused, a aside.
    focusSession("b");
    split("b");
    await sleep(450);
    said = reports();
    assert.deepEqual(said.map((one) => one.tab).sort(), [A, B].sort(), "both said again");
    assert.equal(said.at(-1).tab, B, "the focused pane's last");
    assert.equal(named(said, B).touched, true, "the pane clicked into is touched");
    assert.equal(named(said, B).focused, true);
    assert.equal("aside" in named(said, B), false);
    assert.equal(named(said, A).aside, true);
    assert.equal(named(said, A).touched, false, "the pane left is not touched");
    assert.equal(named(said, A).entry, "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb", "names follow the slot: a still says 甲");

    // The window loses the focus (the reader in the terminal): neither focused, the aside one still told apart.
    windowFocused = false;
    dom.window.dispatchEvent(new dom.window.Event("blur"));
    await sleep(450);
    said = reports();
    assert.equal(named(said, B).focused, false);
    assert.equal(named(said, A)?.aside ?? true, true);
    windowFocused = true;

    // Folded: the other pane not visible.
    split("b", { folded: true });
    await sleep(450);
    said = reports();
    assert.equal(named(said, A).visible, false, "folded: the other pane is not shown");
    assert.equal(named(said, B).visible, true);

    // The side closed: its name gone, the pane left as with one pane.
    detachSession(undefined, { pane: "a" });
    splitStore.set({ ...SINGLE, focus: "b", left: "b" });
    await sleep(450);
    said = reports();
    assert.deepEqual(named(said, A), { tab: A, gone: true }, "the closed side says gone");
    assert.equal("pane" in named(said, B), false, "one pane again: no pane");
    assert.equal("aside" in named(said, B), false);
  } finally {
    stop();
    posted.length = 0;
  }
});

await check("server and command", async () => {
  const base = { entry: "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb", kind: "document", title: "甲", visible: true, focused: false, touched: true, flags: {}, notes: 0, caret: null, selection: null };
  assert.equal(cleanReport({ ...base, tab: "abcd", pane: "middle", aside: "yes" }).pane, undefined, "only left or right");
  assert.equal(cleanReport({ ...base, tab: "abcd", pane: "middle", aside: "yes" }).aside, undefined, "only true");
  assert.equal(cleanReport({ ...base, tab: "abcdr", pane: "right", aside: true }).pane, "right");
  assert.equal(cleanReport({ ...base, tab: "abcdr", pane: "right", aside: true }).aside, true);
  assert.equal("pane" in cleanReport({ ...base, tab: "abcd" }), false, "one pane: neither field");
  let now = 1000;
  const presence = createPresence({ now: () => now });
  presence.report({ ...base, tab: "abcd", pane: "left", focused: true });
  now = 1000;
  presence.report({ ...base, tab: "abcdr", entry: "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccc", pane: "right", aside: true });
  assert.deepEqual(presence.list().map((one) => one.tab), ["abcd", "abcdr"], "a tie: the focused pane's first");
  const open = presence.list().map((record) => describeTab(record, { file: null, workspace: null }, now));
  assert.equal(open[0].pane, "left");
  assert.equal(open[0].aside, undefined);
  assert.equal(open[1].pane, "right");
  assert.equal(open[1].aside, true);
  let text = statusLines({ open }, 8080).join("\n");
  assert.match(text, /正在看（分屏的左侧）/, "the focused pane: its side");
  assert.match(text, /分屏的另一侧显示着（右侧）/, "the other pane: 分屏的另一侧显示着");
  text = statusLines({ open: [open[0], { ...open[1], visible: false }] }, 8080).join("\n");
  assert.match(text, /分屏的另一侧（右侧），窗口太窄或标签页在后台，没显示出来/);
  text = statusLines({ open: [{ ...open[0], pane: undefined }] }, 8080).join("\n");
  assert.match(text, /   正在看，/, "one pane: as before");
});

// ---------- the annotations' actions ----------

const ENTRY = "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb";
await check("copy bound to its pane", async () => {
  split("a");
  const copy = (title, items) => ({ ok: true, data: { title, path: `${title}.html`, items: items.map((text) => ({ text, quote: title, blocks: [] })) } });
  const left = standIn("甲", { delay: 300, answers: { annotations: copy("甲", ["左边的第一条", "左边的第二条"]) } });
  const right = standIn("乙", { answers: { annotations: copy("乙", ["右边的"]) } });
  attachSession(ENTRY, left, { pane: "a" });
  attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccc", right, { pane: "b" });
  written.length = 0;
  copyAnnotations();
  focusSession("b"); // the reader clicks into the right pane while the left page answers
  split("b");
  await sleep(500);
  assert.equal(left.asked.filter((one) => one.name === "annotations").length, 1, "asked of the left page");
  assert.equal(right.asked.length, 0, "the right page never asked");
  assert.equal(globalThis.__toasts.length, 1);
  assert.equal(globalThis.__toasts[0].pane, "a", "the toast under the left pane");
  assert.equal(globalThis.__toasts[0].tone, undefined, globalThis.__toasts[0].message);
  assert.match(globalThis.__toasts[0].message, /2/, "the left pane's two");
  assert.equal(written.length, 1);
  assert.match(written[0], /左边的第一条[\s\S]*左边的第二条/, "the left document's notes copied");
  assert.doesNotMatch(written[0], /右边的/);
});

await check("copy of a page replaced", async () => {
  split("a");
  const left = standIn("甲", { delay: 200 });
  attachSession(ENTRY, left, { pane: "a" });
  const before = wb.bindFocused();
  attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/dddddddddddddddddddddddddd", standIn("丙"), { pane: "a" });
  assert.equal(before.alive(), false);
  assert.deepEqual(await before.command("annotations", { action: "copy" }), { ok: false, reason: "gone" }, "never sent on to the new page");
});

await check("delete bound to its pane", async () => {
  split("a");
  const left = standIn("甲", { delay: 200, answers: { annotations: { ok: true, removed: [{ id: "n1" }] } } });
  attachSession(ENTRY, left, { pane: "a" });
  attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccc", standIn("乙"), { pane: "b" });
  const done = deleteAnnotations();
  focusSession("b");
  split("b");
  await done;
  assert.equal(globalThis.__toasts.length, 1);
  assert.equal(globalThis.__toasts[0].pane, "a", "已删除 under the pane it was asked in");
  assert.ok(globalThis.__toasts[0].action, "with 撤销");
});

await check("撤销 refreshes each pane showing it", async () => {
  split("a");
  const SAME = "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/eeeeeeeeeeeeeeeeeeeeeeeeee";
  const left = standIn("甲", { answers: { annotations: { ok: true, removed: [{ id: "n1" }] } } });
  const right = standIn("甲'");
  attachSession(SAME, left, { pane: "a" });
  attachSession(SAME, right, { pane: "b" });
  await deleteAnnotations();
  assert.equal(globalThis.__toasts.length, 1);
  globalThis.__toasts[0].onAction();
  await sleep(100);
  posted.length = 0;
  assert.deepEqual(left.asked.map((one) => one.name), ["annotations", "annotate"], "the left page refreshed");
  assert.deepEqual(right.asked.map((one) => one.name), ["annotate"], "the right page too");
});

// ---------- the history dialog's pane ----------

await check("history follows its pane", async () => {
  split("a");
  const S = "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/ffffffffffffffffffffffffff";
  const said = [];
  attachSession(S, standIn("甲"), { pane: "a" });
  const stop = followPane(S, "a", { moved: (pane) => said.push(`moved ${pane}`), gone: (pane) => said.push(`gone ${pane}`) });
  try {
    // The same document loaded again in its pane (a new page, the session off and on at once): no change.
    attachSession(S, standIn("甲 again"), { pane: "a" });
    await sleep(0);
    assert.deepEqual(said, [], "loaded again: still followed");
    // Another document in pane a while pane b shows it: moved to b.
    attachSession(S, standIn("甲 beside"), { pane: "b" });
    attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/gggggggggggggggggggggggggg", standIn("乙"), { pane: "a" });
    await sleep(0);
    assert.deepEqual(said, ["moved b"], "to the other pane that shows it");
    // b's page loaded again: no change; then b closed: gone, said of b.
    attachSession(S, standIn("甲 beside again"), { pane: "b" });
    await sleep(0);
    assert.deepEqual(said, ["moved b"]);
    detachSession(undefined, { pane: "b" });
    await sleep(0);
    assert.deepEqual(said, ["moved b", "gone b"], "no pane shows it: gone");
    attachSession(S, standIn("甲 back"), { pane: "b" });
    detachSession(undefined, { pane: "b" });
    await sleep(0);
    assert.deepEqual(said, ["moved b", "gone b"], "said once");
  } finally { stop(); }
  // A pane that never showed it (the dialog opened from the sidebar, the page still loading): not followed until it does.
  const later = [];
  attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/hhhhhhhhhhhhhhhhhhhhhhhhhh", standIn("丙"), { pane: "a" });
  const stop2 = followPane(S, "a", { moved: (pane) => later.push(`moved ${pane}`), gone: (pane) => later.push(`gone ${pane}`) });
  try {
    attachSession("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/iiiiiiiiiiiiiiiiiiiiiiiiii", standIn("丁"), { pane: "a" });
    await sleep(0);
    assert.deepEqual(later, [], "never shown there: nothing");
    attachSession(S, standIn("甲"), { pane: "a" });
    detachSession(undefined, { pane: "a" });
    await sleep(0);
    assert.deepEqual(later, ["gone a"], "shown, then gone");
  } finally { stop2(); }
});

dom.window.close();
globalThis.window = saved.window;
globalThis.document = saved.document;
globalThis.fetch = saved.fetch;
if (saved.navigator) Object.defineProperty(globalThis, "navigator", saved.navigator);
assert.deepEqual(failed, [], `split-bound:\n${failed.join("\n")}`);
console.log("split-bound: presence by pane, server and command, the annotations' handles and the history dialog's pane: ok");
