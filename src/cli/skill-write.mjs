import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { userDirectory } from "../shared/user-directory.mjs";
import { compareVersions } from "../shared/versions.mjs";
import { folderKey, recordedVersion, skillListOf, skillNameOf } from "./skill-record.mjs";

// How a Gallery skill is written into a folder (and what it takes the place of kept, where that is not
// Gallery's alone: old-skills/ in the data folder), and the list of the folders written: the one
// implementation that gallery skill install (./skill.mjs) and gallery --version (./updates.mjs, which
// brings a skill older than itself up to its version) both use. Node's modules and four small ones:
// --version loads it only when it has a skill to write or a folder to strike off its list.

/**
 * What a folder holds, for a skill to be written there: "absent" (nothing, or an empty folder),
 * "thin" (a Gallery skill: SKILL.md named gallery, and no package.json, src/ or reports/), "fat" (an
 * older Gallery's skill, the whole tools: SKILL.md named gallery or html-report-studio, with
 * package.json and src/, or reports/), else "other" (with `why`). A git checkout is "other" whatever
 * it holds: Gallery's own repository is never moved.
 */
export function kindOf(folder) {
  const stat = statSync(folder, { throwIfNoEntry: false });
  if (!stat) return { kind: "absent" };
  if (!stat.isDirectory()) return { kind: "other", why: "it is a file" };
  const names = readdirSync(folder);
  if (names.length === 0) return { kind: "absent" };
  if (names.includes(".git")) return { kind: "other", why: "it is a git checkout" };
  let name = null;
  try {
    name = skillNameOf(readFileSync(path.join(folder, "SKILL.md"), "utf8"));
  } catch {}
  const has = (entry) => names.includes(entry);
  const tools = (has("package.json") && has("src")) || has("reports");
  if (tools && (name === "gallery" || name === "html-report-studio")) return { kind: "fat", name };
  if (name === "gallery" && !has("package.json") && !has("src") && !has("reports")) return { kind: "thin" };
  return { kind: "other", why: name ? `its SKILL.md is the skill "${name}"` : "it holds no Gallery skill" };
}

/**
 * A rename, tried again `retries` times on Windows, where a file held open by a reader (an Agent, an
 * indexer, a virus scanner looking at what was just copied) refuses it a moment: 100 ms, 200 ms… apart.
 */
export async function rename(from, to, retries = 10) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to);
    } catch (error) {
      if (process.platform !== "win32" || attempt >= retries || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

/** The skill's files under `folder`: [relative path, bytes] sorted, to tell whether two folders hold the same skill. */
async function contentsOf(folder) {
  const files = [];
  const walk = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files.push([path.relative(folder, full).split(path.sep).join("/"), await fs.readFile(full)]);
    }
  };
  await walk(folder);
  return files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
/** What the system leaves in any folder: no file of the user's. */
const SYSTEM_FILE = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const sameFiles = (a, b) => a.length === b.length && a.every(([name, bytes], index) => name === b[index][0] && bytes.equals(b[index][1]));

/**
 * Every file and folder under `folder` made writable by its owner (fs.cp keeps the modes of a package
 * installed read-only, a Nix store's or one made so: a skill written from it could then never be
 * replaced, its old folder never removed).
 */
async function ownerWritable(folder) {
  const stat = await fs.lstat(folder);
  if (stat.isSymbolicLink()) return; // never what it points to
  if (!(stat.mode & 0o200)) await fs.chmod(folder, stat.mode | 0o200);
  if (!stat.isDirectory()) return;
  for (const name of await fs.readdir(folder)) await ownerWritable(path.join(folder, name));
}

/** Every file of a folder (symbolic links as themselves), and their bytes. */
export async function sizeOf(folder) {
  let files = 0;
  let bytes = 0;
  const walk = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        files++;
        bytes += (await fs.lstat(full)).size;
      }
    }
  };
  await walk(folder).catch(() => {});
  return { files, bytes };
}

/** The folder an old skill moves to: <data folder>/old-skills/old-skill-<YYYY-MM-DD>, -2, -3… when that is taken. */
export function movedFolder(data, now = new Date()) {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const base = path.join(data, "old-skills", `old-skill-${day}`);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    if (!existsSync(candidate)) return candidate;
  }
}

/**
 * An older skill moved to `destination`: renamed on the same volume; across volumes copied whole,
 * checked (as many files, as many bytes), then removed. Resolves to null, or why it could not be moved.
 */
export async function moveFolder(folder, destination) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  try {
    await rename(folder, destination);
    return null;
  } catch (error) {
    if (error.code !== "EXDEV") return `${error.code ?? error.message}`;
  }
  const before = await sizeOf(folder);
  await fs.cp(folder, destination, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true, force: false });
  const after = await sizeOf(destination);
  if (after.files !== before.files || after.bytes !== before.bytes) return `the copy holds ${after.files} files, ${after.bytes} bytes, of ${before.files}, ${before.bytes}: the old folder was left as it was`;
  await fs.rm(folder, { recursive: true, force: true });
  return null;
}

/** A folder removed whole, quietly (made writable first where its modes would keep its files: ownerWritable). */
async function removeFolder(folder) {
  if (process.platform !== "win32") await ownerWritable(folder).catch(() => {});
  await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
}

/**
 * The skill (the folder `source`) written to `target`, which holds what kindOf calls `kind` ("absent"
 * or "thin"): copied whole beside it first under a dot name, then swapped in by renames, so that the
 * target holds the old skill or the new one, never a part of either. The old one is removed only once
 * the new one is in, and put back when the new one cannot be; on any failure the copy is taken away
 * and the error thrown (the old skill in place). `retries`: how often a refused rename is tried again
 * (rename). An old skill with a file the new one has not (no Gallery skill has lost a file yet: it is the
 * user's own) is not removed but moved whole into `data` (Gallery's data folder: movedFolder), and
 * `moved` told where; where it cannot be, the write fails as any other.
 * Resolves to "new", "updated", "same" or { kept: version } for a newer installation.
 */
export async function writeSkill(source, target, kind, { retries = 10, data = userDirectory("data"), moved = () => {} } = {}) {
  // Compare the files we actually copy, not a cached scan or the version of the running server.
  const versionAt = async folder => recordedVersion(await fs.readFile(path.join(folder, "SKILL.md"), "utf8"));
  const incoming = await versionAt(source);
  const newer = async folder => {
    const installed = await versionAt(folder);
    return installed && (!incoming || compareVersions(installed, incoming) > 0) ? installed : null;
  };
  let own = false; // the old skill holds a file that the new one has not
  if (kind === "thin") {
    const kept = await newer(target);
    if (kept) return { kept };
    const [given, there] = [await contentsOf(source), await contentsOf(target)];
    if (sameFiles(given, there)) return "same";
    const names = new Set(given.map(([name]) => name));
    own = there.some(([name]) => !names.has(name) && !SYSTEM_FILE.test(name));
  }
  const parent = path.dirname(target);
  await fs.mkdir(parent, { recursive: true });
  const tag = randomBytes(4).toString("hex");
  const fresh = path.join(parent, `.gallery-skill-new-${tag}`);
  const old = path.join(parent, `.gallery-skill-old-${tag}`);
  try {
    await fs.cp(source, fresh, { recursive: true });
    if (process.platform !== "win32") await ownerWritable(fresh);
    if (kind === "absent") {
      if (existsSync(target)) await fs.rmdir(target); // an empty folder (kindOf)
      await rename(fresh, target, retries);
      return "new";
    }
    await rename(target, old, retries);
    try {
        // Another CLI may have updated the target while the new files were being staged.
        const kept = await newer(old);
        if (kept) {
          await rename(old, target, retries);
          await removeFolder(fresh);
          return { kept };
        }
      await rename(fresh, target, retries);
    } catch (error) {
      await rename(old, target, retries).catch(() => {});
      throw error;
    }
    if (own) {
      const destination = movedFolder(data);
      const failed = await moveFolder(old, destination).catch((error) => error.message);
      if (failed) {
        await rename(target, fresh, retries);
        await rename(old, target, retries);
        throw new Error(`the files beside the skill could not be kept in ${destination}: ${failed}`);
      }
      moved(destination);
      return "updated";
    }
  } catch (error) {
    await removeFolder(fresh);
    // Put back or not, a skill stands in the target (another writer's, at the same moment): the old one beside it goes, unless
    // it holds the user's own files.
    if (!own && existsSync(old) && existsSync(path.join(target, "SKILL.md"))) await removeFolder(old);
    throw error;
  }
  await removeFolder(old);
  return "updated";
}

/**
 * The list of the folders gallery skill install wrote (`file`: ./updates.mjs skillListFile, in the
 * user's data folder beside the registry of workspaces) changed: `change(list)` gives the list to
 * write ([{ folder, project }], ./skill-record.mjs skillListOf), or null for nothing to write. Read,
 * changed and written whole (a file beside it renamed over it), made again on what the file holds when
 * another command wrote it between the read and the rename. Resolves to the list as it stands after.
 */
export async function changeSkillList(file, change) {
  for (let tries = 0; tries < 8; tries++) {
    const text = await fs.readFile(file, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    const current = skillListOf(text);
    const next = change(current);
    if (!next) return current;
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (await writeAtomic(file, `${JSON.stringify({ version: 1, skills: next }, null, 2)}\n`, { expect: text })) return next;
  }
  throw new Error(`${file} kept changing while it was written: try again.`);
}

/** The folders a skill was written to added to the list (`entries`: [{ folder, project }]; a folder there already takes the new entry's `project`). */
export const rememberSkillFolders = (file, entries) =>
  changeSkillList(file, (list) => {
    const added = new Map(entries.map((entry) => [folderKey(entry.folder), { folder: path.resolve(entry.folder), project: Boolean(entry.project) }]));
    const kept = list.map((entry) => added.get(folderKey(entry.folder)) ?? entry);
    const fresh = [...added.values()].filter((entry) => !list.some((other) => folderKey(other.folder) === folderKey(entry.folder)));
    const next = [...kept, ...fresh];
    return JSON.stringify(next) === JSON.stringify(list) ? null : next;
  });

/** The folders struck off the list (gone, or no longer holding Gallery's skill). */
export const forgetSkillFolders = (file, folders) =>
  changeSkillList(file, (list) => {
    const keys = new Set(folders.map((folder) => folderKey(folder)));
    const next = list.filter((entry) => !keys.has(folderKey(entry.folder)));
    return next.length === list.length ? null : next;
  });
