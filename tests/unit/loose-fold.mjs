import "./workspace-env.mjs";
import assert from "node:assert/strict";

// The sidebar's 单独打开的文件 folded (src/workbench/app/features/sidebar/looseFold.ts, docs/workbench.md "The sidebar"; the rows themselves
// are SidebarLoose.tsx, the scenario `looseFold` drives them in the browser): the order (what is there first, what is not at the end, each
// in its own order) and what is shown folded (the first LOOSE_SHOWN and the one being looked at, how many are behind the 另外 N 个 row).

const { LOOSE_SHOWN, foldLoose, orderLoose } = await import("../../src/workbench/app/features/sidebar/looseFold.ts");

const row = (n, there = true) => ({ slug: `~r${n}/f${n}`, there, n });
const rows = (count) => Array.from({ length: count }, (_, index) => row(index + 1));
const ns = (list) => list.map((item) => item.n);

assert.equal(LOOSE_SHOWN, 10, "ten rows folded (the plan: more than 10 shows 10 and 另外 N 个)");

// ---------- the order ----------
assert.deepEqual(ns(orderLoose([row(1), row(2, false), row(3), row(4, false), row(5)])), [1, 3, 5, 2, 4], "the ones not there last, each side in its own order");
assert.deepEqual(ns(orderLoose([row(1, false), row(2, false)])), [1, 2], "all gone: as they were");
assert.deepEqual(ns(orderLoose([])), [], "none");
const given = [row(2), row(1, false)];
orderLoose(given);
assert.deepEqual(ns(given), [2, 1], "the list given is not changed");

// ---------- folded or not ----------
for (const count of [0, 1, 9, 10]) {
  const folded = foldLoose(rows(count), null, false);
  assert.deepEqual(ns(folded.rows), ns(rows(count)), `${count} rows: all shown`);
  assert.equal(folded.hidden, 0, `${count} rows: nothing behind a row`);
}
const twelve = foldLoose(rows(12), null, false);
assert.deepEqual(ns(twelve.rows), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "12 rows: the first 10");
assert.equal(twelve.hidden, 2, "…and 2 behind 另外 2 个");
assert.deepEqual(ns(foldLoose(rows(12), null, true).rows), ns(rows(12)), "opened: all 12");
assert.equal(foldLoose(rows(12), null, true).hidden, 0, "opened: no row behind");
assert.equal(foldLoose(rows(11), null, false).hidden, 1, "11 rows: 10 and 另外 1 个");

// The one being looked at stays in sight, after the first ten, in its own order.
const looked = foldLoose(rows(12), "~r12/f12", false);
assert.deepEqual(ns(looked.rows), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12], "the 12th being looked at: shown folded as well");
assert.equal(looked.hidden, 1, "…and one behind the row");
assert.deepEqual(ns(foldLoose(rows(12), "~r5/f5", false).rows), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "one of the first ten being looked at: nothing more");
assert.equal(foldLoose(rows(11), "~r11/f11", false).hidden, 0, "11 rows, the 11th being looked at: all shown, no 另外 0 个 row");
assert.deepEqual(ns(foldLoose(rows(12), "~nothing/here", false).rows), ns(rows(12)).slice(0, 10), "a key that is no row's: as with none");
assert.deepEqual(ns(foldLoose(rows(30), "~r30/f30", false).rows), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 30]);
assert.equal(foldLoose(rows(30), "~r30/f30", false).hidden, 19);

// What is not there is last, so folded it is what goes behind the row (the one being looked at excepted).
const mixed = orderLoose([...rows(8), row(9, false), row(10), row(11), row(12, false)]);
assert.deepEqual(ns(mixed), [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 9, 12]);
assert.deepEqual(ns(foldLoose(mixed, null, false).rows), [1, 2, 3, 4, 5, 6, 7, 8, 10, 11], "two missing, the rest folded: the ones there first");
assert.deepEqual(ns(foldLoose(mixed, "~r12/f12", false).rows), [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12], "…a missing one being looked at shown");
const custom = foldLoose(rows(5), null, false, 3);
assert.deepEqual([ns(custom.rows), custom.hidden], [[1, 2, 3], 2], "another limit");

console.log("loose-fold: all passed");
