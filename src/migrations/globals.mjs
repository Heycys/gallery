import fs from "node:fs/promises";
import path from "node:path";
import { lookOf } from "../shared/document-look.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { digestOf, folderDigest, readMade, madeFile } from "../shared/made-defaults.mjs";
import { withOutlineLock } from "../shared/outline.mjs";
import { isExtensionId } from "../shared/outline-shape.mjs";
import { isShippedId } from "../shared/shipped-blocks.mjs";
import { GALLERY_FOLDER, WORKSPACE_FILE, exists, filesUnder, fromPosix, readJsonFile, sha256Of, throughLink, workspaceMark } from "./legacy.mjs";

// A workspace's global things taken where they are kept now (3a, 4a,
// docs/folders.md "Migration"): the user's assets in the asset folder (~/.gallery/: GALLERY_ASSETS_DIR), Gallery's state in the
// data folder. Never over what is there (another workspace's migrated before, or made since the switch): a folder or a file
// there already is kept and the old one left in the backup (said: `keep-new`); the same one is nothing to do (`same`); a JSON
// of settings is merged, what is there winning at each key (an object's keys merged within, any other value kept as it is).
// But what Gallery made there by itself and nobody changed since (../shared/made-defaults.mjs made.json: an old user's first
// start after upgrading made them before this migration) gives way to the old workspace's (the main session's decision of
// 2026-12-08, 4b's sample of an old user): a value of settings.json still as Gallery wrote it (the old one's in its place), the
// default home page as it was made (`replace`: the old page in its place, its state too, Gallery's taken away), the default 写作偏好
// as made (`replace`: the old one's words in its place; the old preferences.md of before the preference files, `instead`: put
// beside it switched on, Gallery's taken away and its place in the order the old one's). What the user changed stays;
// keys.json written owner-only (0600, as net-keys.mjs writes it), never less. Two of them are merged otherwise (the review of
// 4a, what the main session decided for the user):
//   a block pack there already (`pack`): merged by block, each block (<scope>/<name>/) not there copied in, one there of the
//     same files nothing to do, one there of other files kept as it is (said, with the documents that use it: `conflicts`);
//     the pack's own files (pack.json) kept as they are
//   写作偏好 there already of other words (`aside`): the old one put beside it, <assets>/preferences/<名字>（<工作区>）.md, a
//     preference of its own the 写作偏好 dialog lists, switched off (settings.json's preferences.off) so that what the Agent
//     follows does not change by itself; said
// What a link (a symbolic link, a junction) reaches is never taken: the op stays (`stay`, `linked`), the link where it is.
//
//   components/<scope>/          → <assets>/components/<scope>/             a block pack (pack.json, <name>/component.json)
//   pages/<slug>/                → <assets>/pages/<slug>/                   a custom page (page.json)
//   extensions/<id>/             → <assets>/extensions/<id>/                an extension (extension.json)
//   preferences.md               → <assets>/preferences.md                 写作偏好 of before its files (none there, none set up)
//   preferences/<name>.md        → <assets>/preferences/<name>.md
//   .gallery/pages/<slug>/       → <assets>/preferences/.pages/<slug>/      the 写作偏好 page
//   .gallery/emoji-library/      → <assets>/emoji-library/                  merged: files not there, library.json's entries by id
//   .gallery/state/pages/<slug>/ → <data>/pages/<slug>/                     what the page service kept of a custom page's writes
//   .gallery/extensions/<id>/    → <data>/extensions/<id>/                  an extension's settings
//   .gallery/keys.json           → <data>/keys.json                         merged by host, 0600 (the default workspace's alone)
//   .gallery/blocks.json, hints.json → <data>/blocks.json, hints.json       merged
//   gallery.json (settings)      → <data>/settings.json                     the keys settingsTaken takes, merged
// Not taken: the trash (.gallery/trash/: in the backup, counted), the edit heat map (activity.json), what is made again
// (qa/, built/, cache/, logs/, try/), exports/ (the user's files: left where they are), a folder of components/, pages/ or
// extensions/ that is none of Gallery's (a code project's own: left where it is).
//
// What a workspace that is not the user's default one (plan.mjs's `default`: ~/Documents/Gallery, GALLERY_DEFAULT_WORKSPACE)
// gives (the security review of 5a-G, 8, and its review): a cloned repository's workspace is anybody's, and what it says must
// not change what Gallery or the Agent does everywhere. 0.4.3 read the 写作偏好 and the extensions of the default workspace
// alone, and a workspace's own blocks, pages, gallery.json and keys.json for its own documents alone: nothing of another
// workspace was ever global, and migrating it must not make it so. Of another workspace nothing that runs with Gallery's
// permissions or that the Agent follows is taken (`left`, why "not-default": in the backup, said with what it is, the documents
// that use a block pack of it, and how the user installs it by hand once they trust the folder: installOf): its block packs
// (a block's kit.js runs with the page's nonce), custom pages (a page's own <script> runs in Gallery's trusted page, the token
// in it; its home page never takes the place of the user's), their state, extensions (an enabled one runs a program) and their
// settings, 写作偏好 and their page, its settings, keys and the packs' install record. A 写作偏好 of its is not put beside
// switched off either (as it was in 32f90bb95): one rule for all of them, and a switch kept in settings.json is no switch where
// that file does not read (the review's 6). The registered workspaces of 0.4 are not taken as the default one is: each applied
// to itself alone, and taking it would make it global.
//
// Of the default workspace, a switch is taken only with what it switches (the review's 2): an extension's (`extensions.<id>`)
// and its settings folder (.gallery/extensions/<id>/) only where this migration copies its folder or finds it there the same;
// a block pack's (`components.packs.<id>`) and a block's consent to the net (`components.net.<id>`) only where its pack is
// Gallery's own, or this migration copies the pack (the block) or finds it the same, never where the one there is kept
// (`allowed`, worked out once the ops are: a link's `stay` counts as not copied).

/** What a copy's temp folder beside its place is named after (<place>.migrating-<pid>): what a run sweeps (./run.mjs). */
export const TEMP_MARK = ".migrating-";

/**
 * Value `old` merged under `current` (what is there wins at each key; objects merged within), but for a value that is still
 * as Gallery wrote it by itself (`made`, made.json's settings, nested alike): the old one's in its place. Never judged of a
 * whole object (a pack's switch Gallery wrote and the old workspace never had stays).
 */
export function mergedSettings(current, old, made = undefined) {
  if (current === undefined) return old;
  if (!isObject(current) || !isObject(old)) {
    return old !== undefined && made !== undefined && !isObject(current) && JSON.stringify(current) === JSON.stringify(made) ? old : current;
  }
  const out = { ...current };
  for (const [key, value] of Object.entries(old)) out[key] = mergedSettings(current[key], value, isObject(made) ? made[key] : undefined);
  return out;
}
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const strings = (value) => (Array.isArray(value) ? value.filter((each) => typeof each === "string") : undefined);
const flag = (value) => (typeof value === "boolean" ? value : undefined);
// An object of `value`'s members each `pick` gives a value for (undefined: left out, and said in `left` as `<at>.<key>`).
function picked(value, at, pick, left) {
  const out = {};
  for (const [key, each] of Object.entries(value)) {
    const kept = pick(key, each);
    if (kept === undefined) left.push(`${at}.${key}`);
    else out[key] = kept;
  }
  return out;
}
// The members of 0.4.3's gallery.json Gallery reads in the data folder's settings.json now, each as its reader takes it
// (src/shared/component-catalog.mjs, pages.mjs, preference-documents.mjs, extension-manifest.mjs). `look` too: the default look
// of the default workspace, which nothing reads there now (appearance.json is the one; plan.mjs writes a workspace's look into
// each of its documents), kept as it was.
// `allowed` (planGlobals' op.allowed): { extensions, packs, blocks } this migration takes with their switches (above); null: every
// one (a check of the members alone).
const TAKEN = {
  look: (value) => (isObject(value) && Object.keys(lookOf(value)).length ? lookOf(value) : undefined),
  components: (value, left, allowed) => isObject(value) ? picked(value, "components", (key, each) => {
    if (["hidden", "disabled", "shown", "unlisted", "listed"].includes(key)) return strings(each);
    if (key === "packs") return isObject(each) ? bound(each, "components.packs", (id) => packAllowed(id, allowed), ([, entry]) => typeof entry?.enabled === "boolean", ([id, entry]) => [id, { enabled: entry.enabled }], left) : undefined;
    if (key === "net") return isObject(each) ? bound(each, "components.net", (id) => blockAllowed(id, allowed), ([, hosts]) => Array.isArray(hosts), ([id, hosts]) => [id, strings(hosts)], left) : undefined;
    return undefined;
  }, left) : undefined,
  pages: (value, left) => isObject(value) ? picked(value, "pages", (key, each) => (key === "order" ? strings(each) : key === "homeMade" ? flag(each) : undefined), left) : undefined,
  preferences: (value, left) => isObject(value) ? picked(value, "preferences", (key, each) => (key === "initialized" ? flag(each) : key === "order" || key === "off" ? strings(each) : undefined), left) : undefined,
  extensions: (value, left, allowed) => isObject(value) ? picked(value, "extensions", (id, each) => {
    if (!isExtensionId(id) || !isObject(each)) return undefined;
    if (allowed && !list(allowed.extensions).includes(id)) return undefined;
    const entry = {};
    if (typeof each.enabled === "boolean") entry.enabled = each.enabled;
    if (isObject(each.settings)) entry.settings = each.settings;
    return entry;
  }, left) : undefined,
};

const list = (value) => (Array.isArray(value) ? value : []);
// A pack's switch, a block's consent to the net: taken with what they switch (the header), Gallery's own packs' always.
const packAllowed = (id, allowed) => !allowed || isShippedId(id) || list(allowed.packs).includes(id);
const blockAllowed = (id, allowed) => !allowed || isShippedId(id) || list(allowed.blocks).includes(id);
// The members of `value` that `keep` (of their shape) and `allow` (of their id) both let through, each made `as`; one of the
// shape `allow` refuses said in `left` as `<at>.<id>`.
function bound(value, at, allow, keep, as, left) {
  const out = [];
  for (const entry of Object.entries(value).filter(keep)) {
    if (allow(entry[0])) out.push(as(entry));
    else left.push(`${at}.${entry[0]}`);
  }
  return Object.fromEntries(out);
}

/**
 * What of an old workspace's gallery.json (`old`, its value) goes into the data folder's settings.json: { taken (the members
 * merged), left (the names of those that are not: a key of any other name, a member of one that its reader does not take,
 * e.g. "externalEditor", "components.x", or one whose extension or block this migration does not take, "extensions.<id>",
 * "components.net.<id>") }. The default workspace's (`isDefault`) members TAKEN names, each as its reader takes it, those bound
 * to what they switch (`allowed`: planGlobals' op.allowed; null for none bound); another workspace's none (the header above:
 * the security review of 5a-G, 8).
 */
export function settingsTaken(old, { isDefault = false, allowed = null } = {}) {
  const taken = {};
  const left = [];
  if (!isObject(old)) return { taken, left };
  for (const [key, value] of Object.entries(old)) {
    if (key === "gallery" || key === "version") continue;
    const kept = isDefault && Object.hasOwn(TAKEN, key) ? TAKEN[key](value, left, allowed) : undefined;
    if (kept === undefined) left.push(key);
    else taken[key] = kept;
  }
  return { taken, left };
}

// A folder's files and their hashes, one key: whether two folders hold the same.
async function treeHash(dir) {
  const files = await filesUnder(dir);
  const parts = [];
  for (const relative of files) parts.push(`${relative}:${sha256Of(await fs.readFile(path.join(dir, relative)).catch(() => Buffer.alloc(0)))}`);
  return sha256Of(parts.join("\n"));
}

/**
 * What workspace `root`'s global things (`found`: legacy.mjs workspaceGlobals') become: { found, ops: [{ key, what, from
 * (relative to the root, posix), to (absolute: where it goes, or would go by hand for one `left`), action: copy | same | keep-new |
 * merge | emoji | archive | drop | stay | left, why }] }. `left` (not taken: in the backup) says `why` ("not-default": another
 * workspace's, the header; "not-taken": an extension's settings whose extension is not taken), with `docs` (a block pack's: the
 * documents that use one of its blocks), `pack` (a block pack with its pack.json) and `shipped` (one of Gallery's own packs).
 * The settings' op: `left` (the members not taken), `allowed` (what the switches taken are bound to: settingsTaken). `ctx`:
 * { data, assets }. `isDefault`: the user's default workspace (the header).
 */
export async function planGlobals(root, found, ctx, { uses = new Map(), isDefault = false } = {}) {
  const ops = [];
  const { assets, data } = ctx;
  const made = readMade(data);
  const madeAt = madeFile(data);
  const dirOp = async (what, from, to) => {
    const there = await exists(to);
    if (!there) return ops.push({ key: `${what}:${from}`, what, from, to, action: "copy" });
    const same = (await treeHash(fromPosix(root, from))) === (await treeHash(to));
    ops.push({ key: `${what}:${from}`, what, from, to, action: same ? "same" : "keep-new" });
  };
  // A block pack there already, of other files: merged by block (above).
  const packOp = async (scope) => {
    const from = `components/${scope}`;
    const to = path.join(assets, "components", scope);
    if (!(await exists(to)) || (await treeHash(fromPosix(root, from))) === (await treeHash(to))) return dirOp("component", from, to);
    const add = [];
    const same = [];
    const conflicts = [];
    for (const entry of await fs.readdir(fromPosix(root, from), { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const block = entry.name;
      const theirs = path.join(to, block);
      if (!(await exists(theirs))) add.push(block);
      else if ((await treeHash(fromPosix(root, `${from}/${block}`))) === (await treeHash(theirs))) same.push(block);
      else conflicts.push({ block: `${scope}/${block}`, docs: uses.get(`${scope}/${block}`) ?? [] });
    }
    ops.push({ key: `component:${from}`, what: "component", from, to, action: "pack", add, same, conflicts });
  };
  const fileOp = async (what, from, to) => {
    const there = await fs.readFile(to).catch(() => null);
    const old = await fs.readFile(fromPosix(root, from)).catch(() => null);
    if (!there) return ops.push({ key: `${what}:${from}`, what, from, to, action: "copy" });
    if (old && sha256Of(old) === sha256Of(there)) return ops.push({ key: `${what}:${from}`, what, from, to, action: "same" });
    const id = `preferences/${path.basename(to)}`;
    if (made.preferences?.[id] && digestOf(there) === made.preferences[id]) return ops.push({ key: `${what}:${from}`, what, from, to, action: "replace", id, made: madeAt });
    ops.push(await asideOp(what, from, path.basename(to, ".md"), old));
  };
  // 写作偏好 of other words there already: the old one beside it, named for its workspace (above).
  const wsName = (path.basename(root) || "旧工作区").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").replace(/[. ]+$/, "").trim() || "旧工作区";
  const asideOp = async (what, from, stem, old) => {
    const dir = path.join(assets, "preferences");
    for (let number = 1; ; number++) {
      const name = `${stem}（${wsName}${number > 1 ? ` ${number}` : ""}）`.slice(0, 80).replace(/[. ]+$/, "");
      const to = path.join(dir, `${name}.md`);
      const there = await fs.readFile(to).catch(() => null);
      if (there && old && sha256Of(there) === sha256Of(old)) return { key: `${what}:${from}`, what, from, to, action: "same" };
      if (!there) return { key: `${what}:${from}`, what, from, to, action: "aside", id: `preferences/${name}.md`, settings: path.join(data, "settings.json") };
    }
  };
  // Another workspace's: not taken (the header), each said with what the user needs to install it by hand.
  const leftOp = (what, from, to, extra = {}) => ops.push({ key: `${what}:${from}`, what, from, to, action: "left", why: "not-default", ...extra });
  const docsOf = (scope) => [...new Set([...uses].filter(([block]) => block.startsWith(`${scope}/`)).flatMap(([, docs]) => docs))].sort();
  for (const scope of found.components) {
    if (isDefault) await packOp(scope);
    else leftOp("component", `components/${scope}`, path.join(assets, "components", scope), { docs: docsOf(scope), pack: await exists(fromPosix(root, `components/${scope}/pack.json`)), shipped: isShippedId(scope) });
  }
  const replaced = new Set();
  for (const slug of found.pages) {
    const from = `pages/${slug}`;
    const to = path.join(assets, "pages", slug);
    if (!isDefault) {
      leftOp("page", from, to);
      continue;
    }
    const as = made.pages?.[slug];
    if (as && (await folderDigest(to)) === as && (await treeHash(fromPosix(root, from))) !== (await treeHash(to))) {
      replaced.add(slug);
      const state = found.pageStates.includes(slug) ? `${GALLERY_FOLDER}/state/pages/${slug}` : null;
      ops.push({ key: `page:${from}`, what: "page", from, to, action: "replace", made: madeAt, state: { from: state, to: path.join(data, "pages", slug) } });
    } else await dirOp("page", from, to);
  }
  for (const id of found.extensions) {
    if (isDefault) await dirOp("extension", `extensions/${id}`, path.join(assets, "extensions", id));
    else leftOp("extension", `extensions/${id}`, path.join(assets, "extensions", id));
  }
  for (const name of found.namedPreferences) {
    if (isDefault) await fileOp("preference", `preferences/${name}`, path.join(assets, "preferences", name));
    else leftOp("preference", `preferences/${name}`, path.join(assets, "preferences", name));
  }
  if (found.preferences && !isDefault) leftOp("preferences", "preferences.md", path.join(assets, "preferences", `${wsName}.md`));
  else if (found.preferences) {
    // preferences.md of before the preference files: taken only where the asset folder has no 写作偏好 yet (none of its own
    // files, none set up in settings.json), else left in the backup.
    const settings = await readJsonFile(path.join(data, "settings.json"));
    const files = (await fs.readdir(path.join(assets, "preferences")).catch(() => [])).filter((name) => name.endsWith(".md"));
    const there = (await exists(path.join(assets, "preferences.md"))) || files.length > 0 || settings?.preferences?.initialized === true;
    // Gallery's default alone there, as it made it (made.json): the old one takes its place, switched on (`instead`).
    const asMade = async (name) => {
      const want = made.preferences?.[`preferences/${name}`];
      const bytes = want ? await fs.readFile(path.join(assets, "preferences", name)).catch(() => null) : null;
      return Boolean(bytes) && digestOf(bytes) === want;
    };
    const galleryAlone = !(await exists(path.join(assets, "preferences.md"))) && files.length > 0 && (await Promise.all(files.map(asMade))).every(Boolean);
    if (!there) ops.push({ key: "preferences:preferences.md", what: "preferences", from: "preferences.md", to: path.join(assets, "preferences.md"), action: "copy" });
    else if (galleryAlone) {
      const plain = path.join(assets, "preferences", "项目报告写作.md");
      const old = await fs.readFile(fromPosix(root, "preferences.md")).catch(() => null);
      const place = (await exists(plain)) ? await asideOp("preferences", "preferences.md", "项目报告写作", old) : { to: plain, id: "preferences/项目报告写作.md" };
      ops.push({ key: "preferences:preferences.md", what: "preferences", from: "preferences.md", to: place.to, action: place.action === "same" ? "same" : "instead", id: place.id ?? null, defaults: files.map((name) => `preferences/${name}`), made: madeAt, settings: path.join(data, "settings.json") });
    } else {
      // As the 写作偏好 of before its files is named once it is one (preference-documents.mjs LEGACY_PREFERENCE).
      const old = await fs.readFile(fromPosix(root, "preferences.md")).catch(() => null);
      const same = await Promise.all(files.map((name) => fs.readFile(path.join(assets, "preferences", name)).then((bytes) => old && sha256Of(bytes) === sha256Of(old), () => false)));
      if (same.some(Boolean)) ops.push({ key: "preferences:preferences.md", what: "preferences", from: "preferences.md", to: null, action: "same" });
      else ops.push(await asideOp("preferences", "preferences.md", "项目报告写作", old));
    }
  }
  for (const slug of found.preferencePages) {
    if (isDefault) await dirOp("preference-page", `${GALLERY_FOLDER}/pages/${slug}`, path.join(assets, "preferences", ".pages", slug));
    else leftOp("preference-page", `${GALLERY_FOLDER}/pages/${slug}`, null);
  }
  for (const slug of found.pageStates) {
    if (!isDefault) leftOp("page-state", `${GALLERY_FOLDER}/state/pages/${slug}`, null);
    else if (!replaced.has(slug)) await dirOp("page-state", `${GALLERY_FOLDER}/state/pages/${slug}`, path.join(data, "pages", slug));
  }
  for (const id of found.extensionData) {
    if (isDefault) await dirOp("extension-data", `${GALLERY_FOLDER}/extensions/${id}`, path.join(data, "extensions", id));
    else leftOp("extension-data", `${GALLERY_FOLDER}/extensions/${id}`, null);
  }
  if (found.emoji) ops.push({ key: "emoji", what: "emoji", from: `${GALLERY_FOLDER}/emoji-library`, to: path.join(assets, "emoji-library"), action: "emoji" });
  if (found.keys) ops.push({ key: "keys", what: "keys", from: `${GALLERY_FOLDER}/keys.json`, to: path.join(data, "keys.json"), ...(isDefault ? { action: "merge" } : { action: "left", why: "not-default", left: [`${GALLERY_FOLDER}/keys.json`] }) });
  // The packs' install record goes with the packs (another workspace's are not taken).
  if (found.blocks) ops.push({ key: "blocks", what: "blocks", from: `${GALLERY_FOLDER}/blocks.json`, to: path.join(data, "blocks.json"), ...(isDefault ? { action: "merge" } : { action: "left", why: "not-default" }) });
  if (found.hints) ops.push({ key: "hints", what: "hints", from: `${GALLERY_FOLDER}/hints.json`, to: path.join(data, "hints.json"), action: "merge" });
  // The settings: what settingsTaken takes of the default workspace's (`default`), bound to what this migration takes (`allowed`,
  // below, once a link's ops are `stay`), the names of the rest said (`left`).
  const settingsOp = { key: "settings", what: "settings", from: WORKSPACE_FILE, to: path.join(data, "settings.json"), action: isDefault ? "merge" : "left", made: madeAt, default: Boolean(isDefault), ...(isDefault ? {} : { why: "not-default" }) };
  ops.push(settingsOp);
  if (found.trash) ops.push({ key: "trash", what: "trash", from: `${GALLERY_FOLDER}/trash`, to: null, action: "archive", count: found.trash });
  for (const relative of found.strangers) ops.push({ key: `stranger:${relative}`, what: "stranger", from: relative, to: null, action: "stay" });
  if (found.exports) ops.push({ key: "exports", what: "exports", from: "exports", to: null, action: "stay" });
  // Through a link: never taken (the review of 4a, H4), the link left where it is.
  for (const op of ops) {
    if (!op.from || op.action === "stay" || op.action === "archive" || !(await throughLink(root, op.from))) continue;
    Object.assign(op, { action: "stay", linked: true });
  }
  // The default workspace's switches with what they switch (the header): an extension's settings folder with its extension, and
  // the settings' extensions, packs and blocks those this migration copies or finds the same.
  const copied = (key) => ["copy", "same"].includes(ops.find((op) => op.key === key)?.action);
  const allowed = { extensions: [], packs: [], blocks: [] };
  if (isDefault) {
    // What each is bound to (`bound`: { kind, id, from, to }), checked again at the run (applyGlobal's stillBound): a folder put at
    // the new place between the plan and the run (another migration's, the user's) is kept there and takes no switch of this one.
    const bound = [];
    const extensionOf = (id) => ops.find((op) => op.key === `extension:extensions/${id}`);
    for (const op of ops) {
      if (op.what !== "extension-data" || op.action !== "copy") continue;
      const extension = extensionOf(op.from.split("/").at(-1));
      if (copied(extension?.key)) op.with = { from: extension.from, to: extension.to };
      else Object.assign(op, { action: "left", why: "not-taken" });
    }
    allowed.extensions = found.extensions.filter((id) => copied(`extension:extensions/${id}`));
    for (const id of allowed.extensions) bound.push({ kind: "extensions", id, from: extensionOf(id).from, to: extensionOf(id).to });
    for (const op of ops.filter((each) => each.what === "component")) {
      const scope = op.from.split("/").at(-1);
      const block = (name) => {
        allowed.blocks.push(`${scope}/${name}`);
        bound.push({ kind: "blocks", id: `${scope}/${name}`, from: `${op.from}/${name}`, to: path.join(op.to, name) });
      };
      if (op.action === "copy" || op.action === "same") {
        allowed.packs.push(scope);
        bound.push({ kind: "packs", id: scope, from: op.from, to: op.to });
        for (const entry of await fs.readdir(fromPosix(root, op.from), { withFileTypes: true }).catch(() => [])) if (entry.isDirectory() && !entry.isSymbolicLink()) block(entry.name);
      } else if (op.action === "pack") for (const name of [...op.add, ...op.same]) block(name);
    }
    Object.assign(settingsOp, { allowed, bound });
  }
  const { left } = settingsTaken(workspaceMark(root).value, { isDefault, allowed });
  if (left.length) settingsOp.left = left;
  return { found, ops };
}

/**
 * `allowed` (planGlobals' op.allowed) less each of `bound` whose folder at the new place is not this workspace's own now (another
 * put there between the plan and the run and kept: its switch is not this one's to take). `root`: where the old copy is (the
 * backup's, or the workspace's). A plan with no `bound` keeps `allowed` as it is.
 */
async function stillBound(root, allowed, bound) {
  const out = { extensions: [...list(allowed.extensions)], packs: [...list(allowed.packs)], blocks: [...list(allowed.blocks)] };
  for (const each of Array.isArray(bound) ? bound : []) {
    if (!out[each.kind]?.includes(each.id)) continue;
    if ((await treeHash(fromPosix(root, each.from))) !== (await treeHash(each.to))) out[each.kind] = out[each.kind].filter((id) => id !== each.id);
  }
  return out;
}

/**
 * How the user installs by hand what op `op` (planGlobals', `left`) did not take, its copy at `at` (in the backup, or where the plan
 * reads it): { command } (a gallery command: a block pack with its pack.json, an extension), { copy } (the folder or file copied
 * there: a block pack without one, a custom page, a 写作偏好), or null (nothing to install: one of Gallery's own packs, a page's
 * state, an extension's settings, the settings and keys, the install record). The command's path quoted as a shell takes it.
 */
export function installOf(op, at) {
  if (!op || op.action !== "left" || !at) return null;
  const quoted = `"${String(at).replace(/"/g, '\\"')}"`;
  if (op.what === "component") return op.shipped ? null : op.pack ? { command: `gallery block pack install ${quoted}` } : op.to ? { copy: op.to } : null;
  if (op.what === "extension") return { command: `gallery extension install ${quoted}` };
  if (op.what === "page" || op.what === "preference" || op.what === "preferences") return op.to ? { copy: op.to } : null;
  return null;
}

// `from` (a folder) copied to `to`, which is not there: into a folder beside it first, renamed into place (never over one made
// meanwhile: that one is kept, and false said). A link in it (a symbolic link, a junction) is never copied: what it reaches is
// never taken (the header), and fs.cp would make it a link to the same place, an absolute one, at the new place.
async function copyFolder(from, to, io) {
  if (await exists(to)) return false;
  const temp = `${to}${TEMP_MARK}${process.pid}`;
  await fs.rm(temp, { recursive: true, force: true });
  await io.cp(from, temp, { recursive: true, errorOnExist: true, force: false, filter: async (source) => !(await fs.lstat(source).catch(() => null))?.isSymbolicLink() });
  await fs.mkdir(path.dirname(to), { recursive: true });
  try {
    await io.rename(temp, to);
    return true;
  } catch (error) {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
    if (await exists(to)) return false;
    throw error;
  }
}

// Folder `dir` (or file) moved into folder `aside` (this migration's backup: kept, never deleted) as `name` ("name 2" where that is
// taken), across a volume too (copied, then taken away). Resolves to where it went.
async function keepAside(dir, aside, name, io) {
  for (let number = 1; ; number++) {
    const to = path.join(aside, ...`${name}${number === 1 ? "" : ` ${number}`}`.split("/"));
    if (await exists(to)) continue;
    await fs.mkdir(path.dirname(to), { recursive: true });
    try {
      await io.rename(dir, to);
    } catch (error) {
      if (error.code !== "EXDEV" && error.code !== "EPERM") throw error;
      await io.cp(dir, to, { recursive: true, errorOnExist: true, force: false });
      await fs.rm(dir, { recursive: true, force: true });
    }
    return to;
  }
}

// Folder `dir` taken away where it is still as Gallery made it (`made`: the digest made.json noted, folderDigest's): renamed
// aside first (a name the run sweeps: <dir>.made.migrating-<pid>, so that a run stopped half way finds it whole or gone) and
// judged there, so that a write landing between the judging and the taking away (the page service's, a card's edit) is never
// deleted with it: a folder that is no longer as it was made is put back where it was (`kept-new`; the place made anew
// meanwhile: it is kept in `aside` as `name` and said in `away`). Resolves to "taken", "gone" (nothing there) or "kept-new".
async function takeMade(dir, made, io, { aside, name, what, away }) {
  if (!(await exists(dir))) return "gone";
  const moved = `${dir}.made${TEMP_MARK}${process.pid}`;
  await fs.rm(moved, { recursive: true, force: true });
  await io.rename(dir, moved);
  if ((await folderDigest(moved)) === made) {
    await fs.rm(moved, { recursive: true, force: true }).catch(() => {});
    return "taken";
  }
  try {
    await io.rename(moved, dir);
  } catch {
    away?.push({ what, path: await keepAside(moved, aside, name, io), kept: dir });
  }
  return "kept-new";
}

// Op `op`, `replace` of a page: the old page `from` in the place of Gallery's own (still as made.json says it was made, judged
// again on the folder moved aside: takeMade; else kept, "kept-new"), and its state with it (the old one's, or none). Gallery's kept
// versions and writes of its own page (<data>/pages/<slug>/: made.json digests the page's folder alone, so that ones the user wrote
// and took back are in it) are never deleted: moved into `aside`, this migration's backup, and said in `away` (result.backupOnly).
async function replacePage(root, from, op, io, { aside, away }) {
  const want = await treeHash(from);
  const slug = path.basename(op.to);
  if (await exists(op.to)) {
    if ((await treeHash(op.to)) !== want) {
      const as = readMade(path.dirname(op.made)).pages?.[slug];
      if (!as || (await folderDigest(op.to)) !== as) return "kept-new"; // changed since the plan: the user's
      if ((await takeMade(op.to, as, io, { aside, name: `page/${slug}`, what: "replaced-page", away })) === "kept-new") return "kept-new"; // written in the moment between
    }
  }
  if (!(await exists(op.to)) && !(await copyFolder(from, op.to, io))) return "kept-new";
  if (op.state?.to) {
    const stateFrom = op.state.from ? fromPosix(root, op.state.from) : null;
    const had = stateFrom && (await exists(stateFrom)) ? await treeHash(stateFrom) : null;
    if (!(had && (await exists(op.state.to)) && (await treeHash(op.state.to)) === had)) {
      if (await exists(op.state.to)) away?.push({ what: "replaced-state", path: await keepAside(op.state.to, aside, `page-state/${slug}`, io), kept: op.state.to });
      if (had) await copyFolder(stateFrom, op.state.to, io);
    }
  }
  return "replaced";
}

/**
 * What of op `op` (planGlobals'), done (`did`: applyGlobal's answer, null where it never ran), is in the backup alone, its
 * workspace's files there at `backup`: what --clear would take away for good (run.mjs stepKeep's result.backupOnly, the
 * re-review of 4a). [{ what, path (in the backup), kept (what is at the new place instead, or null), block?, file?, docs? }]:
 *   a pack merged by block (`pack`): each block of the old pack not at the new place as it is (a conflict kept the one there;
 *     one to be added that was there by the commit), `block` "<scope>/<name>" and the documents that use it; each file of the
 *     pack's own (pack.json and the like) not there as it is, `file` its name
 *   one kept at the new place as it was planned (`keep-new`), or found there only by the commit (a copy, an aside, a merge
 *     answered "kept-new"): the whole of it
 */
export async function backupOnlyOfGlobal(op, did, backup) {
  const at = (relative) => path.join(backup, ...relative.split("/"));
  if (op.action === "pack") {
    const out = [];
    const old = at(op.from);
    const scope = op.from.split("/").at(-1);
    for (const entry of await fs.readdir(old, { withFileTypes: true }).catch(() => [])) {
      if (entry.isSymbolicLink()) continue;
      const mine = path.join(old, entry.name);
      const theirs = path.join(op.to, entry.name);
      const there = await exists(theirs);
      if (entry.isDirectory()) {
        if (there && (await treeHash(mine)) === (await treeHash(theirs))) continue;
        const block = `${scope}/${entry.name}`;
        const docs = (op.conflicts ?? []).find((each) => each.block === block)?.docs ?? [];
        out.push({ what: op.what, block, path: mine, kept: there ? theirs : null, docs });
      } else if (entry.isFile()) {
        const bytes = there ? await fs.readFile(theirs).catch(() => null) : null;
        if (bytes && sha256Of(bytes) === sha256Of(await fs.readFile(mine))) continue;
        out.push({ what: op.what, file: entry.name, path: mine, kept: bytes ? theirs : null });
      }
    }
    return out;
  }
  if (op.action === "keep-new" || did === "kept-new") return [{ what: op.what, path: at(op.from), kept: op.to ?? null }];
  // Not taken (another workspace's global things, an extension's settings without it): what it is, why, the documents that use a
  // block pack of it, how to install it by hand (installOf); a member of gallery.json Gallery does not take: which, `left`.
  if (op.action === "left" || did === "not-taken") {
    const install = installOf(op, at(op.from));
    return [{ what: op.what, path: at(op.from), kept: null, why: op.why ?? (did === "not-taken" ? "not-taken" : null), ...(op.left?.length ? { left: op.left } : {}), ...(op.what === "component" ? { docs: op.docs ?? [], ...(op.shipped ? { shipped: true } : {}) } : {}), ...(install ? { install } : {}) }];
  }
  if (op.left?.length) return [{ what: op.what, path: at(op.from), kept: null, left: op.left }];
  return [];
}

/**
 * Op `op` (planGlobals') of workspace `root` done, again where it was done (each is: a copy finds its folder there, a merge
 * merges the same keys again): resolves to what it did ("copied", "kept-new", "same", "merged", "nothing"). `io`: the disk's
 * calls the tests break (cp, rename, copyFile). `aside`: the folder what an op takes away from the new place is kept in (this
 * migration's backup: ./run.mjs); `away` (an array) gets an entry for each ([{ what, path, kept }]: what the backup alone holds).
 */
export async function applyGlobal(root, op, io, { aside = path.join(path.dirname(op.to ?? root), ".migration-replaced"), away = null } = {}) {
  const from = fromPosix(root, op.from);
  if (op.action === "same" || op.action === "keep-new" || op.action === "archive" || op.action === "stay" || op.action === "drop" || op.action === "left") return op.action;
  if (!(await exists(from))) return "nothing";
  if (op.action === "pack") {
    // Each block not there copied in; the rest kept as it is (planned: `same`, `conflicts`).
    const added = [];
    for (const block of op.add) if (await copyFolder(path.join(from, block), path.join(op.to, block), io)) added.push(block);
    return added.length ? "merged" : "kept-new";
  }
  if (op.action === "replace" && op.what === "page") return replacePage(root, from, op, io, { aside, away });
  if (op.action === "replace") {
    // A 写作偏好 still as Gallery made it (made.json): the old one's words in its place, under the 写作偏好's lock (below).
    return withOutlineLock(async () => {
      const bytes = await fs.readFile(from);
      const there = await fs.readFile(op.to).catch(() => null);
      if (there && digestOf(there) === digestOf(bytes)) return "same";
      const as = readMade(path.dirname(op.made)).preferences?.[op.id];
      if (there && (!as || digestOf(there) !== as)) return "kept-new"; // changed since the plan: the user's
      await fs.mkdir(path.dirname(op.to), { recursive: true });
      await writeAtomic(op.to, bytes);
      return "replaced";
    });
  }
  if (op.action === "instead") {
    // The old preferences.md put beside Gallery's default (still as made), switched on; Gallery's taken away, its place in the
    // order the old one's. Gallery's changed since: as `aside` (the old one switched off).
    return withOutlineLock(async () => {
      const bytes = await fs.readFile(from);
      const there = await fs.readFile(op.to).catch(() => null);
      if (there && digestOf(there) !== digestOf(bytes)) return "kept-new";
      if (!there) {
        await fs.mkdir(path.dirname(op.to), { recursive: true });
        await io.copyFile(from, op.to, fs.constants.COPYFILE_EXCL).catch((error) => {
          if (error.code !== "EEXIST") throw error;
        });
      }
      const as = readMade(path.dirname(op.made)).preferences ?? {};
      const gone = [];
      for (const id of op.defaults ?? []) {
        const file = path.join(path.dirname(op.to), path.basename(id));
        // Gone only where the file is not there (ENOENT): taken away before (a run again). A file that cannot be read (EISDIR, EACCES,
        // EBUSY…) is not known to be gone: it stays in the order and the switches as they are, never taken away unread.
        const now = await fs.readFile(file).catch((error) => (error.code === "ENOENT" ? null : undefined));
        if (now === undefined) continue;
        if (now === null) gone.push(id);
        else if (as[id] && digestOf(now) === as[id]) {
          await fs.rm(file, { force: true });
          gone.push(id);
        }
      }
      const text = await fs.readFile(op.settings, "utf8").catch(() => null);
      let value = null;
      try {
        value = text === null ? { gallery: "settings", version: 1 } : JSON.parse(text.replace(/^\uFEFF/, ""));
      } catch {
        value = null;
      }
      if (!isObject(value)) return gone.length ? "instead" : "kept-new";
      const preferences = isObject(value.preferences) ? value.preferences : {};
      const order = [...new Set((Array.isArray(preferences.order) ? preferences.order : []).map((id) => (gone.includes(id) ? op.id : id)))];
      if (!order.includes(op.id)) order.push(op.id);
      const off = (Array.isArray(preferences.off) ? preferences.off : []).filter((id) => !gone.includes(id));
      if (!gone.length && !off.includes(op.id)) off.push(op.id);
      value.preferences = { ...preferences, order, off };
      await fs.mkdir(path.dirname(op.settings), { recursive: true });
      await writeAtomic(op.settings, `${JSON.stringify(value, null, 2)}\n`);
      return gone.length ? "instead" : "aside";
    });
  }
  if (op.action === "aside") {
    // Under the 写作偏好's own lock (their writers' and readers': shared/preference-documents.mjs, the outline's lock of the
    // default workspace; the re-review of 4a), switched off first and the file put after, so that no reader sees it on.
    return withOutlineLock(async () => {
      const bytes = await fs.readFile(from);
      const there = await fs.readFile(op.to).catch(() => null);
      if (there && sha256Of(there) !== sha256Of(bytes)) return "kept-new"; // another file of its name: never switched off
      // Switched off where the 写作偏好 are kept (settings.json's preferences.off), once; a settings file that does not read is
      // never written over (the preference shows, switched on).
      const text = await fs.readFile(op.settings, "utf8").catch(() => null);
      let value = null;
      try {
        value = text === null ? { gallery: "settings", version: 1 } : JSON.parse(text.replace(/^\uFEFF/, ""));
      } catch {
        value = null;
      }
      if (isObject(value)) {
        const off = Array.isArray(value.preferences?.off) ? value.preferences.off : [];
        if (!off.includes(op.id)) {
          value.preferences = { ...(isObject(value.preferences) ? value.preferences : {}), off: [...off, op.id] };
          await fs.mkdir(path.dirname(op.settings), { recursive: true });
          await writeAtomic(op.settings, `${JSON.stringify(value, null, 2)}\n`);
        }
      }
      if (!there) {
        await fs.mkdir(path.dirname(op.to), { recursive: true });
        try {
          await io.copyFile(from, op.to, fs.constants.COPYFILE_EXCL);
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
          const now = await fs.readFile(op.to).catch(() => null);
          if (!now || sha256Of(now) !== sha256Of(bytes)) return "kept-new";
        }
      }
      return "aside";
    });
  }
  // An extension's settings folder with its extension, as it is at the run (planGlobals' `with`): another one there, kept, takes none.
  if (op.with && (await treeHash(fromPosix(root, op.with.from))) !== (await treeHash(op.with.to))) return "not-taken";
  if (op.action === "copy") {
    const stat = await fs.stat(from);
    if (stat.isDirectory()) return (await copyFolder(from, op.to, io)) ? "copied" : "kept-new";
    await fs.mkdir(path.dirname(op.to), { recursive: true });
    try {
      await io.copyFile(from, op.to, fs.constants.COPYFILE_EXCL);
      return "copied";
    } catch (error) {
      if (error.code === "EEXIST") return "kept-new";
      throw error;
    }
  }
  if (op.action === "emoji") {
    const files = (await filesUnder(from)).filter((relative) => relative !== "library.json" && !relative.split("/").some((part) => part.startsWith(".")));
    for (const relative of files) {
      const target = path.join(op.to, ...relative.split("/"));
      if (await exists(target)) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await io.copyFile(path.join(from, ...relative.split("/")), target, fs.constants.COPYFILE_EXCL).catch((error) => {
        if (error.code !== "EEXIST") throw error;
      });
    }
    const old = await readJsonFile(path.join(from, "library.json"));
    if (Array.isArray(old)) {
      const stored = await readJsonFile(path.join(op.to, "library.json"));
      const current = Array.isArray(stored) ? stored : [];
      const known = new Set(current.map((entry) => entry?.id));
      const added = old.filter((entry) => entry && typeof entry.id === "string" && !known.has(entry.id));
      if (added.length || !Array.isArray(stored)) {
        await fs.mkdir(op.to, { recursive: true });
        await writeAtomic(path.join(op.to, "library.json"), `${JSON.stringify([...current, ...added], null, 2)}\n`);
      }
    }
    return "merged";
  }
  if (op.action === "merge") {
    const old = await readJsonFile(from);
    if (!isObject(old)) return "nothing";
    const text = await fs.readFile(op.to, "utf8").catch(() => null);
    let current;
    try {
      current = text === null ? undefined : JSON.parse(text.replace(/^﻿/, ""));
    } catch {
      return "kept-new"; // a file there that does not read: never written over
    }
    if (current !== undefined && !isObject(current)) return "kept-new";
    // The settings: the members settingsTaken takes alone (of the default workspace's; read now, as the file is at the run), the
    // switches with what they switch (op.allowed, those still this workspace's at the new place now: stillBound; a plan with none:
    // none of them).
    const allowed = op.what === "settings" ? (op.allowed ? await stillBound(root, op.allowed, op.bound) : { extensions: [], packs: [], blocks: [] }) : null;
    const taken = op.what === "settings" ? settingsTaken(old, { isDefault: op.default === true, allowed }).taken : old;
    // What Gallery wrote by itself and is still as it wrote it (made.json, read now: a first start between the plan and the run
    // counts) gives way to the old one's.
    const made = op.what === "settings" && op.made ? readMade(path.dirname(op.made)).settings : undefined;
    const merged = mergedSettings(current, taken, made);
    const value = op.what === "settings" && current === undefined ? { gallery: "settings", version: 1, ...merged } : merged;
    if (JSON.stringify(value) === JSON.stringify(current)) return "same";
    await fs.mkdir(path.dirname(op.to), { recursive: true });
    await writeAtomic(op.to, `${JSON.stringify(value, null, 2)}\n`, op.what === "keys" ? { mode: 0o600 } : {});
    if (op.what === "keys") await fs.chmod(op.to, 0o600).catch(() => {});
    return "merged";
  }
  return "nothing";
}
