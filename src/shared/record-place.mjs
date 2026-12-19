import { BLOCK_ID } from "./ids.mjs";

// A link to a record of a database (记录链接, docs/render.md "A link to a record"): what stands after a document's address
// (…/#<link>/<place>, ../计划/计划.html#<place>) or after the # of a link within it is "<block id>/<record id>", the
// database's block id (ids.mjs BLOCK_ID) and its row's data-record (RECORD_ID). No address is read otherwise for it: a
// workbench's hash and a file's link already carry what stands after the document as the block (page-address.mjs), and
// whoever goes there (the page editor, the kit's links for a reader, the checks) finds the whole place first, an element
// whose own id holds a "/" staying that element's, and reads it as a record's only where nothing is. Pure.

/** What a record's id may be: letters, digits, "-" and "_", 64 at most (its row's data-record, its body's slot). */
export const RECORD_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The database and the record `place` names ("<block id>/<record id>"): { block, record }, or null for any other place. */
export function recordPlace(place) {
  const text = typeof place === "string" ? place : "";
  const at = text.indexOf("/");
  if (at < 0) return null;
  const block = text.slice(0, at);
  const record = text.slice(at + 1);
  return BLOCK_ID.test(block) && RECORD_ID.test(record) ? { block, record } : null;
}

/** The place of record `record` of the database whose block id is `block`. */
export const recordPlaceOf = (block, record) => `${block}/${record}`;
