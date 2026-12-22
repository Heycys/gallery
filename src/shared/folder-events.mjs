// What the workspace's event stream says of a local folder's column (`folder <id>…`; docs/folders.md "Automatic updates", ② of
// the file tree's plan, 0.5.2): the server writes it (src/server/projects.mjs, the runtime's onTree), the workbench reads it
// (src/workbench/app/state/folders.ts).
//
//   folder <id>[ <doc id>…][ dirs:<the levels, JSON, encoded>]
//
// The documents renamed or moved (their open tabs follow them by id), and the levels of the column whose rows changed ("" the root):
// the workbench reads again only those it has read. No `dirs:` (a change that names none, more than FOLDER_DIRS_NAMED, a word not
// read): every level it has read, as before.

/** The most levels a change names; past it, none (every level read again). */
export const FOLDER_DIRS_NAMED = 64;
const DIRS = "dirs:";

/** The words after "folder " for folder `id`, documents `moved` (their ids) and levels `dirs` (null: every one). */
export function folderChangeWords(id, moved = [], dirs = null) {
  const named = Array.isArray(dirs) && dirs.length > 0 && dirs.length <= FOLDER_DIRS_NAMED ? ` ${DIRS}${encodeURIComponent(JSON.stringify([...dirs].sort()))}` : "";
  return `${id}${moved.length ? ` ${moved.join(" ")}` : ""}${named}`;
}

/** The words after "folder " read back: { id, moved: [doc ids], dirs: [levels] or null (every one) }. */
export function readFolderChange(words) {
  const [id = "", ...rest] = String(words).split(" ").filter(Boolean);
  const moved = [];
  let dirs = null;
  for (const word of rest) {
    if (!word.startsWith(DIRS)) {
      moved.push(word);
      continue;
    }
    try {
      const read = JSON.parse(decodeURIComponent(word.slice(DIRS.length)));
      dirs = Array.isArray(read) && read.every((dir) => typeof dir === "string") ? read : null;
    } catch {
      dirs = null;
    }
  }
  return { id, moved, dirs };
}
