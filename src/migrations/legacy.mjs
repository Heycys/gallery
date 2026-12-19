import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { LEGACY_PAIRS, legacyCandidate } from "../core/documents/legacy.mjs";
import { legacySourceIn } from "../server/legacy-source.mjs";

// The old layout as the migration reads it (4a, docs/folders.md "Migration"): its own spelling of every place, so that nothing here leans on the old runtime (src/shared/workspace.mjs
// layoutOf, documentFiles: stage 5a deletes them). Reads alone; never writes.
//
// A workspace (工作区) is a folder whose gallery.json is Gallery's ({ "gallery": "workspace", … }). Its documents are the
// folders at its root (no dot name, none of RESERVED_DIRS) holding doc.html (or report.html, before 0.1) with doc.json (or
// report.json) beside it; the old runtime listed one with its .html alone too. A folder that is no workspace holds old documents
// as the folder scan finds them (MF-16d: src/core/documents/legacy.mjs legacySource, the one rule: both files of a pair, the
// .html one, a <main class="doc-page"> and no gallery:format, as convertDocument reads it), at any depth.
//
//   <ws>/gallery.json                        the mark, and the global things' settings (components, pages, extensions, preferences)
//   <ws>/<slug>/doc.html, doc.json           a document: its source, its metadata (title, description, icon, look, created, …)
//   <ws>/<slug>/assets/, materials/          its pictures and files; what else is in its folder is the user's
//   <ws>/<slug>/annotations.json             its 批注
//   <ws>/<slug>/link.json                    a web link of the sidebar (no .html)
//   <ws>/components/<scope>/                 block packs (pack.json, <name>/component.json)
//   <ws>/pages/<slug>/page.json              custom pages
//   <ws>/extensions/<id>/extension.json      extensions
//   <ws>/preferences.md, preferences/*.md    写作偏好
//   <ws>/exports/                            exports (the user's files: left as they are)
//   <ws>/.gallery/outline.json               the sidebar: order, nesting (children), groups, head
//   <ws>/.gallery/links.json                 readable link names of documents ({ links: { slug: name }, former })
//   <ws>/.gallery/{blocks,hints,keys}.json   installed packs, closed hints, the sites' keys
//   <ws>/.gallery/emoji-library/             the emoji library
//   <ws>/.gallery/extensions/<id>/           what Gallery keeps of each extension (settings.json)
//   <ws>/.gallery/pages/<slug>/              the 写作偏好 page (an old-layout document of Gallery's own)
//   <ws>/.gallery/trash/<id>/                the workspace's trash
//   <ws>/.gallery/state/<kind>/<slug>/       each document's state: history, changes (the review), receipts, snapshots,
//                                            rewrites, dropped-annotations; pages/<slug>/ a custom page's; activity.json, token
//   <ws>/.gallery/{qa,built,cache,logs,try,backups,migrated.json,server.json}   what is made again, or Gallery's own

export const WORKSPACE_FILE = "gallery.json";
export const GALLERY_FOLDER = ".gallery";
export { LEGACY_PAIRS };
const DEVICES = ["con", "prn", "aux", "nul", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])];
/** The folders at a workspace's root that are no document whatever they hold. */
export const RESERVED_DIRS = new Set(["exports", "generated", ...DEVICES]);
/** The folders of a workspace's root that hold its global things (and no document, unless one was made there before them). */
export const GLOBAL_DIRS = Object.freeze(["components", "pages", "extensions", "preferences"]);
/** The kinds of a document's state under .gallery/state/<kind>/<slug>/. */
export const STATE_DIRS = Object.freeze(["history", "changes", "receipts", "snapshots", "rewrites", "dropped-annotations"]);
/** What a folder scan passes over (src/server/folder-scan.mjs SKIPPED), and how deep it looks for old documents in a folder. */
export const SKIPPED = new Set(["node_modules", "dist", "build", "out", "target", "_site", "coverage", "vendor", "__pycache__", "venv", "bower_components", "$recycle.bin", "system volume information"]);
export const FOLDER_DEPTH = 8;
export const FOLDER_ENTRIES = 50_000;

export const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const toPosix = (relative) => String(relative).split(path.sep).join("/");
export const fromPosix = (root, relative) => path.join(root, ...String(relative).split("/"));
export const readJsonFile = (file) => fs.readFile(file, "utf8").then((text) => JSON.parse(text.replace(/^﻿/, ""))).catch(() => null);
export const exists = (target) => fs.lstat(target).then(() => true, () => false);
const caseKey = (value) => (process.platform === "win32" || process.platform === "darwin" ? path.resolve(value).toLowerCase() : path.resolve(value));

/**
 * Whether path `relative` (posix) of folder `root` passes through a link (a symbolic link, a junction) at any of its parts, the
 * last one too, or lands somewhere else than where its parts say (its real path not the root's real path and its parts): what
 * the migration never takes away nor backs up, said instead (the review of 4a, H4: a junction's target outside the workspace
 * was emptied through it). A part not there ends the look (nothing beyond it to pass through).
 */
export async function throughLink(root, relative) {
  const realRoot = await fs.realpath(root).catch(() => path.resolve(root));
  let at = realRoot;
  for (const part of String(relative).split("/").filter(Boolean)) {
    at = path.join(at, part);
    const stat = await fs.lstat(at).catch(() => null);
    if (!stat) return false;
    if (stat.isSymbolicLink()) return true;
  }
  const real = await fs.realpath(at).catch(() => null);
  return real !== null && caseKey(real) !== caseKey(at);
}

/** Whether folder `root` is an old workspace: its gallery.json Gallery's ({ value, ours, reads }; read now). */
export function workspaceMark(root) {
  try {
    const value = JSON.parse(readFileSync(path.join(root, WORKSPACE_FILE), "utf8").replace(/^﻿/, ""));
    return { value, ours: value?.gallery === "workspace", reads: true };
  } catch (error) {
    return { value: null, ours: false, reads: error.code === "ENOENT" ? null : false };
  }
}

// The name of `names` (as the folder writes them) that is `wanted`, in any case, or null.
const named = (names, wanted) => names.find((name) => name.toLowerCase() === wanted) ?? null;

/**
 * The old document's names among `names` (a folder's): { html, json (null: none), both (doc.html and report.html both:
 * report.html left as the user's), old (report.*) } with the names as written, or null; by the names alone
 * (src/core/documents/legacy.mjs legacyCandidate). `pairOnly`: both files of a pair needed (a folder that is no workspace);
 * else an .html alone is one (the old runtime's, in a workspace). Outside a workspace a pair is one only where its .html reads
 * as one (oldDocumentIn, the one rule): folderDocuments and discover ask that.
 */
export const documentOf = (names, { pairOnly = false } = {}) => legacyCandidate(names, { alone: !pairOnly });

/**
 * The old document of folder `dir` (absolute) holding `names` (documentOf's answer), or null, by the one rule (MF-16d:
 * src/core/documents/legacy.mjs legacySource, its disk's side ../server/legacy-source.mjs): in an old workspace (`workspace`) the
 * old runtime's, an .html alone too, none declaring gallery:format (a document titled "report" migrated to report.html, a
 * folder already migrated and planned again); elsewhere both files of a pair whose .html reads as an old document (a
 * <main class="doc-page"> and no gallery:format, as convertDocument reads it: a plain page with a data file of its name is none); never
 * at a registered folder's root (`root`).
 */
export async function oldDocumentIn(dir, names, { workspace = false, root = false } = {}) {
  return (await legacySourceIn(dir, names, { workspace, root })) ? documentOf(names, { pairOnly: !workspace }) : null;
}

/**
 * The old documents of workspace `root`: [{ slug, dir (relative, posix), html, json, both, old, meta (its .json read, {} for
 * none or one that does not read), metaReads }], sorted by slug. Its 说明 page of before (a document marked "instructions":
 * true, whose page lives in .gallery/pages/ since) is said apart (`instructions`).
 */
export async function workspaceDocuments(root) {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || RESERVED_DIRS.has(entry.name.toLowerCase())) continue;
    const names = await fs.readdir(path.join(root, entry.name)).catch(() => []);
    const doc = documentOf(names);
    if (!doc) continue;
    const meta = doc.json ? await readJsonFile(path.join(root, entry.name, doc.json)) : {};
    found.push({ slug: entry.name, dir: entry.name, ...doc, meta: meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {}, metaReads: meta !== null, instructions: meta?.instructions === true });
  }
  return found.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/**
 * The web links at workspace `root`'s root (a folder holding link.json and no document): [{ slug, file (its link.json as the
 * folder writes the name, relative to `root`, posix) }], sorted by slug.
 */
export async function workspaceLinkFiles(root) {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const links = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const names = await fs.readdir(path.join(root, entry.name)).catch(() => []);
    const file = named(names, "link.json");
    if (!documentOf(names) && file) links.push({ slug: entry.name, file: `${entry.name}/${file}` });
  }
  return links.sort((x, y) => (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0));
}

/** The web links at workspace `root`'s root (a folder holding link.json and no document): [slug]. */
export const workspaceLinks = async (root) => (await workspaceLinkFiles(root)).map((link) => link.slug);

/**
 * The old documents in folder `root` that is no workspace (a local folder's, a project's): each folder below it holding both files
 * of a pair whose .html reads as one (oldDocumentIn: the folder scan's rule), at most FOLDER_DEPTH deep, dot names and a project's tools' folders passed over; a folder that is itself an old
 * workspace is not looked into (it is migrated as one). [{ slug (its folder's name), dir (relative, posix), … as above }].
 */
export async function folderDocuments(root) {
  const found = [];
  let seen = 0;
  const walk = async (relative, depth) => {
    if (depth > FOLDER_DEPTH || seen > FOLDER_ENTRIES) return;
    const absolute = relative ? fromPosix(root, relative) : root;
    const entries = await fs.readdir(absolute, { withFileTypes: true }).catch(() => []);
    seen += entries.length;
    if (relative) {
      const doc = await oldDocumentIn(absolute, entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
      if (doc) {
        const meta = doc.json ? await readJsonFile(path.join(absolute, doc.json)) : {};
        found.push({ slug: path.posix.basename(relative), dir: relative, ...doc, meta: meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {}, metaReads: meta !== null, instructions: false });
        return; // a document's folder: its assets/ and materials/ are its own
      }
      if (workspaceMark(absolute).ours) return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || SKIPPED.has(entry.name.toLowerCase())) continue;
      await walk(relative ? `${relative}/${entry.name}` : entry.name, depth + 1);
    }
  };
  await walk("", 0);
  return found.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
}

/**
 * Every file under `dir` (absolute), relative to it, posix, sorted: no link followed. A link (a symbolic link, a junction) is
 * not listed: `links` (an array, given) gets it, relative too (the migration leaves what a link reaches where it is: the review
 * of 4a, H4).
 */
export async function filesUnder(dir, { links = null } = {}) {
  const files = [];
  const walk = async (absolute) => {
    const entries = await fs.readdir(absolute, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const next = path.join(absolute, entry.name);
      if (entry.isSymbolicLink()) links?.push(toPosix(path.relative(dir, next)));
      else if (entry.isDirectory()) await walk(next);
      else if (entry.isFile()) files.push(toPosix(path.relative(dir, next)));
    }
  };
  await walk(dir);
  return files.sort();
}

/** Workspace `root`'s sidebar outline (.gallery/outline.json, version 1 or 2): { children, groups, head } or null. */
export async function workspaceOutline(root) {
  const value = await readJsonFile(path.join(root, GALLERY_FOLDER, "outline.json"));
  if (!value || typeof value !== "object") return null;
  const children = value.children && typeof value.children === "object" && !Array.isArray(value.children) ? value.children : Array.isArray(value.order) ? { "": value.order } : {};
  return { children, groups: Array.isArray(value.groups) ? value.groups : [], head: value.head ?? null };
}

/** Workspace `root`'s readable link names (.gallery/links.json): { slug: name } ({} for none). */
export async function workspaceLinkNames(root) {
  const value = await readJsonFile(path.join(root, GALLERY_FOLDER, "links.json"));
  return value?.links && typeof value.links === "object" ? value.links : {};
}

/**
 * The folders of document `slug`'s state in workspace `root`: { kind: absolute } for those there. One reached through a link
 * is not one (left where it is): `linked` (an array, given) gets its path, relative to `root`, posix.
 */
export async function stateOf(root, slug, { linked = null } = {}) {
  const found = {};
  for (const kind of STATE_DIRS) {
    const relative = `${GALLERY_FOLDER}/state/${kind}/${slug}`;
    const dir = path.join(root, GALLERY_FOLDER, "state", kind, slug);
    if (!(await exists(dir))) continue;
    if (await throughLink(root, relative)) linked?.push(relative);
    else found[kind] = dir;
  }
  return found;
}

/**
 * Workspace `root`'s global things, those recognised as Gallery's (a folder of the same name that holds the user's own is left
 * alone: a code project's components/): { components: [scope], strangers: [relative paths of components/, pages/,
 * extensions/ entries not recognised], pages: [slug], extensions: [id], preferences (preferences.md there), namedPreferences:
 * [file names], preferencePages: [slug], pageStates: [slug], emoji, keys, blocks, hints, extensionData: [id], trash: count,
 * exports }.
 */
export async function workspaceGlobals(root, { isDefault = false } = {}) {
  const dirs = async (relative) => (await fs.readdir(fromPosix(root, relative), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && !entry.name.startsWith("."));
  const has = (relative) => exists(fromPosix(root, relative));
  const strangers = [];
  const components = [];
  for (const scope of await dirs("components")) {
    const inner = await dirs(`components/${scope.name}`);
    const pack = await has(`components/${scope.name}/pack.json`);
    let blocks = false;
    for (const each of inner) if (await has(`components/${scope.name}/${each.name}/component.json`)) blocks = true;
    if (pack || blocks) components.push(scope.name);
    else strangers.push(`components/${scope.name}`);
  }
  const pages = [];
  for (const page of await dirs("pages")) {
    if (await has(`pages/${page.name}/page.json`)) pages.push(page.name);
    else strangers.push(`pages/${page.name}`);
  }
  const extensions = [];
  for (const extension of await dirs("extensions")) {
    if (await has(`extensions/${extension.name}/extension.json`)) extensions.push(extension.name);
    else strangers.push(`extensions/${extension.name}`);
  }
  // 写作偏好: Gallery's own only where the old runtime read them (the review of 4a, low 7: a project's preferences.md or
  // preferences/ of the same names in a workspace that is a code project too is left alone). preferences/<name>.md once its
  // gallery.json says the preference files were set up (preferences.initialized: the old runtime made and lists every .md
  // there); preferences.md, the single file of before them, where they were not, in the default workspace (whose preferences
  // the old runtime read) or one whose 写作偏好 page names it (.gallery/pages/<slug>/doc.json: no "preference", or
  // "preferences.md").
  const settings = workspaceMark(root).value;
  const initialized = settings?.preferences?.initialized === true;
  const namedPreferences = initialized ? (await fs.readdir(fromPosix(root, "preferences"), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isFile() && entry.name.endsWith(".md") && !entry.name.startsWith(".")).map((entry) => entry.name).sort() : [];
  const legacyPreferences = !initialized && (await has("preferences.md")) && (isDefault || (await preferencePageOf(root)));
  const listed = async (relative) => (await dirs(relative)).map((entry) => entry.name).sort();
  return {
    components: components.sort(),
    strangers: strangers.sort(),
    pages: pages.sort(),
    extensions: extensions.sort(),
    preferences: legacyPreferences,
    namedPreferences,
    preferencePages: await listed(`${GALLERY_FOLDER}/pages`),
    pageStates: await listed(`${GALLERY_FOLDER}/state/pages`),
    emoji: await has(`${GALLERY_FOLDER}/emoji-library`),
    keys: await has(`${GALLERY_FOLDER}/keys.json`),
    blocks: await has(`${GALLERY_FOLDER}/blocks.json`),
    hints: await has(`${GALLERY_FOLDER}/hints.json`),
    extensionData: await listed(`${GALLERY_FOLDER}/extensions`),
    trash: (await listed(`${GALLERY_FOLDER}/trash`)).length,
    exports: await has("exports"),
  };
}

// Whether workspace `root`'s 写作偏好 page (.gallery/pages/<slug>/: an old-layout document of Gallery's own) is the one of
// preferences.md (its metadata's "preference" absent, or "preferences.md").
async function preferencePageOf(root) {
  const pages = path.join(root, GALLERY_FOLDER, "pages");
  for (const entry of await fs.readdir(pages, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const names = await fs.readdir(path.join(pages, entry.name)).catch(() => []);
    const doc = documentOf(names);
    if (!doc?.json) continue;
    const meta = await readJsonFile(path.join(pages, entry.name, doc.json));
    if (meta && typeof meta === "object" && (meta.preference === undefined || meta.preference === "preferences.md")) return true;
  }
  return false;
}
