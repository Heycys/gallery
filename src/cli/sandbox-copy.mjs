import fs from "node:fs/promises";
import path from "node:path";
import { GALLERY_FOLDER, LEGACY_PAIRS, WORKSPACE_FILE } from "../migrations/legacy.mjs";
import { markerOf, workspaceId } from "../migrations/legacy-ids.mjs";
import { isSlugName, slugPattern } from "../shared/places.mjs";

const workspaceSettings = new Set(["outline.json", "blocks.json", "hints.json", "emoji-library", "pages"]);
const skipped = new Set([".git", "node_modules"]);
// An old workspace's files as 0.4 laid them out (read through the migration's modules, src/migrations: the one place that knows them).
const oldLayoutOf = (root) => ({ marker: path.join(root, WORKSPACE_FILE), gallery: path.join(root, GALLERY_FOLDER), outline: path.join(root, GALLERY_FOLDER, "outline.json") });
const isDocumentSource = (name) => LEGACY_PAIRS.some(([html]) => html === name);

/**
 * A folder's files copied into a sandbox's 我的文档 (`home`, there and empty; any folder: Gallery
 * documents, Markdown, anything): every file and folder as it is, but links and special files (counted: the answer), .git and
 * node_modules, and what Gallery keeps of a folder beside its files (.gallery/: its state, never a sandbox's). Resolves to how
 * many were passed over.
 */
export async function copySandboxFolder(source, home) {
  let ignored = 0;
  async function copy(from, to) {
    const stat = await fs.lstat(from);
    if (stat.isSymbolicLink()) { ignored++; return; }
    if (stat.isFile()) return fs.copyFile(from, to);
    if (!stat.isDirectory()) { ignored++; return; }
    await fs.mkdir(to, { recursive: true });
    for (const name of await fs.readdir(from)) {
      if (!skipped.has(name.toLowerCase()) && name.toLowerCase() !== ".gallery") await copy(path.join(from, name), path.join(to, name));
    }
  }
  await copy(source, home);
  return ignored;
}

/**
 * An old workspace (0.4's: its gallery.json Gallery's) copied into a sandbox's 我的文档 as it was, to try gallery migrate on: its
 * mark (no extension's decision), its documents, its own things (preferences, components, pages, extensions) and its settings in
 * .gallery/ (the outline without another workspace's places), never its state. Resolves to how many were passed over.
 */
export async function copySandboxWorkspace(source, home) {
  const original = oldLayoutOf(source);
  const target = oldLayoutOf(home);
  const marker = await fs.lstat(original.marker).catch(() => null);
  if (!marker?.isFile() || marker.isSymbolicLink()) throw new Error("源工作区需要普通文件 gallery.json");
  const config = markerOf(await fs.readFile(original.marker, "utf8"));
  if (!config.ours) throw new Error("源目录不是 Gallery 工作区");
  delete config.value.extensions; // Copied extensions need a new decision before their code can run.
  await fs.writeFile(target.marker, JSON.stringify(config.value, null, 2) + "\n", { flag: "wx" });

  let ignored = 0;
  async function copy(from, to) {
    const stat = await fs.lstat(from);
    if (stat.isSymbolicLink()) { ignored++; return; }
    if (stat.isFile()) return fs.copyFile(from, to);
    if (!stat.isDirectory()) { ignored++; return; }
    await fs.mkdir(to);
    for (const name of await fs.readdir(from)) {
      if (!skipped.has(name.toLowerCase())) await copy(path.join(from, name), path.join(to, name));
    }
  }
  for (const item of await fs.readdir(source, { withFileTypes: true })) {
    const { name } = item;
    const from = path.join(source, name);
    if (["preferences.md", "preferences", "components", "pages", "extensions"].includes(name)) {
      await copy(from, path.join(home, name));
    } else if (isSlugName(name)) {
      if (item.isSymbolicLink()) { ignored++; continue; }
      if (!item.isDirectory()) continue;
      const files = await fs.readdir(from);
      if (files.some(file => isDocumentSource(file) || file === "link.json")) await copy(from, path.join(home, name));
    }
  }
  const gallery = await fs.lstat(original.gallery).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (gallery?.isDirectory() && !gallery.isSymbolicLink()) {
    await fs.mkdir(target.gallery);
    for (const name of await fs.readdir(original.gallery)) {
      if (workspaceSettings.has(name)) await copy(path.join(original.gallery, name), path.join(target.gallery, name));
    }
    await detachOutline(target.outline, source);
  }
  return ignored + Number(gallery?.isSymbolicLink() ?? false);
}

// The old outline (.gallery/outline.json, 0.4's) copied without another workspace's places: its columns but another workspace's
// (`workspace`, or another `owner`), every list kept to this workspace's own entries (plain slugs), the head's order as it was.
// A file of the head's order alone (no tree written yet) is left as it is.
async function detachOutline(file, source) {
  const original = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
  if (!original || typeof original !== "object" || Array.isArray(original)) return;
  if (!Object.hasOwn(original, "children") && !Object.hasOwn(original, "groups")) return;
  const owner = workspaceId(source);
  const local = (name) => typeof name === "string" && slugPattern.test(name);
  const own = (tree) => Object.fromEntries(Object.entries(tree && typeof tree === "object" && !Array.isArray(tree) ? tree : {})
    .filter(([key, list]) => (key === "" || local(key)) && Array.isArray(list)).map(([key, list]) => [key, list.filter(local)]));
  const groups = (Array.isArray(original.groups) ? original.groups : [])
    .filter((group) => group && typeof group === "object" && !group.workspace && (!group.owner || group.owner === owner))
    .map(({ owner: _owner, ...group }) => (group.children ? { ...group, children: own(group.children) } : group));
  await fs.writeFile(file, JSON.stringify({ version: 2, groups, children: own(original.children), ...(original.head ? { head: original.head } : {}) }, null, 2) + "\n");
}
