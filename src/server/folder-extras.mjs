// Whether 全部文件 lists something the column does not (docs/folders.md "Other files"; the large folders' plan, 3.6), of what the folder's
// reads found: asked before and after each batch and at each answer of the first level. Before 0.5.4 each ask went over the folder's
// every document and every folder (at 162,000 folders 30 to 60 ms, twice a batch, to say what it had said the time before).
//
// One such thing is enough: the one found stays the answer while it is one. Where there is none, only what may have become one since is
// looked at. Everything is gone over the first time, when the rules change, and once the one found is none any more.

/**
 * `kinds`: what may be such a thing, each { all() (all of it: keys), since() (the keys that may have become one since the last time none
 * was found; null: any of them), is(key) }. `none()`: none was found: since() counts from here.
 */
export function createExtras({ kinds, none = () => {} }) {
  let found = null; // { kind, key }
  let clean = false; // none was found the last time
  return {
    /** Whether there is one. */
    any() {
      if (found?.kind.is(found.key)) return true;
      if (found) clean = false;
      found = null;
      for (const kind of kinds) {
        for (const key of (clean ? kind.since() : null) ?? kind.all()) {
          if (!kind.is(key)) continue;
          found = { kind, key };
          return true;
        }
      }
      clean = true;
      none();
      return false;
    },
  };
}
