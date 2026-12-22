import path from "node:path";
import { PURPOSE, resolveResource } from "../core/resources.mjs";

// What a file opened by itself asked of its folder and was refused (FA4 of the file associations; docs/folders.md "Files opened
// by themselves"): its runtime (folder-runtime.mjs `looseOne`) serves the file and the assets/ beside it alone, so a page of it
// that names a picture, a sheet or a page beside it (./pic.png, images/a.png, style.css: what an Agent's Markdown in Downloads
// does) gets a 404. Each such refusal is noted here as it is asked, so that the workbench can say so (its facts' `looseBlocked`,
// DocNotice.tsx: once at the bottom and at the foot of the top bar's ···) with 添加所在的文件夹.
//
// Only what was asked and refused: nothing is read for it (no stat of the file beside, no look at the folder: the fence says
// nothing else of it is looked at), and only what adding the folder would show (a path in its folder, not the file itself, not
// under assets/; one out of its folder, ../x, is refused by any folder's rules too and is not noted). The paths stay here: what
// leaves the runtime is whether there is one (`any`), never which (a reference names what the document's own text names, but
// the workbench has no need of it). One path noted once; LOOSE_REFUSED_MOST at most (a page asking for thousands is the same
// line), each cut to LOOSE_REFUSED_LONGEST characters.

/** The most refusals one file opened by itself keeps. */
export const LOOSE_REFUSED_MOST = 100;
/** The longest path kept of one (longer ones cut there: still one refusal). */
export const LOOSE_REFUSED_LONGEST = 512;

/**
 * The path `relative` (posix, from the folder the file `name` is in, as the fence was asked it: the content source's, a link's)
 * when it is one the fence refuses and adding the folder would serve: in the folder, not the file itself, not under assets/;
 * else null.
 */
export function nearbyPath(relative, name) {
  if (typeof relative !== "string" || !relative || relative.startsWith("/") || relative.includes("\\")) return null;
  const parts = relative.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  if (relative === name || relative.startsWith("assets/")) return null;
  return relative;
}

/**
 * The record of file `name` in folder `root` opened by itself: { asked(relative), reference(src), any(), list(), size }.
 * `asked`: a path the fence was asked (nearbyPath's rule). `reference`: a picture's reference as its page wrote it (the folder
 * route's src: its "/…" read from the folder, which is the file's), resolved by the place's rule alone, no disk (resolveResource
 * with no files), noted where the fence's root (its assets/) is what refuses it. Each true when it noted a new one. `told()` once,
 * as the first is noted (the runtime tells the workbench to read its facts again). `most`, `longest`: the tests'.
 */
export function createLooseRefused({ root, name, told = () => {}, most = LOOSE_REFUSED_MOST, longest = LOOSE_REFUSED_LONGEST }) {
  const seen = new Set();
  // The file's place as its runtime reads its references (resourcePlace's: its folder the base, its assets/ the root).
  const place = Object.freeze({ baseDir: root, resourceRoot: path.join(root, "assets"), sourcePath: path.join(root, name), relativePath: name });
  const note = (found) => {
    if (found === null) return false;
    const key = found.length > longest ? found.slice(0, longest) : found;
    if (seen.has(key) || seen.size >= most) return false;
    seen.add(key);
    if (seen.size === 1) {
      try {
        told();
      } catch {}
    }
    return true;
  };
  return Object.freeze({
    asked: (relative) => note(nearbyPath(relative, name)),
    reference(src) {
      if (typeof src !== "string" || !src) return false;
      const resolved = resolveResource(place, src.replace(/^[\\/]+/, ""), PURPOSE.any);
      return resolved.reason === "outside" ? note(nearbyPath(resolved.target, name)) : false;
    },
    any: () => seen.size > 0,
    list: () => [...seen],
    get size() {
      return seen.size;
    },
  });
}
