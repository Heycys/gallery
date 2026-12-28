// Long work of the server's thread done a stretch at a time, everything else that waits having its turn between two (docs/folders.md
// "Editing a workbook"): one thread answers every page and every folder, and the longest stretch is what all of them wait for.

/** How long at a stretch (ms). */
export const STRETCH = 8;
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Generator `work` run to its end, a stretch at a time: what it returns. It yields wherever it may be left for a moment, whatever it yields. */
export async function inTurns(work, { stretch = STRETCH, pause = turn } = {}) {
  let since = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - since < stretch) continue;
    await pause();
    since = performance.now();
  }
}
