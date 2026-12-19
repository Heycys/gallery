import v8 from "node:v8";
import vm from "node:vm";

// The collection the server asks for after a large release: the process's gc where it
// has one, else the one V8 gives a separate context. No collection is required for
// correctness. Do not leave the flag enabled for any subsequently created contexts.
let collector;
export function collectGarbage(options) {
  if (collector === undefined) {
    collector = typeof globalThis.gc === "function" ? globalThis.gc : null;
    if (!collector) {
      try {
        v8.setFlagsFromString("--expose-gc");
        try {
          collector = vm.runInNewContext("gc");
        } finally {
          v8.setFlagsFromString("--no-expose-gc");
        }
      } catch {
        collector = null;
      }
    }
  }
  return options ? collector?.(options) : collector?.();
}

// One per isolate, across all the folders. Large pages already have a grace period before the
// last listener's caches go. Once they do, also wait for a quiet interval in this isolate.
// A collection can run for tens of ms, including one scheduled with execution: "async".
let waiting;
export function deferPageCollection() {
  waiting?.refresh();
}

export function afterLargePage() {
  if (waiting) return deferPageCollection();
  waiting = setTimeout(() => {
    waiting = null;
    // A normal major collection may leave hundreds of MiB committed to V8 after the trees
    // are gone. On a large heap ask it to compact and return spare pages as well.
    const heap = v8.getHeapStatistics();
    if (heap.total_heap_size < 160 * 2 ** 20) return;
    try {
      collectGarbage({ type: "major", execution: "async", flavor: "last-resort" })?.catch(() => {});
    } catch {
      // A runtime without this optional collector reclaims the caches on its own.
    }
  }, 1500);
  waiting.unref?.();
}
