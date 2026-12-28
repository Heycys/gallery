import { SHEET_EDITS_KEPT as PREFIX } from "../../../shared/save-receipt.mjs";
import { local } from "../storage.mjs";

// The changes of a workbook that cannot be handed to the server now (Excel has the file open, the server is away): kept in this browser
// from the moment they wait, an entry a page, and made again as the workbook opens next where the page went before they were written, each
// with the version and the row marks of the moment it was typed: the server judges it as it would have then (docs/folders.md "Editing a
// workbook"), so that a row another program changed meanwhile is a conflict's card, never written over. The page keeps its entry in step
// with what waits, and takes it away once nothing does. The entry of a page still open is that page's to write: told by the lock the page
// holds from its first entry on (the browser lets go of it however the page ends), or by the page's word that it goes.

/** An entry not asked for in this time is let go of. */
const KEPT_FOR = 30 * 24 * 60 * 60 * 1000;

/**
 * What page `page` keeps of workbook `slug`: { keep(list, { going }) (whether it is kept; an empty one: nothing is. `going`: the page
 * goes, the next may write it), take() (a promise: what the pages gone have left, the oldest first) }.
 */
export function createKeptEdits({ slug, page, storage = local, locks = globalThis.navigator?.locks, now = Date.now }) {
  const mine = `${PREFIX}${slug}:${page}`;
  const read = (key) => {
    try {
      const entry = JSON.parse(storage.get(key) ?? "null");
      return Number.isFinite(entry?.at) && Array.isArray(entry.list) ? entry : null;
    } catch {
      return null;
    }
  };
  let locked = false;
  function lock() {
    if (locked || !locks?.request) return;
    locked = true;
    void Promise.resolve(locks.request(mine, () => new Promise(() => {}))).catch(() => {});
  }
  const lockedNow = async () => new Set(((await locks?.query?.().catch(() => null))?.held ?? []).map(({ name }) => name));
  return {
    keep(list, { going = false } = {}) {
      if (!list.length) {
        storage.remove(mine);
        return true;
      }
      if (!going) lock();
      return storage.set(mine, JSON.stringify({ at: now(), ...(going ? { going } : {}), list }));
    },
    async take() {
      const open = await lockedNow();
      const found = [];
      for (const key of storage.keys().filter((each) => each.startsWith(PREFIX))) {
        const entry = read(key);
        const late = !entry || now() - entry.at > KEPT_FOR;
        const here = key.startsWith(`${PREFIX}${slug}:`);
        if (here && !late && !entry.going && open.has(key)) continue;
        if (here && !late) found.push(entry);
        if (here || late) storage.remove(key);
      }
      return found.sort((a, b) => a.at - b.at).flatMap(({ list }) => list);
    },
  };
}
