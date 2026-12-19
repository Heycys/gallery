import "./workspace-env.mjs";
import assert from "node:assert/strict";
import v8 from "node:v8";

// A private module instance, so the test collector is never shared with other units.
const { afterLargePage, deferPageCollection } = await import("../../src/shared/released-heap.mjs?timer-test");
const original = { timer: globalThis.setTimeout, heap: v8.getHeapStatistics, gc: Object.getOwnPropertyDescriptor(globalThis, "gc") };
let size = 256;
let fires = 0, delayed = 0, unref = 0;
const calls = [];
let run;
try {
  // All replacements are synchronous and put back before this turn of the event loop ends.
  globalThis.setTimeout = (fn, delay) => {
    assert.equal(delay, 1500);
    fires++;
    run = fn;
    return { unref() { unref++; }, refresh() { delayed++; } };
  };
  v8.getHeapStatistics = () => ({ total_heap_size: size * 2 ** 20, used_heap_size: 64 * 2 ** 20 });
  globalThis.gc = (options) => { calls.push(options); };
  deferPageCollection();
  assert.equal(fires, 0, "most requests have no timer to start");
  afterLargePage();
  afterLargePage();
  deferPageCollection();
  assert.deepEqual([fires, unref, delayed], [1, 1, 2], "coalesce releases, let new requests push the deadline back");
  assert.equal(calls.length, 0);
  run();
  assert.deepEqual(calls, [{ type: "major", execution: "async", flavor: "last-resort" }], "a large space even after most objects are gone");
  deferPageCollection();
  assert.equal(delayed, 2, "a spent request is never revived");
  afterLargePage();
  size = 96;
  run();
  assert.equal(calls.length, 1, "a heap that shrank in the meantime needs no collection");
  assert.equal(unref, 2);
} finally {
  globalThis.setTimeout = original.timer;
  v8.getHeapStatistics = original.heap;
  if (original.gc) Object.defineProperty(globalThis, "gc", original.gc);
  else delete globalThis.gc;
}
console.log("Checked that returning spare heap pages waits for a quiet interval, once per batch of large releases.");
