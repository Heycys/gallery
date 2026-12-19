import assert from "node:assert/strict";
import { FROZEN_ROOM, frozenCount, frozenEdge, frozenFits, frozenLefts, frozenMost } from "../../src/shared/grid/freeze.mjs";

// A table's first columns that stay as it scrolls sideways (src/shared/grid/freeze.mjs; docs/render.md "A table's columns
// that stay", docs/folders.md "CSV and JSONL"): where each sticks, how far they reach, whether they fit in a view and how
// many stand still in it, and how wide a frozen column may be dragged. A database's table and a data file's use the same
// rules; whoever asks gives the widths of the columns it draws, so a hidden column is never counted.

// A database's: 32px of row handles, the title's 240 and two of 160.
const db = { widths: [240, 160, 160], lead: 32 };

// 1. Where each sticks, and how far they reach.
assert.deepEqual(frozenLefts(0, db), []);
assert.deepEqual(frozenLefts(1, db), [32]);
assert.deepEqual(frozenLefts(3, db), [32, 272, 432]);
assert.deepEqual(frozenLefts(9, db), [32, 272, 432], "no more than there are columns");
assert.equal(frozenEdge(0, db), 32, "none: the lead alone");
assert.equal(frozenEdge(2, db), 432);
assert.equal(frozenEdge(9, db), 592);
assert.equal(frozenEdge(-1, db), 32, "less than none: none");
// A data file's: its row numbers a fractional width.
assert.deepEqual(frozenLefts(2, { widths: [150, 210], lead: 44.5 }), [44.5, 194.5]);
assert.equal(frozenEdge(2, { widths: [150, 210], lead: 44.5 }), 404.5);

// 2. Whether they fit: FROZEN_ROOM px left for the others at least.
assert.equal(FROZEN_ROOM, 120);
assert.equal(frozenFits(2, { ...db, room: 432 + FROZEN_ROOM }), true, "exactly the room left");
assert.equal(frozenFits(2, { ...db, room: 432 + FROZEN_ROOM - 1 }), false, "a px short");
assert.equal(frozenFits(1, { ...db, room: 391 }), false, "the title alone, a narrow view");
assert.equal(frozenFits(1, { ...db, room: 392 }), true);
assert.equal(frozenFits(3, { ...db, room: 0 }), true, "a view not laid out yet (no width): they fit");
assert.equal(frozenFits(0, { ...db, room: 10 }), true, "none always fits");
assert.equal(frozenFits(9, { ...db, room: 592 + FROZEN_ROOM }), true, "more than there are: all of them");

// 3. How many stand still: what the view wants, no more than there are columns, none where they do not fit.
assert.equal(frozenCount(1, { ...db, room: 1000 }), 1);
assert.equal(frozenCount(2, { ...db, room: 1000 }), 2);
assert.equal(frozenCount(0, { ...db, room: 1000 }), 0);
assert.equal(frozenCount(7, { ...db, room: 1000 }), 3, "no more than there are columns");
assert.equal(frozenCount(2, { ...db, room: 551 }), 0, "two do not fit: none stands still (not one)");
assert.equal(frozenCount(2, { ...db, room: 552 }), 2);
assert.equal(frozenCount(1.7, { ...db, room: 1000 }), 1, "a whole number");
assert.equal(frozenCount(-2, { ...db, room: 1000 }), 0);
assert.equal(frozenCount("x", { ...db, room: 1000 }), 0);
assert.equal(frozenCount(1, { widths: [], lead: 32, room: 1000 }), 0, "no columns: none");
assert.equal(frozenCount(3, { ...db, room: 0 }), 3, "not laid out yet: as wanted");

// 4. Hidden columns are not counted: the count is of the widths given (the columns shown, in their order). A view freezing
// 2 of [title, hidden 400, 160] shows [title, 160]: those two reach 432, not the 672 the hidden one would make.
const shown = { widths: [240, 160], lead: 32 };
assert.equal(frozenEdge(2, shown), 432);
assert.equal(frozenCount(2, { ...shown, room: 600 }), 2);
assert.equal(frozenCount(2, { widths: [240, 400, 160], lead: 32, room: 600 }), 0, "with the hidden one counted, too wide");

// 5. How wide a frozen column may be dragged: the frozen ones still fitting, the least the column may be at the least.
// Room 800, two frozen (240 and 160, 32 before): the first may be 800 - 120 - 32 - 160 = 488.
assert.equal(frozenMost(0, 2, { ...db, room: 800 }), 488);
assert.equal(frozenFits(2, { widths: [488, 160], lead: 32, room: 800 }), true, "at its most they fit");
assert.equal(frozenFits(2, { widths: [489, 160], lead: 32, room: 800 }), false, "a px more they do not");
assert.equal(frozenMost(1, 2, { ...db, room: 800 }), 408);
assert.equal(frozenMost(0, 2, { ...db, room: 300, least: 120 }), 120, "no room: the least");
// A fractional lead floors (a data file's 44.5px of row numbers): rounded up it would no longer fit.
const most = frozenMost(0, 1, { widths: [150], lead: 44.5, room: 700, least: 60 });
assert.equal(most, 535);
assert.equal(frozenFits(1, { widths: [most], lead: 44.5, room: 700 }), true);

console.log("grid-freeze: ok");
