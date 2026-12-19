import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ownerOnlyFolder } from "./files.mjs";
import { galleryPaths, globalPlaces } from "./gallery-paths.mjs";

// The places of the user's global Gallery things, and the names and tools around them (docs/internals.md "Where Gallery keeps
// what"): what was left of the old workspace module (./workspace.mjs, 0.4.3's) once stage 5a-G took the workspaces away (0.5.0:
// no workspace, every document a file in a folder; the old workspaces are read by the migration alone, src/migrations/). What is
// here:
//   - layoutOf: the global places (./gallery-paths.mjs globalPlaces: the asset folder ~/.gallery/ and the data folder) by what
//     they hold, or a scratch folder's own (scratchWorkspace: gallery block check's copy of a package, a block's pictures);
//   - the file of the global things' settings and how it is read (settingsTextOf; settings.json of the data folder, a scratch
//     folder's gallery.json), the folder a write of them goes into (globalFolderFor);
//   - the default folder's path (defaultFolderPath, 我的文档) and the user's documents folder (documentsFolder);
//   - whether a folder is an old workspace (oldWorkspaceAt: its gallery.json Gallery's), which a few places still tell apart
//     to say "migrate it" (the migration reads it: src/migrations/legacy-*.mjs);
//   - the names a block package, a custom page or a scratch folder's file may have (slugPattern, isSlugName, RESERVED…) and
//     the component packages of a components/ folder (packageFolders).
// Node's built-ins only.

export const WORKSPACE_FILE = "gallery.json";
/**
 * What tells a workspace's gallery.json from another program's file of that name, which is all a
 * reader of it looks at: what else it holds is whose it is (`components`, ./component-catalog.mjs).
 */
export const WORKSPACE_MARK = { gallery: "workspace", version: 1 };
/** A document's slug: lowercase kebab-case. */
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The names Windows keeps for devices, which no folder of a workspace takes: a workspace moves between systems. */
export const DEVICE_NAMES = new Set(["con", "prn", "aux", "nul", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])]);
/**
 * Names at the root that are never a document's: exports/; generated, for ../generated/doc.html would
 * be the page of the document called doc (the preview's /generated/<slug>.html, src/server/routes.mjs);
 * and the names Windows keeps for devices.
 */
export const RESERVED = new Set(["exports", "generated", ...DEVICE_NAMES]);
/**
 * The folder of a workspace's component packages. Unlike RESERVED it hides nothing: a document called
 * so, made before the packages came, keeps its folder and stays a document beside them. It is only a
 * name no new document takes (slugTaken, keptName), the next free one coming instead.
 */
export const COMPONENTS_FOLDER = "components";
/**
 * The folder of a workspace's custom pages (pages/<slug>/: ./pages.mjs). As components/, it hides
 * nothing: a document called so, made before the custom pages came, keeps its folder and stays a
 * document beside them; it is only a name no new document or page takes.
 */
export const PAGES_FOLDER = "pages";
/**
 * The folder of a workspace's extensions (extensions/<id>/: ./extensions.mjs), each of which may provide a
 * column of the sidebar (sidebar.json) and holds whatever else the extension keeps. As components/ and
 * pages/, it hides nothing: a document called so, made before extensions came, keeps its folder and stays
 * a document beside them; it is only a name no new document or page takes.
 */
export const EXTENSIONS_FOLDER = "extensions";
/** A component package's manifest, which is what makes a folder of components/ a package. */
export const PACKAGE_MANIFEST = "component.json";
/** The folders a document keeps beside its files: what is its own of a folder it shares with the packages or the custom pages. */
export const DOCUMENT_FOLDERS = ["assets", "materials"];
/** The folders at the root that hold no document but may share their name with one made before them. */
export const SHARED_FOLDERS = [COMPONENTS_FOLDER, PAGES_FOLDER, EXTENSIONS_FOLDER, 'preferences'];
/** Whether a new document (or custom page) may not be called `name`, whatever the workspace holds. */
export const keptName = (name) => RESERVED.has(name) || SHARED_FOLDERS.includes(name);
/** Whether `name` may be a document's slug. */
export const isSlugName = (name) => typeof name === "string" && slugPattern.test(name) && !RESERVED.has(name);

/**
 * What the text of a gallery.json is (an old workspace's, or a scratch folder's file of settings), a byte-order mark passed
 * over, which an editor on Windows may write: { value, ours, reads }, `reads` whether it is JSON at all, `ours` whether it says
 * it is Gallery's. One that does not read says neither: it may be anyone's, a workspace's with a slip in it.
 */
export function markerOf(text) {
  try {
    const value = JSON.parse(text.replace(/^﻿/, ""));
    return { value, ours: value?.gallery === WORKSPACE_MARK.gallery, reads: true };
  } catch {
    return { value: null, ours: false, reads: false };
  }
}

/**
 * What marks settings.json of the data folder, the file of the global things' settings (layoutOf's `settings`), as
 * gallery.json's mark marks a workspace's: written into one made new, never needed to read one.
 */
export const SETTINGS_MARK = { gallery: "settings", version: 1 };

/**
 * The text of `root`'s file of the global things' settings (layoutOf's `settings`) as markerOf reads gallery.json: { value,
 * ours, reads }. A scratch folder's (scratchWorkspace) is its gallery.json, and markerOf's; else it is settings.json of Gallery's
 * data folder, which is Gallery's by where it is: ours whatever mark it holds, as long as it reads as a JSON object.
 */
export function settingsTextOf(text, root) {
  if (isScratch(root)) return markerOf(text);
  try {
    const value = JSON.parse(text.replace(/^﻿/, ""));
    const object = Boolean(value) && typeof value === "object" && !Array.isArray(value);
    return { value: object ? value : null, ours: object, reads: true };
  } catch {
    return { value: null, ours: false, reads: false };
  }
}

/** The mark `root`'s settings file made new starts with (layoutOf's `settings`): a scratch folder's gallery.json's, else settings.json's (SETTINGS_MARK). */
export const settingsMark = (root) => (isScratch(root) ? WORKSPACE_MARK : SETTINGS_MARK);

/**
 * Make the folder a write of the global things' settings or state goes into (`file`: one of layoutOf's places) where it is in
 * the data folder or the asset folder, which may not be there yet. The data folder made, or kept, the owner's alone on POSIX
 * first, for a file in it (./files.mjs ownerOnlyFolder: the 3a security review).
 */
export async function globalFolderFor(file) {
  const { data } = globalPlaces();
  const within = path.relative(data, path.resolve(file));
  if (within !== "" && !within.startsWith("..") && !path.isAbsolute(within)) ownerOnlyFolder(data);
  await fs.mkdir(path.dirname(file), { recursive: true });
}

const markerAt = (file) => {
  try {
    return markerOf(readFileSync(file, "utf8"));
  } catch {
    return { value: null, ours: false, reads: false };
  }
};

/**
 * The default folder (默认文件夹; 我的文档 in the sidebar): the path service's (./gallery-paths.mjs: GALLERY_DEFAULT_FOLDER, else
 * GALLERY_DEFAULT_WORKSPACE, which the browser scenarios set for their studio, else Gallery in the user's Documents folder).
 * Only a path.
 */
export const defaultFolderPath = ({ env = process.env, home = os.homedir(), cwd = process.cwd() } = {}) => galleryPaths({ env, home, cwd, documents: () => documentsFolder({ home, env }) }).defaultFolder;

/** Whether folder `folder` is an old workspace (0.4.3's): its gallery.json there and Gallery's (markerOf). Reads that one file. */
export const oldWorkspaceAt = (folder) => markerAt(path.join(folder, WORKSPACE_FILE)).ours;



// Where Windows keeps the Documents folder Explorer shows as 文档: the Personal shell folder, as the
// user's own registry holds it (%USERPROFILE%\Documents as Windows sets it up; OneDrive's Documents
// when OneDrive backs the folder up, another drive's when the user moved it there).
const SHELL_FOLDERS = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";

/**
 * The Personal shell folder's value as reg.exe prints it (%USERPROFILE%\Documents, or a path), else
 * null. reg.exe writes in the console's code page (GBK on a Chinese Windows): a value with any other
 * byte than ASCII is read again with the code page set to UTF-8, so that a folder named in Chinese
 * (OneDrive - 公司) comes out whole; an ASCII one costs one reg.exe (about 30 ms).
 */
function registryDocuments() {
  const system = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
  const valueOf = (output) => /^\s*Personal\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(output)?.[1] ?? null;
  const query = (bytes) => bytes.status === 0 && Buffer.isBuffer(bytes.stdout) ? bytes.stdout : null;
  const ascii = query(spawnSync(path.join(system, "System32", "reg.exe"), ["query", SHELL_FOLDERS, "/v", "Personal"], { windowsHide: true, timeout: 5000 }));
  if (!ascii) return null;
  if (ascii.every((byte) => byte < 0x80)) return valueOf(ascii.toString("utf8"));
  const command = `"chcp 65001 >nul & "${path.join(system, "System32", "reg.exe")}" query "${SHELL_FOLDERS}" /v Personal"`;
  const utf8 = query(spawnSync(process.env.ComSpec ?? path.join(system, "System32", "cmd.exe"), ["/d", "/s", "/c", command], { windowsHide: true, windowsVerbatimArguments: true, timeout: 5000 }));
  return utf8 ? valueOf(utf8.toString("utf8")) : null;
}

// The Personal value as registryDocuments reads it, once a process: every defaultWorkspace() asks for it
// where GALLERY_DEFAULT_WORKSPACE names no folder (a server `gallery open` started: some 300 times as a
// document's page loads, and a command a dozen), and each reg.exe blocked for some 30 ms.
let personal;
const registryOnce = () => (personal === undefined ? (personal = registryDocuments()) : personal);
// The user's own home as the system knows it, once a process too.
let ownHome;
const realHomeOnce = () => {
  if (ownHome === undefined) {
    try {
      ownHome = os.userInfo().homedir;
    } catch {
      ownHome = null;
    }
  }
  return ownHome;
};

const sameFolder = (a, b, platform) => {
  const [one, two] = [path.resolve(a), path.resolve(b)];
  return platform === "win32" ? one.toLowerCase() === two.toLowerCase() : one === two;
};

/**
 * The user's Documents folder, the default folder's parent (我的文档, ~/Documents/Gallery): on Windows the one Explorer shows as
 * 文档 (SHELL_FOLDERS' Personal, read once a process, its %VARIABLES% expanded), read for the user's own home alone (a test
 * or a sandbox naming another HOME/USERPROFILE gets <that home>/Documents, never the user's folder);
 * on Linux the XDG documents folder (~/.config/user-dirs.dirs' XDG_DOCUMENTS_DIR: ~/文档 on a Chinese
 * desktop); a folder either names that is not there, or not absolute, is passed over; else, and on
 * macOS, <home>/Documents. `realHome`, `readRegistry`, `readText` and `exists` are the tests'.
 */
export function documentsFolder({
  home = os.homedir(), env = process.env, platform = process.platform,
  realHome = realHomeOnce(),
  readRegistry = registryOnce, readText = (file) => readFileSync(file, "utf8"), exists = existsSync,
} = {}) {
  const fallback = path.join(home, "Documents");
  const usable = (folder) => folder && path.isAbsolute(folder) && exists(folder) ? path.normalize(folder) : null;
  if (platform === "win32") {
    if (!realHome || !sameFolder(home, realHome, platform)) return fallback;
    let value = null;
    try {
      value = readRegistry();
    } catch {}
    if (!value) return fallback;
    // A variable by its name in any case, USERPROFILE the home where none is set (the environment looked
    // through only for a name not written in capitals there: Windows' own is read by any case).
    const variable = (name) => {
      const wanted = name.toUpperCase();
      const setting = env[wanted] ?? Object.entries(env).findLast(([key]) => key.toUpperCase() === wanted)?.[1];
      return setting ?? (wanted === "USERPROFILE" ? home : undefined);
    };
    let unknown = false;
    const expanded = value.replace(/%([^%]+)%/g, (whole, name) => variable(name) ?? ((unknown = true), whole));
    return (!unknown && usable(expanded)) || fallback;
  }
  if (platform === "linux") {
    let text = "";
    try {
      text = readText(path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "user-dirs.dirs"));
    } catch {}
    const value = /^\s*XDG_DOCUMENTS_DIR\s*=\s*"([^"]*)"/m.exec(text)?.[1];
    if (!value) return fallback;
    const folder = value.replace(/^\$HOME(?=\/|$)/, home);
    // XDG says $HOME itself when the user turned the folder off: the home is no documents folder.
    return sameFolder(folder, home, platform) ? fallback : usable(folder) ?? fallback;
  }
  return fallback;
}


// The folders a command makes for a moment to draw or check a block in (gallery block check's copy of a package, a block's
// pictures, the pack pictures: each in the system's temporary folder): a scratch folder of its own, its components/ the copies it
// holds and its gallery.json (none) its settings, so that what it reads is what it copied there and never the user's. Named by
// scratchWorkspace as it is made, forgotten by forgetScratch once it is gone; of this process alone.
const scratchRoots = new Set();
const isScratch = (root) => scratchRoots.has(path.resolve(root));
/** Folder `root` taken as a scratch folder of its own (scratchRoots): layoutOf gives it its own places. */
export const scratchWorkspace = (root) => void scratchRoots.add(path.resolve(root));
/** Scratch folder `root` forgotten (scratchWorkspace's). */
export const forgetScratch = (root) => void scratchRoots.delete(path.resolve(root));

/**
 * The places of the user's global things, by what they hold. Only paths: nothing is read or made. The asset folder's and the data
 * folder's (./gallery-paths.mjs globalPlaces), whatever `root` is (the modules that read them name them by a root, which a scratch
 * folder is the one that counts: scratchWorkspace): components, customPages, extensions, preferences (the old single file
 * preferences.md, read alone), preferencesRoot (what a preference's id, preferences/<name>.md, is read from), preferencesPage,
 * emojiLibrary, keys, blocks, extensionData, hints, netCache, settings (settings.json of the data folder), pageScratch (gallery page
 * try's and gallery page check's copies), pageState (where the page service keeps a page's writes, pages/<slug>/ in it), pageQa
 * (what gallery page check and try keep of a page, <slug>/ in it), pageTrash (the custom pages thrown away). A scratch folder has
 * the same places of its own, under it: components/, gallery.json, .gallery/….
 */
export function layoutOf(root) {
  const resolved = path.resolve(root);
  if (scratchRoots.has(resolved)) return scratchLayout(resolved);
  const global = globalPlaces();
  return {
    root: resolved,
    preferences: path.join(global.assets, "preferences.md"),
    preferencesRoot: global.assets,
    components: global.components,
    customPages: global.customPages,
    extensions: global.extensions,
    settings: global.settings,
    blocks: global.blocks,
    hints: global.hints,
    keys: global.keys,
    netCache: global.netCache,
    extensionData: global.extensionData,
    emojiLibrary: global.emojiLibrary,
    preferencesPage: global.preferencesPage,
    pageScratch: global.pageScratch,
    pageState: global.pageState,
    pageQa: global.pageQa,
    pageTrash: global.pageTrash,
  };
}

// A scratch folder's own places (layoutOf's): what a workspace's were, under it.
function scratchLayout(resolved) {
  const gallery = path.join(resolved, ".gallery");
  return {
    root: resolved,
    preferences: path.join(resolved, "preferences.md"),
    preferencesRoot: resolved,
    components: path.join(resolved, COMPONENTS_FOLDER),
    customPages: path.join(resolved, PAGES_FOLDER),
    extensions: path.join(resolved, EXTENSIONS_FOLDER),
    settings: path.join(resolved, WORKSPACE_FILE),
    blocks: path.join(gallery, "blocks.json"),
    hints: path.join(gallery, "hints.json"),
    keys: path.join(gallery, "keys.json"),
    netCache: path.join(gallery, "cache", "net"),
    extensionData: path.join(gallery, "extensions"),
    emojiLibrary: path.join(gallery, "emoji-library"),
    preferencesPage: path.join(gallery, "pages"),
    pageScratch: path.join(gallery, "try"),
    pageState: path.join(gallery, "state"),
    pageQa: path.join(gallery, "qa"),
    pageTrash: path.join(gallery, "trash"),
  };
}

const foldersIn = (directory) => {
  try {
    return readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
};

/**
 * The component packages of a workspace, sorted: [{ id: "<scope>/<name>", folder }], each a folder
 * two down in components/ holding component.json, whatever it says. Any other folder there is no
 * package and is passed over: one being written, or what a document called components keeps.
 */
export function packageFolders(root) {
  return packageFoldersIn(layoutOf(root).components);
}

/** The component packages in folder `components` (a components/ of the user's or of an old layout's): packageFolders'. */
export function packageFoldersIn(components) {
  return foldersIn(components).flatMap((scope) => foldersIn(path.join(components, scope))
    .map((name) => ({ id: `${scope}/${name}`, folder: path.join(components, scope, name) }))
    .filter(({ folder }) => existsSync(path.join(folder, PACKAGE_MANIFEST))));
}

/**
 * The manifests one level too shallow: [{ name, file }], each a component.json right in a folder of
 * components/, which no catalog reads: a package is <scope>/<name>, and `name` is what the folder would
 * be called under a scope. What tells a package's writer why theirs is not there.
 */
export function shallowPackages(root) {
  const { components } = layoutOf(root);
  return foldersIn(components).map((name) => ({ name, file: path.join(components, name, PACKAGE_MANIFEST) })).filter(({ file }) => existsSync(file));
}
