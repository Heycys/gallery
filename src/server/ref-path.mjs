import fs from "node:fs/promises";
import path from "node:path";

// The path a copied reference names a file by (复制引用给 Agent: src/editor/page/text-view/line-ref.mjs reads it as `config.ref`,
// the text is src/shared/line-reference.mjs's; docs/folders.md "Copying a reference"). A text page asks for it once, as it is made
// (src/server/folder-runtime.mjs: textViewPage, sourceViewPage), and keeps it: a folder added or taken out while the page is open
// changes it at the next opening.
//
//   - A file opened by itself (`loose`: in no registered folder, 单独打开的文件): its whole path, `full`. Its folder's root is no
//     place its Agent works from that Gallery knows, and its name alone says nothing.
//   - A file of a folder: its path in the folder, "/" between its parts, the way the Agent in that folder has it. Unless another
//     folder of the sidebar holds a file at the same path in it (two projects with a src/app.ts): then its whole path, the one
//     address that is of one file only.
//
// The look at the other folders is a stat of a path each (the registry's roots and the file's own relative path, nothing of a
// request's): at most REF_ROOTS_MOST folders, together, and REF_PATH_WITHIN ms for all of it; a folder that cannot be read, or a
// look that takes longer, counts as one that has no such file. Nothing is read of a file, nothing written.

/** The most of the other registered folders looked at. */
export const REF_ROOTS_MOST = 32;
/** The time all the looks together have, in milliseconds. */
export const REF_PATH_WITHIN = 200;

const parts = (relative) => relative.split("/").filter((part) => part !== "" && part !== ".");
// A relative path that stays inside its root (a record's path always does; the guard is for a caller that was handed another).
const inside = (names) => names.length > 0 && !names.includes("..") && names.every((name) => !name.includes("\0"));

/**
 * The path of the file `relative` (a "/" path in the folder `root`) as a reference names it: { path, full }.
 * `loose`: the file is opened by itself (`root`: its directory, `relative`: its name). `roots`: the registered folders' roots, an array
 * or a function giving one (sync or async); the file's own root is among them, or not. `stat`, `within`, `most`, `platform`: the
 * tests' (the file system's stat, the time, the folders looked at, the platform whose paths are compared).
 */
export async function refPathOf({ root, relative, loose = false, roots = [], stat = (file) => fs.stat(file), within = REF_PATH_WITHIN, most = REF_ROOTS_MOST, platform = process.platform } = {}) {
  const shown = typeof relative === "string" ? relative : "";
  const own = { path: shown, full: false };
  const names = parts(shown);
  if (typeof root !== "string" || root === "" || !inside(names)) return own;
  if (loose) return { path: path.join(root, ...names), full: true };
  // The roots compared as the system does: one place under two spellings (a trailing separator, a letter's case on Windows and
  // macOS) is one folder, and the file's own folder is none of the others.
  const folded = platform === "win32" || platform === "darwin";
  const keyOf = (directory) => (folded ? path.resolve(directory).toLowerCase() : path.resolve(directory));
  const others = async () => {
    const given = await (typeof roots === "function" ? roots() : roots);
    const seen = new Set([keyOf(root)]);
    const looked = [];
    for (const each of Array.isArray(given) ? given : []) {
      if (typeof each !== "string" || each === "") continue;
      const key = keyOf(each);
      if (seen.has(key)) continue;
      seen.add(key);
      looked.push(each);
      if (looked.length >= most) break;
    }
    // One folder with the file is the answer, at once; none is, when every look has said no.
    return new Promise((resolve) => {
      let left = looked.length;
      if (!left) resolve(false);
      for (const directory of looked) {
        Promise.resolve()
          .then(() => stat(path.join(directory, ...names)))
          .then((found) => Boolean(found?.isFile?.()), () => false)
          .then((is) => {
            left -= 1;
            if (is) resolve(true);
            else if (!left) resolve(false);
          });
      }
    });
  };
  let timer = null;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), within); // not unref'd: cleared below the moment the looks are done
  });
  const same = await Promise.race([others().catch(() => false), late]);
  clearTimeout(timer);
  return same ? { path: path.join(root, ...names), full: true } : { path: names.join("/"), full: false };
}
