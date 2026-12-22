import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { canonicalRoot, folderKey } from "../shared/folders.mjs";
import { FOLDER_DEPTH, SKIPPED, fromPosix, toPosix } from "./legacy.mjs";
import { nameKey } from "./names.mjs";
import { listMigrations, rootsOfSource, workFolder } from "./store.mjs";

// What a migration left where it was (排查记录 3.1, 03 §1 "迁移留下的素材属于真实目录"; docs/folders.md "Migration", "What the
// migration left"). 0.4.3's sidebar listed an old workspace's documents alone; the unified folder lists its files, so a workspace
// migrated in place shows beside its documents what was always on the disk and never shown: the old exports (exports/), what a
// document's folder held besides its source and pictures (materials/, data), a folder of tools. Nothing here moves, deletes or
// hides anything: it says which files those are, so that the folder's column can offer to fold them away (src/server/
// folder-leftovers.mjs, the reader's yes).
//
// The source list (清单): written as a migration is kept (run.mjs stepKeep), `<data>/migrations/<id>/leftovers.json`, Gallery's own
// data folder, never the user's: for each old workspace it migrated, every file the walk below found then, its path (relative to
// the workspace's root, posix), size and time. A file the list names is offered only while it is still that file (its size and
// its time the list's): one written since is in use, and a file new to the place (a new export in exports/) is in no list, so a
// folder's name never makes a file an old one.
// A migration of before the list (0.5.0, 0.5.1) has its record alone: the list is made again from it (`inventory`), every file
// the record names or the walk finds offered only where the disk says it was there before the migration was planned (its birth
// time, else its time, not after the plan's `created`). What cannot be told so is not offered. Never by a title, a word of its
// path or its content.
//
// What the walk takes, of an old workspace alone (a local folder's or a project's old documents are its own files: "普通项目沿用
// 常规文档规则"): each migrated document's `left` (the files of its old folder that stayed: the plan names them), and every file
// of the workspace's own folders at its root (exports/, a document's old folder, tools/, a folder of web links, what of
// components/ or pages/ was no pack or page), but: a folder holding a file the migration made (a document's new file, a picture
// moved beside it, the web links' Markdown file: a subpages' folder; its `left` files alone), the folder of a document that
// was not migrated (an old document still: its row says 旧版), the attachments' assets/, a dot name and what a scan passes
// over (node_modules, build…), a link. Of the root's own files the old layout's alone (OLD_ROOT_FILES: another workspace's
// 写作偏好, which the migration takes of the default one only); never another (a README the user keeps beside the documents).

/** The list's file name in the migration's work folder (<data>/migrations/<id>/). */
export const LEFTOVERS_FILE = "leftovers.json";
export const LEFTOVERS_KIND = "gallery-migration-leftovers";
/** The most files the walk of one source takes (the rest not listed: `cut`). */
export const LEFTOVERS_MOST = 20_000;
/** The old layout's files at a workspace's root that a migration may leave there (its 写作偏好, of a workspace not the default one). */
export const OLD_ROOT_FILES = Object.freeze(["preferences.md"]);
/** How much later than the plan's time a file's birth may be and still be the plan's (the disk's clock, FAT's 2 s). */
const SLACK = 2_000;

const live = (source) => (Array.isArray(source?.documents) ? source.documents : []).filter((doc) => !doc.problem && typeof doc.target === "string");
const topOf = (relative) => relative.split("/")[0];

/**
 * The files the migration of old workspace `source` (a record's) left where they were, as the disk has them now:
 * [{ path (posix, relative to source.root), size, modified (ms) }], sorted, at most LEFTOVERS_MOST (`cut` said). `before`: the
 * plan's time (ms; a file born after it is none: null takes none of the walk's). Reads alone.
 */
export async function inventory(source, { before = null, platform = process.platform } = {}) {
  if (source?.kind !== "workspace" || typeof source.root !== "string") return { files: [], cut: false };
  const root = source.root;
  const key = (relative) => nameKey(relative, platform);
  // What the migration made (its new files, the pictures it moved, the web links' file) and the folders holding one.
  const made = new Set();
  for (const doc of live(source)) {
    made.add(key(doc.target));
    for (const asset of Array.isArray(doc.assets) ? doc.assets : []) if (typeof asset?.to === "string") made.add(key(asset.to));
  }
  if (typeof source.weblinks?.target === "string") made.add(key(source.weblinks.target));
  const mixed = new Set([...made].filter((each) => each.includes("/")).map(topOf));
  // The folders of the documents not migrated (old documents still) and of the old 说明 page.
  const kept = new Set([
    ...(Array.isArray(source.documents) ? source.documents : []).filter((doc) => doc.problem && typeof doc.dir === "string").map((doc) => key(doc.dir)),
    ...(Array.isArray(source.instructions) ? source.instructions : []).filter((dir) => typeof dir === "string").map(key),
  ]);
  const inKept = (relative) => [...kept].some((dir) => relative === dir || relative.startsWith(`${dir}/`));
  const old = (stat) => {
    if (!Number.isFinite(before)) return false;
    const born = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
    return born <= before + SLACK;
  };
  const found = new Map(); // key -> { path, size, modified }
  let cut = false;
  const take = (relative, stat) => {
    if (found.size >= LEFTOVERS_MOST) {
      cut = true;
      return;
    }
    found.set(key(relative), { path: relative, size: stat.size, modified: Math.round(stat.mtimeMs) });
  };
  // A file at `relative` taken where it is a plain file there now (no link on its way), not one the migration made.
  const plain = async (relative) => {
    let at = root;
    for (const part of relative.split("/")) {
      at = path.join(at, part);
      const stat = await fs.lstat(at).catch(() => null);
      if (!stat || stat.isSymbolicLink()) return null;
    }
    const stat = await fs.lstat(at).catch(() => null);
    return stat?.isFile() ? stat : null;
  };
  // Each migrated document's files that stayed (the plan named them).
  for (const doc of live(source)) {
    for (const relative of Array.isArray(doc.left) ? doc.left : []) {
      if (typeof relative !== "string" || made.has(key(relative)) || inKept(key(relative))) continue;
      const stat = await plain(relative);
      if (stat && old(stat)) take(relative, stat);
    }
  }
  // The workspace's own folders at its root, walked whole.
  const skipped = (name) => name.startsWith(".") || SKIPPED.has(name.toLowerCase()) || name.toLowerCase() === "assets";
  const walk = async (relative, depth) => {
    if (cut || depth > FOLDER_DEPTH) return;
    const entries = await fs.readdir(fromPosix(root, relative), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (cut) return;
      if (entry.isSymbolicLink() || skipped(entry.name)) continue;
      const child = `${relative}/${entry.name}`;
      if (inKept(key(child))) continue;
      if (entry.isDirectory()) await walk(child, depth + 1);
      else if (entry.isFile() && !made.has(key(child))) {
        const stat = await fs.lstat(fromPosix(root, child)).catch(() => null);
        if (stat?.isFile() && old(stat)) take(child, stat);
      }
    }
  };
  const top = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of top) {
    if (entry.isFile() && OLD_ROOT_FILES.includes(entry.name.toLowerCase()) && !made.has(key(entry.name))) {
      const stat = await fs.lstat(fromPosix(root, entry.name)).catch(() => null);
      if (stat?.isFile() && old(stat)) take(entry.name, stat);
      continue;
    }
    if (!entry.isDirectory() || entry.isSymbolicLink() || skipped(entry.name)) continue;
    if (mixed.has(key(entry.name)) || inKept(key(entry.name))) continue;
    await walk(entry.name, 1);
  }
  return { files: [...found.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)), cut };
}

/**
 * The list of migration `record` written (stepKeep, once its result is: never failing the run, the list being optional):
 * <data>/migrations/<id>/leftovers.json. Resolves to [{ root, count, cut? }] of each old workspace that left anything (the
 * record's `result.leftovers`), [] for none.
 */
export async function writeLeftoverList(record, { platform = process.platform } = {}) {
  const before = Date.parse(record?.created);
  const sources = [];
  for (const source of Array.isArray(record?.sources) ? record.sources : []) {
    if (source?.kind !== "workspace") continue;
    const { files, cut } = await inventory(source, { before: Number.isFinite(before) ? before : null, platform });
    sources.push({ root: source.root, ...(Array.isArray(source.aliases) && source.aliases.length ? { aliases: source.aliases } : {}), files, ...(cut ? { cut: true } : {}) });
  }
  if (!sources.length) return [];
  const file = path.join(workFolder(record.places.data, record.id), LEFTOVERS_FILE);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, `${JSON.stringify({ version: 1, kind: LEFTOVERS_KIND, id: record.id, made: new Date().toISOString(), sources }, null, 1)}\n`);
  return sources.filter((each) => each.files.length).map((each) => ({ root: each.root, count: each.files.length, ...(each.cut ? { cut: true } : {}) }));
}

/** Migration `id`'s list (leftovers.json), or null (none: a migration of before it, or one that left nothing; one that does not read). */
export async function readLeftoverList(data, id) {
  try {
    const value = JSON.parse(await fs.readFile(path.join(workFolder(data, id), LEFTOVERS_FILE), "utf8"));
    return value?.kind === LEFTOVERS_KIND && Array.isArray(value.sources) ? value : null;
  } catch {
    return null;
  }
}

// A path's real key (canonicalRoot, folderKey), the path's own where it does not resolve.
const realKey = (root, platform) => folderKey(canonicalRoot(root) ?? root, platform);

/**
 * What the migrations of data folder `data` left in folder `root` (a registered folder's), as offered now: { migrations: [ids],
 * files: [paths relative to `root`, posix, sorted] }. Each done migration of an old workspace that is `root` or inside it:
 * its list's files still as the list has them (their size and time), or, a migration of before the list, its record's
 * (`inventory` with the plan's time). Reads alone.
 */
export async function leftoversIn({ data, root, platform = process.platform } = {}) {
  const at = realKey(root, platform);
  const out = new Map(); // key -> relative
  const migrations = [];
  for (const record of await listMigrations(data).catch(() => [])) {
    if (record.status !== "done") continue;
    let list;
    let used = false;
    for (const source of Array.isArray(record.sources) ? record.sources : []) {
      if (source?.kind !== "workspace") continue;
      const own = rootsOfSource(source).map((each) => realKey(each, platform));
      const inside = own.map((each) => path.relative(at, each)).find((relative) => relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative)));
      if (inside === undefined) continue;
      const prefix = inside ? toPosix(inside) : "";
      list ??= (await readLeftoverList(data, record.id)) ?? false;
      let files;
      if (list) {
        const kept = list.sources.find((each) => rootsOfSource(each).some((spelt) => own.includes(realKey(spelt, platform))));
        files = [];
        for (const each of Array.isArray(kept?.files) ? kept.files : []) {
          if (typeof each?.path !== "string") continue;
          const stat = await fs.lstat(fromPosix(source.root, each.path)).catch(() => null);
          if (stat?.isFile() && stat.size === each.size && Math.round(stat.mtimeMs) === each.modified) files.push(each.path);
        }
      } else {
        const before = Date.parse(record.created);
        files = (await inventory(source, { before: Number.isFinite(before) ? before : null, platform })).files.map((each) => each.path);
      }
      for (const relative of files) {
        const inFolder = prefix ? `${prefix}/${relative}` : relative;
        out.set(nameKey(inFolder, platform), inFolder);
      }
      if (files.length) used = true;
    }
    if (used) migrations.push(record.id);
  }
  return { migrations, files: [...out.values()].sort() };
}

