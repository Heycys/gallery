import { PROJECT_ID } from "./project-id.mjs";

// All projects share one origin. Only document resources and operations carry an owner;
// package assets and the workbench itself stay at the root of that origin.
// A project is a folder (~fp-<folder id>: docs/folders.md), which src/server/projects.mjs sends to its runtime by the prefix.
// An old workspace's prefix (0.4's ws-<6 hex>: a reader's bookmark) still reads as one (./project-id.mjs PROJECT_ID), for
// projects.mjs to answer with the page that says it is an old address.
export const projectBase = (id) => `/~${id}`;
const ITEM = new RegExp(`^~(${PROJECT_ID})/([^/]+)$`);
export function projectItem(value) {
  const match = ITEM.exec(String(value ?? ""));
  return match ? { ws: match[1], slug: match[2], base: projectBase(match[1]) } : null;
}
const PROJECT = new RegExp(`^(/~(${PROJECT_ID}))(?=/|$)`);
export const projectOfPath = (pathname) => PROJECT.exec(pathname)?.[2] ?? null;
export const localPath = (pathname) => pathname.replace(PROJECT, "") || "/";
export const currentProjectBase = () => PROJECT.exec(globalThis.location?.pathname ?? "")?.[1] ?? "";
export function workspaceAddress(address, base = currentProjectBase()) {
  if (!base || typeof address !== "string" || projectOfPath(address)) return address;
  // Editor modules, emoji data and the global custom-block catalog are shared by every
  // document. Keep their canonical URLs to reuse the cache without project redirects.
  if (/^\/__gallery\/(?:edit\/(?:v\/[a-f0-9]{16}\/)?src\/|components\/)/.test(address)) return address;
  return /^\/(?:__gallery\/|generated\/|pages\/)/.test(address) ? base + address : address;
}

/**
 * The document the page of `doc` is, as its server names it (5a-J): a local folder's Gallery document's file id (its main's
 * data-doc-file, which Gallery serves its page with), else main's data-doc-id (a Markdown page's file id);
 * null for none. Never a Gallery file's own data-doc-id where Gallery gave the page its file id: that is its Native ID, which
 * names no document to a server (the media routes, the uploads go by the file id) and which a copy of the file made elsewhere
 * keeps. Read on the page's first HTML main (5a-Q), the element the server writes the file id on (folder-runtime.mjs
 * withFileId: core/documents/identity.mjs's first real main), never a .doc-page or a main of an <svg> before it whose
 * data-doc-file or data-doc-id the file's author wrote. One rule with the kit's (render/kit/runtime/workspace.js ownDocument,
 * state.js reportScope, ui.js reportId).
 */
export const pageDocument = (doc = globalThis.document) => {
  const page = doc?.getElementsByTagNameNS?.("http://www.w3.org/1999/xhtml", "main")[0];
  return page?.dataset.docFile || page?.dataset.docId || null;
};

/**
 * The global a page the server makes of a document holds the start of a local folder's picture route in (shared/media.mjs
 * FOLDER_FILE_ROUTE: a script of the server's, server/page-pipeline.mjs picturesScript, that no export or copy of the view
 * keeps), where the kit finds a visual block's picture of a path (render/kit/visual.js): so that the kit's own files name no
 * address of the server's, as context.workspace's route (shared/workspace-query.mjs WORKSPACE_GLOBAL), and a page with none
 * (an export) shows its alt.
 */
export const PICTURES_GLOBAL = "__galleryPictures";
/** Document `docId`'s picture written `src` under picture route `route` (`wiki`: an embed of Obsidian's): media.mjs folderPictureUrl's shape. */
export const pictureAddress = (route, docId, src, wiki = false) => `${route}${docId}?src=${encodeURIComponent(src)}${wiki ? "&wiki=1" : ""}`;

/** Browser state is shared by origin, so a document's owner is part of its identity. */
export const documentKey = (slug, base = currentProjectBase()) => base && typeof slug === "string" && slug && !slug.startsWith("~") ? base.slice(1) + "/" + slug : slug;
export const workspaceStoragePrefix = (base = currentProjectBase()) => base ? "gallery-project:" + base.slice(1) + ":" : "";
