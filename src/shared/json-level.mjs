import { DEPTH_MOST } from "./json-tree.mjs";

// How far a JSON's tree opens (docs/folders.md "Plain text", "A JSON's tree"; 0.5.2's 展开层级 of the top bar's 更多): a level, the
// root's entries the first (each shown, none opened), each one more a level of objects and arrays opened under them; or "all",
// every one opened. A level opens each object or array whose path from the root (json-tree's places) is shorter than it, so that
// level 1 is the tree as it always opened, and `{"model":{"layers":[{"name":"A"}]}}` shows model at 1, layers at 2, its item at 3
// and name at 4. The reader's own for a file (meta.json's jsonLevel, never the file) and the default of every JSON (appearance.json's
// json, 应用到全部) are each one of these.

/** The deepest level (a tree nests at most DEPTH_MOST: json-tree.mjs parseJson). */
export const JSON_LEVEL_MOST = DEPTH_MOST + 1;
/** The level a tree opens to when nothing says another (the tree of before: the root's entries, each closed). */
export const JSON_LEVEL_DEFAULT = 1;

/** The level `value` says: an integer from 1 to JSON_LEVEL_MOST, or "all"; a number's text too (the stream's "json-level 3"); else null. */
export function jsonLevelOf(value) {
  if (value === "all") return "all";
  if (typeof value === "string" && /^\d{1,3}$/.test(value)) value = Number(value);
  return Number.isInteger(value) && value >= 1 && value <= JSON_LEVEL_MOST ? value : null;
}

/** The level `value` says, the default (1) for one not known. */
export const jsonLevel = (value) => jsonLevelOf(value) ?? JSON_LEVEL_DEFAULT;

/**
 * The least level at which every object and array of `tree` (json-tree's nodes: ["o", entries], ["a", items], a scalar) that holds
 * something is open: 1 for a root with nothing nested in it (or none: a scalar, an empty one), else one more than the longest path to
 * one that holds something. Walked without recursion (a tree nests up to DEPTH_MOST); once a tree, its answer kept with it.
 */
const depths = new WeakMap();
export function jsonDepthOf(tree) {
  if (!Array.isArray(tree) || (tree[0] !== "o" && tree[0] !== "a")) return 1;
  const known = depths.get(tree);
  if (known !== undefined) return known;
  let most = 1;
  const stack = [[tree, 0]];
  while (stack.length) {
    const [node, length] = stack.pop();
    const entries = node[1];
    if (!entries.length) continue;
    if (length + 1 > most) most = length + 1;
    for (const entry of entries) {
      const value = node[0] === "o" ? entry[1] : entry;
      if (Array.isArray(value) && (value[0] === "o" || value[0] === "a") && value[1].length) stack.push([value, length + 1]);
    }
  }
  depths.set(tree, most);
  return most;
}

/** Whether a tree at `level` (jsonLevelOf's) opens the object or array at a path `length` long (the root's is 0: always open). */
export const levelOpens = (level, length) => length === 0 || level === "all" || length < level;
