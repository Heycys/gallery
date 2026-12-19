// DocumentPlace and the resolver of places: where a document is, and nothing else (docs/internals.md "Core contracts"). Every system that reads or shows a document (the render, the preview's
// routes, the exports, the readings, the checks) is handed a place by its runtime and never puts a path together of a
// slug and a root of its own; none falls back to the default workspace. A place says where, never what: what a document
// says of itself (title, icon, look) is its format's to read (../formats.mjs FormatAdapter `info`), what its references
// may name is the ResourceResolver's (../resources.mjs), the state kept of it is the DocumentStateStore's
// (./state.mjs, by its file id). A place is data alone: plain values, frozen, so that it goes to another thread as it is.
//
// The contract (locked by 1a′; changed only by the main session):
//
//   fileId            the document's file id in this runtime: what its routes, its edit map, its storage keys and its state
//                     go by. Opaque: never shown to a reader, never the base a link is read from, never checked for a shape
//                     (a slug, a doc id, a file id of the FileRegistry all do), never read off the file (main[data-doc-id]
//                     is the document's Native ID, ../ids.mjs). Today a workspace's document's slug, a local folder's doc
//                     id; the FileRegistry's file id from 1b
//   folderId          the folder it was registered under, as its runtime gives it (never made up here: no hash of a path
//                     by default), or null for one under none (a check given a folder alone, a file opened by itself
//                     before 1b gives it a scope)
//   sourcePath        its source file's absolute path, worked out by the resolver (never a path a client gave): a location,
//                     not a permission: every side effect has the core check the place again (locationRevision)
//   baseDir           the folder its relative references and links are read from (the source's folder)
//   resourceRoot      the folder no reference of it may leave: a boundary, not the base (the ResourceResolver refuses
//                     every reference of a place without one)
//   locationRevision  an opaque token of where it is, compared for equality alone: the FileRegistry's from 1b, changed by a
//                     move and a rename (Gallery's, or another program's the registry follows), never by the file written
//                     over in place (an atomic replace keeps it: the same document, its new inode taken; F2 L3). A side effect asked with
//                     a stale one is refused or resolved again (6.2). A stand-in place's (a folder runtime's, a scratch
//                     folder's) is a hash of its source's path: it changes with that alone, and no code may rely on more
//   relativePath      (optional) its source's path relative to its folder's root, "/" between the parts, where the
//                     runtime knows one (the FileRegistry's location, 1b)
//
// A resolver of places (PlaceResolver) is one registered folder's: its runtime makes it once and hands it to what
// renders (never made again per request, never rebuilt on another thread: what another thread needs of it is resolved
// first and sent as data, the page blocks' targets, src/render/page-chips.mjs pageChipTargets).
//
//   placeOf(fileId)          the place of the document `fileId` names, or null for an id no document of it can have
//                            (what the routes go by)
//   resolveLink(from, href)  what link `href` of the document at place `from` names (a LinkReading, below), read from
//                            `from`'s folder by the folder's own rule (what the page blocks and the link notes go by)
//
// What a resolver is not: the place of a document's look (its folder's default look is the look service's, its runtime's,
// 6.5), the evidence of who a file is (the FileRegistry's, ./registry.mjs), the
// list of a folder's documents (the FolderRuntime's tree).

/** The fields every place has, in the order a place writes them. */
export const PLACE_FIELDS = Object.freeze(["fileId", "folderId", "sourcePath", "baseDir", "resourceRoot", "locationRevision"]);
/** The fields a place may have besides. */
export const PLACE_OPTIONAL = Object.freeze(["relativePath"]);

/**
 * @typedef {object} DocumentPlace
 * @property {string} fileId
 * @property {string | null} folderId
 * @property {string} sourcePath
 * @property {string} baseDir
 * @property {string} resourceRoot
 * @property {string} locationRevision
 * @property {string} [relativePath]
 */

/**
 * What a link of a document reads as (PlaceResolver.resolveLink): `address`, the link read as an absolute address from
 * the document (null where it does not read as one); `workbench`, whether it is a workbench's address (/#<page id>…), read
 * by the names of the folder's documents; `fileId` and `block`, the document and the block of it it names (null: none);
 * `name`, that document as the folder's rule names it, what a message says (a workspace's slug; never the file id);
 * `place`, that document's place (null where no document of the folder can have that id: whether its file is there is the
 * caller's to look); `stray`, whether it reads like a link to a document of the folder and leads to none (a title written
 * for a folder name: ../目标页/doc.html).
 * @typedef {{ address: string | null, workbench: boolean, fileId: string | null, name: string | null, block: string | null, place: DocumentPlace | null, stray: boolean }} LinkReading
 */

/**
 * @typedef {object} PlaceResolver
 * @property {(fileId: string) => DocumentPlace | null} placeOf
 * @property {(from: DocumentPlace, href: string) => LinkReading} resolveLink
 */

/**
 * A place of these fields (PLACE_FIELDS, `relativePath` where given), frozen. Throws for a field missing or of the
 * wrong type: a place is made whole or not at all.
 */
export function makePlace({ fileId, folderId = null, sourcePath, baseDir, resourceRoot, locationRevision, relativePath }) {
  const place = { fileId, folderId, sourcePath, baseDir, resourceRoot, locationRevision };
  if (relativePath !== undefined) place.relativePath = relativePath;
  const wrong = PLACE_FIELDS.filter((key) => (key === "folderId" ? place[key] !== null && typeof place[key] !== "string" : typeof place[key] !== "string"));
  if (relativePath !== undefined && typeof relativePath !== "string") wrong.push("relativePath");
  if (wrong.length) throw new Error(`a document's place needs ${wrong.join(", ")} (src/core/documents/place.mjs)`);
  return Object.freeze(place);
}

/** Whether `value` is a place (PLACE_FIELDS of their types). */
export const isPlace = (value) => Boolean(value) && typeof value === "object"
  && typeof value.fileId === "string" && typeof value.sourcePath === "string" && typeof value.baseDir === "string"
  && typeof value.resourceRoot === "string" && typeof value.locationRevision === "string"
  && (value.folderId === null || typeof value.folderId === "string");

/** `place` when it is one, else an error saying `who` needs it: what a renderer does first. */
export function needPlace(place, who) {
  if (isPlace(place)) return place;
  throw new Error(`${who} needs the document's place (src/core/documents/place.mjs): none was given`);
}

/** `places` when it is a resolver of places (placeOf and resolveLink), else an error saying `who` needs it. */
export function needResolver(places, who) {
  if (places && typeof places.placeOf === "function" && typeof places.resolveLink === "function") return places;
  throw new Error(`${who} needs the resolver of the document's folder (src/core/documents/place.mjs): none was given`);
}

/** Whether two places are where the same file is now: the same file id and the same location revision. */
export const samePlace = (a, b) => isPlace(a) && isPlace(b) && a.fileId === b.fileId && a.locationRevision === b.locationRevision;
