import fs from "node:fs/promises";
import path from "node:path";
import { UNSAID, lookAt, saysGone } from "../shared/there.mjs";
import { formatOf } from "../formats/registry.mjs";
import { nameKey } from "./folder-names.mjs";
import { LEGACY_PAIRS, entryKind, readDirents, skippedFile } from "./folder-scan.mjs";
import { legacySourceIn } from "./legacy-source.mjs";
import { eachAtOnce } from "./texts-read.mjs";

// What a batch of news says of a folder (docs/folders.md "Bursts"; 0.5.4, the large folders' plan, 3.7): the paths the watch named, each
// told by the level it is in, that level read once for all of them with what each of its names is. A branch checked out names thousands
// of paths in a few folders: before, each was looked at by itself, and every folder above it listed again for each. A path named stays
// named (none is let go for its folder: the registry looks at the file at each of them, its size, its time and its inode).
// Reads only; what to do about it is the runtime's (./folder-runtime.mjs settle).

const LEVELS_AT_ONCE = 8;
/** How many folders of those come in one batch are read in it, the rest of them in the background (the runtime's: a batch holds the next one). */
export const BATCH_FOLDERS = 1000;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const kindOf = (entry) => (entry.isFile() ? "file" : entryKind(entry));
// The names of an old Gallery document's pair (doc.html, doc.json, report.html, report.json): news of one says the folder it is in may have
// become one, or stopped being one.
const LEGACY_NAMES = new Set(LEGACY_PAIRS.flat());

/**
 * The levels of folder `root` as a batch needs them, each read once: { level(dir) (a promise of { kinds: Map(its names in NFC -> "directory",
 * "symlink", "file" or "other"), names, exact (a Set of those in NFC), error: null, "gone" or "unsaid" }), spelled(dir) (whether each part of its
 * path is a name its folder lists as it is written; one that does not list now tells nothing), inside(dir) (whether it, or a folder above
 * it, below the root, is a Gallery workspace's, a gallery.json in it, or an old Gallery document's: nothing in it is listed apart;
 * UNSAID where one of them does not list now), listings (dir -> { names, exact }, or null: the runtime's listingOf's) }.
 */
export function createLevels(root) {
  const read = new Map();
  const spelledAs = new Map();
  const insides = new Map();
  const listings = new Map();
  const kept = (map, dir, make) => {
    if (!map.has(dir)) map.set(dir, make());
    return map.get(dir);
  };
  const levels = {
    listings,
    level: (dir) => kept(read, dir, async () => {
      const level = { names: [], exact: new Set(), kinds: new Map(), error: null };
      try {
        for (const entry of await readDirents(path.join(root, ...dir.split("/").filter(Boolean)))) {
          level.names.push(entry.name);
          level.kinds.set(entry.name.normalize("NFC"), kindOf(entry));
        }
        level.exact = level.kinds;
      } catch (error) {
        level.error = saysGone(error) ? "gone" : "unsaid";
      }
      listings.set(dir, level.error ? null : level);
      return level;
    }),
    spelled: (dir) => kept(spelledAs, dir, async () => {
      if (!dir) return true;
      if (!(await levels.spelled(parentOf(dir)))) return false;
      const level = await levels.level(parentOf(dir));
      return level.error !== null || level.exact.has(nameOf(dir).normalize("NFC"));
    }),
    inside: (dir) => kept(insides, dir, async () => {
      if (!dir) return false;
      const above = await levels.inside(parentOf(dir));
      if (above) return above;
      const { names, error } = await levels.level(dir);
      if (error === "unsaid") return UNSAID;
      return names.some((name) => name.toLowerCase() === "gallery.json") || Boolean(await legacySourceIn(path.join(root, ...dir.split("/")), names));
    }),
  };
  return levels;
}

/**
 * What is at paths `paths` (relative to `root`, posix) now, by rules `rules` (./folder-scan.mjs rulesOf's; those the watch's names are
 * passed over by were left out already); `kept(path)`: whether Gallery lists it or has a record of it. Resolves to
 * { gone: Map(path -> whether nothing at all is there) (those the folder lists no more by that name: gone, a link now, a name of another
 * case), read (a Set of the folders to be read whole: one come or renamed in, that of an old document's file), files (Map path -> its
 * format's id), own (Map path -> the format of the folder's own it is of), other (a Set of the files listed as none of these), passed
 * (those the rules pass over), unsaid (a Set of those the disk says nothing of now), also (a Set of those besides `paths`, a Set, it tells of: one of them by
 * another case of its name), links (whether one is a link), levels }.
 */
export async function readBatch(root, paths, rules, { kept = () => false } = {}) {
  const levels = createLevels(root);
  const batch = { gone: new Map(), read: new Set(), files: new Map(), own: new Map(), other: new Set(), passed: [], unsaid: new Set(), also: new Set(), links: false, levels };
  const groups = new Map(); // folder -> the paths named in it
  for (const relative of paths) {
    if (rules.check(relative, null)) batch.passed.push(relative);
    else if (groups.has(parentOf(relative))) groups.get(parentOf(relative)).push(relative);
    else groups.set(parentOf(relative), [relative]);
  }
  await eachAtOnce([...groups], async ([parent, named]) => {
    const level = await levels.level(parent);
    const spelled = await levels.spelled(parent);
    let folded = null; // its names as they are told apart by a disk that knows no case
    for (const relative of named) { // (`named` may grow by one its folder lists by another case: below)
      const name = nameOf(relative);
      const legacy = parent !== "" && LEGACY_NAMES.has(name.toLowerCase());
      let kind = level.error ? null : level.kinds.get(name.normalize("NFC")) ?? null;
      let there = kind !== null;
      // Its folder does not list, or the disk is asked of a folder itself (one on its way out lists still), of a name of another case and of a
      // file Gallery has that its folder lists no more (deleted and made again since: as git writes one): the file's own word.
      const recased = !there && (folded ??= new Set(level.names.map(nameKey))).has(nameKey(name));
      if (level.error || kind === "directory" || recased || (!there && kept(relative))) {
        const stat = await lookAt(path.join(root, ...relative.split("/")));
        if (stat === UNSAID) {
          batch.unsaid.add(relative);
          continue;
        }
        there = stat !== null;
        if (level.error || !there || (kind === null && !recased)) kind = there ? kindOf(stat) : null;
      }
      if (!spelled) kind = null;
      // (Its name's case changed, the old name alone told: the new one is news too.)
      if (recased && spelled) for (const other of level.names) {
        const now = parent ? `${parent}/${other}` : other;
        if (nameKey(other) !== nameKey(name) || paths.has(now) || named.includes(now)) continue;
        named.push(now);
        batch.also.add(now);
      }
      if (kind === null || kind === "symlink") {
        batch.gone.set(relative, !there);
        if (kind) batch.links = true;
        else if (spelled && legacy && level.error !== "gone" && (await levels.inside(parentOf(parent))) === false) batch.read.add(parent);
        continue;
      }
      if (legacy && (await levels.inside(parentOf(parent))) === false) {
        batch.read.add(parent);
        continue;
      }
      const inside = await levels.inside(parent);
      if (inside === UNSAID) batch.unsaid.add(relative);
      else if (inside) continue;
      else if (kind === "directory") batch.read.add(relative);
      else {
        // A file of the folder's own formats (0.5.2: a code file's extension, a preview's, one of no format): listed as a file. A lockfile
        // (folder-scan.mjs skippedFile) and one of a format registered only when it is opened: none the column lists.
        const format = kind === "file" ? formatOf(relative) : null;
        const own = kind === "file" && (!format || format.register === "open") ? rules.customOf?.(name) ?? null : null;
        if (own) batch.own.set(relative, own);
        else if (!format || skippedFile(relative) || format.register === "open") batch.other.add(relative);
        else batch.files.set(relative, format.id);
      }
    }
  }, { atOnce: LEVELS_AT_ONCE });
  return batch;
}
