// A project's short id, the one shape every address, entry and route of a project goes by
// (docs/folders.md "Ids"): an old Gallery workspace's (0.4's) is ws- and six hex digits (src/migrations/legacy-ids.mjs
// workspaceId), a local folder's fp- and its folder id (./folders.mjs, the FolderRegistry: 26 lower-case base32
// characters, random and kept, src/core/ids.mjs isFolderId;
// before which it was six hex digits of a hash of its path). What reads an address takes both (PROJECT_ID) and then
// goes by the prefix (projectKind): an old workspace's address is answered by the app host's page that says it moved
// (src/server/app-routes.mjs) and read by the migration, a local folder's goes to the folder runtime (src/server/folder-runtime.mjs).
// Pure, the same on the server, in the workbench and on a page. The kit's state.js, a file the kit
// ships as it is, spells PROJECT_ID out (tests/unit/folders.mjs holds it to this one).

/** A project's id as a regular expression's text (no anchors, no group): ws- and six hex digits, or fp- and a folder id. */
export const PROJECT_ID = "(?:ws-[0-9a-f]{6}|fp-[a-z2-7]{26})";
/** A Gallery workspace's id, the part of PROJECT_ID it is. */
export const WORKSPACE_ID = "ws-[0-9a-f]{6}";
/** A local folder's id, the other part: fp- and its folder id (src/core/ids.mjs: 26 lower-case base32 characters). */
export const FOLDER_ID = "fp-[a-z2-7]{26}";
/** The prefix of a local folder's project id. */
export const FOLDER_PREFIX = "fp-";

const PROJECT = new RegExp(`^${PROJECT_ID}$`);

/** Whether `value` is a project's id (ws- and six hex digits, or fp- and a folder id). */
export const isProjectId = (value) => PROJECT.test(String(value ?? ""));
/** Whether `value` is a Gallery workspace's id (ws- and six hex digits). */
export const isWorkspaceId = (value) => isProjectId(value) && String(value).startsWith("ws-");
/** Whether `value` is a local folder's id (fp- and a folder id). */
export const isFolderId = (value) => isProjectId(value) && String(value).startsWith(FOLDER_PREFIX);
/** What kind of project id `value` is: "workspace", "folder", or null for none. */
export const projectKind = (value) => (isWorkspaceId(value) ? "workspace" : isFolderId(value) ? "folder" : null);
/** The project id of folder id `folderId` (the FolderRegistry's): fp-<folder id>. */
export const folderProjectId = (folderId) => `${FOLDER_PREFIX}${folderId}`;
/**
 * The folder id a local folder's project id `projectId` carries (fp-<folder id>: its folder id; the FileRegistry's shards
 * and the folder's data go by it), or the value itself where it has no prefix (a folder id already).
 */
export const bareFolderId = (projectId) => (String(projectId ?? "").startsWith(FOLDER_PREFIX) ? String(projectId).slice(FOLDER_PREFIX.length) : String(projectId ?? ""));

/**
 * A sidebar entry of a local folder's document: "~fp-<folder id>/<file id>" (the workbench's key of it, its address's
 * `#~fp-…/<file id>`, and how the 收藏 names it in favorites.json: ./favorites.mjs, stage 3f; a file opened by itself is
 * "~fp-<its file id>/<its file id>"). Its two parts: the project id the entry was written with, and the file id (the
 * FileRegistry's, 26 lower-case base32 characters, which is what the entry stands for: the folder part follows the file).
 */
export const FOLDER_ENTRY = new RegExp(`^~(${FOLDER_ID})/([a-z2-7]{26})$`);
/** Whether `value` is a local folder's document's entry ("~fp-<folder id>/<file id>"). */
export const isFolderEntry = (value) => typeof value === "string" && FOLDER_ENTRY.test(value);
/** The file id a local folder's document's entry names (null for anything else). */
export const fileOfEntry = (value) => (typeof value === "string" ? FOLDER_ENTRY.exec(value)?.[2] ?? null : null);

/**
 * A preview grant's id (the media plan's P7, docs/folders.md "A file looked at by itself": a picture, a PDF, a sound or a video opened
 * by its path, in no registered folder, src/server/preview-grants.mjs): pv- and 26 lower-case base32 characters, random. Its key in the
 * workbench is "~pv-<id>/<its name>" (a file's view, as a folder's file is "~fp-<folder id>/<its path>"), its address "#~pv-<id>".
 */
export const PREVIEW_GRANT_ID = "pv-[a-z2-7]{26}";
const PREVIEW_GRANT = new RegExp(`^${PREVIEW_GRANT_ID}$`);
/** Whether `value` is a preview grant's id (pv- and 26 lower-case base32 characters). */
export const isPreviewGrantId = (value) => PREVIEW_GRANT.test(String(value ?? ""));
