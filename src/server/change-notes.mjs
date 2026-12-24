// What changed of a set of things, noted by their ids as it changes, so that who keeps something worked out of them goes over what changed
// since it last looked and never over all of them (docs/folders.md "The tree's index"): a folder's records (./file-registry.mjs), the
// formats its .html files are found to be (./html-detect.mjs), the hints of their first 8 KB (./folder-runtime.mjs).
//
// Any number of readers, each with the `version` it read last: nothing is taken from one by another. The oldest notes are let go past
// `kept`, half of them at once; since() of a version before them is null: everything may have changed.

/** How many changes are kept at the least. */
export const NOTES_KEPT = 100_000;

/** `kept()`: how many changes are kept at the most now (more for more things: a change of each of them twice over is worth keeping). */
export function createChangeNotes({ kept = () => NOTES_KEPT } = {}) {
  let ids = [];
  let floor = 1; // the version before the first of `ids`
  return {
    /** Another number once something changed. */
    get version() {
      return floor + ids.length;
    },
    /** `id` changed. */
    add(id) {
      ids.push(id);
      if (ids.length <= Math.max(NOTES_KEPT, kept())) return;
      const cut = ids.length >> 1;
      ids = ids.slice(cut);
      floor += cut;
    },
    /** All of them may have. */
    all() {
      floor += ids.length + 1;
      ids = [];
    },
    /** The ids changed after `version` (a Set), or null: let go, or all of them. */
    since: (version) => (version < floor || version > floor + ids.length ? null : new Set(version === floor + ids.length ? [] : ids.slice(version - floor))),
  };
}
