// The random ids the page and the server both make and check, in one place: a block's id (the one
// a block made on the page proposes, as the server makes them) and the id a commit is sent with
// (the server keeps its answer by it). Web Crypto is in the browser and in Node alike.

const CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A random string of `length` lowercase letters and digits, a letter first when `letterFirst`. */
export const randomId = (length, { letterFirst = false } = {}) => [...crypto.getRandomValues(new Uint8Array(length))]
  .map((byte, index) => CHARS[byte % (letterFirst && index === 0 ? 26 : 36)]).join("");

/** A block's id (data-block-id): eight letters and digits, a letter first. */
export const BLOCK_ID = /^[a-z][a-z0-9]{7}$/;
export const randomBlockId = () => randomId(8, { letterFirst: true });

/**
 * Block ids that are the same each time for the same `seed` (an export's of a document, its Native ID or its name: the
 * blocks an export gives an id in memory, never in the file, get the same ones at every export of the same file):
 * a function giving the next id. Asked with a unit (`next(unit, source)`:
 * source/ids.mjs addBlockIds, a scan's unit, the text it is of and the unit's own markup with the units it holds left out:
 * a container keeps its id when what it holds changes), the id is of the seed, that markup (its ids left out) and how many
 * units of that markup came before it, so that a block left as it was keeps its id when others are added or changed before
 * it (gallery qa compares its blocks with the export before by their ids); asked bare, the n-th of the seed. FNV-1a, two
 * rounds, as eight letters and digits, a letter first (BLOCK_ID). Pure.
 */
export function stableBlockIds(seed) {
  let count = 0;
  const seen = new Map(); // a unit's markup's hash -> how many such units were given an id
  const fnv = (text, basis) => {
    let hash = basis >>> 0;
    for (let index = 0; index < text.length; index++) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash >>> 0;
  };
  const idOf = (key) => {
    const [a, b] = [fnv(key, 2166136261), fnv(key, 0x9dc5811c ^ 0x5bd1e995)];
    let digits = "";
    for (let value = b, left = 4; left > 0; left--, value = Math.floor(value / 36)) digits += CHARS[value % 36];
    for (let value = Math.floor(a / 26), left = 3; left > 0; left--, value = Math.floor(value / 36)) digits += CHARS[value % 36];
    return CHARS[a % 26] + digits;
  };
  return (unit = null, source = null, frame = null) => {
    if (!unit || typeof source !== "string" || !Number.isInteger(unit.end)) return idOf(`${seed}:${count++}`);
    const own = (typeof frame === "string" ? frame : source.slice(Math.min(unit.start ?? unit.elStart, unit.elStart ?? unit.start), unit.end)).replace(/\sdata-block-id\s*=\s*(?:"[^"]*"|'[^']*')/g, "");
    const mark = fnv(own, 2166136261).toString(36) + fnv(own, 0x01000193).toString(36);
    const nth = seen.get(mark) ?? 0;
    seen.set(mark, nth + 1);
    return idOf(`${seed}:${mark}:${nth}`);
  };
}

/** A commit's id: the page makes sixteen letters and digits of it; the server takes eight to forty. */
export const REQUEST_ID = /^[a-z0-9]{8,40}$/;
export const randomRequestId = () => randomId(16);

/**
 * The key of a text block outside any unit in a commit's answer (`outside`, by key: what the file
 * says of its text): "title" for the report's title, "id:<id>" for any other, by the id of its own
 * element, so that no element's id can be taken for the title; null for a block with neither.
 */
export const outsideKey = (title, id) => (title ? "title" : id ? `id:${id}` : null);

// The ids of 128 random bits in lower-case base32 (src/core/ids.mjs: a folder id, a file id) are encoded here, where
// src/shared/ and the core can both reach it (the core imports src/shared/, never the other way): the core's BASE32, base32,
// newFolderId and newFileId are these; a registered folder's id is made by src/shared/folders.mjs with randomBase32Id.

/** The lower-case base32 alphabet (RFC 4648's letters and digits, lower case; no padding). */
export const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Bytes `bytes` (a Uint8Array) in lower-case base32, unpadded. */
export function base32(bytes) {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

/** 128 random bits (`random(n)`: n random bytes, a test's) in lower-case base32: 26 characters. */
export const randomBase32Id = (random = (n) => crypto.getRandomValues(new Uint8Array(n))) => base32(random(16));
