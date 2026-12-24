// A pass over many things on the server (every document of a folder of a hundred thousand files), taken a few milliseconds at a time, so
// that what else it is asked meanwhile (a page, a keystroke's save) waits for no more than one of them. Pure but for the clock.

/** How long one slice is (ms). */
export const SLICE = 8;

/**
 * The pauses of one pass: `if (breath.due()) await breath.taken();` in its loop. due() looks at the clock every 32nd time it is asked, so
 * that a pass of cheap steps pays nothing for asking; one of dear steps asks due(true).
 */
export function breather(slice = SLICE) {
  let until = performance.now() + slice;
  let asked = 0;
  return {
    due: (dear = false) => (++asked % 32 === 0 || dear) && performance.now() >= until,
    taken: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      until = performance.now() + slice;
    },
  };
}

/** `jobs` each run by `run` (one that throws answers null), `atOnce` at a time: their answers in their order. `stopped()`: no more begun. */
export async function inTurns(jobs, run, { atOnce = 8, stopped = () => false } = {}) {
  const answers = new Array(jobs.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length && !stopped()) {
      const at = next++;
      answers[at] = await Promise.resolve(jobs[at]).then(run).catch(() => null);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, jobs.length) }, worker));
  return answers;
}

/**
 * The first `most` of `list` as `compare` orders them, in that order, `list` left as it is: what sorting all of it and taking its head gives
 * (`compare` tells any two apart), at the cost of one look at each and a sort of the few. Taken in slices.
 */
export async function firstOf(list, most, compare) {
  const heap = []; // the first so far, the last of them at the top
  const later = (a, b) => compare(heap[a], heap[b]) > 0;
  const swap = (a, b) => ([heap[a], heap[b]] = [heap[b], heap[a]]);
  const breath = breather();
  for (const each of list) {
    if (heap.length < most) {
      let at = heap.push(each) - 1;
      for (let up = (at - 1) >> 1; at > 0 && later(at, up); at = up, up = (at - 1) >> 1) swap(at, up);
    } else if (most > 0 && compare(each, heap[0]) < 0) {
      heap[0] = each;
      for (let at = 0; ; ) {
        let last = at;
        for (const down of [2 * at + 1, 2 * at + 2]) if (down < heap.length && later(down, last)) last = down;
        if (last === at) break;
        swap(at, last);
        at = last;
      }
    }
    if (breath.due()) await breath.taken();
  }
  return heap.sort(compare);
}
