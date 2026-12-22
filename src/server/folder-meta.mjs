import fs from "node:fs/promises";
import path from "node:path";
import { iconKind } from "../shared/emoji/icon-value.mjs";
import { ownLookOf } from "../shared/document-look.mjs";
import { jsonLevelOf } from "../shared/json-level.mjs";
import { textStepOf } from "../shared/text-size.mjs";

// What Gallery keeps of a local folder's documents and folders beside them, never in the user's files (docs/folders.md
// "The icon and the look"). Since stage 1b a document's is its file's own, by its file id, in the
// DocumentStateStore (`docFile(docId)`: documents/<file id>/meta.json, src/server/document-states.mjs):
//   { "version": 1, "icon"?: <an icon value>, "look"?: { <the look's own choices> },
//     "csv"?: { delimiter, quote, header, encoding, detected } (a CSV's dialect, stage P7),
//     "sheet"?: { "freeze": { "<a sheet's name>": { rows, cols } } } (an Excel workbook's 表格设置 › 固定行, 固定列: counts of the
//     rows and columns as shown, null the file's own),
//     "jsonLevel"?: 1… | "all", "jsonRevision"?: <appearance.json's json.revision then> (a JSON's tree's 展开层级, 0.5.2:
//     ../shared/json-level.mjs; counted while the default's revision is the same) }
// whatever its format, so that a rename by Gallery or another program (the id follows the file) keeps it. A folder's (its
// icon alone: the user's 2026-12-06, 文件夹也支持设置图标) is the folder's own, in its data folder: <state>/meta.json,
//   { "version": 1, "dirs"?: { "<relative path of a folder>": { "icon": <an icon value> } } }
// by its path from the folder's root ("" is never one: the root is the column), which Gallery's rename, move, 撤销 and trash
// carry along (moveDirs, takeDirs, putDirs) and the runtime moves when another program renamed it (folder-runtime.mjs
// followDirs). An icon is an emoji, an icon of the 图标 tab, or a picture of the folder's data folder (assets/icon-…:
// shared/emoji/icon-value.mjs); a look is what a Gallery document's doc.json keeps of it (shared/document-look.mjs ownLookOf:
// each choice made, the default too). Each file written whole through `write` (the store's: Gallery's data folder is inside
// its fence), one change at a time. A document's is kept as read, and read again when its file's size or time changed.

/** A folder's relative path as meta.json keeps it: posix, no slash at either end, never "", ".", "..". */
const goodDir = (dir) => typeof dir === "string" && dir !== "" && !dir.startsWith("/") && !dir.endsWith("/") && !dir.includes("\\") && dir.split("/").every((part) => part && part !== "." && part !== "..");
const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);

/**
 * The meta of the folder whose data folder is `state`; `write(file, text)` the store's. `docFile(docId)`: where document
 * `docId`'s own is (null for an id that is none); `ids()`: the documents of the folder now (read() says theirs). `keyOf(relative)`
 * compares two paths of a folder as its file system does (lower case on Windows and macOS: a folder renamed in another case
 * alone is the same folder); exact by default.
 */
export function createFolderMeta({ state, write, docFile, ids = () => [], keyOf = (relative) => relative }) {
  const file = path.join(state, "meta.json");
  let queue = Promise.resolve();
  const kept = new Map(); // doc id -> { stamp (its file's size and time, "none" for no file), own ({} for none) }
  const under = (relative, dir) => keyOf(relative) === keyOf(dir) || keyOf(relative).startsWith(`${keyOf(dir)}/`);
  // Document `docId`'s own as its file holds it ({} for none, or one that does not read), kept while its file is the same.
  async function ownOf(docId) {
    const where = docFile(docId);
    if (!where) return {};
    const stat = await fs.stat(where).catch(() => null);
    const stamp = stat ? `${stat.size}:${stat.mtimeMs}` : "none";
    const known = kept.get(docId);
    if (known && known.stamp === stamp) return known.own;
    const stored = stat ? await readJson(where) : null;
    const own = {};
    if (stored && typeof stored === "object" && !Array.isArray(stored)) for (const [key, value] of Object.entries(stored)) if (key !== "version" && value !== undefined) own[key] = value;
    kept.set(docId, { stamp, own });
    return own;
  }
  /** The folders' icons as the folder's meta.json keeps them: { dirs: { "<dir>": { icon } } } ({} for none, or a file that does not read). */
  async function readDirs() {
    const stored = await readJson(file);
    const dirs = {};
    if (stored && typeof stored.dirs === "object" && stored.dirs && !Array.isArray(stored.dirs)) {
      for (const [dir, own] of Object.entries(stored.dirs)) if (goodDir(dir) && iconKind(own?.icon)) dirs[dir] = { icon: own.icon };
    }
    return dirs;
  }
  /** The documents `asked`'s (every document of the folder now by default): { "<doc id>": { icon?, look?, csv? } } (those with something kept). */
  async function read(asked = null) {
    const all = {};
    for (const docId of asked ?? ids()) {
      const own = await ownOf(docId);
      if (Object.keys(own).length) all[docId] = own;
    }
    return all;
  }
  /** Every folder's icon: { "<dir>": icon }. */
  const dirIcons = async () => Object.fromEntries(Object.entries(await readDirs()).map(([dir, own]) => [dir, own.icon]));
  /** The icon of folder `dir` among `icons` (dirIcons'), as the file system compares names; null for none. */
  const dirIconIn = (icons, dir) => {
    if (Object.hasOwn(icons, dir)) return icons[dir];
    const key = keyOf(dir);
    for (const [each, icon] of Object.entries(icons)) if (keyOf(each) === key) return icon;
    return null;
  };
  // One change at a time.
  const inQueue = (job) => {
    const run = queue.then(job);
    queue = run.catch(() => {});
    return run;
  };
  // The folders' icons changed by `edit(dirs)` (in place; its answer resolved), the folder's meta.json written whole.
  function changeDirs(edit) {
    return inQueue(async () => {
      const dirs = await readDirs();
      const answer = edit(dirs);
      const sorted = Object.fromEntries(Object.entries(dirs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
      await fs.mkdir(state, { recursive: true });
      await write(file, `${JSON.stringify({ version: 1, ...(Object.keys(sorted).length ? { dirs: sorted } : {}) }, null, 2)}\n`);
      return answer;
    });
  }

  /**
   * Document `docId`'s meta changed by `patch` ({ icon }: a value, or null for none; { look }: its own choices, {} for
   * none; { csv }: a CSV's dialect, or null; { textSize, textRevision }: a text or source page's step of 字体大小, ../shared/text-size.mjs, or null; { sheet }:
   * a workbook's frozen panes, { freeze }, or null; { jsonLevel, jsonRevision }: a JSON's tree's 展开层级, ../shared/json-level.mjs, or null),
   * written; resolves to its meta as written ({ icon?, look?, csv?, textSize?, sheet?, jsonLevel? }).
   */
  function change(docId, patch) {
    return inQueue(async () => {
      const where = docFile(docId);
      if (!where) throw new Error(`no document ${docId}`);
      kept.delete(docId);
      const own = { ...(await ownOf(docId)) };
      if ("icon" in patch) {
        if (patch.icon && iconKind(patch.icon)) own.icon = patch.icon;
        else delete own.icon;
      }
      if ("look" in patch) {
        const look = ownLookOf(patch.look);
        if (Object.keys(look).length) own.look = look;
        else delete own.look;
      }
      // A text page's 字体大小 (the user's of 2026-12-16: + and − a step at a time), its step; 0 kept too (the default chosen).
      if ("textSize" in patch) {
        const step = patch.textSize === null ? null : textStepOf(patch.textSize);
        if (step === null) delete own.textSize;
        else own.textSize = step;
        if (step !== null && patch.textRevision) own.textRevision = patch.textRevision;
        else delete own.textRevision;
        if (patch.legacyText && own.look?.size !== undefined) {
          const { size, ...rest } = ownLookOf(own.look);
          if (Object.keys(rest).length) own.look = rest;
          else delete own.look;
        }
      }
      // A JSON's tree's 展开层级 (0.5.2): its level, with the revision of the default it was chosen under (none: no 应用到全部 yet).
      if ("jsonLevel" in patch) {
        const level = patch.jsonLevel === null ? null : jsonLevelOf(patch.jsonLevel);
        if (level === null) delete own.jsonLevel;
        else own.jsonLevel = level;
        if (level !== null && patch.jsonRevision) own.jsonRevision = patch.jsonRevision;
        else delete own.jsonRevision;
      }
      // A CSV's dialect (stage P7, ./folder-data.mjs): detected, or the reader's (detected false); the caller's, made whole.
      if ("csv" in patch) {
        if (patch.csv && typeof patch.csv === "object") own.csv = patch.csv;
        else delete own.csv;
      }
      // A workbook's frozen panes the reader chose (folder-runtime.mjs setSheetFreeze: the caller's, made whole).
      if ("sheet" in patch) {
        if (patch.sheet && typeof patch.sheet === "object") own.sheet = patch.sheet;
        else delete own.sheet;
      }
      await fs.mkdir(path.dirname(where), { recursive: true });
      await write(where, `${JSON.stringify({ version: 1, ...own }, null, 2)}\n`);
      kept.delete(docId);
      return own;
    });
  }

  // The keys of `dirs` at `dir` or under it (as the file system compares them).
  const keysUnder = (dirs, dir) => Object.keys(dirs).filter((each) => under(each, dir));

  /** Folder `dir`'s icon set (`icon`: a value, or null for none), written; resolves to the icon kept (null for none). */
  function changeDir(dir, icon) {
    if (!goodDir(dir)) return Promise.resolve(null);
    return changeDirs((dirs) => {
      for (const each of Object.keys(dirs)) if (keyOf(each) === keyOf(dir)) delete dirs[each];
      if (icon && iconKind(icon)) dirs[dir] = { icon };
      return dirs[dir]?.icon ?? null;
    });
  }
  /**
   * The icons of folder `from` and the folders under it known under `to` (a folder renamed or moved, by Gallery or by
   * another program; 撤销 of a move the other way). Written when one moved; resolves to how many moved.
   */
  function moveDirs(from, to) {
    if (!goodDir(from) || !goodDir(to)) return Promise.resolve(0);
    return readDirs().then((dirs) => {
      if (!keysUnder(dirs, from).length) return 0;
      return changeDirs((all) => {
        const moving = keysUnder(all, from);
        const moved = moving.map((each) => [`${to}${each.slice(from.length)}`, all[each]]);
        for (const each of moving) delete all[each];
        for (const [each, own] of moved) all[each] = own;
        return moving.length;
      });
    });
  }
  /** The icons of folder `dir` and the folders under it, by their paths from `dir` ("" itself), taken out (Gallery's trash keeps them). */
  function takeDirs(dir) {
    if (!goodDir(dir)) return Promise.resolve({});
    return readDirs().then((dirs) => {
      if (!keysUnder(dirs, dir).length) return {};
      return changeDirs((all) => {
        const taken = {};
        for (const each of keysUnder(all, dir)) {
          taken[each.length === dir.length ? "" : each.slice(dir.length + 1)] = all[each].icon;
          delete all[each];
        }
        return taken;
      });
    });
  }
  /** Icons taken by takeDirs put back under folder `dir` (restored from Gallery's trash, maybe under another name). */
  function putDirs(dir, icons) {
    const entries = icons && typeof icons === "object" && !Array.isArray(icons) ? Object.entries(icons).filter(([relative, icon]) => typeof relative === "string" && iconKind(icon) && goodDir(relative ? `${dir}/${relative}` : dir)) : [];
    if (!goodDir(dir) || !entries.length) return Promise.resolve(0);
    return changeDirs((dirs) => {
      for (const [relative, icon] of entries) dirs[relative ? `${dir}/${relative}` : dir] = { icon };
      return entries.length;
    });
  }
  /** What is kept of each document read again from its file (the folder read again: 刷新, a test's write). */
  const forget = () => kept.clear();
  return { file, read, dirIcons, dirIconIn, change, changeDir, moveDirs, takeDirs, putDirs, forget };
}
