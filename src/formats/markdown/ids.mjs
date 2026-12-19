import { createHash } from "node:crypto";

// Shadow block ids: a Markdown file holds no block ids, so the
// view gives each of its units one, kept by Gallery and never written into the .md. A new one is worked out from the
// document's id, the hash of the Markdown text and the unit's place in the order of the view (its ordinal): the same
// text gives the same ids whoever renders it and whenever, so two renders of one file never make two versions of its
// view. The shape is the editor's (data-block-id: 8 lowercase letters and digits, a letter first).

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

const idFrom = (seed) => {
  const bytes = createHash("sha256").update(seed).digest();
  let id = LETTERS[bytes[0] % 26];
  for (let index = 1; index < 8; index++) id += CHARACTERS[bytes[index] % 36];
  return id;
};

/**
 * The ids of a view's units: `given[ordinal]` where it holds one (the ids carried over a write, put.mjs), else the
 * one worked out for (doc, hash, ordinal). `count` units; no two the same (a clash takes the next seed).
 */
export function shadowIds({ doc = "", hash = "", count, given = null }) {
  const ids = new Array(count);
  const taken = new Set();
  for (let ordinal = 0; ordinal < count; ordinal++) {
    const carried = given?.[ordinal];
    if (typeof carried === "string" && /^[a-z][a-z0-9]{7}$/.test(carried) && !taken.has(carried)) {
      ids[ordinal] = carried;
      taken.add(carried);
    }
  }
  for (let ordinal = 0; ordinal < count; ordinal++) {
    if (ids[ordinal]) continue;
    let id = idFrom(`${doc}\n${hash}\n${ordinal}`);
    for (let again = 1; taken.has(id); again++) id = idFrom(`${doc}\n${hash}\n${ordinal}\n${again}`);
    ids[ordinal] = id;
    taken.add(id);
  }
  return ids;
}
