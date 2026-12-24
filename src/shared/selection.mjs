/**
 * Choosing several rows of a local folder's column (docs/workbench.md "Choosing several"; the workbench's state/selection.ts holds
 * the state, this the rules it keeps, plain functions with no DOM, held by tests/unit/sidebar-selection.mjs).
 *
 * A row is known by its key, never by where it stands: a document by its file id (`doc:<id>`, so that a rename outside keeps it),
 * a folder by its path in the column (`dir:<path>`), a file Gallery does not list as a document by its path (`file:<path>`), and so a
 * document that has no file id yet (docs/folders.md "Files used").
 * The range of a Shift+click is taken from the rows on screen alone, a folder chosen stands for what it holds (its rows are drawn
 * as going with it and are no keys of their own), and a level read again only ever takes keys away: what is chosen never grows by
 * itself (the requirement's 不能悄悄扩大操作范围).
 */

/** A row's key: `doc:<file id>`, `dir:<path>` or `file:<path>` */
export const pickKey = (kind, value) => `${kind}:${value}`;

/** The kind of a key ("doc", "dir", "file"), null for none of them */
export function keyKind(key) {
  const colon = typeof key === "string" ? key.indexOf(":") : -1;
  const kind = colon > 0 ? key.slice(0, colon) : "";
  return kind === "doc" || kind === "dir" || kind === "file" ? kind : null;
}

/**
 * The keys from `anchor` to `to` in `order` (the rows on screen, top to bottom), both ends in, in their order on screen.
 * An anchor not on screen (none yet, or its row folded away) is no anchor: `to` alone. `to` not on screen: nothing.
 */
export function rangeKeys(order, anchor, to) {
  const end = order.indexOf(to);
  if (end < 0) return [];
  const start = anchor == null ? -1 : order.indexOf(anchor);
  if (start < 0) return [to];
  return start <= end ? order.slice(start, end + 1) : order.slice(end, start + 1);
}

/**
 * The keys of `keys` that are still there: `present` a Set of keys, or a function telling one. A key it cannot tell of
 * (`unsure`, the level of its row being read again, or not listed whole) stays. Never adds one.
 * @param {string[]} keys
 * @param {Set<string> | ((key: string) => boolean)} present
 * @param {(key: string) => boolean} [unsure]
 * @returns {string[]}
 */
export function pruneKeys(keys, present, unsure = () => false) {
  const has = typeof present === "function" ? present : (key) => present.has(key);
  return keys.filter((key) => has(key) || unsure(key));
}

/**
 * The chosen folder that holds `path` (one of `dirs`, folder paths in the column, none of them the column's root ""), or null.
 * A folder does not hold itself. Of two that would (no selection keeps both: choosing a folder lets go of what it holds),
 * the outermost, the one an operation would act on.
 */
export function coveredBy(path, dirs) {
  let found = null;
  for (const dir of dirs) {
    if (!dir || dir === path || !path.startsWith(`${dir}/`)) continue;
    if (found === null || dir.length < found.length) found = dir;
  }
  return found;
}

/**
 * The folder a chosen key stands for besides its own row: a folder's key its path (`dir:<path>`); `coverOf` may name one for
 * other keys too (the workbench's: a page's `doc:` key its subpages' folder, docs/folders.md "Subpages": what the folder holds
 * goes with the page). The default: folders alone.
 */
const folderCover = (key) => (keyKind(key) === "dir" ? key.slice(4) : null);
const coversOf = (keys, coverOf) => keys.map((key) => coverOf(key)).filter((dir) => typeof dir === "string" && dir !== "");

/**
 * The keys of `keys` less the ones a chosen folder among them holds (`pathOf(key)` the path of a key's row; a folder's key is
 * `dir:<path>`; `coverOf` the folder a key stands for, folderCover's above by default): what is chosen once a folder is. In their order.
 */
export function withoutCovered(keys, pathOf, coverOf = folderCover) {
  const dirs = coversOf(keys, coverOf);
  if (!dirs.length) return keys;
  return keys.filter((key) => coveredBy(pathOf(key) ?? "", dirs) === null);
}

/**
 * The keys after one is turned (a click, Space): taken out if it was in; put in (last) if not, and then what a folder put in
 * holds let go of. A key some chosen folder holds is not put in (its row goes with the folder).
 */
export function toggleKey(keys, key, pathOf, coverOf = folderCover) {
  if (keys.includes(key)) return keys.filter((other) => other !== key);
  if (coveredBy(pathOf(key) ?? "", coversOf(keys, coverOf)) !== null) return keys;
  return withoutCovered([...keys, key], pathOf, coverOf);
}

/**
 * The keys after a range is put in (Shift+click, Shift+↑↓, 全选): every key of `range` added to `keys` (none taken out), then what
 * the folders among them hold let go of. In the order: the old ones first, then the range's.
 */
export function addKeys(keys, range, pathOf, coverOf = folderCover) {
  const seen = new Set(keys);
  return withoutCovered([...keys, ...range.filter((key) => !seen.has(key) && seen.add(key))], pathOf, coverOf);
}

/**
 * Why a chosen row cannot be moved or deleted (docs/folders.md "All files"): `vcs`, a version store's folder or what it holds
 * (.git, greyed); `dim`, a dependency's or a build's (node_modules, dist, greyed); `link`, a symbolic link; `legacy`, an old Gallery
 * document (a folder of doc.html and doc.json, migrated by an Agent). null: nothing stops it (the server's plan still checks).
 * `fact`: { kind, dim?, link?, format? } as the row says it.
 */
export function blockedOf(fact) {
  if (!fact) return null;
  if (fact.dim) return fact.dim === "vcs" ? "vcs" : "dim";
  if (fact.link) return "link";
  if (fact.format === "gallery-legacy") return "legacy";
  return null;
}

/**
 * How many of each kind the chosen keys are (`factOf(key)` a key's facts, its kind there: a document may be known by its path), and the
 * ones that cannot be moved or deleted.
 * @param {string[]} keys
 * @param {(key: string) => ({ kind?: string, name?: string, dim?: string, link?: boolean, format?: string } | undefined)} factOf
 * @returns {{ docs: number, dirs: number, files: number, blocked: { key: string, name: string, reason: string }[] }}
 */
export function pickedCounts(keys, factOf) {
  /** @type {{ docs: number, dirs: number, files: number, blocked: { key: string, name: string, reason: string }[] }} */
  const counts = { docs: 0, dirs: 0, files: 0, blocked: [] };
  for (const key of keys) {
    const fact = factOf(key);
    const kind = fact?.kind ?? keyKind(key);
    if (kind === "doc") counts.docs += 1;
    else if (kind === "dir") counts.dirs += 1;
    else if (kind === "file") counts.files += 1;
    const reason = blockedOf(fact);
    if (reason) counts.blocked.push({ key, name: fact?.name ?? key.slice(key.indexOf(":") + 1), reason });
  }
  return counts;
}

/**
 * What is dragged together (batch-drag: a chosen row pressed and dragged takes the whole choice; docs/folders.md "Dragging") let go
 * between two rows of one level: that level's new list (its documents' ids, or its folders' names, as the column shows them).
 * `now` the level's list as it is; `stays` those of the dragged that are in it now (taken out of where they stand); `lands` those of
 * the dragged that stand in it once the drop is done (those moved there and those already there, in the order they are to stand:
 * the rows' order on screen); `pos` before or after `ref` (a row of the level that is not dragged), `start` or `end` of the level.
 * The rest keep their order around them; a `ref` not in the list puts them first (as a single row's drop does). `stays` names only
 * what is in this level, so a folder of the same name elsewhere never takes a row of this level's place away.
 * @param {string[]} now
 * @param {string[]} stays
 * @param {string[]} lands
 * @param {"before" | "after" | "start" | "end"} pos
 * @param {string} [ref]
 * @returns {string[]}
 */
export function placeKeys(now, stays, lands, pos, ref) {
  const out = new Set(stays);
  const list = now.filter((each) => !out.has(each));
  const found = ref === undefined ? -1 : list.indexOf(ref);
  const at = pos === "start" ? 0 : pos === "end" ? list.length : Math.max(0, found) + (pos === "after" && found >= 0 ? 1 : 0);
  const seen = new Set(list);
  list.splice(at, 0, ...lands.filter((each) => !seen.has(each) && seen.add(each)));
  return list;
}
