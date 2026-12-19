import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Where a page of the sidebar dragged over the report area lands (src/workbench/app/state/dropZones.ts; the user's 2026-12-17, his
// item 71: 按住页面项往右拖到编辑区：空间分区实现分屏 + 插入引用并存（0 秒等待，类似 VS Code）; docs/workbench.md "Dragging a page into the
// document"), no browser, bundled with esbuild as the workbench bundles it (react a stand-in, as tests/unit/split.mjs has it):
// - one pane: its left and right 28% open the page on that side, the box the half a split would give it (DEFAULT_RATIO, the divider
//   on the right half's side, not rounded: a split lays the left pane out at calc((100% - 1px) * 0.5), 504.5 of 1010); in an area too
//   narrow for two panes (folds: the split opened is folded, the page dragged alone in sight) the box is the whole pane; the middle of a Gallery document whose page takes page blocks is the page's own (insert), only over its
//   frame; any other page's middle is halves, left of the middle the left, from it the right; the page shown itself (the same file, the
//   same view) goes beside nothing: no zone but the insert, which is then the whole frame;
// - split: the pane under the pointer, its edges and a page that takes no page block its whole box (open in that pane), a Gallery
//   page's middle its insert; a pane that shows the page, or whose other pane does, no zone but the insert;
// - the top: open as a tab, not for the page the active tab shows; nothing for a row that opens nothing (a folder's);
// - a row that cannot be inserted (insert false) over a Gallery document's middle, or the middle above its frame: the halves (no place
//   where letting go does nothing, the page dragged over itself aside);
// - sameZone: the same kind on the same side or pane and box.

const stubs = {
  name: "stubs",
  setup(on) {
    on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
    on.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ loader: "js", contents: "export const useSyncExternalStore = () => undefined;" }));
  },
};
const bundled = await build({
  stdin: {
    contents: 'export * from "./src/workbench/app/state/dropZones.ts";',
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "drop-zones-entry.ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  plugins: [stubs],
  logLevel: "silent",
});
const { dropZoneAt, halvesOf, sameZone, EDGE } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

let failed = 0;
async function check(name, run) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${error.stack ?? error}`);
  }
}

// The report area 1000 wide from x 300, 44 down (the top bar above it), 800 high; the frame under a 40 px note at its top.
const AREA = { left: 300, top: 44, right: 1300, bottom: 844 };
const TOP = { left: 300, top: 0, right: 1300, bottom: 44 };
const frameOf = (rect) => ({ ...rect, top: rect.top + 40 });
const pane = (id, rect, { takes = true, opens = true } = {}) => ({ pane: id, rect, frame: frameOf(rect), takes, opens });
const one = (options = {}, scene = {}) => ({ split: false, panes: [pane("a", AREA, options)], top: TOP, tab: true, insert: true, open: true, ...scene });
const Y = 400;

await check("one pane, a Gallery document: the edges open beside, 28% each, the middle is the page's", () => {
  assert.equal(EDGE, 0.28);
  const halves = halvesOf(AREA);
  assert.deepEqual(halves.left, { left: 300, top: 44, right: 799.5, bottom: 844 });
  assert.deepEqual(halves.right, { left: 800.5, top: 44, right: 1300, bottom: 844 });
  // as a split lays them out (ReportView.tsx: the left pane calc((100% - 1px) * 0.5), not rounded): 1010 wide, 504.5 and 504.5
  const wide = halvesOf({ left: 270, top: 44, right: 1280, bottom: 800 });
  assert.equal(wide.left.right - wide.left.left, 504.5);
  assert.equal(wide.right.left, 270 + 504.5 + 1);
  assert.deepEqual(dropZoneAt(300, Y, one()), { kind: "side", side: "left", box: halves.left });
  assert.deepEqual(dropZoneAt(579, Y, one()), { kind: "side", side: "left", box: halves.left });
  assert.deepEqual(dropZoneAt(580, Y, one()), { kind: "insert", pane: "a" });
  assert.deepEqual(dropZoneAt(1019, Y, one()), { kind: "insert", pane: "a" });
  assert.deepEqual(dropZoneAt(1020, Y, one()), { kind: "side", side: "right", box: halves.right });
  assert.deepEqual(dropZoneAt(1299, Y, one()), { kind: "side", side: "right", box: halves.right });
  assert.equal(dropZoneAt(1300, Y, one()), null, "past the area");
  // the middle above the frame (a note over the page): the page cannot be told there, so the halves as for a page that takes none
  assert.deepEqual(dropZoneAt(799, 60, one()), { kind: "side", side: "left", box: halves.left });
  assert.deepEqual(dropZoneAt(801, 60, one()), { kind: "side", side: "right", box: halves.right });
  // the edge above the frame: still beside (the zone is the pane's)
  assert.equal(dropZoneAt(320, 60, one()).kind, "side");
});

await check("one pane too narrow for two (folds): the box is the whole pane, either side", () => {
  const narrow = { left: 270, top: 44, right: 900, bottom: 800 };
  const scene = { split: false, folds: true, panes: [pane("a", narrow)], top: { ...TOP, left: 270, right: 900 }, tab: true, insert: true, open: true };
  assert.deepEqual(dropZoneAt(300, Y, scene), { kind: "side", side: "left", box: narrow });
  assert.deepEqual(dropZoneAt(880, Y, scene), { kind: "side", side: "right", box: narrow });
  assert.deepEqual(dropZoneAt(585, Y, scene), { kind: "insert", pane: "a" });
  const md = { ...scene, panes: [pane("a", narrow, { takes: false })] };
  assert.deepEqual(dropZoneAt(500, Y, md), { kind: "side", side: "left", box: narrow });
  assert.deepEqual(dropZoneAt(700, Y, md), { kind: "side", side: "right", box: narrow });
});

await check("one pane, a page that takes no page block (Markdown, PDF, a picture, a web page, code, a sheet): halves", () => {
  const halves = halvesOf(AREA);
  const md = one({ takes: false });
  assert.deepEqual(dropZoneAt(310, Y, md), { kind: "side", side: "left", box: halves.left });
  assert.deepEqual(dropZoneAt(799, Y, md), { kind: "side", side: "left", box: halves.left });
  assert.deepEqual(dropZoneAt(800, Y, md), { kind: "side", side: "right", box: halves.right });
  assert.deepEqual(dropZoneAt(1290, Y, md), { kind: "side", side: "right", box: halves.right });
  // a Gallery document whose page is not connected yet takes none: halves the same
  assert.deepEqual(dropZoneAt(700, Y, one({ takes: false })), { kind: "side", side: "left", box: halves.left });
});

await check("one pane showing the page dragged: no side, the insert over the whole frame", () => {
  const self = one({ opens: false });
  assert.deepEqual(dropZoneAt(310, Y, self), { kind: "insert", pane: "a" });
  assert.deepEqual(dropZoneAt(1290, Y, self), { kind: "insert", pane: "a" });
  assert.equal(dropZoneAt(310, 60, self), null, "above the frame: nothing");
  assert.equal(dropZoneAt(500, Y, one({ opens: false, takes: false })), null, "its Markdown: nothing at all");
});

await check("a row that opens nothing and inserts nothing (a folder's): nothing anywhere", () => {
  const none = one({}, { open: false, insert: false, tab: false });
  for (const x of [310, 800, 1290]) assert.equal(dropZoneAt(x, Y, none), null);
  assert.equal(dropZoneAt(800, 20, none), null);
  // one that inserts but opens nothing (as no row is today): the insert alone, over the frame
  assert.deepEqual(dropZoneAt(310, Y, one({}, { open: false })), { kind: "insert", pane: "a" });
});

await check("a row the page cannot take (insert false) over a Gallery document's middle: the halves (nowhere nothing); its edges still beside", () => {
  const scene = one({}, { insert: false });
  assert.deepEqual(dropZoneAt(700, Y, scene), { kind: "side", side: "left", box: halvesOf(AREA).left });
  assert.deepEqual(dropZoneAt(900, Y, scene), { kind: "side", side: "right", box: halvesOf(AREA).right });
  assert.equal(dropZoneAt(310, Y, scene).kind, "side");
});

await check("the top: a tab, but not for the page the active tab shows", () => {
  assert.deepEqual(dropZoneAt(800, 20, one()), { kind: "tab", box: TOP });
  assert.equal(dropZoneAt(800, 20, one({}, { tab: false })), null);
  assert.equal(dropZoneAt(800, 20, one({}, { top: null })), null, "no top bar taking room (a full-page database's): nothing");
});

await check("split: the pane under the pointer, its own rules", () => {
  const left = { left: 300, top: 44, right: 800, bottom: 844 };
  const right = { left: 801, top: 44, right: 1300, bottom: 844 };
  const scene = (a = {}, b = {}) => ({ split: true, panes: [pane("a", left, a), pane("b", right, b)], top: TOP, tab: true, insert: true, open: true });
  // a Gallery pane: edges (28% of its own width: 140) the pane, the middle its page
  assert.deepEqual(dropZoneAt(310, Y, scene()), { kind: "pane", pane: "a", box: left });
  assert.deepEqual(dropZoneAt(439, Y, scene()), { kind: "pane", pane: "a", box: left });
  assert.deepEqual(dropZoneAt(440, Y, scene()), { kind: "insert", pane: "a" });
  assert.deepEqual(dropZoneAt(700, Y, scene()), { kind: "pane", pane: "a", box: left }, "its inner edge: that pane too");
  assert.deepEqual(dropZoneAt(1000, Y, scene()), { kind: "insert", pane: "b" });
  // a pane that takes no page block: all of it
  assert.deepEqual(dropZoneAt(1000, Y, scene({}, { takes: false })), { kind: "pane", pane: "b", box: right });
  assert.deepEqual(dropZoneAt(810, Y, scene({}, { takes: false })), { kind: "pane", pane: "b", box: right });
  // a pane the page cannot open in (it or the other shows it): its insert alone
  assert.deepEqual(dropZoneAt(310, Y, scene({ opens: false })), { kind: "insert", pane: "a" });
  assert.equal(dropZoneAt(1000, Y, scene({}, { opens: false, takes: false })), null);
  // folded: only the focus pane shown, the whole area that pane's
  const folded = { split: true, panes: [pane("b", AREA, { takes: false })], top: TOP, tab: true, insert: true, open: true };
  assert.deepEqual(dropZoneAt(500, Y, folded), { kind: "pane", pane: "b", box: AREA });
});

await check("sameZone", () => {
  const halves = halvesOf(AREA);
  assert.equal(sameZone(null, null), true);
  assert.equal(sameZone(null, { kind: "insert", pane: "a" }), false);
  assert.equal(sameZone({ kind: "insert", pane: "a" }, { kind: "insert", pane: "a" }), true);
  assert.equal(sameZone({ kind: "insert", pane: "a" }, { kind: "insert", pane: "b" }), false);
  assert.equal(sameZone({ kind: "side", side: "left", box: halves.left }, { kind: "side", side: "left", box: { ...halves.left } }), true);
  assert.equal(sameZone({ kind: "side", side: "left", box: halves.left }, { kind: "side", side: "right", box: halves.right }), false);
  assert.equal(sameZone({ kind: "tab", box: TOP }, { kind: "tab", box: { ...TOP, right: 1200 } }), false);
});

if (failed) throw new Error(`drop zones: ${failed} failed`);
console.log("drop-zones: ok");
