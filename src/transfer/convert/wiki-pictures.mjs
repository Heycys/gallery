import path from "node:path";
import { wikiParts } from "../../formats/markdown/render.mjs";

// The pictures a Markdown file of a vault embeds (Obsidian's ![[图.png]]), found by the server before a conversion
// (./markdown-gallery.mjs `wikiTargets`: the worker it runs in has no index of the folder), as Obsidian finds them by name. Light:
// the server's thread loads it, no jsdom.

const EMBED = /!\[\[([^[\]\n]+?)\]\]/g;
const PICTURE_FILE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
// The most names one conversion looks for (each a lookup in the folder).
const MOST = 500;

/** The names of the pictures `md` embeds, each once, in order (at most MOST). */
export function wikiPictureNames(md) {
  const names = new Set();
  for (const found of String(md ?? "").matchAll(EMBED)) {
    const { target } = wikiParts(found[1]);
    if (PICTURE_FILE.test(target)) names.add(target);
    if (names.size >= MOST) break;
  }
  return [...names];
}

/**
 * { name: its path from the folder of `file` (posix) } for each picture `md` embeds that `find(name)` finds (resolving to the
 * picture's real path, or null): the folder runtime's lookup of an embed (folder-runtime.mjs pictureOf with `wiki`).
 */
export async function wikiTargetsOf(md, file, find) {
  const targets = {};
  if (typeof find !== "function") return targets;
  for (const name of wikiPictureNames(md)) {
    const found = await Promise.resolve(find(name)).catch(() => null);
    const real = typeof found === "string" ? found : found?.path;
    if (real) targets[name] = path.relative(path.dirname(file), real).split(path.sep).join("/");
  }
  return targets;
}
