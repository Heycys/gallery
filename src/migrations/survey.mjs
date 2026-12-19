import fs from "node:fs/promises";
import path from "node:path";
import { folderKey, readFolders } from "../shared/folders.mjs";
import { internalWorkspace } from "../shared/gallery-paths.mjs";
import { folderProjectId } from "../shared/project-id.mjs";
import { defaultFolderPath, oldLayoutOf, workspaceId } from "./legacy-ids.mjs";
import { readRegistry } from "./legacy-registry.mjs";
import { legacySource } from "../core/documents/legacy.mjs";
import { FOLDER_DEPTH, FOLDER_ENTRIES, RESERVED_DIRS, SKIPPED, oldDocumentIn, workspaceMark } from "./legacy.mjs";
import { readMigrated } from "./store.mjs";

// What old Gallery content this computer has, for the workbench's migration card (4a-2; docs/folders.md "Migration", "The
// migration card"): the 发现 step of the engine (./plan.mjs discover) read the way the card may read it, by names, and of a
// folder holding an old document's pair of names its .html's first 64 KB, read on where they say nothing yet (MF-16d: the one rule, src/core/documents/legacy.mjs
// legacySource, so that the card counts no plain page with a data file of its name the migration then finds nothing in). No
// doc.json is read, no file a cloud drive keeps online only (never fetched for it: src/server/legacy-source.mjs), and of a
// workspace only the listings of its folders and its gallery.json (Gallery's own mark, as shared/workspace.mjs oldWorkspaceAt
// reads it at every start).
// The plan itself, which reads the documents, is gallery migrate's alone (an Agent's), never the card's.
//
//   the default folder   an old workspace there (its gallery.json), or a folder of old documents not registered (3c leaves it
//                        unregistered and unmarked: src/server/default-folder.mjs oldLayoutOf), unless a migration made it new
//   the registry         every workspace of workspaces.json that is an old one (Gallery's own in the data folder never)
//   the local folders    each registered folder holding old documents: as the server's FileRegistry knows them (`legacyIn`: the
//                        records of format gallery-legacy; the folder's own scan told them by the one rule), else a walk of its
//                        folders by the same rule (both files of a pair, the .html one: ./legacy.mjs oldDocumentIn)
//
// Resolves to { workspaces: [{ root, ws (its workspace id), name, documents, default }], defaultFolder: { root, documents } |
// null (old documents in a default folder that is no workspace), folders: [{ id (its project id), root, documents }], total }.

const same = (a, b, platform) => folderKey(a, platform) === folderKey(b, platform);

/**
 * How many old documents workspace `root` has, by names: its own folders holding doc.html (or report.html), as the old runtime
 * listed them (the one rule's for an old workspace, legacySource's `workspace`, no .html read: what the card counts).
 */
export async function workspaceCount(root) {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  let count = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || RESERVED_DIRS.has(entry.name.toLowerCase())) continue;
    const names = await fs.readdir(path.join(root, entry.name)).catch(() => []);
    if (legacySource({ names, marks: () => null, workspace: true })) count++;
  }
  return count;
}

/**
 * How many old documents folder `root` (no workspace) holds: each folder below it of both files of a pair whose .html reads as
 * one (./legacy.mjs oldDocumentIn, the one rule), at most FOLDER_DEPTH deep.
 */
export async function folderCount(root) {
  let count = 0;
  let seen = 0;
  const walk = async (absolute, depth) => {
    if (depth > FOLDER_DEPTH || seen > FOLDER_ENTRIES) return;
    const entries = await fs.readdir(absolute, { withFileTypes: true }).catch(() => []);
    seen += entries.length;
    if (depth > 0) {
      if (await oldDocumentIn(absolute, entries.filter((entry) => entry.isFile()).map((entry) => entry.name))) {
        count++;
        return;
      }
      if (entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === "gallery.json") && workspaceMark(absolute).ours) return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || SKIPPED.has(entry.name.toLowerCase())) continue;
      await walk(path.join(absolute, entry.name), depth + 1);
    }
  };
  await walk(root, 0);
  return count;
}

/**
 * The old content of this computer (above), for data folder `data`. `legacyIn(entry)`: how many old documents registered folder
 * `entry` ({ id, root }) holds as the server knows it, or null to walk it; `platform`, `env`: the tests'.
 */
export async function surveyOldContent({ data, platform = process.platform, env = process.env, legacyIn = null } = {}) {
  const migrated = await readMigrated(data);
  const done = (root) => migrated.some((each) => same(each.root, root, platform));
  const defaultRoot = path.resolve(defaultFolderPath({ env }));
  const registered = readFolders({ file: path.join(data, "folders.json") }).folders;
  const registeredAt = (root) => registered.find((entry) => same(entry.root, root, platform)) ?? null;
  const workspaces = [];
  for (const { root, ws, default: isDefault } of oldWorkspacesOf({ data, platform, env, migrated })) {
    workspaces.push({ root, ws, name: path.basename(root), documents: await workspaceCount(root), default: isDefault });
  }
  // The default folder: old documents in a folder registered nowhere, no workspace (a registered one is a local folder's).
  let defaultFolder = null;
  if (!done(defaultRoot)) {
    const old = oldLayoutOf(defaultRoot);
    if (!old?.workspace && old?.documents && !registeredAt(defaultRoot)) defaultFolder = { root: defaultRoot, documents: old.documents };
  }
  const folders = [];
  for (const entry of registered) {
    const known = legacyIn ? legacyIn(entry) : null;
    const documents = known ?? (await fs.stat(entry.root).then((stat) => stat.isDirectory(), () => false) ? await folderCount(entry.root) : 0);
    if (documents > 0) folders.push({ id: folderProjectId(entry.id), root: entry.root, documents });
  }
  const total = workspaces.reduce((sum, each) => sum + each.documents, 0) + (defaultFolder?.documents ?? 0) + folders.reduce((sum, each) => sum + each.documents, 0);
  return { workspaces, defaultFolder, folders, total };
}

// The old workspaces (surveyOldContent's, by names alone, nothing counted): the default folder's first when it is one, then the
// registry's in its order, Gallery's own and the migrated (`migrated`: migrated.json's roots) never: [{ root, ws, default }].
function oldWorkspacesOf({ data, platform, env, migrated }) {
  const done = (root) => migrated.some((each) => same(each.root, root, platform));
  const internal = path.resolve(internalWorkspace({ env }));
  const defaultRoot = path.resolve(defaultFolderPath({ env }));
  const workspaces = [];
  const add = (root, isDefault) => {
    if (same(root, internal, platform) || done(root) || workspaces.some((each) => same(each.root, root, platform))) return;
    workspaces.push({ root: path.resolve(root), ws: workspaceId(root, platform), default: isDefault });
  };
  if (!done(defaultRoot) && oldLayoutOf(defaultRoot)?.workspace) add(defaultRoot, true);
  for (const { root } of readRegistry({ file: path.join(data, "workspaces.json") }).workspaces) {
    if (workspaceMark(root).ours) add(root, same(root, defaultRoot, platform));
  }
  return workspaces;
}

/**
 * Where the old workspaces stand among the sidebar's columns (5a-G; ../shared/outline.mjs appOutlineAndFile's `old`, asked at each
 * read of the outline, so by names alone and nothing counted): { workspaces: [{ ws, root, default }] (the old ones still, as
 * surveyOldContent finds them: a section of each where its column stands), migrated: [{ ws, root, default }] (each root a
 * migration has done: the folder it registered takes the place the section had) }.
 */
export async function oldColumnsOf({ data, platform = process.platform, env = process.env } = {}) {
  const migrated = await readMigrated(data);
  const defaultRoot = path.resolve(defaultFolderPath({ env }));
  const workspaces = oldWorkspacesOf({ data, platform, env, migrated }).map(({ root, ws, default: isDefault }) => ({ ws, root, default: isDefault }));
  const gone = migrated.filter((each) => each.state === "done").map((each) => ({ ws: workspaceId(each.root, platform), root: path.resolve(each.root), default: same(each.root, defaultRoot, platform) }));
  return { workspaces, migrated: gone };
}
