import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// The kernel of the desktop window's side-by-side view (src/workbench/app/state/split.ts, docs/workbench.md "Split view"),
// no browser, bundled with esbuild as the workbench bundles it, the one module it asks react for (the store's hook) a stand-in:
// - a window of two panes at most, the focus pane the one single pane there is now (so a window with one pane is the state SINGLE and
//   every function leaves it as it was), the other pane the tab and target it shows, the slots a and b fixed (left says which is on
//   the left: swapping the sides changes it and the ratio to 1 − r and nothing else);
// - the ratio and the width: each pane at least PANE_MIN (360 px), the pane area narrower than 2 × PANE_MIN + the divider folds
//   (the other pane kept alive), a ratio not changed by the fold but clamped as it is used, the double click back to 0.5;
// - one tab in both panes only when its two views differ (a document and its source, a table and its raw text), never the same
//   view twice (two writers); reconcile takes a split whose other tab is gone, or shows what the focus pane does, back to one pane;
//   the focus pane leaving the tab both panes showed leaves the other pane its own view (SV6, the tabs' showAs); sideFaces, the views
//   of a file that open beside it;
// - what is kept warm and of web pages: nothing warm while split, one web page a pane;
// - what is saved (SavedTabs' optional `split`, savedSplit and readSplit): written as it is read back, a tab list that has none read as
//   one pane, one that points at no tab, at the same view twice, or that is not an object dropped, a ratio out of bounds clamped,
//   indices followed through the tabs that normalizing dropped (origin);
// - normalizeTabs (tabs.ts) takes that field with the tabs (SV4): read by the same rules as readSplit with the origin it knows, kept
//   pointing at the same tab as it trims (savedOf), gone when it is none.
// - each pane its own tabs (the user's 2026-12-18 item 88: the top bar split in two, each pane's tab strip its own; groupOf): the
//   other pane's in other.tabs (its shown tab always among them), the focus pane's the rest and the active one; reconcile keeps
//   them to the tabs (gone ones out, the focus pane's shown one moved to it); saved as `aside` (only past one), read back, normalized.

const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ loader: "js", contents: "export const useSyncExternalStore = () => undefined;" }));
  },
};
const bundled = await build({
  stdin: {
    contents: [
      'export * from "./src/workbench/app/state/split.ts";',
      'export { createTabs, normalizeTabs, savedOf, TABS_VERSION, MOST_TABS } from "./src/workbench/app/state/tabs.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "split-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs],
});
const kernel = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const {
  DEFAULT_RATIO, DIVIDER, MIN_RATIO, PANE_MIN, SINGLE, TABS_VERSION,
  canShowBoth, clampRatio, collapsed, createTabs, foldsAt, groupOf, groupOfTab, isSplit, linkBudget, nearestIn, normalizeTabs, otherSlot, paneOfTab, paneWidths, panesOfTab,
  readSplit, reconcile, savedSplit, savedOf, sideFaces, splitOf, splitStore, swapped, warmBudget, MOST_TABS,
} = kernel;

const folder = `fp-${"a".repeat(26)}`;
const fileX = "x".repeat(26);
const fileY = "y".repeat(26);
const fileZ = "z".repeat(26);
const doc = (file, face) => ({ kind: "document", slug: `~${folder}/${file}`, ...(face ? { face } : {}) });
const page = (slug) => ({ kind: "page", slug });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} is not ${expected}`);
// A split of tab t2 beside the focus pane's tab, the focus pane in slot a on the left unless said.
const split = (other, more = {}) => ({ focus: "a", other: { pane: "b", tab: other.tab, target: other.target }, left: "a", ratio: 0.5, folded: false, ...more });
// A window's tabs (the kernel's own store state, ids t1, t2, …) with the one at `active` (1-based) the active.
const windowOf = (...targets) => {
  const tabs = createTabs();
  targets.forEach((target, index) => tabs.open(target, index ? "new" : "replace"));
  return tabs;
};

// ---------- constants, the one pane ----------
{
  assert.equal(PANE_MIN, 360, "each pane at least 360 px");
  assert.equal(DIVIDER, 1, "the divider is a pixel");
  assert.equal(DEFAULT_RATIO, 0.5);
  assert.deepEqual(splitStore.get(), SINGLE, "the store starts as one pane");
  assert.deepEqual(SINGLE, { focus: "a", other: null, left: "a", ratio: 0.5, folded: false });
  assert.equal(isSplit(SINGLE), false, "no other pane: not split");
  assert.equal(otherSlot("a"), "b");
  assert.equal(otherSlot("b"), "a");
  let heard = 0;
  const stop = splitStore.subscribe(() => { heard += 1; });
  splitStore.set(SINGLE);
  assert.equal(heard, 0, "the same state set again: nothing said");
  splitStore.set({ ...SINGLE, ratio: 0.4 });
  assert.equal(heard, 1);
  splitStore.set(SINGLE);
  stop();
  assert.equal(splitStore.get(), SINGLE);
}

// ---------- the width: fold, clamp, pane widths ----------
{
  assert.equal(foldsAt(2 * PANE_MIN + DIVIDER), false, "721 px holds two panes of 360 and the divider");
  assert.equal(foldsAt(2 * PANE_MIN + DIVIDER - 1), true, "720 px does not");
  assert.equal(foldsAt(700), true, "a window of 700: folded (the plan's splitNarrowCollapse)");
  assert.equal(foldsAt(0), true, "no room at all: folded");
  assert.equal(foldsAt(1440), false);
  assert.equal(foldsAt(Number.NaN), false, "an unknown width is not a reason to fold");
  assert.equal(foldsAt(undefined), false);

  // 1000 px: 999 for the two panes, so 360 px is 360 / 999 of it
  const least = PANE_MIN / (1000 - DIVIDER);
  near(clampRatio(0.5, 1000), 0.5, "a ratio inside the bounds is kept");
  near(clampRatio(0.1, 1000), least, "too narrow a left pane: 360 px");
  near(clampRatio(0.95, 1000), 1 - least, "too narrow a right pane: 360 px");
  near(clampRatio(0, 1000), least);
  near(clampRatio(1, 1000), 1 - least);
  near(clampRatio(-3, 1000), least, "below 0: the least");
  near(clampRatio(7, 1000), 1 - least, "above 1: the most");
  near(clampRatio(Number.NaN, 1000), 0.5, "not a number: the middle");
  near(clampRatio(0.5, 721), 0.5, "721 px: only the middle holds two 360s");
  near(clampRatio(0.1, 721), 0.5);
  near(clampRatio(0.9, 721), 0.5);
  near(clampRatio(0.1, 700), 0.1, "folded: the ratio is not changed, it comes back as the window widens");
  near(clampRatio(7, 700), 1, "folded: only read as a ratio (0..1)");
  near(clampRatio(0.2, Number.NaN), 0.2, "no width known: not clamped");
  // the double click on the divider
  near(clampRatio(DEFAULT_RATIO, 1200), 0.5, "back to 0.5");

  const widths = paneWidths(0.1, 1000);
  assert.deepEqual(widths, { left: 360, right: 639 }, "the clamped ratio in pixels, the two and the divider the window's width");
  assert.equal(widths.left + widths.right + DIVIDER, 1000);
  assert.deepEqual(paneWidths(0.5, 1001), { left: 500, right: 500 });
  assert.deepEqual(paneWidths(0.5, 721), { left: 360, right: 360 });
  assert.equal(paneWidths(0.5, 700), null, "folded: no two widths");
  assert.equal(paneWidths(0.5, Number.NaN), null, "no width known: none");
  for (const width of [721, 800, 1001, 1440, 1919, 2560]) {
    for (const ratio of [0, 0.2, 0.33, 0.5, 0.71, 1]) {
      const { left, right } = paneWidths(ratio, width);
      assert.ok(left >= PANE_MIN && right >= PANE_MIN, `width ${width}, ratio ${ratio}: ${left} and ${right} at least ${PANE_MIN}`);
      assert.equal(left + right + DIVIDER, width, `width ${width}, ratio ${ratio}: nothing left over`);
    }
  }
}

// ---------- swapping the sides, collapsing ----------
{
  const t2 = { tab: "t2", target: doc(fileY) };
  const wide = split(t2, { ratio: 0.25 });
  const flipped = swapped(wide);
  assert.equal(flipped.left, "b", "the other slot on the left now");
  assert.equal(flipped.ratio, 0.75, "the ratio 1 − r");
  assert.equal(flipped.focus, "a", "the focus slot is the same: the same pane has it");
  assert.deepEqual(flipped.other, wide.other, "the other pane is the same one: nothing reloads");
  assert.deepEqual(swapped(flipped), wide, "swapped twice: as it was");
  near(swapped(split(t2, { ratio: 0.3 })).ratio, 0.7, "0.3 → 0.7");
  assert.equal(swapped(SINGLE), SINGLE, "one pane: nothing to swap");
  assert.equal(swapped(split(t2, { focus: "b", other: { pane: "a", tab: "t2", target: doc(fileY) }, left: "b" })).left, "a", "the focus slot b on the left → a");

  const back = collapsed(split(t2, { ratio: 0.3, left: "b", folded: true }));
  assert.deepEqual(back, SINGLE, "the other pane gone: one pane, the middle, not folded");
  assert.deepEqual(collapsed(split(t2, { focus: "b", other: { pane: "a", tab: "t2", target: doc(fileY) }, left: "a" })), { focus: "b", other: null, left: "b", ratio: 0.5, folded: false }, "closing a leaves b the one slot; b is not moved to a");
  assert.equal(collapsed(SINGLE), SINGLE, "one pane already: the same object");
}

// ---------- which tab is in which pane ----------
{
  const state = split({ tab: "t2", target: doc(fileY) });
  assert.equal(paneOfTab(state, "t1", "t1"), "a", "the active tab: the focus pane");
  assert.equal(paneOfTab(state, "t2", "t1"), "b", "the other tab: the other pane");
  assert.equal(paneOfTab(state, "t3", "t1"), null, "a tab on no pane");
  assert.equal(paneOfTab(state, "t1", null), null, "no active tab");
  assert.deepEqual(panesOfTab(state, "t1", "t1"), ["a"]);
  const both = split({ tab: "t1", target: doc(fileX, "source") });
  assert.deepEqual(panesOfTab(both, "t1", "t1"), ["a", "b"], "one tab in both panes: the focus pane first");
  assert.equal(paneOfTab(both, "t1", "t1"), "a", "…and it is the focus pane that is told");
  assert.equal(paneOfTab(SINGLE, "t1", "t1"), "a", "one pane: the one slot");
  assert.equal(paneOfTab(SINGLE, "t2", "t1"), null);
  const slotB = { ...state, focus: "b", other: { pane: "a", tab: "t2", target: doc(fileY) } };
  assert.equal(paneOfTab(slotB, "t1", "t1"), "b", "the focus slot is whichever it is");
  assert.equal(paneOfTab(slotB, "t2", "t1"), "a");
}

// ---------- one tab in both panes only with two views ----------
{
  assert.equal(canShowBoth(doc(fileX), doc(fileY)), true, "two files");
  assert.equal(canShowBoth(doc(fileX), doc(fileX)), false, "the same view of one file twice: two writers");
  assert.equal(canShowBoth(doc(fileX, "source"), doc(fileX, "source")), false, "the same source twice");
  assert.equal(canShowBoth(doc(fileX), doc(fileX, "source")), true, "a document and its source");
  assert.equal(canShowBoth(doc(fileX, "source"), doc(fileX)), true, "and the other way");
  assert.equal(canShowBoth(doc(fileX, "raw"), doc(fileX)), true, "a table and its raw text");
  assert.equal(canShowBoth(doc(fileX, "source"), doc(fileX, "raw")), true, "two different faces");
  assert.equal(canShowBoth({ kind: "document", slug: `~fp-${fileX}/${fileX}` }, doc(fileX, "source")), true, "a file opened by itself is the same file: its views differ");
  assert.equal(canShowBoth({ kind: "document", slug: `~fp-${fileX}/${fileX}` }, doc(fileX)), false, "…and its same view does not");
  assert.equal(canShowBoth(page("home"), page("home")), false, "a page beside itself: no");
  assert.equal(canShowBoth(page("home"), page("notes")), true);
  assert.equal(canShowBoth(page("home"), doc(fileX)), true, "other kinds are never one file");
  assert.equal(canShowBoth({ kind: "extension", slug: "~home/home" }, { kind: "extension", slug: "~home/home" }), false);
}

// ---------- reconcile: the split the tabs still hold ----------
{
  const tabs = windowOf(doc(fileX), doc(fileY), doc(fileZ));
  const t = tabs.store.get().tabs;
  tabs.open(doc(fileX)); // t1 active
  assert.equal(tabs.store.get().active, t[0].id);
  const state = split({ tab: t[1].id, target: doc(fileY) });
  assert.equal(reconcile(state, tabs.store.get()), state, "everything as it should be: the same object");
  assert.equal(reconcile(SINGLE, tabs.store.get()), SINGLE, "one pane: nothing to check");

  assert.deepEqual(reconcile(split({ tab: "t99", target: doc(fileY) }), tabs.store.get()), SINGLE, "the other tab is gone: one pane");
  tabs.close(t[1].id);
  assert.deepEqual(reconcile(state, tabs.store.get()), SINGLE, "closed after: one pane");

  const empty = createTabs();
  assert.deepEqual(reconcile(state, empty.store.get()), SINGLE, "no tabs at all: one pane");
  const keptSlot = reconcile(split({ tab: "t99", target: doc(fileY) }, { focus: "b", other: { pane: "a", tab: "t99", target: doc(fileY) }, left: "a", ratio: 0.3 }), tabs.store.get());
  assert.deepEqual(keptSlot, { focus: "b", other: null, left: "b", ratio: 0.5, folded: false }, "the focus slot stays the one slot");

  assert.deepEqual(reconcile({ ...state, other: { pane: "a", tab: t[2].id, target: doc(fileZ) } }, tabs.store.get()), SINGLE, "the other pane in the focus pane's slot: not a state, one pane");

  // the other tab's target follows the tab (a rename or a move made it another key; its view changed)
  const moved = windowOf(doc(fileX), doc(fileY));
  const [x, y] = moved.store.get().tabs;
  moved.open(doc(fileX));
  const followed = split({ tab: y.id, target: doc(fileY) });
  moved.follow(`~${folder}/${fileY}`, `~fp-${"b".repeat(26)}/${fileY}`); // the file moved: the tab's key changes
  const tabsNow = moved.store.get();
  const reconciled = reconcile(followed, tabsNow);
  assert.notEqual(reconciled, followed, "the tab's target changed: the other pane's follows");
  assert.equal(reconciled.other.target.slug, `~fp-${"b".repeat(26)}/${fileY}`);
  assert.equal(reconciled.other.tab, y.id);
  assert.equal(reconciled.ratio, followed.ratio);
  assert.equal(tabsNow.active, x.id);

  // one tab in both panes
  const one = windowOf(doc(fileX, "source"));
  const only = one.store.get().tabs[0];
  assert.equal(reconcile(split({ tab: only.id, target: doc(fileX) }), one.store.get()).other.tab, only.id, "the source in the focus pane, the document in the other: kept");
  assert.deepEqual(reconcile(split({ tab: only.id, target: doc(fileX, "source") }), one.store.get()), SINGLE, "the same view twice: one pane");
  assert.deepEqual(reconcile(split({ tab: only.id, target: doc(fileY) }), one.store.get()), SINGLE, "another file under this tab's key: not this tab's");
  const pages = windowOf(page("home"));
  assert.deepEqual(reconcile(split({ tab: pages.store.get().tabs[0].id, target: page("home") }), pages.store.get()), SINGLE, "a page twice: one pane");

  // one tab in both panes, its file moved to another folder (the tab follows, tabs.follow): the other pane follows the new key too,
  // its own view kept, as a tab of its own does
  const movedBoth = windowOf(doc(fileX, "source"));
  const bothTab = movedBoth.store.get().tabs[0];
  const sharedMove = split({ tab: bothTab.id, target: doc(fileX) });
  movedBoth.follow(`~${folder}/${fileX}`, `~fp-${"b".repeat(26)}/${fileX}`);
  const sharedNow = reconcile(sharedMove, movedBoth.store.get());
  assert.notEqual(sharedNow, sharedMove, "the tab's key changed: the other pane's follows");
  assert.deepEqual(sharedNow.other, { pane: "b", tab: bothTab.id, target: { kind: "document", slug: `~fp-${"b".repeat(26)}/${fileX}` } }, "the new key in the document view, the other pane's own");
  assert.deepEqual(movedBoth.store.get().tabs[0].target, { kind: "document", slug: `~fp-${"b".repeat(26)}/${fileX}`, face: "source" }, "the tab (the focus pane) the source still");
  assert.equal(reconcile(sharedNow, movedBoth.store.get()), sharedNow, "and then as it should be: the same object");
  const rawBoth = windowOf(doc(fileY));
  const rawTab = rawBoth.store.get().tabs[0];
  rawBoth.follow(`~${folder}/${fileY}`, `~fp-${"c".repeat(26)}/${fileY}`);
  assert.deepEqual(reconcile(split({ tab: rawTab.id, target: doc(fileY, "raw") }), rawBoth.store.get()).other.target, { kind: "document", slug: `~fp-${"c".repeat(26)}/${fileY}`, face: "raw" }, "the raw text beside the table follows too");

  // the focus pane left the tab both panes showed (SV6: it opened another file): the other pane keeps its own view, the tab's view
  // then made the other pane's (showAs)
  const shared = windowOf(doc(fileX, "source"));
  const sharedTab = shared.store.get().tabs[0];
  const both = split({ tab: sharedTab.id, target: doc(fileX) });
  shared.open(doc(fileY), "new");
  const left = reconcile(both, shared.store.get());
  assert.equal(left, both, "the other pane goes on showing the document view, not the source the tab was left with: nothing reloaded");
  shared.showAs(sharedTab.id, doc(fileX));
  assert.deepEqual(shared.store.get().tabs.find((tab) => tab.id === sharedTab.id).target, doc(fileX), "the tab's view the other pane's now");
  assert.equal(reconcile(left, shared.store.get()), left);
  shared.showAs(shared.store.get().active, doc(fileY, "source"));
  assert.deepEqual(shared.store.get().tabs.find((tab) => tab.id === shared.store.get().active).target, doc(fileY), "showAs leaves the active tab alone");
  shared.showAs(sharedTab.id, doc(fileZ));
  assert.deepEqual(shared.store.get().tabs.find((tab) => tab.id === sharedTab.id).target, doc(fileX), "and another file");
}

// ---------- the views of a file that open beside it (SV6) ----------
{
  assert.deepEqual(sideFaces(doc(fileX), ["source"]), ["source"], "a Markdown's document view: its source beside it");
  assert.deepEqual(sideFaces(doc(fileX), ["raw"]), ["raw"], "a CSV's table: its raw lines");
  assert.deepEqual(sideFaces(doc(fileX, "source"), ["source"]), [null], "the source: the document view beside it");
  assert.deepEqual(sideFaces(doc(fileX, "raw"), ["raw"]), [null], "the raw lines: the table");
  assert.deepEqual(sideFaces(doc(fileX), []), [], "no other view (a plain text file)");
  assert.deepEqual(sideFaces(doc(fileX, "source"), ["raw"]), [], "a face the format has not: nothing");
  assert.deepEqual(sideFaces(page("home"), ["source"]), [], "a page has no other view");
}

// ---------- the warm pages and the web pages ----------
{
  assert.equal(warmBudget(SINGLE, 5), 5, "one pane: as many pages kept as the machine has room for");
  assert.equal(warmBudget(split({ tab: "t2", target: doc(fileY) }), 5), 0, "split: none (the other pane is a page alive and shown)");
  assert.equal(warmBudget(split({ tab: "t2", target: doc(fileY) }, { folded: true }), 5), 0, "folded is still split: the other pane lives");
  assert.equal(linkBudget(SINGLE, 3), 3, "one pane: the window's number");
  assert.equal(linkBudget(split({ tab: "t2", target: doc(fileY) }), 3), 1, "split: the shown one a pane");
}

// ---------- what is saved ----------
const tabsOf = (...targets) => ({ tabs: targets.map((target, index) => ({ id: `t${index + 1}`, target, view: null, title: "" })) });
{
  const two = { ...tabsOf(doc(fileX), doc(fileY), doc(fileZ)), active: "t1" };
  assert.equal(savedSplit(SINGLE, two), null, "one pane: nothing to save");
  assert.deepEqual(savedSplit(split({ tab: "t3", target: doc(fileZ) }, { ratio: 0.4 }), two), { other: 2, left: "active", ratio: 0.4, focus: "active" }, "the other pane's tab by its place in the list, the focus pane on the left");
  assert.deepEqual(savedSplit(split({ tab: "t3", target: doc(fileZ) }, { ratio: 0.6, left: "b" }), two), { other: 2, left: "other", ratio: 0.6, focus: "active" }, "the other pane on the left");
  assert.deepEqual(savedSplit(split({ tab: "t2", target: doc(fileY) }, { focus: "b", other: { pane: "a", tab: "t2", target: doc(fileY) }, left: "a" }), two), { other: 1, left: "other", ratio: 0.5, focus: "active" }, "the left is told by role, not slot");
  assert.equal(savedSplit(split({ tab: "t9", target: doc(fileZ) }), two), null, "the other tab is not in the list: none");
  assert.equal(savedSplit(split({ tab: "t2", target: doc(fileY) }), { ...two, active: null }), null, "no active tab: none");
  assert.equal(savedSplit(split({ tab: "t3", target: doc(fileZ) }, { ratio: 9 }), two).ratio, 1 - MIN_RATIO, "a ratio gone out of bounds is saved within them");
  assert.equal(savedSplit(split({ tab: "t3", target: doc(fileZ) }, { ratio: Number.NaN }), two).ratio, 0.5);
  assert.equal(savedSplit(split({ tab: "t3", target: doc(fileZ) }, { folded: true }), two).other, 2, "folded is not saved: the window decides it again");
  assert.ok(!("folded" in savedSplit(split({ tab: "t3", target: doc(fileZ) }), two)));

  // one tab, two views: the other pane's face is saved
  const manyTabs = { ...tabsOf(doc(fileX), doc(fileY)), active: "t1" };
  const paired = split({ tab: "t1", target: doc(fileX, "source") });
  assert.deepEqual(reconcile(paired, manyTabs), SINGLE, "a shared source split cannot survive multiple tabs");
  assert.equal(savedSplit(paired, manyTabs), null, "never save a shared source split alongside other tabs");
  assert.equal(readSplit({ other: 0, face: "source" }, { ...manyTabs, active: 0 }), null, "ignore an old paired split with other tabs");
  const sameTab = { ...tabsOf(doc(fileX, "source")), active: "t1" };
  assert.deepEqual(savedSplit(split({ tab: "t1", target: doc(fileX) }), sameTab), { other: 0, left: "active", ratio: 0.5, focus: "active" }, "the other pane shows the document view: no face");
  const rawTab = { ...tabsOf(doc(fileX)), active: "t1" };
  assert.deepEqual(savedSplit(split({ tab: "t1", target: doc(fileX, "raw") }, { ratio: 0.3 }), rawTab), { other: 0, face: "raw", left: "active", ratio: 0.3, focus: "active" }, "a table on the focus pane's tab, its raw text in the other");
  assert.equal(savedSplit(split({ tab: "t1", target: doc(fileX, "source") }), sameTab), null, "the same view twice is not saved");
  assert.equal(savedSplit(split({ tab: "t1", target: doc(fileY, "source") }), sameTab), null, "another file than the tab's: not saved");
  assert.equal(savedSplit(split({ tab: "t2", target: doc(fileX) }), { ...tabsOf(doc(fileX), doc(fileX)), active: "t1" }), null, "two tabs of one file: not saved");
  // the face of a different tab is that tab's own
  assert.ok(!("face" in savedSplit(split({ tab: "t2", target: doc(fileY, "raw") }), { ...tabsOf(doc(fileX), doc(fileY, "raw")), active: "t1" })), "another tab: its face is in the tab list");
}

// ---------- what is read back ----------
const normalOf = (active, ...targets) => ({ active, tabs: targets.map((target) => ({ target })) });
{
  const tabs = normalOf(0, doc(fileX), doc(fileY), doc(fileZ));
  assert.deepEqual(readSplit({ other: 2, left: "active", ratio: 0.4, focus: "active" }, tabs), { active: 0, other: 2, face: null, left: "focus", ratio: 0.4 }, "written, read back");
  assert.deepEqual(readSplit({ other: 1, left: "other", ratio: 0.7, focus: "active" }, tabs), { active: 0, other: 1, face: null, left: "other", ratio: 0.7 });
  assert.equal(readSplit(undefined, tabs), null, "a v1 tab list with no split: one pane");
  assert.equal(readSplit(null, tabs), null);
  assert.equal(readSplit("split", tabs), null, "not an object");
  assert.equal(readSplit(7, tabs), null);
  assert.equal(readSplit([1, 2], tabs), null, "an array is not an object");
  assert.equal(readSplit({}, tabs), null, "no other tab");
  assert.equal(readSplit({ other: "2" }, tabs), null, "the tab as text: none");
  assert.equal(readSplit({ other: 1.5 }, tabs), null, "not an integer");
  assert.equal(readSplit({ other: -1 }, tabs), null, "before the first");
  assert.equal(readSplit({ other: 3 }, tabs), null, "a tab that does not exist: dropped");
  assert.equal(readSplit({ other: 99 }, tabs), null);
  assert.equal(readSplit({ other: Number.NaN }, tabs), null);
  assert.equal(readSplit({ other: 1 }, { active: 5, tabs: tabs.tabs }), null, "an active that is no tab: none");
  assert.equal(readSplit({ other: 0 }, { active: 0, tabs: [] }), null, "no tabs");

  // the rest of it gone wrong, the split kept (one tab, the divider where it was)
  assert.deepEqual(readSplit({ other: 1 }, tabs), { active: 0, other: 1, face: null, left: "focus", ratio: 0.5 }, "left, focus and ratio missing: the focus pane on the left, the middle");
  assert.deepEqual(readSplit({ other: 1, left: "sideways", focus: 3, ratio: "wide" }, tabs), { active: 0, other: 1, face: null, left: "focus", ratio: 0.5 }, "nonsense there: the defaults");
  assert.equal(readSplit({ other: 1, ratio: 5 }, tabs).ratio, 1 - MIN_RATIO, "a ratio out of bounds is clamped (above)");
  assert.equal(readSplit({ other: 1, ratio: -5 }, tabs).ratio, MIN_RATIO, "(below)");
  assert.equal(readSplit({ other: 1, ratio: 0 }, tabs).ratio, MIN_RATIO);
  assert.equal(readSplit({ other: 1, ratio: 1 }, tabs).ratio, 1 - MIN_RATIO);
  assert.equal(readSplit({ other: 1, ratio: Infinity }, tabs).ratio, 0.5, "not finite: the middle");
  assert.equal(readSplit({ other: 1, ratio: Number.NaN }, tabs).ratio, 0.5);
  assert.equal(readSplit({ other: 1, ratio: 0.25 }, tabs).ratio, 0.25);

  // the active tab not the first, the other before it
  assert.deepEqual(readSplit({ other: 0, left: "other", ratio: 0.3 }, normalOf(2, doc(fileX), doc(fileY), doc(fileZ))), { active: 2, other: 0, face: null, left: "other", ratio: 0.3 });

  // one tab in both panes
  const one = normalOf(0, doc(fileX, "source"));
  assert.deepEqual(readSplit({ other: 0, ratio: 0.5 }, one), { active: 0, other: 0, face: null, left: "focus", ratio: 0.5 }, "the document view beside the source");
  assert.equal(readSplit({ other: 0, face: "source" }, one), null, "the same view twice: the other pane dropped");
  assert.deepEqual(readSplit({ other: 0, face: "raw" }, one), { active: 0, other: 0, face: "raw", left: "focus", ratio: 0.5 }, "the source beside the raw text");
  assert.equal(readSplit({ other: 0 }, normalOf(0, doc(fileX))), null, "the document view twice");
  assert.deepEqual(readSplit({ other: 0, face: "source" }, normalOf(0, doc(fileX))), { active: 0, other: 0, face: "source", left: "focus", ratio: 0.5 });
  assert.deepEqual(readSplit({ other: 0, face: "nonsense" }, one), { active: 0, other: 0, face: null, left: "focus", ratio: 0.5 }, "a face not known: the document view");
  assert.equal(readSplit({ other: 0, face: "raw" }, normalOf(0, page("home"))), null, "a page has no other view");
  assert.equal(readSplit({ other: 0 }, normalOf(0, page("home"))), null, "a page twice");
  assert.equal(readSplit({ other: 1 }, normalOf(0, doc(fileX), doc(fileX, "source"))), null, "two tabs of one file: dropped");

  // the focus on the other tab
  assert.deepEqual(readSplit({ other: 2, left: "active", focus: "other", ratio: 0.4 }, tabs), { active: 2, other: 0, face: null, left: "other", ratio: 0.4 }, "the focus on the saved other tab: it is the focus pane's, and the saved active tab's pane the other");
  assert.deepEqual(readSplit({ other: 2, left: "other", focus: "other", ratio: 0.4 }, tabs), { active: 2, other: 0, face: null, left: "focus", ratio: 0.4 }, "left 'other' is the focus pane then");
  assert.equal(readSplit({ other: 0, focus: "other" }, one), null, "the focus on the other tab and there is one: which view is which is not said");
}

// ---------- the tab list as normalizing leaves it: origin ----------
{
  const raw = {
    v: TABS_VERSION,
    active: 3,
    tabs: [
      { kind: "document", slug: `~${folder}/${fileX}` },
      { kind: "document", slug: "not a key" },
      { kind: "document", slug: `~${folder}/${fileX}` },
      { kind: "document", slug: `~${folder}/${fileY}` },
      { kind: "document", slug: `~${folder}/${fileZ}` },
    ],
  };
  const normal = normalizeTabs(raw);
  assert.deepEqual(normal.tabs.map((tab) => tab.target.slug), [`~${folder}/${fileX}`, `~${folder}/${fileY}`, `~${folder}/${fileZ}`], "normalizing dropped two of five");
  assert.equal(normal.active, 1);
  const origin = [0, 3, 4];
  assert.deepEqual(readSplit({ other: 4, ratio: 0.4 }, normal, origin), { active: 1, other: 2, face: null, left: "focus", ratio: 0.4 }, "the fifth tab is the third now");
  assert.deepEqual(readSplit({ other: 0, left: "other" }, normal, origin), { active: 1, other: 0, face: null, left: "other", ratio: 0.5 }, "the first is the first");
  assert.equal(readSplit({ other: 1 }, normal, origin), null, "a tab dropped as no tab: the split dropped");
  assert.equal(readSplit({ other: 2 }, normal, origin), null, "a tab dropped as a repeat of another: the split dropped");
  assert.deepEqual(readSplit({ other: 2 }, normal), { active: 1, other: 2, face: null, left: "focus", ratio: 0.5 }, "without origin: the places in the list given");
  assert.equal(readSplit({ other: 3 }, normal), null, "without origin a place past the list: dropped");
}

// ---------- from a read split to a state, and back ----------
{
  const tabs = [
    { id: "t1", target: doc(fileX) },
    { id: "t2", target: doc(fileY, "raw") },
    { id: "t3", target: doc(fileZ) },
  ];
  const state = splitOf({ active: 0, other: 1, face: null, left: "other", ratio: 0.3 }, tabs);
  assert.deepEqual(state, { focus: "a", other: { pane: "b", tab: "t2", target: doc(fileY, "raw") }, left: "b", ratio: 0.3, folded: false }, "the focus pane in slot a, the other in b, the left the other");
  assert.equal(splitOf({ active: 0, other: 2, face: null, left: "focus", ratio: 0.5 }, tabs).left, "a");
  assert.equal(splitOf({ active: 0, other: 5, face: null, left: "focus", ratio: 0.5 }, tabs), null, "a tab not there");
  const own = splitOf({ active: 0, other: 0, face: "source", left: "focus", ratio: 0.5 }, tabs);
  assert.deepEqual(own.other, { pane: "b", tab: "t1", target: doc(fileX, "source") }, "one tab in both: the other pane's view is the read face");
  const plain = splitOf({ active: 0, other: 0, face: null, left: "focus", ratio: 0.5 }, [{ id: "t1", target: doc(fileX, "raw") }]);
  assert.deepEqual(plain.other.target, doc(fileX), "…and none is the document view");

  // the whole way: a window's state → saved → read → state, the same split
  const kept = windowOf(doc(fileX), doc(fileY), doc(fileZ));
  const before = kept.store.get();
  kept.open(doc(fileX));
  const live = split({ tab: before.tabs[2].id, target: doc(fileZ) }, { ratio: 0.35, left: "b" });
  const written = savedSplit(live, kept.store.get());
  assert.deepEqual(written, { other: 2, left: "other", ratio: 0.35, focus: "active" });
  const saved = kept.serialize();
  assert.equal(saved.active, 0);
  const normal = normalizeTabs(saved);
  const read = readSplit(JSON.parse(JSON.stringify(written)), normal);
  const fresh = createTabs();
  fresh.restore(saved);
  const ids = fresh.store.get().tabs;
  const restored = splitOf(read, ids);
  assert.deepEqual(restored, { focus: "a", other: { pane: "b", tab: ids[2].id, target: doc(fileZ) }, left: "b", ratio: 0.35, folded: false }, "restored: the same tabs, the same sides, the same ratio");
  assert.equal(reconcile(restored, fresh.store.get()), restored, "and the tabs hold it");
  assert.equal(fresh.store.get().active, ids[read.active].id, "the focus pane's tab the window's active one");

  // the way a source beside its document goes
  const sourceFirst = windowOf(doc(fileX, "source"));
  const saw = sourceFirst.store.get().tabs[0];
  const liveBoth = split({ tab: saw.id, target: doc(fileX) }, { ratio: 0.6 });
  const writtenBoth = savedSplit(liveBoth, sourceFirst.store.get());
  assert.deepEqual(writtenBoth, { other: 0, left: "active", ratio: 0.6, focus: "active" });
  const againTabs = createTabs();
  againTabs.restore(sourceFirst.serialize());
  const back = splitOf(readSplit(JSON.parse(JSON.stringify(writtenBoth)), normalizeTabs(sourceFirst.serialize())), againTabs.store.get().tabs);
  assert.deepEqual(back.other.target, doc(fileX), "the document beside the source, as it was");
  assert.equal(reconcile(back, againTabs.store.get()), back);
}

// ---------- normalizeTabs takes the split with the tabs (SV4): the same rules as readSplit ----------
{
  // the origin as normalizeTabs knows it: each kept tab's place in what was read (a key not a document's, a file twice, past MOST_TABS dropped)
  const originOf = (raw) => {
    const name = (tab) => (/^~[^\s/]+\/\S+$/.test(tab.slug) ? (/^~fp-[a-z2-7]{26}\/([a-z2-7]{26})$/.exec(tab.slug)?.[1] ?? tab.slug) : null);
    const seen = new Set();
    const kept = [];
    raw.tabs.forEach((tab, index) => {
      const key = name(tab);
      if (!key || seen.has(key)) return;
      seen.add(key);
      kept.push(index);
    });
    const asked = name(raw.tabs[raw.active]);
    let at = asked ? kept.findIndex((index) => name(raw.tabs[index]) === asked) : -1;
    if (at < 0) at = 0;
    const start = kept.length > MOST_TABS ? Math.min(Math.max(0, at - Math.floor(MOST_TABS / 2)), kept.length - MOST_TABS) : 0;
    return kept.slice(start, start + MOST_TABS);
  };
  let seed = 7;
  const random = (count) => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * count);
  };
  const letters = "abcdefghijklmnopqrstuvwxyz234567";
  const pick = (list) => list[random(list.length)];
  let both = 0;
  let none = 0;
  for (let round = 0; round < 3000; round += 1) {
    const count = round % 10 === 0 ? 55 + random(10) : 1 + random(6);
    const tabs = Array.from({ length: count }, () => {
      if (random(8) === 0) return { kind: "document", slug: pick(["not a key", "@home", "~bad/key"]) };
      const letter = letters[random(round % 10 === 0 ? 32 : 9)];
      return { kind: "document", slug: `~${folder}/${letter.repeat(26)}`, ...(random(4) === 0 ? { face: pick(["source", "raw"]) } : {}) };
    });
    const asked = { other: pick([random(count), random(count), -1, count + 2, 1.5, "0"]), face: pick([undefined, "source", "raw", "nonsense"]), left: pick(["active", "other", "sideways", undefined]), ratio: pick([0.3, 0, 1, Number.NaN, "x", undefined]), focus: pick(["active", "other", undefined]) };
    const raw = { v: TABS_VERSION, active: random(count), tabs, split: pick([asked, asked, asked, asked, asked, asked, null, [asked], "split"]) };
    const normal = normalizeTabs(raw);
    if (!normal) continue;
    const { split: kept, ...plain } = normal;
    const expected = readSplit(raw.split, plain, originOf(raw));
    const label = `round ${round}: ${JSON.stringify(raw.split)} over ${JSON.stringify(tabs.map((tab) => tab.slug.slice(-3)))}`;
    if (!expected) { assert.equal(kept, undefined, `no split: ${label}`); none += 1; continue; }
    both += 1;
    assert.deepEqual(readSplit(kept, plain), expected, label);
    const saved = savedOf(normal);
    assert.deepEqual(readSplit(saved.split, normalizeTabs(saved)), expected, `written and read again: ${label}`);
  }
  assert.ok(both > 300 && none > 300, `both met: ${both} split, ${none} one pane`);

  // trimming by bytes keeps the other pane's tab as long as the active one, its index following
  const pad = "字".repeat(600);
  const big = { v: TABS_VERSION, active: 40, tabs: Array.from({ length: 50 }, (_, index) => ({ kind: "page", slug: `p${index}`, title: "长".repeat(190), view: { x: 0, y: index, pad } })), split: { other: 2, left: "other", ratio: 0.7, focus: "active" } };
  const trimmed = savedOf(normalizeTabs(big));
  assert.equal(trimmed.tabs[trimmed.active].slug, "p40");
  assert.equal(trimmed.tabs[trimmed.split.other].slug, "p2", "the other pane's tab kept, its index followed");
  assert.ok(trimmed.tabs[trimmed.split.other].view, "…with its place, as the active one's");
  assert.equal(normalizeTabs({ ...big, split: undefined }).split, undefined, "no split field: none");
}

// ---------- each pane its own tabs (item 88) ----------
{
  const tabs = windowOf(doc(fileX), page("p1"), doc(fileY), doc(fileZ));
  tabs.open(doc(fileX)); // t1 active
  const now = () => tabs.store.get();
  assert.deepEqual(["t1", "t3", "t9"].map((id) => nearestIn(["t1", "t2", "t3"], id)), ["t2", "t2", null], "the nearest: the left one, else the right one");
  assert.equal(nearestIn(["t1"], "t1"), null, "alone");
  assert.deepEqual(groupOf(SINGLE, now(), "a"), ["t1", "t2", "t3", "t4"], "one pane: all of them its");
  assert.deepEqual(groupOf(SINGLE, now(), "b"), [], "…and the slot not shown none");
  const lone = split({ tab: "t3", target: doc(fileY) });
  assert.deepEqual(groupOf(lone, now(), "b"), ["t3"], "no other.tabs: the other pane only its shown tab");
  assert.deepEqual(groupOf(lone, now(), "a"), ["t1", "t2", "t4"], "…the focus pane the rest, in the window's order");
  const two = { ...lone, other: { ...lone.other, tabs: ["t3", "t4"] } };
  assert.deepEqual(groupOf(two, now(), "b"), ["t3", "t4"]);
  assert.deepEqual(groupOf(two, now(), "a"), ["t1", "t2"]);
  assert.equal(groupOfTab(two, "t4", "t1"), "b");
  assert.equal(groupOfTab(two, "t2", "t1"), "a");
  assert.equal(groupOfTab(two, "t1", "t1"), "a", "the active one the focus pane's");
  assert.equal(reconcile(two, now()), two, "as the tabs hold it: the same object");

  // the focus pane shows one of the other pane's tabs it did not show: that one moves to the focus pane
  tabs.open(doc(fileZ)); // t4 active now
  const moved = reconcile(two, now());
  assert.deepEqual(moved.other, { pane: "b", tab: "t3", target: doc(fileY) }, "the other pane down to its shown tab: no tabs field");
  assert.deepEqual(groupOf(moved, now(), "a"), ["t1", "t2", "t4"]);
  tabs.open(doc(fileX));
  // a tab of the other pane closed: out of its tabs
  const three = { ...lone, other: { ...lone.other, tabs: ["t2", "t3", "t4"] } };
  tabs.close("t2");
  assert.deepEqual(reconcile(three, now()).other.tabs, ["t3", "t4"]);
  // a new tab opens in the focus pane (after the active one, not among the other pane's)
  tabs.open(page("p2"), "new");
  const opened = now().active;
  assert.equal(groupOfTab(reconcile(three, now()), opened, opened), "a");
  tabs.open(doc(fileX));

  // one tab in both panes (its two views): both panes have it
  const both = split({ tab: "t1", target: doc(fileX, "source") }, { other: { pane: "b", tab: "t1", target: doc(fileX, "source"), tabs: ["t1", "t4"] } });
  assert.deepEqual(groupOf(both, now(), "b"), ["t1", "t4"]);
  assert.ok(groupOf(both, now(), "a").includes("t1"), "the active tab in the focus pane's too");

  // saved, read back, restored: the other pane's tabs by their places
  const list = { ...tabsOf(doc(fileX), page("p1"), doc(fileY), doc(fileZ)), active: "t1" };
  const kept = { ...lone, other: { ...lone.other, tabs: ["t3", "t4"] } };
  assert.deepEqual(savedSplit(kept, list), { other: 2, left: "active", ratio: 0.5, focus: "active", aside: [2, 3] }, "aside: the other pane's tabs' places");
  assert.ok(!("aside" in savedSplit(lone, list)), "only its shown tab: no aside");
  const normal = normalOf(0, doc(fileX), page("p1"), doc(fileY), doc(fileZ));
  const read = readSplit({ other: 2, left: "active", ratio: 0.5, focus: "active", aside: [3, 2, 9, -1, 0, "x", 2.5] }, normal);
  assert.deepEqual(read.aside, [2, 3], "out of range, the active one, not integers: dropped; ordered");
  assert.ok(!("aside" in readSplit({ other: 2, left: "active", ratio: 0.5, focus: "active", aside: [0] }, normal)), "only the other tab left: none");
  assert.ok(!("aside" in readSplit({ other: 2, left: "active", ratio: 0.5, focus: "active", aside: "2,3" }, normal)), "not an array: none");
  const ids = ["t1", "t2", "t3", "t4"].map((id, at) => ({ id, target: normal.tabs[at].target }));
  assert.deepEqual(splitOf(read, ids).other.tabs, ["t3", "t4"], "restored: the other pane's tabs again");

  // normalizeTabs: through the origin (a file twice dropped), and savedOf trimming keeps the indices
  const raw = { v: TABS_VERSION, active: 0, tabs: [
    { kind: "document", slug: doc(fileX).slug }, { kind: "document", slug: doc(fileX).slug }, { kind: "page", slug: "p1" },
    { kind: "document", slug: doc(fileY).slug }, { kind: "document", slug: doc(fileZ).slug },
  ], split: { other: 3, left: "active", ratio: 0.5, focus: "active", aside: [3, 4] } };
  const normalized = normalizeTabs(raw);
  assert.deepEqual(normalized.split.aside, [2, 3], "the second X dropped: the places follow");
  assert.deepEqual(savedOf(normalized).split.aside, [2, 3]);
  const pad = "字".repeat(600);
  const big = { v: TABS_VERSION, active: 40, tabs: Array.from({ length: 50 }, (_, index) => ({ kind: "page", slug: `p${index}`, title: "长".repeat(190), view: { x: 0, y: index, pad } })), split: { other: 2, left: "other", ratio: 0.7, focus: "active", aside: [1, 2, 45] } };
  const trimmed = savedOf(normalizeTabs(big));
  const asideSlugs = (trimmed.split.aside ?? []).map((index) => trimmed.tabs[index].slug);
  assert.ok(asideSlugs.includes("p2") && asideSlugs.every((slug) => ["p1", "p2", "p45"].includes(slug)), `trimmed: the aside follows its tabs (${asideSlugs})`);
}

console.log("split: ok");
