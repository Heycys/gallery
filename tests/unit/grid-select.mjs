import assert from "node:assert/strict";
import { allCells, areaOf, cellClass, cellCount, clampSelection, isMany, keyStep, moveSelection, oneCell, pastePlan } from "../../src/shared/grid/select.mjs";

// A table's selected cells worked out (src/shared/grid/select.mjs; docs/render.md "A table's controls"): the range, how a
// cell shows, the keys' moves and where a paste lands. A database's table and a data file's go by the same rules.

// 1. The range, top left to bottom right, whichever way it was dragged.
assert.equal(areaOf(null), null);
assert.deepEqual(areaOf({ r0: 4, c0: 3, r1: 1, c1: 0 }), { top: 1, bottom: 4, left: 0, right: 3 });
assert.equal(isMany(areaOf(oneCell(2, 2))), false);
assert.equal(isMany(areaOf({ r0: 2, c0: 2, r1: 2, c1: 3 })), true);
assert.equal(cellCount(areaOf({ r0: 0, c0: 0, r1: 2, c1: 1 })), 6);
assert.equal(cellCount(null), 0);
assert.deepEqual(allCells(5, 3), { r0: 0, c0: 0, r1: 4, c1: 2 });

// 2. Kept within the rows and columns shown: none where there are none; a row picked by its handle is a range once kept.
assert.deepEqual(clampSelection({ r0: 9, c0: 1, r1: 12, c1: 7 }, 10, 4), { r0: 9, c0: 1, r1: 9, c1: 3 });
assert.equal(clampSelection(oneCell(0, 0), 0, 4), null, "no rows: none");
assert.equal(clampSelection(oneCell(0, 0), 3, 0), null, "no columns: none");
assert.equal(clampSelection(null, 3, 3), null);
assert.equal(clampSelection({ r0: 1, c0: 0, r1: 1, c1: 2, row: true }, 3, 3).row, undefined);

// 3. How a cell shows: the keys' cell framed, the others of a range lit; a row picked lit across, its cell framed too.
const range = { r0: 1, c0: 1, r1: 2, c1: 2 };
assert.equal(cellClass(range, 2, 2), " in-sel cursor");
assert.equal(cellClass(range, 1, 1), " in-sel");
assert.equal(cellClass(range, 0, 1), "");
assert.equal(cellClass(oneCell(3, 0), 3, 0), " cursor", "one cell: framed, not lit");
assert.equal(cellClass({ r0: 3, c0: 0, r1: 3, c1: 2, row: true }, 3, 1), " in-sel");
assert.equal(cellClass(null, 0, 0), "");

// 4. The keys: a step, to the end with Ctrl or ⌘, Shift grows the range; Tab beside, never growing.
assert.deepEqual(keyStep("ArrowDown"), { dr: 1, dc: 0, extend: false });
assert.deepEqual(keyStep("ArrowUp", { shift: true }), { dr: -1, dc: 0, extend: true });
assert.equal(keyStep("ArrowRight", { mod: true }).dc > 1000, true);
assert.deepEqual(keyStep("Tab", { shift: true }), { dr: 0, dc: -1, extend: false });
assert.equal(keyStep("Enter"), null);
assert.deepEqual(moveSelection(null, 1, 0, false, 5, 3), oneCell(1, 0), "none: from the first");
assert.deepEqual(moveSelection(oneCell(4, 2), 1, 1, false, 5, 3), oneCell(4, 2), "not past the last");
assert.deepEqual(moveSelection(oneCell(2, 1), 9999, 0, true, 5, 3), { r0: 2, c0: 1, r1: 4, c1: 1 }, "Ctrl+Shift+↓: to the last row, grown");
assert.deepEqual(moveSelection({ r0: 0, c0: 0, r1: 2, c1: 2 }, 0, -1, false, 5, 3), oneCell(2, 1), "an arrow alone: one cell again");

// 5. Where a paste lands.
const block = [["a", "b"], ["c", "d"]];
// From the selection's top left, as far as the columns go.
let plan = pastePlan(block, { sel: { r0: 1, c0: 2, r1: 0, c1: 2 }, rows: 5, columns: 3 });
assert.deepEqual(plan.cells, [{ r: 0, c: 2, text: "a" }, { r: 1, c: 2, text: "c" }]);
assert.deepEqual({ start: plan.start, tall: plan.tall, wide: plan.wide, added: plan.added }, { start: { r: 0, c: 2 }, tall: 2, wide: 1, added: 0 });
// Past the last row: rows put after it, the cells theirs.
plan = pastePlan(block, { sel: oneCell(4, 0), rows: 5, columns: 3 });
assert.equal(plan.added, 1);
assert.deepEqual(plan.cells.map((cell) => [cell.r, cell.c]), [[4, 0], [4, 1], [5, 0], [5, 1]]);
// None put in where the table takes no rows so (grouped): the lines past the last left out.
plan = pastePlan(block, { sel: oneCell(4, 0), rows: 5, columns: 3, addRows: false });
assert.equal(plan.added, 0);
assert.deepEqual(plan.cells.map((cell) => cell.r), [4, 4]);
// Nothing selected: under the last row.
plan = pastePlan([["x"]], { rows: 2, columns: 3 });
assert.deepEqual(plan.cells, [{ r: 2, c: 0, text: "x" }]);
assert.equal(plan.added, 1);
// One value over a range of several: every cell of it.
plan = pastePlan([["x"]], { sel: { r0: 0, c0: 0, r1: 1, c1: 1 }, rows: 5, columns: 3 });
assert.equal(plan.cells.length, 4);
assert.ok(plan.cells.every((cell) => cell.text === "x"));
// In a cell being edited: from that cell on, whatever is selected.
plan = pastePlan([["x"]], { sel: { r0: 0, c0: 0, r1: 1, c1: 1 }, at: { r: 3, c: 1 }, rows: 5, columns: 3 });
assert.deepEqual(plan.cells, [{ r: 3, c: 1, text: "x" }]);
assert.equal(pastePlan([], { rows: 1, columns: 1 }), null);
assert.equal(pastePlan(null, { rows: 1, columns: 1 }), null);

console.log("Checked a table's selection: its range, how a cell shows, the keys' moves and where a paste lands.");
