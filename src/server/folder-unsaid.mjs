// The files of a folder the disk said nothing of (../shared/there.mjs UNSAID; docs/folders.md "Three answers"), looked at again a
// little later: a lock is let go, an antivirus is done, a file on its way out is gone. A folder's runtime makes one: what each round of
// its reconcile could not say (the registry's `unsaid`) is asked again AGAIN_AFTER ms after it was first not said, and at each read of the
// whole folder; no more than that, so that a file nobody may read never keeps the folder busy.

/** When a path nothing was said of is looked at again (ms after it first was not). */
export const AGAIN_AFTER = Object.freeze([1000, 5000, 30_000]);

/** `again(paths)`: looks at those paths once more (the runtime's news of them). `after`: AGAIN_AFTER, the tests' own. */
export function createUnsaid({ again, after = AGAIN_AFTER }) {
  const since = new Map(); // path -> { at (when it was first not said), tries, silent (nothing is said of it itself: not one that waits for another) }
  let timer = null;
  let closed = false;
  const dueAt = ({ at, tries }) => (tries < after.length ? at + after[tries] : Infinity);
  const plan = () => {
    clearTimeout(timer);
    timer = null;
    const next = Math.min(Infinity, ...[...since.values()].map(dueAt));
    if (closed || next === Infinity) return;
    timer = setTimeout(() => {
      const now = Date.now();
      const paths = [];
      for (const [relative, each] of since) {
        if (dueAt(each) > now) continue;
        while (dueAt(each) <= now) each.tries += 1;
        paths.push(relative);
      }
      plan();
      if (paths.length) again(paths);
    }, Math.max(0, next - Date.now()) + 1);
    timer.unref?.();
  };
  return {
    /**
     * A round that looked at `looked` (a Set; null: the whole folder) could not say `paths`: those are asked again, what it could say is not.
     * `silent`: those of `paths` nothing is said of themselves (the others wait for them).
     */
    told(paths, looked = null, silent = paths) {
      const now = new Set(paths);
      const quiet = new Set(silent);
      for (const relative of [...since.keys()]) if (!now.has(relative) && (looked === null || looked.has(relative))) since.delete(relative);
      for (const relative of now) {
        if (!since.has(relative)) since.set(relative, { at: Date.now(), tries: 0 });
        since.get(relative).silent = quiet.has(relative);
      }
      plan();
    },
    /**
     * The paths to look at along with news of `named` (a Set), which may be of one alone of two that changed places, or of a folder above one
     * alone: those nothing is said of themselves while they are asked again, and, once they no longer are, the ones below a path named.
     */
    silent(named) {
      const below = (relative) => {
        for (let at = relative.lastIndexOf("/"); at > 0; at = relative.lastIndexOf("/", at - 1)) if (named.has(relative.slice(0, at))) return true;
        return false;
      };
      return [...since].filter(([relative, each]) => each.silent && !named.has(relative) && (dueAt(each) !== Infinity || below(relative))).map(([relative]) => relative);
    },
    /** The paths nothing is said of now. */
    paths: () => [...since.keys()],
    /** Those of them asked again still (AGAIN_AFTER not over): whose file each is hangs on a look to come. */
    asked: () => [...since].filter(([, each]) => dueAt(each) !== Infinity).map(([relative]) => relative),
    close() {
      closed = true;
      clearTimeout(timer);
      since.clear();
    },
  };
}
