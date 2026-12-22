// What a block's key of reading state is made of (src/editor/page/view-state.mjs blockKeysOf; each component's `reading.says`):
// its words on one line, at most TITLE_MOST of them, and a short hash of a text too long to be a key.

/** How much of a title a key takes. */
const TITLE_MOST = 120;

/** A node's words as a key takes them: its spaces one, its ends trimmed, at most TITLE_MOST characters ("" of none). */
export const keyWords = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_MOST);

/** A short hash (8 hex digits, FNV-1a) of a text. */
export function shortHash(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
