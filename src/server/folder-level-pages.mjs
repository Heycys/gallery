// A level of a local folder's column a page at a time (0.5.2, ④ of the file tree's plan; docs/folders.md "A level by pages").
//
// GET /__gallery/folder/level (./folder-runtime.mjs levelAnswer) hands out a level of either view (文档: the folders and documents the
// column draws; 全部文件: every name the disk has) a page at a time, so that a level of 6,001 or 50,001 rows is never one answer of
// megabytes, nor sorted, nor read whole each time a page is asked. The level's rows in their order (the light ones: each row's key,
// kind, name, path and the few facts the order and a choice go by) are worked out once, kept as a snapshot under the level's version,
// and a page is a slice of them, its rows given their looks (icons, counts, a document's row) for that page alone. The version says
// what the order was worked out of (the runtime's: the level's members, its order's lists and anchors, the settings that pair pages
// with their folders, the reads of 全部文件); a page asked with another version than the snapshot's now is answered from the new one,
// said stale, so that two versions' pages are never put together. Pairs (a page and its subpages' folder) are made over the whole level
// before it is cut: a pair whose folder and page fall on two pages is one row.
//
// This module keeps the snapshots (LRU, `most` levels), shares one build among the requests of the same version, cuts the pages and
// finds a row by a field (a key, a path) in a snapshot. It reads nothing itself: the runtime builds each snapshot (`build`) and gives
// the rows of a page their looks.

/** Rows of a page when none is asked for. */
export const LEVEL_PAGE = 200;
/** Rows of a page at most (with their looks). */
export const LEVEL_PAGE_MOST = 1000;
/** Rows of a page at most when only their keys and facts are asked for (`fields=keys`: a choice across pages). */
export const LEVEL_KEYS_MOST = 200000;
/** Levels whose snapshots are kept at most (the least recently asked let go). */
export const LEVEL_SNAPSHOTS = 32;
/** The versions of before a snapshot answers for at most (`aliases`: built again to the same rows). */
export const LEVEL_ALIASES = 16;

/** Rows asked after at once (find) at most. */
export const LEVEL_FIND_MOST = 64;
const VIEWS = new Set(["documents", "all"]);
const whole = (value) => typeof value === "string" && /^\d{1,9}$/.test(value);

/**
 * What a request of a level asks (GET folder/level's query, `params` a URLSearchParams): { ok: true, view, dir, start, limit, keys
 * (fields=keys), version (null for none), find (the keys asked after, or null) } or { ok: false, reason } ("view", "fields", "find":
 * more than LEVEL_FIND_MOST, "page": a start or a limit that is no whole number in range). `dir` is the runtime's to check.
 */
export function levelAsked(params) {
  const view = params.get("view") ?? "documents";
  if (!VIEWS.has(view)) return { ok: false, reason: "view" };
  const fields = params.get("fields");
  if (fields !== null && fields !== "keys") return { ok: false, reason: "fields" };
  const keys = fields === "keys";
  const startText = params.get("start");
  const limitText = params.get("limit");
  if ((startText !== null && !whole(startText)) || (limitText !== null && !whole(limitText))) return { ok: false, reason: "page" };
  const start = startText === null ? 0 : Number(startText);
  const limit = limitText === null ? LEVEL_PAGE : Number(limitText);
  if (limit < 1 || limit > (keys ? LEVEL_KEYS_MOST : LEVEL_PAGE_MOST)) return { ok: false, reason: "page" };
  const version = params.get("version");
  const find = params.getAll("find").filter(Boolean);
  if (find.length > LEVEL_FIND_MOST) return { ok: false, reason: "find" };
  return { ok: true, view, dir: params.get("dir") ?? "", start, limit, keys, version: version || null, find: find.length ? find : null };
}

/**
 * The snapshots of a folder's levels. `snapshot(view, dir, version, build, same)`: the snapshot of that level at that version, built by
 * `build()` (a Promise of { ok: true, rows, ...facts } or { ok: false, ... }, a refusal never kept) when none is kept at it; requests of
 * the same version while it builds share one build. One built to the same rows as the snapshot kept before it (`same(kept, built)`, the
 * runtime's: a version moved by what changed no row, a file's words written in 全部文件's level, a pair's folder refused for another
 * reason) answers for that one's version too, and those it answered for (`aliases`, LEVEL_ALIASES of them): a page asked with one is
 * no stale one (`names(snapshot, version)`), so that a write of a file never sends a workbench reading a level from its place again.
 * `drop(view, dir)` lets a level's go (both views' with no view), `clear()` all. `slice(snapshot, start, limit)`: rows `start` to
 * `start + limit`. `indexOf(snapshot, field, value)`: the place of the first row whose `field` is `value` (-1 for none), each field's
 * places worked out once for each snapshot.
 */
export function createLevelPages({ most = LEVEL_SNAPSHOTS } = {}) {
  const kept = new Map(); // "<view>\0<dir>" -> snapshot, the least recently asked first
  const building = new Map(); // "<view>\0<dir>\0<version>" -> Promise
  const keyOf = (view, dir) => `${view}\0${dir}`;
  const keep = (key, snapshot) => {
    kept.delete(key);
    kept.set(key, snapshot);
    while (kept.size > most) kept.delete(kept.keys().next().value);
  };

  return {
    async snapshot(view, dir, version, build, same = null) {
      const key = keyOf(view, dir);
      const have = kept.get(key);
      if (have && have.version === version) {
        keep(key, have);
        return have;
      }
      const at = `${key}\0${version}`;
      let made = building.get(at);
      if (!made) {
        made = (async () => {
          const built = await build();
          if (!built?.ok) return built;
          // The one kept now (another build may have ended meanwhile, of a version before or after: either way rows alike are one).
          const before = kept.get(key);
          const aliases = before && before.version !== version && same?.(before, built) ? [...before.aliases, before.version].filter((each) => each !== version).slice(-LEVEL_ALIASES) : [];
          const snapshot = { ...built, view, dir, version, aliases: new Set(aliases), places: new Map() };
          keep(key, snapshot);
          return snapshot;
        })().finally(() => building.delete(at));
        building.set(at, made);
      }
      return made;
    },
    drop(view, dir) {
      if (view) kept.delete(keyOf(view, dir));
      else for (const each of VIEWS) kept.delete(keyOf(each, dir));
    },
    clear() {
      kept.clear();
    },
    /** Whether `version` names `snapshot`'s rows: its own, or one it answers for. */
    names(snapshot, version) {
      return version === snapshot.version || snapshot.aliases.has(version);
    },
    slice(snapshot, start, limit) {
      return snapshot.rows.slice(start, start + limit);
    },
    indexOf(snapshot, field, value) {
      let places = snapshot.places.get(field);
      if (!places) {
        places = new Map();
        snapshot.rows.forEach((row, index) => {
          const own = row[field];
          if (own !== undefined && !places.has(own)) places.set(own, index);
        });
        snapshot.places.set(field, places);
      }
      return places.get(value) ?? -1;
    },
    /** How many levels' snapshots are kept (the tests'). */
    get size() {
      return kept.size;
    },
  };
}
