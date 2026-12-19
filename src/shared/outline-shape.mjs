// The shape of the sidebar's columns (栏: workbench.json of the data folder, which ./outline.mjs reads and writes), pure, the
// same on the server and in the workbench (workspace/meta.ts), and the keys a column's top level goes by.
//
// A column is { id, title? }, an extension's { id: "ext-<source>", extension: "<source>" } or a local folder's
// { id: "fp-<folder id>", folder: "fp-<folder id>" }:
// - "docs" (DOCS) is the column the documents had before 0.5.0, always there and never removed: the sidebar draws it not;
// - an extension's column is the one extensions/<id>/sidebar.json provides (./extension-sidebar.mjs), "<id>:<column>" one its
//   program writes in its columns/ folder (columns/<column>.json, shown while the extension is enabled): its place is kept here,
//   so that it can be dragged, but its title and its entries are the extension's, never the outline's;
// - a local folder's column (docs/folders.md, ./folders.mjs: one for each registered folder): its place alone is kept here, its
//   rows are the folder's files on disk;
// - any other is one the user made before 0.5.0 (a column's ⋯ › 新建栏), kept as it is and drawn not. `title` is the user's
//   name for it.
// Their order is the sidebar's. No column holds an entry of the outline's any more: the tree of documents went with the
// workspaces (0.5.0); a column's top level is kept as an empty list under its top key ("" the 文档 column's, ":<id>" another's).

import { FOLDER_ID, PROJECT_ID } from "./project-id.mjs";

/** The 文档 column's id: never removed (the sidebar draws it not). */
export const DOCS = "docs";
/** A column's id: a slug's letters ("docs", "g-7k2m"), 64 at most. */
export const groupIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** At most 50 columns, a title of 100 characters at most. */
export const GROUP_LIMITS = { groups: 50, title: 100 };

/**
 * An extension's id, the name of its folder under extensions/: a slug of 48 letters, digits and dashes at most (its column's id
 * is ext-<id>, 64 at most), and never the notation of a project's id (an old workspace's ws- and six hex digits, a local folder's
 * fp- and its folder id: an address `#~<project id>/…` is a document's, `#~<id>/<entry>` an entry of an extension).
 */
export const EXTENSION_ID_MAX = 48;
export const extensionIdPattern = new RegExp(`^(?!${PROJECT_ID}$)[a-z0-9]+(?:-[a-z0-9]+)*$`);
export const isExtensionId = (id) => typeof id === "string" && id.length <= EXTENSION_ID_MAX && extensionIdPattern.test(id);
/**
 * What an extension's column is named by (its "source"): the extension's id for its sidebar.json, or
 * "<id>:<column>" for columns/<column>.json, the column's id a name of the same letters. It is the column's
 * `extension` in the outline, its group id after ext- and its entries' keys after ~ (`~yuque:docs/team`).
 */
export const isColumnSource = (value) => {
  if (typeof value !== "string") return false;
  const parts = value.split(":");
  return parts.length <= 2 && parts.every(isExtensionId);
};
/** The extension a column source is of, and its columns/ column (null for its sidebar.json). */
export const sourceParts = (source) => { const [extension, column = null] = source.split(":"); return { extension, column }; };
/** The id of the column extension source `id` makes (ext-<id>, or ext-<id>:<column>, 101 at most). */
export const extensionGroupId = (id) => `ext-${id}`;

const FOLDER = new RegExp(`^${FOLDER_ID}$`);
/** Whether `value` is a local folder's id, the id of its column too (fp- and its folder id, 26 base32 characters). */
export const isFolderColumnId = (value) => typeof value === "string" && FOLDER.test(value);

/** A column's top key: "" for 文档 (as before columns came), ":<id>" for another. */
export const topOf = (id) => (id === DOCS ? "" : `:${id}`);
/** Whether a key is a column's top level. */
export const isTop = (key) => key === "" || key.startsWith(":");

const tidy = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/**
 * Column `value` as it is kept ({ id, title? }, an extension's { id, extension } or a local folder's { id, folder }), or null
 * for one that is none. An extension's column is its id's, whatever else a file says of it: no title (the extension's own).
 */
export function groupOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, extension } = value;
  // An extension's column is named by its source (isColumnSource), a columns/ one's with a colon in it.
  if (isColumnSource(extension) && id === extensionGroupId(extension)) return { id, extension };
  // A local folder's column: its id the folder's, its rows the folder's files; a title only where the reader renamed the column
  // (its menu's 重命名, 2026-12-13: the sidebar's name of it, the folder on disk as it is; none: the folder's name).
  if (isFolderColumnId(value.folder) && id === value.folder) {
    const title = tidy(value.title).slice(0, GROUP_LIMITS.title);
    return { id, folder: id, ...(title ? { title } : {}) };
  }
  if (typeof id !== "string" || id.length > 64 || !groupIdPattern.test(id)) return null;
  const title = tidy(value.title).slice(0, GROUP_LIMITS.title);
  return { id, ...(title ? { title } : {}) };
}

/** Whether `groups` is a list of columns to keep: each a column, ids once each, 文档 among them, 50 at most. */
export function validGroups(groups) {
  if (!Array.isArray(groups) || groups.length === 0 || groups.length > GROUP_LIMITS.groups) return false;
  const ids = new Set();
  for (const value of groups) {
    const group = groupOf(value);
    if (!group || ids.has(group.id)) return false;
    if (value.title !== undefined && (typeof value.title !== "string" || tidy(value.title).length > GROUP_LIMITS.title)) return false;
    if (value.extension !== undefined && group.extension !== value.extension) return false;
    if (value.folder !== undefined && group.folder !== value.folder) return false;
    ids.add(group.id);
  }
  return ids.has(DOCS);
}
