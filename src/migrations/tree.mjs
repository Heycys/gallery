import fs from "node:fs/promises";
import path from "node:path";
import { GALLERY_FOLDER, fromPosix, readJsonFile, workspaceMark } from "./legacy.mjs";
import { readMigrated, readMigration } from "./store.mjs";
import { WORKSPACE_ID } from "../shared/project-id.mjs";

// The old sidebar's tree of a workspace as the migration reads it (docs/folders.md "Migration": the sidebar; the user's of
// 2026-12-17: 用户之前是怎么放置的那么迁移或就还是一模一样的), from wherever 0.4.x kept it. Its outline.json (0.4.3's shared/outline.mjs
// fileOf) holds the 文档 column's tree in its top-level `children` and every other column's in that group's own `children`, "" its
// top; since 0.4.0 (outlineRoot: the default workspace) the trees of every registered workspace are in the DEFAULT workspace's file,
// another workspace's entries "~<its id>/<slug>" (its column a group with `workspace` its id, a column made in its sidebar one with
// `owner` its id), its own outline.json what an older Gallery left there (out of date, or none). So for a workspace that is not
// the default one the file read is the default workspace's: where it is while that one is not migrated; once it is, the copy its
// migration's backup holds (the newest copy, a `.changed-` one written in the middle of the commit included), else (its backup
// cleared) what that migration's own record kept of it (its plan's `outline`); only where none is found its own file, said
// (`from` "own"). Its own file seeds the entries the shared tree does not hold (as 0.4.3's read did: workspace-columns.mjs
// snapshotOf, an entry under the nearest of its own above it). Reads alone.
//
// The tree (oldTree): every entry of the workspace's own (a document's or a web link's slug) once, under the entry of its own it
// sits under, in the old sidebar's order: the workspace's own column first, then the other columns in the file's order (a
// column's grouping is not kept: what nests in it is). An entry under another workspace's entry is at the top (0.4.3's
// ownedTree returned such misplaced roots to their own column); an extension's column holds none of the outline's entries.

/** The 文档 column's id (0.4.3's outline-shape.mjs DOCS). */
const DOCS = "docs";
const topOf = (id) => (id === DOCS ? "" : `:${id}`);
const isTop = (key) => key === "" || key.startsWith(":");
const object = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : null);
const strings = (list) => (Array.isArray(list) ? list.filter((entry) => typeof entry === "string") : []);
const FOREIGN = new RegExp(`^~(${WORKSPACE_ID})/(.+)$`);

/**
 * Outline file value `file` (outline.json read, or a plan's `outline` of it: { children, groups }) as 0.4.3 read it (its storedOf):
 * { groups: [{ id, title?, workspace?, owner?, extension? }], children: { <a column's top key ("" 文档's, ":<id>" another's) or an
 * entry>: [entries] } }, or null for none. Version 1 (children alone; or `order`, before it): the 文档 column alone.
 */
export function storedTree(file) {
  const value = object(file);
  if (!value) return null;
  const own = object(value.children) ?? (Array.isArray(value.order) ? { "": value.order } : null);
  if (!own && !Array.isArray(value.groups)) return null;
  const groups = [];
  const children = {};
  const take = (id, lists) => {
    for (const [key, list] of Object.entries(object(lists) ?? {})) {
      const at = key === "" ? topOf(id) : key;
      if (!children[at]) children[at] = strings(list);
    }
  };
  for (const each of Array.isArray(value.groups) ? value.groups : []) {
    const group = object(each);
    if (!group || typeof group.id !== "string" || groups.some(({ id }) => id === group.id)) continue;
    groups.push({
      id: group.id,
      ...(typeof group.title === "string" ? { title: group.title } : {}),
      ...(typeof group.workspace === "string" ? { workspace: group.workspace } : {}),
      ...(typeof group.owner === "string" ? { owner: group.owner } : {}),
      ...(typeof group.extension === "string" ? { extension: group.extension } : {}),
    });
    take(group.id, group.id === DOCS ? own : group.children);
  }
  if (!groups.some(({ id }) => id === DOCS)) {
    groups.unshift({ id: DOCS });
    take(DOCS, own);
  }
  return { groups, children };
}

/**
 * The entries of one workspace in stored tree `stored` (storedTree's): `mine(entry)` its slug for an entry of the workspace's
 * own, null for another's; `ownColumn(group)` whether a column is the workspace's own (first). { order: [slugs] (each once,
 * the sidebar's order, depth first), parentOf: Map(slug -> slug | null), lifted (its entries under another workspace's: at the
 * top), strangers (another workspace's entries under its own: not its to move) }.
 */
function entriesOf(stored, mine, ownColumn) {
  const order = [];
  const parentOf = new Map();
  let lifted = 0;
  let strangers = 0;
  if (!stored) return { order, parentOf, lifted, strangers };
  const walked = new Set();
  const walk = (key, parent, foreign) => {
    if (walked.has(key)) return;
    walked.add(key);
    for (const entry of stored.children[key] ?? []) {
      const slug = mine(entry);
      if (slug === null) {
        if (parent !== null) strangers++;
        walk(entry, null, true); // another workspace's: what of this one's is under it is at the top
        continue;
      }
      if (parentOf.has(slug)) continue;
      if (foreign) lifted++;
      parentOf.set(slug, parent);
      order.push(slug);
      walk(entry, slug, false);
    }
  };
  const columns = stored.groups.filter((group) => !group.extension);
  for (const group of [...columns.filter(ownColumn), ...columns.filter((group) => !ownColumn(group))]) walk(topOf(group.id), null, false);
  return { order, parentOf, lifted, strangers };
}

/**
 * The old tree of a workspace (above): `primary` the stored tree read first (the shared one, or its own file where that is all
 * there is), `secondary` its own file's (null: none), `ids` the workspace's ids (its own entries "~<id>/<slug>" anywhere),
 * `home` whether `primary` is the workspace's own file (its plain entries its own) or the default workspace's (another's).
 * { order: [slugs], parentOf: Map(slug -> parent slug | null), lifted, strangers (entriesOf's, of `primary`) }: what `primary`
 * holds, then what `secondary` holds of the rest, each under the nearest entry of its own above it there that is placed, else at
 * the top.
 */
export function oldTree({ primary = null, secondary = null, ids = [], home = true } = {}) {
  const known = new Set(ids);
  const ownOf = (plainIsOwn) => (entry) => {
    const foreign = FOREIGN.exec(entry);
    if (foreign) return known.has(foreign[1]) ? foreign[2] : null;
    return plainIsOwn ? entry : null;
  };
  const columnOf = (plainIsOwn) => (group) => (plainIsOwn ? group.id === DOCS : known.has(group.workspace));
  const first = entriesOf(primary, ownOf(home), columnOf(home));
  const order = [...first.order];
  const parentOf = new Map(first.parentOf);
  if (secondary) {
    // Its own file: its plain entries its own; an entry's parent the nearest of its own above it (snapshotOf's `above`).
    const mine = ownOf(true);
    const up = new Map();
    for (const [key, list] of Object.entries(secondary.children)) for (const entry of list) if (!up.has(entry)) up.set(entry, key);
    const nearest = (entry) => {
      const seen = new Set();
      for (let key = up.get(entry); key !== undefined && !isTop(key) && !seen.has(key); key = up.get(key)) {
        seen.add(key);
        const slug = mine(key);
        if (slug !== null) return slug;
      }
      return null;
    };
    const rest = entriesOf(secondary, mine, columnOf(true));
    const entryOf = new Map();
    for (const [entry] of up) {
      const slug = mine(entry);
      if (slug !== null && !entryOf.has(slug)) entryOf.set(slug, entry);
    }
    for (const slug of rest.order) {
      if (parentOf.has(slug)) continue;
      const above = entryOf.has(slug) ? nearest(entryOf.get(slug)) : null;
      parentOf.set(slug, above !== null && parentOf.has(above) ? above : null);
      order.push(slug);
    }
  }
  return { order, parentOf, lifted: first.lifted, strangers: first.strangers };
}

const rootKey = (value, platform) => (platform === "win32" || platform === "darwin" ? path.resolve(value).toLowerCase() : path.resolve(value));
const realOf = (target) => fs.realpath(target).catch(() => path.resolve(target));

/**
 * The newest copy of `file` (absolute) a migration's backup holds: itself, or a `.changed-<ms>` beside it (what the commit found
 * written since its backup and kept there too), or null for none.
 */
async function newestCopy(file) {
  const dir = path.dirname(file);
  const name = path.basename(file);
  const names = await fs.readdir(dir).catch(() => []);
  const changed = names.filter((each) => each.startsWith(`${name}.changed-`) && /^\d+$/.test(each.slice(name.length + ".changed-".length))).sort((a, b) => Number(a.slice(name.length + 9)) - Number(b.slice(name.length + 9)));
  if (changed.length) return path.join(dir, changed.at(-1));
  return names.includes(name) ? file : null;
}

/**
 * Where the old tree of workspace source `source` ({ root, default, aliases }) is read from (above): { primary (outline.json's
 * value, or a plan's outline of it), secondary (its own file's value, null for none or where it is primary), home (primary is
 * its own file), from: "own" (its own file: the default workspace's, or the shared one found nowhere), "shared" (the default
 * workspace's file where it is), "backup" (the copy in the backup of the migration of the default workspace), "record" (what
 * that migration's record kept of it), file (the file read, absolute: the plan's digest has it; none for "record"),
 * migration (that migration's id, for "backup" and "record") }. `ctx`: the plan's (data, defaultFolder, platform).
 */
export async function treeSource(source, ctx) {
  const ownFile = path.join(source.root, GALLERY_FOLDER, "outline.json");
  const own = await readJsonFile(ownFile);
  const mine = { primary: own, secondary: null, home: true, from: "own", file: own ? ownFile : null };
  if (source.default) return mine;
  const home = ctx.defaultFolder;
  if (!home) return mine;
  const platform = ctx.platform ?? process.platform;
  // The default workspace an old one still: its file where it is.
  if (workspaceMark(home).ours) {
    const file = path.join(home, GALLERY_FOLDER, "outline.json");
    const value = await readJsonFile(file);
    if (value) return { primary: value, secondary: own, home: false, from: "shared", file };
  }
  // Migrated (or in the middle of its commit): its migration's backup, else its record.
  const keys = new Set([rootKey(home, platform), rootKey(await realOf(home), platform)]);
  const marked = (await readMigrated(ctx.data)).find((each) => keys.has(rootKey(each.root, platform)));
  const record = marked ? await readMigration(ctx.data, marked.id) : null;
  const at = record?.sources?.find((each) => each?.kind === "workspace" && [each.root, ...(Array.isArray(each.aliases) ? each.aliases : [])].some((root) => typeof root === "string" && keys.has(rootKey(root, platform))));
  if (record && at) {
    if (typeof record.backup?.root === "string" && !record.backup.cleared) {
      const file = await newestCopy(fromPosix(path.join(record.backup.root, "files", String(at.index)), `${GALLERY_FOLDER}/outline.json`));
      const value = file ? await readJsonFile(file) : null;
      if (value) return { primary: value, secondary: own, home: false, from: "backup", file, migration: record.id };
    }
    if (object(at.outline)) return { primary: at.outline, secondary: own, home: false, from: "record", file: null, migration: record.id };
  }
  return mine;
}
