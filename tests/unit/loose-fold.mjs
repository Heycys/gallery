import "./workspace-env.mjs";
import assert from "node:assert/strict";

// The sidebar's 临时文件 (src/workbench/app/features/sidebar/looseFold.ts, docs/workbench.md "The sidebar"; the rows themselves are
// SidebarLoose.tsx, the scenario `tempFiles` drives them in the browser). Until 0.5.2 this section was 单独打开的文件: every file opened
// by itself stayed, the ones there first by name, those gone last, more than ten folded behind 另外 N 个. The user's notes of 2026-12-20
// (排查记录 3.2: three copies of Flow removed were still three rows side by side, which of them was gone not to be seen; 3.3 and 03 §1:
// make it a list of the files last opened) made it the server's list of recent files (src/shared/recent-files.mjs, at most its limit),
// so this holds the new rules: the order is the list's (the newest first; a file the list does not name not drawn, a key the rows do not
// have skipped, rows of one name each their own); the ones whose files are gone are not among the others but behind one row
// (N 个找不到的文件), drawn after a click (and 收起), the one being looked at drawn all the same. The limits are recent-files.mjs's
// (tests/unit/recent-files.mjs holds them equal).

const { TEMP_DEFAULT, TEMP_LIMITS, foldLoose, orderLoose } = await import("../../src/workbench/app/features/sidebar/looseFold.ts");

const row = (n, there = true, name = `f${n}`) => ({ key: `fp-${String(n).padStart(26, "a")}`, slug: `~r${n}/${name}`, there, n });
const keys = (...ns) => ns.map((n) => `fp-${String(n).padStart(26, "a")}`);
const ns = (list) => list.map((item) => item.n);

assert.equal(TEMP_DEFAULT, 10, "ten by default (排查记录 3.3)");
assert.ok(TEMP_LIMITS.includes(5) && TEMP_LIMITS.includes(10), "设置上限数量 offers five and ten (the acceptance's)");

// ---------- the order: the list's ----------
const items = [row(1), row(2), row(3), row(4)];
assert.deepEqual(ns(orderLoose(items, keys(3, 1, 4, 2))), [3, 1, 4, 2], "the list's order (the newest first), not the rows'");
assert.deepEqual(ns(orderLoose(items, keys(4, 2))), [4, 2], "a row the list does not name (past its limit, an Agent's) not drawn");
assert.deepEqual(ns(orderLoose(items, keys(9, 2, 8))), [2], "a key no row has (not read yet) skipped");
assert.deepEqual(ns(orderLoose(items, [])), [], "an empty list: none");
assert.deepEqual(ns(orderLoose([], keys(1, 2))), [], "no rows: none");
orderLoose(items, keys(4, 3, 2, 1));
assert.deepEqual(ns(items), [1, 2, 3, 4], "the rows given are not changed");
// 排查记录 3.2: three copies of one name are three files, three ids: never one row.
const flows = [row(1, false, "Flow.html"), row(2, false, "Flow.html"), row(3, false, "Flow.html")];
assert.equal(orderLoose(flows, keys(1, 2, 3)).length, 3, "three rows of one name: three rows");

// ---------- what is drawn: the ones there; the ones gone behind a row ----------
const all = (rows) => rows.every((each) => each.there);
let folded = foldLoose(orderLoose(items, keys(1, 2, 3, 4)), null, false);
assert.deepEqual([ns(folded.rows), folded.hidden, folded.missing], [[1, 2, 3, 4], 0, 0], "all there: all drawn, no row behind");
assert.ok(all(folded.rows));
const mixed = orderLoose([row(1), row(2, false), row(3), row(4, false), row(5)], keys(5, 4, 3, 2, 1));
folded = foldLoose(mixed, null, false);
assert.deepEqual([ns(folded.rows), folded.hidden, folded.missing], [[5, 3, 1], 2, 2], "two gone: the three there in the list's order, two behind 2 个找不到的文件");
const opened = foldLoose(mixed, null, true);
assert.deepEqual([ns(opened.rows), opened.hidden, opened.missing], [[5, 3, 1, 4, 2], 0, 2], "opened: the gone ones after the others, in the list's order; 收起 at the end");
// The one being looked at, gone: drawn folded as well, after the ones there; the row behind says one fewer.
const looked = foldLoose(mixed, "~r2/f2", false);
assert.deepEqual([ns(looked.rows), looked.hidden, looked.missing], [[5, 3, 1, 2], 1, 2], "the one gone being looked at: drawn, 1 个找不到的文件 behind");
const lookedThere = foldLoose(mixed, "~r3/f3", false);
assert.deepEqual([ns(lookedThere.rows), lookedThere.hidden], [[5, 3, 1], 2], "one there being looked at: nothing more");
assert.deepEqual(ns(foldLoose(mixed, "~nothing/here", false).rows), [5, 3, 1], "a key that is no row's: as with none");
const allGone = foldLoose(orderLoose(flows, keys(3, 2, 1)), null, false);
assert.deepEqual([allGone.rows.length, allGone.hidden], [0, 3], "the three Flow copies gone: no row among the others, 3 个找不到的文件");
assert.deepEqual(ns(foldLoose(orderLoose(flows, keys(3, 2, 1)), null, true).rows), [3, 2, 1], "…opened: the three, each its own row");

console.log("loose-fold: all passed");
