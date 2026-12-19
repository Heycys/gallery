import { BASE32, BLOCK_ID, base32 } from "../shared/ids.mjs";

// The ids of the unified core (docs/internals.md "Core
// contracts"): four identities, each its own, none derived from another, none from a path.
//
//   folder id    a folder registered on this machine (the FolderRegistry's, 1b): 128 random bits, lower-case base32, 26
//                characters. Never a hash of its path: a folder moved keeps it, two spellings of one path share it by
//                the registry's evidence, not by a hash. (Today's fp-<6 hex> and ws-<6 hex>, ./shared/project-id.mjs, are
//                hashes of a path: what 1b replaces; how an address carries the new id is 1b's to say.)
//   file id      a file this machine manages (the FileRegistry's, 1b): the same shape, its own namespace. History, review,
//                notes, favourites, collections' references and the commit queue go by it. Machine-local: never
//                written into a document, never shown to a reader, never read off a file, never the base of a link
//                (a DocumentPlace's fileId, ./documents/place.mjs). Lower case so that it names a folder
//                (<data>/documents/<file id>/) on a volume that does not tell case apart.
//   Native ID    a Gallery document's own portable identity: a standard UUID (8-4-4-4-12 hex), written in its <head>
//                (<meta name="gallery:id">) and on its <main data-doc-id>, the <head>'s winning where they differ. The
//                same on every machine a copy of the file reaches (git, a sync folder); a copy Gallery makes (另存为,
//                复制) gets a new one, a copy made outside keeps it, and the two files still have two file ids. Made
//                when Gallery makes a document; one a hand-written document lacks is given at its first real edit, never
//                to match a file id.
//   block id     a block in one document (data-block-id): as it is (src/shared/ids.mjs BLOCK_ID: eight lower-case
//                letters and digits, a letter first; docs/editor.md "Block ids"), unique within its document, its
//                scope that document's file id and version. Nothing here changes it.
//
// Pure: generating takes its random bytes from Web Crypto (crypto.getRandomValues, in Node and the browser alike) or
// from `random(n)`, a test's.

/** The lower-case base32 alphabet and its encoder: src/shared/ids.mjs's (one encoder for the core and src/shared/). */
export { BASE32, base32 };
/** The random bits of a folder id and a file id. */
export const ID_BITS = 128;
/** Their length: 128 bits at 5 a character, the last character's two low bits zero. */
export const ID_LENGTH = Math.ceil(ID_BITS / 5);
// 25 characters of any letter, then one whose two low bits are zero (its value a multiple of 4: a, e, i, m, q, u, y, 4),
// so that each id has one spelling (the canonical encoding of its 16 bytes).
const ID = new RegExp(`^[${BASE32}]{${ID_LENGTH - 1}}[aeimquy4]$`);
/** A Native ID: a UUID in its standard text, any version, either case (Gallery writes lower case). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/** The 16 bytes a folder id or a file id `id` is, or null when it is none. */
export function idBytes(id) {
  if (!ID.test(String(id ?? ""))) return null;
  const bytes = new Uint8Array(ID_BITS / 8);
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (const character of id) {
    buffer = (buffer << 5) | BASE32.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bytes[at++] = (buffer >>> (bits - 8)) & 255;
      bits -= 8;
      buffer &= (1 << bits) - 1;
    }
  }
  return bytes;
}

/** A new folder id: 128 random bits in lower-case base32 (26 characters). `random(n)`: n random bytes (a test's). */
export const newFolderId = (random = randomBytes) => base32(random(ID_BITS / 8));
/** A new file id: the folder id's shape, its own namespace. */
export const newFileId = (random = randomBytes) => base32(random(ID_BITS / 8));
/** Whether `value` is a folder id (26 lower-case base32 characters, canonical). */
export const isFolderId = (value) => ID.test(String(value ?? ""));
/** Whether `value` is a file id (the same shape). */
export const isFileId = (value) => ID.test(String(value ?? ""));

/** A new Native ID: a version 4 UUID, lower case. `random(n)`: n random bytes (a test's). */
export function newNativeId(random = randomBytes) {
  const bytes = random(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
/** Whether `value` is a Native ID (a UUID in its standard text, any version, either case, the blanks around it apart). */
export const isNativeId = (value) => UUID.test(String(value ?? "").trim());
/** Native ID `value` as Gallery compares it (trimmed, lower case), or null when it is none; the file keeps it as written. */
export const nativeIdOf = (value) => (isNativeId(value) ? String(value).trim().toLowerCase() : null);
/** Whether two Native IDs (as written) are one: both of a UUID's shape, equal case and blanks apart. */
export const sameNativeId = (a, b) => Boolean(nativeIdOf(a) && nativeIdOf(a) === nativeIdOf(b));

/** A block id (data-block-id): src/shared/ids.mjs's, as it is. */
export { BLOCK_ID };
/** Whether `value` is a block id. */
export const isBlockId = (value) => BLOCK_ID.test(String(value ?? ""));
