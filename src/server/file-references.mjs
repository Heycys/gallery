import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { isFileId } from "../core/ids.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { withOutlineLock } from "../shared/outline.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { filesIn, readCollections } from "./collections.mjs";

// What names a file by its file id outside the file and its own state (3p, made before 3b: the clean-up of
// what has been missing for 30 days has to count a collection's reference as state): today the sidebar's 收藏 (favorites.json of the
// data folder: src/shared/favorites.mjs, an entry of a folder's document "~fp-<folder id>/<file id>", a file opened by itself
// "~fp-<file id>/<file id>"), and stage 3b's collections (workbench.json of the data folder: ./collections.mjs, by file id: a
// reference's file id, the one it was added by, whatever merged it since), so that the FileRegistry's
// cleanup of records missing for 30 days (./file-registry.mjs MISSING_KEPT) never drops one something still names, and a
// move across folders or a merge (./document-lifecycle.mjs, the registry's merge) carries what names it along.
//
//   fileReferences({ data })                 -> Set of the file ids something names (read now, whole)
//   referencesTo(fileIds, { data })          -> [{ kind: "favorite", entry } | { kind: "collection", id, title }]: what names each
//                                               of these files (the delete's 受影响的引用; a collection once a file, whatever it
//                                               holds of it), both files read once however many they are
//   moveReferences(renames, { data })        -> entries renamed: `renames` a Map of an entry's old key to its new one
//                                               ("~fp-A/<id>" -> "~fp-B/<id>"), in every list of favorites.json, under the
//                                               outline's lock (workbench.lock) as the favorites are written

/** A favorite's entry of a folder's document (or a file opened by itself): its project id and its file id. */
const FOLDER_ENTRY = /^~(fp-[a-z0-9]+)\/([a-z2-7]{26})$/;

const favoritesIn = (data) => path.join(data, "favorites.json");
function readDocument(file) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
// Every entry of every list the favorites keep (the sidebar's, and an old workspace's not migrated yet).
const entriesOf = (document) => Object.values(document?.workspaces && typeof document.workspaces === "object" ? document.workspaces : {}).flatMap((list) => (Array.isArray(list) ? list.filter((entry) => typeof entry === "string") : []));

/** The file ids something names (favorites: the entries of folders' documents; collections: their references), as the files say now. */
export function fileReferences({ data = dataDirectory() } = {}) {
  const named = new Set();
  for (const entry of entriesOf(readDocument(favoritesIn(data)))) {
    const match = FOLDER_ENTRY.exec(entry);
    if (match && isFileId(match[2])) named.add(match[2]);
  }
  for (const file of collectionFiles(data)) named.add(file);
  return named;
}

// ---------- 3b: the collections (./collections.mjs) ----------
/** The file ids the collections of data folder `data` reference (each collection's, every level). */
function collectionFiles(data) {
  return readCollections({ data }).list.flatMap(filesIn);
}

/** What names files `fileIds` (one or many): [{ kind: "favorite", entry }] (once each), then [{ kind: "collection", id, title }] (once a collection and file). */
export function referencesTo(fileIds, { data = dataDirectory() } = {}) {
  const ids = new Set([].concat(fileIds));
  const found = new Set();
  for (const entry of entriesOf(readDocument(favoritesIn(data)))) if (ids.has(FOLDER_ENTRY.exec(entry)?.[2])) found.add(entry);
  const collected = readCollections({ data }).list.flatMap((collection) => [...new Set(filesIn(collection))].filter((id) => ids.has(id)).map(() => ({ kind: "collection", id: collection.id, title: collection.title })));
  return [...[...found].map((entry) => ({ kind: "favorite", entry })), ...collected];
}

/** The entry a folder's document has in the favorites: "~<its project id>/<its file id>". */
export const folderEntryKey = (projectId, fileId) => `~${projectId}/${fileId}`;

/**
 * Entries renamed in every list of favorites.json (`renames`: a Map of an old entry to its new one; an entry the new one is
 * already in a list left out there, so that a list never holds one twice), under the outline's lock (workbench.lock), as
 * favorites are written (src/shared/favorites.mjs). Resolves to how many entries were renamed.
 */
export async function moveReferences(renames, { data = dataDirectory() } = {}) {
  if (!renames?.size) return 0;
  const file = favoritesIn(data);
  return withOutlineLock(async () => {
    const document = readDocument(file);
    if (!document?.workspaces || typeof document.workspaces !== "object") return 0;
    let count = 0;
    const workspaces = {};
    for (const [id, list] of Object.entries(document.workspaces)) {
      if (!Array.isArray(list)) {
        workspaces[id] = list;
        continue;
      }
      const next = [];
      for (const entry of list) {
        const renamed = typeof entry === "string" && renames.has(entry) ? renames.get(entry) : entry;
        if (renamed !== entry) count++;
        if (!next.includes(renamed)) next.push(renamed);
      }
      workspaces[id] = next;
    }
    if (!count) return 0;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeAtomic(file, `${JSON.stringify({ ...document, workspaces }, null, 2)}\n`);
    return count;
  });
}
