import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./files.mjs";
import { FOLDER_ENTRY } from "./project-id.mjs";
import { withOutlineLock } from "./outline.mjs";
import { dataDirectory, internalWorkspace } from "./gallery-paths.mjs";

// The sidebar's 收藏 (favorites): documents of added local folders the reader starred, each "~fp-<folder id>/<file id>"
// (./project-id.mjs FOLDER_ENTRY). The workbench keeps them in its browser (localStorage, which no command can reach) and in
// favorites.json of the user's data folder, the one place a gallery command (gallery favorite) and the browsers of this machine
// share; never in a folder's files: a star is the reader's, not the folder's. An entry names its file by its file id; the folder
// part is where the file was when it was written, which a move across folders (src/server/file-references.mjs moveReferences) and
// the server's read (src/server/favorite-files.mjs: a file another program moved into another added folder, a record merged into
// another) keep up to date. gallery migrate (stage 4a) writes a migrated document's favorite so. Written under the outline's
// lock (./outline.mjs withOutlineLock).

const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);

/** The file the list is kept in: favorites.json of the user's data folder (GALLERY_DATA_DIR in the tests). */
export const favoritesFile = () => path.join(dataDirectory(), "favorites.json");

/**
 * An entry of a local folder's document, "~fp-<folder id>/<file id>" (./project-id.mjs FOLDER_ENTRY: what src/server/file-references.mjs
 * renames on a move and keeps a missing record for, gallery migrate names a migrated document's by).
 */
export { FOLDER_ENTRY };
const valid = (entry) => typeof entry === "string" && FOLDER_ENTRY.test(entry);
/** The favorites as a file holds them: entries once each, a local folder's document's alone. */
const kept = (value) => [...new Set((Array.isArray(value) ? value : []).filter(valid))];

// The file keeps its list under `workspaces`, by a key: ws- and six hex digits of a hash of the path of Gallery's own place in the
// data folder (./gallery-paths.mjs internalWorkspace, a path never made), the key gallery migrate merges an old list into
// (src/migrations/run.mjs: legacy-ids.mjs workspaceId of the same path). A list under another key (an old workspace's, not
// migrated yet) stays in the file as it is.
const listKey = () => {
  const resolved = path.resolve(internalWorkspace());
  return `ws-${createHash("sha256").update(process.platform === "win32" ? resolved.toLowerCase() : resolved).digest("hex").slice(0, 6)}`;
};
// The list as the file holds it, for a write: its strings once each, those no page lists too (an old workspace's entry
// a ws- prefixed one, kept for its migration to name anew: src/migrations/run.mjs); a writer drops only what it is asked to (the
// security review of 5a-A, M1).
const storedIn = (document) => {
  const list = document?.workspaces?.[listKey()];
  return [...new Set((Array.isArray(list) ? list : []).filter((entry) => typeof entry === "string"))];
};

/** The stored favorites: the local folders' documents' entries. Read alone. */
export async function readFavorites() {
  return kept((await readJson(favoritesFile()))?.workspaces?.[listKey()]);
}

/**
 * Favorites changed in the stored list under the outline's lock: `add` and `remove` are entries (a local folder's document's
 * alone counts). Resolves to { favorites, changed }. The file's other lists stay as they are.
 */
export function changeFavorites({ add = [], remove = [] } = {}) {
  return withOutlineLock(async () => {
    const file = favoritesFile();
    const value = await readJson(file);
    const document = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const before = storedIn(document);
    const dropped = new Set(kept(remove));
    const after = [...before.filter((key) => !dropped.has(key)), ...kept(add).filter((key) => !before.includes(key))];
    const changed = JSON.stringify(before) !== JSON.stringify(after);
    if (changed) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const workspaces = document.workspaces && typeof document.workspaces === "object" && !Array.isArray(document.workspaces) ? document.workspaces : {};
      await writeAtomic(file, `${JSON.stringify({ version: 1, workspaces: { ...workspaces, [listKey()]: after } }, null, 2)}\n`);
    }
    return { favorites: kept(after), changed };
  });
}
