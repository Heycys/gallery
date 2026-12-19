export { defaultPreferencesFile, preferenceExamplesDirectory } from "./paths.mjs";

// Storage and migration live in preference-documents.mjs.

/**
 * The project id 写作偏好's page runtime answers at (src/server/preferences-runtime.mjs): a folder id's shape (fp- and
 * 26 lower-case base32 characters, its last one's two low bits zero: src/core/ids.mjs isFolderId), fixed, never one
 * the FolderRegistry gives (those are random), never in the sidebar.
 */
export const PREFERENCES_PROJECT = "fp-gallerywritingpreferencesa";

/**
 * The address of the page that edits preference `id` (preferences/<名字>.md) itself, in a frame of its own (?solo):
 * the runtime's /preference, which sends it on to the file's page by its file id (so that a page open on it stays on
 * it through a rename).
 */
export const preferencePage = (id) => `/~${PREFERENCES_PROJECT}/preference?id=${encodeURIComponent(id)}&solo`;
