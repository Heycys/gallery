import { randomBytes } from "node:crypto";
import { decoded } from "../shared/page-address.mjs";

// The pages a workbench keeps out of sight (docs/workbench.md "Kept pages"), as the folder's runtime sees them. A browser opens six
// connections to one address at most, and a page shown holds one for its event stream: a page kept closes its own, and the runtime
// listens in its place. `rest` puts a listener among the runtime's (`listeners`: { slug, response }, whose response only notes what
// it is written), so that the runtime goes on doing for the document what it does for a page that is open (its file watched, its notes
// looked at, someone else's writes told), and what would have been told the page is weighed line by line (`changesPage`): the first
// that changes what a page shows ends it, as moved. The workbench asks before it shows the page again (`look`); one that moved, one
// this runtime does not know (the server started again) or one kept too long is loaded anew, out of sight, as a page opened is. One
// that did not is shown as it stands, and listens for itself again: its stream names the rest (`take`), whatever came between given back.
//
// Nothing here reads a file or knows a format: what the document, its record and its page blocks say as the page is put away and as it
// is asked for again is the runtime's to compare (folder-runtime.mjs restRoute, restedRoute).

/** How long a page may be kept (the workbench lets go of one sooner: src/workbench/app/features/report/keep.ts), and how many a folder's runtime keeps. */
export const REST_FOR = 12 * 60 * 1000;
export const REST_MOST = 60;

/**
 * Whether `line` of a page's stream (its words after "data: ") changes what the page kept shows. `version`: the document's version as
 * the page has it; `reads`: the kinds of the workspace's data its blocks read; `notes`: the version of its 批注; `names`: (a file's
 * name) => whether its text may name it, none while that is not known. A line it does not know changes it.
 */
export function changesPage(line, { version, reads = [], notes = null, names = null }) {
  const [kind, next = "", files = ""] = line.split(" ");
  if (kind === "report") return next !== version;
  if (kind === "notes") return next !== (notes ?? ""); // (none: said with no version)
  if (kind === "data") return reads.includes(next);
  if (kind === "pictures") return false; // (it asks about its pictures as it is shown again: editor/page/pictures-live.mjs)
  // Files written, said for every file beside the document whether it shows it or not (asset-news.mjs: "asset new <file>=<stamp>,…", each
  // as newsName writes the reference, which has escapes of its own).
  if (kind === "asset" && names) return files.split(",").some((pair) => names(decoded(decoded(pair.replace(/=[^=]*$/, ""))).split("/").at(-1)));
  return true;
}

export function createRestingPages({ listeners, changed = () => {}, restFor = REST_FOR, most = REST_MOST }) {
  const resting = new Map(); // key -> the page: { key, slug, version, moved, listener, timer, … }
  // The listener gone (the page asked for again, moved, let go): the runtime goes on without it.
  const unlisten = (page) => {
    if (!page.listener) return;
    page.listener.response.destroyed = true;
    listeners.delete(page.listener);
    page.listener = null;
    changed(page.slug);
  };
  const drop = (page) => {
    clearTimeout(page.timer);
    resting.delete(page.key);
    unlisten(page);
  };
  const move = (page, why = "file") => {
    page.moved ??= why;
    unlisten(page);
  };
  return {
    /** A page of document `slug` put away: { key, … } (`facts`: what its rest is weighed by, and what the runtime compares later). */
    rest(slug, facts) {
      const page = { ...facts, key: randomBytes(12).toString("hex"), slug, moved: null, listener: null, timer: null };
      const response = {
        destroyed: false,
        write(chunk) {
          for (const [, line] of String(chunk).matchAll(/^data: (.*)$/gm)) if (!page.moved && changesPage(line, page)) move(page, line.split(" ")[0]);
          return true;
        },
        // The runtime closes: nothing listens for the page any more.
        end() { move(page, "closed"); },
      };
      page.listener = { slug, response, resting: true };
      page.timer = setTimeout(() => drop(page), restFor);
      page.timer.unref?.();
      resting.set(page.key, page);
      listeners.add(page.listener);
      changed(slug);
      while (resting.size > most) drop(resting.values().next().value);
      return page;
    },
    /** The page of rest `key` of document `slug`, or null. */
    look(key, slug) {
      const page = resting.get(key);
      return page && page.slug === slug ? page : null;
    },
    /** The page moved for a reason of the runtime's own (none said: a file its text names written). */
    move,
    /** The page of rest `key` listens for itself again (or is let go): whether it can go on as it stands. */
    take(key, slug) {
      const page = this.look(key, slug);
      if (!page) return false;
      drop(page);
      return !page.moved;
    },
    /**
     * File `name` (its last part), no document of the folder's, written, come or gone: the pages whose text names it moved. `names`
     * of a page's facts: (name) => whether its text may (./folder-relink.mjs saysName: however the text spells it; a yes too many
     * loads a page anew, a no too many shows an old picture).
     */
    wrote(name) {
      if (name) for (const page of resting.values()) if (!page.moved && page.names?.(name)) move(page);
    },
    close() {
      for (const page of [...resting.values()]) drop(page);
    },
    get size() { return resting.size; },
  };
}
