import { FOLDER_ENTRY } from "../shared/project-id.mjs";

// The sidebar's 收藏 of the documents of the added folders (stage 3f; docs/folders.md
// "Favorites"): an entry "~fp-<folder id>/<file id>" of favorites.json (src/shared/favorites.mjs) names its file by its file id, the
// FileRegistry's (./file-registry.mjs), as history, 批注 and the collections do; the folder part is where the file was
// when the entry was written. What the sidebar is told of each (resolvedFavorites) is where its file is now: a file renamed or moved
// in its folder keeps its entry, one moved into another added folder (by Gallery: ./document-lifecycle.mjs renames the entry then;
// by another program, the registry following it: entryNow) or merged into another record (the registry's resolve) is named anew;
// one that is not in an added folder now shows missing, as a collection's reference does (./collections.mjs resolvedCollections),
// and comes back by itself when its file does (put back from the bin, its folder added again, renamed back).
//
//   entryNow(entry, { files })                    the entry its file has now ("~fp-<its folder now>/<its id now>"), or `entry`
//                                                 itself (not a folder's document's, no record of it, or a file opened by itself)
//   resolvedFavorites(entries, { files, folderOf, there })
//                                                 each folder entry of `entries`: { entry (as stored), key (entryNow), file (the
//                                                 id it goes by now), folder (fp-…), path, name, format, missing?, why?
//                                                 ("gone" | "trashed" | "folder" | "away"), merged? (the ids merged into it) }
//   resolvedEntries(entries, { files, folderOf, there })
//                                                 each folder entry of `entries` as resolvedFavorites names it, one answer an
//                                                 entry asked, in their order (two of one file both answered): a window's tabs
//                                                 following their files (docs/workbench.md "A tab follows its file"; the route
//                                                 GET /__gallery/workspace/resolve of ./projects.mjs)
//   favoritable(record, { folderOf })             whether a star may be put on file `record`: a document of an added folder (not
//                                                 a file opened by itself, not an old layout's folder-shaped document)

const project = (folderId) => (folderId ? `fp-${folderId}` : null);
const nameOf = (relative) => String(relative ?? "").split(/[\\/]/).pop() ?? "";

/** The entry the file of folder entry `entry` has now: its record's folder and id (a merged id resolved), else `entry` as it is. */
export function entryNow(entry, { files }) {
  const match = FOLDER_ENTRY.exec(entry);
  if (!match || !files) return entry;
  const id = files.resolve(match[2]) ?? match[2];
  const record = files.get(id);
  if (!record?.folderId) return entry; // no record (shown missing as it is), or a file opened by itself (its project is its own id)
  return `~${project(record.folderId)}/${record.fileId}`;
}

/** Whether a star may be put on the file of registry record `record` (folderOf(id): a registered folder's entry or null). */
export const favoritable = (record, { folderOf }) => Boolean(record?.folderId) && Boolean(folderOf(record.folderId)) && record.state === "present" && !record.trashed && record.format !== "gallery-legacy";

/** Folder entry `entry` (its FOLDER_ENTRY match `match`) as its file is now, as resolvedFavorites says each. */
function resolvedOne(entry, match, { files, folderOf, there }) {
  const id = files.resolve(match[2]) ?? match[2];
  const record = files.get(id);
  const base = { entry, key: entryNow(entry, { files }), file: id };
  if (!record) return { ...base, folder: match[1], path: null, name: "", format: null, missing: true, why: "gone" };
  // An .html with a Native ID is a Gallery document though no read told it yet (2a's lazy detection; as resolvedCollections names it).
  const format = record.format === "web-html" && (record.nativeId ?? record.evidence?.nativeId) ? "gallery-html" : record.format ?? null;
  const facts = { folder: record.folderId ? project(record.folderId) : `fp-${record.fileId}`, path: record.relativePath, name: nameOf(record.relativePath), format, ...(record.merged?.length ? { merged: [...record.merged] } : {}) };
  if (record.state !== "present" || record.trashed) return { ...base, ...facts, missing: true, why: record.trashed || record.recycled ? "trashed" : "gone" };
  if (record.folderId && !folderOf(record.folderId)) return { ...base, ...facts, missing: true, why: "folder" };
  if (record.folderId && !there(record.folderId)) return { ...base, ...facts, missing: true, why: "away" };
  return { ...base, ...facts };
}

/**
 * The folder entries of `entries` as the sidebar shows them (`files`: the FileRegistry; `folderOf(id)` a registered folder's entry or
 * null; `there(id)` whether its root is there): each once by what it is now (two entries of one file: the first), in their order.
 */
export function resolvedFavorites(entries, context) {
  const out = [];
  const seen = new Set();
  for (const entry of entries) {
    const match = FOLDER_ENTRY.exec(entry);
    if (!match) continue;
    const one = resolvedOne(entry, match, context);
    if (seen.has(one.key)) continue;
    seen.add(one.key);
    out.push(one);
  }
  return out;
}

/**
 * The folder entries of `entries` each as its file is now (resolvedFavorites' words), one answer an entry asked, in their order: what
 * a window's tabs ask of the files they hold (TB7). Not a folder's document's entry (a custom page's, a workspace's slug): left out.
 */
export function resolvedEntries(entries, context) {
  const out = [];
  for (const entry of entries) {
    const match = FOLDER_ENTRY.exec(entry);
    if (match) out.push(resolvedOne(entry, match, context));
  }
  return out;
}
