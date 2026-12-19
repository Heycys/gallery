import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { folderKey } from "../shared/folders.mjs";
import { galleryPaths } from "../shared/gallery-paths.mjs";
import { legacyCandidate } from "../core/documents/legacy.mjs";
import { legacySourceInSync } from "../server/legacy-source.mjs";
import { WORKSPACE_FILE } from "./legacy.mjs";

// The old layout's names for things, as the migration needs them (5a-0, docs/folders.md "Migration"): a workspace's id and key
// (the registry's), the id its documents are mounted under and the names of the locks they are held by (the old DocumentService's),
// whether a folder is an old workspace, and where the default folder is. Copies of what src/shared/workspace.mjs,
// src/shared/workspace-registry.mjs and src/server/document-service.mjs hold, so that the migration stands alone when stage 5a-G
// deletes those: nothing here leans on the old runtime. The originals stay (the old runtime still runs behind GALLERY_UNIFIED=0
// until 5a-G), so each of these must give what the original gives, byte for byte: the lock names above all (the old runtime and
// a migration take the same lock only if they compute the same name), which tests/unit/migrate.mjs compares with the originals'.

const digestOf = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);

/** The id the old layout's workspace at `root` is mounted under: "w" and a hash of its path as the disk tells it (one in every process). */
export const mountIdOf = (root) => `w${digestOf(folderKey(path.resolve(root))).slice(0, 12)}`;

/**
 * The cross-process locks a commit holds for workspace `root` whose documents are `slugs`, by name (<mount>-all, <mount>-<slug>:
 * the DocumentService's, a command's write and the workbench's structural requests hold them), and the mount's id. Names only.
 */
export function lockKeysOf(root, slugs) {
  const mount = mountIdOf(root);
  return { mount, keys: [`${mount}-all`, ...slugs.map((slug) => `${mount}-${slug}`)] };
}

/** A workspace's path as one key, however it is spelt: absolute, and lower case on Windows. */
export const workspaceKey = (root, platform = process.platform) => (platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root));

/** The workspace's short id: ws- and the first six hex digits of the SHA-256 of its key. */
export const workspaceId = (root, platform = process.platform) => `ws-${createHash("sha256").update(workspaceKey(root, platform)).digest("hex").slice(0, 6)}`;

// ---------- an old workspace's mark ----------

/** What the text of a gallery.json is, a byte-order mark passed over: { value, ours, reads }, `ours` whether it says it is Gallery's. */
export function markerOf(text) {
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ""));
    return { value, ours: value?.gallery === "workspace", reads: true };
  } catch {
    return { value: null, ours: false, reads: false };
  }
}

/** What file `file` (a gallery.json) is: markerOf of it, or nothing of Gallery's where it does not read. */
export const markerAt = (file) => {
  try {
    return markerOf(readFileSync(file, "utf8"));
  } catch {
    return { value: null, ours: false, reads: false };
  }
};

/** Whether folder `folder` is an old workspace: its gallery.json there and Gallery's. Reads that one file. */
export const oldWorkspaceAt = (folder) => markerAt(path.join(folder, WORKSPACE_FILE)).ours;

/** How many of a folder's own folders `oldLayoutOf` looks into. */
export const OLD_LOOKS = 200;

/**
 * Whether folder `folder` is of the old layout, by names (no doc.json read, and of a folder holding a pair its .html's first
 * 64 KB, read on where they say nothing yet): { workspace: its gallery.json Gallery's (oldWorkspaceAt), documents: how many of its own folders are old
 * documents (doc.html and doc.json, or report.html and report.json, the .html one: the one rule, src/core/documents/legacy.mjs
 * legacySource, MF-16d; at most OLD_LOOKS folders looked into) }, or null for neither (and for one not there).
 */
export function oldLayoutOf(folder) {
  let entries = null;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return null;
  }
  const workspace = entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === "gallery.json") && oldWorkspaceAt(folder);
  let documents = 0;
  for (const entry of entries.filter((each) => each.isDirectory() && !each.name.startsWith(".")).slice(0, OLD_LOOKS)) {
    let names = [];
    try {
      names = readdirSync(path.join(folder, entry.name));
    } catch {}
    // An old workspace's own folders by their names, as before (nothing read: what it counts is its pairs); any other folder's by
    // the one rule, its pair's .html read.
    if (workspace ? legacyCandidate(names) : legacySourceInSync(path.join(folder, entry.name), names)) documents++;
  }
  return workspace || documents ? { workspace, documents } : null;
}

// ---------- the default folder ----------

// Where Windows keeps the Documents folder Explorer shows as 文档: the Personal shell folder, as the user's own registry holds it
// (%USERPROFILE%\Documents as Windows sets it up; OneDrive's Documents when OneDrive backs the folder up, another drive's when the
// user moved it there).
const SHELL_FOLDERS = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";

// The Personal shell folder's value as reg.exe prints it (%USERPROFILE%\Documents, or a path), else null. reg.exe writes in the
// console's code page (GBK on a Chinese Windows): a value with any other byte than ASCII is read again with the code page set to
// UTF-8, so that a folder named in Chinese (OneDrive - 公司) comes out whole.
function registryDocuments() {
  const system = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
  const valueOf = (output) => /^\s*Personal\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(output)?.[1] ?? null;
  const query = (bytes) => (bytes.status === 0 && Buffer.isBuffer(bytes.stdout) ? bytes.stdout : null);
  const ascii = query(spawnSync(path.join(system, "System32", "reg.exe"), ["query", SHELL_FOLDERS, "/v", "Personal"], { windowsHide: true, timeout: 5000 }));
  if (!ascii) return null;
  if (ascii.every((byte) => byte < 0x80)) return valueOf(ascii.toString("utf8"));
  const command = `"chcp 65001 >nul & "${path.join(system, "System32", "reg.exe")}" query "${SHELL_FOLDERS}" /v Personal"`;
  const utf8 = query(spawnSync(process.env.ComSpec ?? path.join(system, "System32", "cmd.exe"), ["/d", "/s", "/c", command], { windowsHide: true, windowsVerbatimArguments: true, timeout: 5000 }));
  return utf8 ? valueOf(utf8.toString("utf8")) : null;
}

// The Personal value, once a process (each reg.exe blocks for some 30 ms). The user's own home as the system knows it, once too.
let personal;
const registryOnce = () => (personal === undefined ? (personal = registryDocuments()) : personal);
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
 * The user's Documents folder, the default folder's parent: on Windows the one Explorer shows as 文档 (SHELL_FOLDERS' Personal,
 * its %VARIABLES% expanded), read for the user's own home alone (a test or a sandbox naming another HOME/USERPROFILE gets <that
 * home>/Documents, never the user's folder); on Linux the XDG documents folder (~/.config/user-dirs.dirs' XDG_DOCUMENTS_DIR); a
 * folder either names that is not there, or not absolute, is passed over; else, and on macOS, <home>/Documents. `realHome`,
 * `readRegistry`, `readText` and `exists` are the tests'.
 */
export function documentsFolder({
  home = os.homedir(), env = process.env, platform = process.platform,
  realHome = realHomeOnce(),
  readRegistry = registryOnce, readText = (file) => readFileSync(file, "utf8"), exists = existsSync,
} = {}) {
  const fallback = path.join(home, "Documents");
  const usable = (folder) => (folder && path.isAbsolute(folder) && exists(folder) ? path.normalize(folder) : null);
  if (platform === "win32") {
    if (!realHome || !sameFolder(home, realHome, platform)) return fallback;
    let value = null;
    try {
      value = readRegistry();
    } catch {}
    if (!value) return fallback;
    // A variable by its name in any case, USERPROFILE the home where none is set.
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

/**
 * The default folder (默认文件夹; 我的文档 in the sidebar): the path service's (src/shared/gallery-paths.mjs: GALLERY_DEFAULT_FOLDER,
 * else GALLERY_DEFAULT_WORKSPACE, else Gallery in the user's Documents folder), whatever the switch says. Only a path.
 */
export const defaultFolderPath = ({ env = process.env, home = os.homedir(), cwd = process.cwd() } = {}) => galleryPaths({ env, home, cwd, documents: () => documentsFolder({ home, env }) }).defaultFolder;
