import { FOLDER_ID, WORKSPACE_ID } from "./project-id.mjs";

// What an extension may name a document by (0.5.2; docs/workbench.md "Extensions: documents, notes and the selection",
// skills/gallery/references/extensions.md "Documents, notes and the selection"), read in one place: the workbench's script API
// (src/workbench/app/features/extensions/documents.ts) and the server's GET /__gallery/documents/* (src/server/document-api.mjs)
// both go by it. Pure: nothing read, no Node. A value is one of
//   "~fp-<folder id>/<file id>"         a folder's document (the sidebar's entry, the route's ws and slug)
//   "~fp-<file id>/<the same file id>"   a file opened by itself (its runtime's project id is fp-<its file id>)
//   "<file id>"                          a file id alone (26 lower-case base32 characters: what resolve answers)
//   "~fp-<folder id>/<link>"             a workbench link (its name's words and its page id, shared/page-links.mjs), and its
//   "<link>"                             compact forms: the eight characters of the page id alone (unique on this computer) or
//                                        led by the folder's first eight, which only the server can say a file of
//   "#…", "http://127.0.0.1:<port>/#…"   any of these as the workbench's address has it (localhost too; another host: none)
//   "~ws-<6 hex>/<slug or link>"         a Gallery 0.4 workspace's document, and its "#~ws-…" address: the migration's record says
//                                        which file it became (src/migrations/refs.mjs)
//   { ws, slug }                         api.onRoute's route (or an object of a binding kept by ws and slug), either of the above
//   { fileId }, { ref }                  a file id; a ref string (resolve's answer, route.document)
// What it reads (parseDocumentRef):
//   { kind: "file", fileId, folder }      folder: "fp-<folder id>", or null for a file opened by itself or a file id alone
//   { kind: "page", page, folder, key }   a workbench link: its page id; `folder` its folder's project id where the link names it,
//                                        `key` the folder's first eight where the compact link carries them (else null each)
//   { kind: "legacy", ws, name }          an old workspace's: its id, and the slug (or a link) it had there
//   null                                  anything else: an over-long value, a path ("../x", "C:\\x"), another host's address, a
//                                        file id of another shape. Nothing of a value is ever made a path.

/** The longest value read (a longer one is none). */
export const REF_MOST = 2000;

const FILE = "[a-z2-7]{26}";
const FILE_ID = new RegExp(`^${FILE}$`);
// A slug of an old workspace (shared/places.mjs slugPattern, which needs Node), at most 120 characters.
const SLUG = /^(?=.{1,120}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
// A workbench link's shapes (shared/page-links.mjs LONG_LINK, SHORT_LINK, PAGE_LINK): its words (any letters, digits, "_" and
// "-", ending in "-"), then the page id (a letter and seven letters or digits); the compact one may have the folder's first eight
// (base32) before the page id.
const WORDS = "(?:[\\p{L}\\p{M}\\p{N}_-]{0,200}-)?";
const PAGE_ID = "[a-z][a-z0-9]{7}";
const PAGE = new RegExp(`^${WORDS}(${PAGE_ID})$`, "u");
const SHORT = new RegExp(`^${WORDS}([a-z2-7]{8})(${PAGE_ID})$`, "u");
// ~<project>/<name>, then what may follow a name (a block, a view, a line): the project and the name.
const IN_PROJECT = new RegExp(`^~(${FOLDER_ID}|${WORKSPACE_ID})/([^/?#]+)(?:[/?].*)?$`, "s");
const LOOPBACK = new Set(["127.0.0.1", "localhost"]);

/** Whether `value` is a file id (26 lower-case base32 characters, the FileRegistry's). */
export const isFileIdText = (value) => typeof value === "string" && FILE_ID.test(value);

// What follows a document's name in an address (a block, a view, a line: /k3xv9q2a, ?view=source, ?line=4) taken off.
const bare = (name) => name.replace(/[/?].*$/s, "");

/** The workbench's hash or part of it as words: decoded where it is a good encoding. */
function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** A string's reading (parseDocumentRef's), or null. */
function readText(value) {
  let text = value.trim();
  if (!text || text.length > REF_MOST || /[\u0000-\u001f\\]/.test(text)) return null;
  if (/^https?:\/\//i.test(text)) {
    let url;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (!LOOPBACK.has(url.hostname) || !url.hash) return null;
    text = url.hash;
  }
  if (text.startsWith("#")) text = decoded(text.slice(1));
  if (!text || text.length > REF_MOST) return null;
  if (FILE_ID.test(text)) return { kind: "file", fileId: text, folder: null };
  if (text.startsWith("~")) {
    const match = IN_PROJECT.exec(text);
    if (!match) return null;
    const [, project, name] = match;
    if (project.startsWith("ws-")) return SLUG.test(name) || PAGE.test(name) ? { kind: "legacy", ws: project, name } : null;
    if (FILE_ID.test(name)) return { kind: "file", fileId: name, folder: project.slice(3) === name ? null : project };
    const page = PAGE.exec(name);
    return page ? { kind: "page", page: page[1], folder: project, key: null } : null;
  }
  const name = bare(text);
  const short = SHORT.exec(name);
  if (short) return { kind: "page", page: short[2], folder: null, key: short[1] };
  const page = PAGE.exec(name);
  return page ? { kind: "page", page: page[1], folder: null, key: null } : null;
}

/** What `value` names (above), or null. */
export function parseDocumentRef(value) {
  if (typeof value === "string") return readText(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (typeof value.ref === "string") return readText(value.ref);
  if (typeof value.fileId === "string") return FILE_ID.test(value.fileId) ? { kind: "file", fileId: value.fileId, folder: null } : null;
  if (typeof value.ws === "string" && typeof value.slug === "string") {
    if (value.ws.length > 40 || value.slug.length > REF_MOST || /[/?#]/.test(value.slug)) return null;
    return readText(`~${value.ws}/${value.slug}`);
  }
  return null;
}

/**
 * A reading's words for the server's ?ref= (the workbench's: an object said as the string it reads as), or null: a file of a folder
 * "~fp-<folder id>/<file id>", a file id alone, a link "~fp-<folder id>/<page id>" or its compact form, an old workspace's
 * "~ws-<id>/<name>".
 */
export function refText(parsed) {
  if (!parsed) return null;
  if (parsed.kind === "file") return parsed.folder ? `~${parsed.folder}/${parsed.fileId}` : parsed.fileId;
  if (parsed.kind === "page") return parsed.folder ? `~${parsed.folder}/${parsed.page}` : `${parsed.key ?? ""}${parsed.page}`;
  if (parsed.kind === "legacy") return `~${parsed.ws}/${parsed.name}`;
  return null;
}

/** A document's ref as resolve answers it: "~fp-<folder id>/<file id>", a file opened by itself "~fp-<its file id>/<its file id>". */
export const documentRef = (fileId, folderId = null) => `~fp-${folderId ?? fileId}/${fileId}`;
