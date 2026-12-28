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
 * The ids kept of a text (`ids`, by the places of its units) by the places of the units this version of Gallery reads in it, where an
 * earlier one read others (a callout's title was a paragraph of a quote, a fold's tags blocks of their own; the text is the same, so the
 * table has ids for it, not as many as it has units now). Without this every id after such a block would be the next block's, and a note on
 * a block, a review's block with them. A unit so read says so: `older`, how many units right after it an earlier version had that are none
 * now (a callout's: 1 where its title's line was a paragraph alone), null where that is not known (a fold). Those numbers making up the
 * difference, each unit has its own id. So too where the units an earlier version read in the text can be had (`before`: () => [{ type,
 * start }], render.mjs unitsBefore) and are as many as the ids: each of the same type at the same place has its own, one so read that of
 * the block that began there, any other an id of its own. Otherwise: the units before the first so read, and it, by their places; those after the last, by
 * their places from the end; the ones between an id of their own, made of the one kept at that place (the same each time, and in every
 * text whose ids it was carried to), so that none has another's. No unit so read: `ids` as they are; so too ids as many as the units, but
 * where they are known to be of an earlier version (`earlier`: editor/formats.mjs) and a unit is so read of a number not known, which another
 * may have made up for (a container of colons with blank lines around its blocks was one more, one without them one fewer).
 */
export function rereadIds(ids, units, { earlier = false, before = null } = {}) {
  const over = Array.isArray(ids) ? ids.length - units.length : 0;
  const read = units.map((unit, ordinal) => ordinal).filter((ordinal) => units[ordinal].older !== undefined);
  const known = read.every((ordinal) => units[ordinal].older !== null);
  if (read.length === 0 || (over === 0 && (known || !earlier))) return ids;
  if (known && read.reduce((sum, ordinal) => sum + (units[ordinal].older ?? 0), 0) === over) {
    let at = 0;
    return units.map((unit) => {
      const id = ids[at];
      at += 1 + (unit.older ?? 0);
      return id;
    });
  }
  const [first, last] = [read[0], read.at(-1)];
  const anew = (ordinal) => idFrom(`read again\n${ids[first]}\n${ids[ordinal] ?? ""}\n${ordinal - first}`);
  const was = before?.() ?? [];
  if (was.length === ids.length) {
    const places = new Map();
    was.forEach((unit, ordinal) => {
      for (const key of [`${unit.type} ${unit.start}`, unit.start]) if (!places.has(key)) places.set(key, ordinal);
    });
    const own = units.map((unit) => places.get(`${unit.type} ${unit.start}`));
    const taken = new Set(own);
    return own.map((at, ordinal) => {
      const opening = at ?? (units[ordinal].older === undefined ? undefined : places.get(units[ordinal].start));
      if (opening === undefined || (at === undefined && taken.has(opening))) return anew(ordinal);
      taken.add(opening);
      return ids[opening];
    });
  }
  let after = last + 1;
  while (after < units.length && units[after].start < units[last].end) after++;
  if (ids.length < first + 1 + units.length - after) return ids.slice(0, first + 1);
  return units.map((unit, ordinal) => (ordinal <= first ? ids[ordinal] : ordinal >= after ? ids[ordinal + over] : anew(ordinal)));
}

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
