import { keyKind, pickKey, rangeKeys } from "./selection.mjs";
import { isPageFormat, pageStem } from "./subpages.mjs";

/**
 * The rows of a local folder's column as one flat list (the file tree's step ④, 0.5.2; docs/workbench.md
 * "Local folder columns"): what the column draws, top to bottom, worked out from what the workbench has read (its levels), what is
 * expanded and what is on its way to the bin, never from the page. The column draws exactly these, one element a row and none inside
 * another (src/workbench/app/features/sidebar/SidebarFolder.tsx ColumnRows), and reads the levels they show (`shownLevels`). Choosing (Shift's range, 全选, ↑ ↓, a folder standing for what it
 * holds, the greyed rows' reason), dragging (which row is under the pointer stays the page's; where that drops, the parent, whether it
 * can, the place among its level, are the model's) and finding a row (src/workbench/app/state/treeModel.ts revealRow) read this.
 * Pure: no DOM, no store; the workbench's state/treeModel.ts feeds it the stores and keeps one model for each column.
 *
 * A row's key is the key a row of the column is chosen by (src/shared/selection.mjs pickKey, the `data-pick` of its element): `doc:<file id>`,
 * `dir:<path>`, `file:<path>`. A document listed with no record of its own (0.5.4: by its name before the server has registered it, or one of a very
 * large folder's JSON, YAML and text files until it is used, docs/folders.md "Files used") has no file id yet: it is a document's row all the same, its key is
 * `file:<path>`, and once it has one the model still finds its row by that key (createTreeModel `keyNow`). The rows that are never chosen have keys of their own, no kind selection.mjs knows: a document's database
 * `db:<file id>:<database key>`, a note `note:<kind>:<dir>`.
 */

/**
 * @typedef {"documents" | "all"} TreeView
 * @typedef {{ name: string, path: string, icon?: string, count?: number, paired?: boolean, partial?: boolean }} LevelFolder
 * @typedef {{ id?: string, name: string, path: string, format: string, kids?: { dir: string, count: number, folders?: number, partial?: boolean } }} LevelDoc
 * @typedef {{ state: string, reasons?: Record<string, number>, gaps?: { path: string, reason: string }[], direct?: string }} LevelCoverage
 * @typedef {{ kind: "dir" | "doc" | "file", item: any }} LevelSlot  a row of a level read by pages, in its place (`mergeLevelPage`)
 * @typedef {{ version: string, total: number, rows: (LevelSlot | undefined)[], loaded: number, seq: number }} LevelPages
 *   a level read a page at a time (folder/level, 0.5.2): its version, how many rows it has, each place's row (none for a place not read
 *   yet), how many are read, and the number of the request that set its version
 * @typedef {{ folders: LevelFolder[], documents: LevelDoc[], files?: EntriesFile[], pending?: boolean, unsettled?: boolean, subpages?: false, coverage?: LevelCoverage, extras?: "yes" | "no" | "unknown", pages?: LevelPages, wholeSeq?: number }} DocumentsLevel
 *   `files`: the files of the folder's own formats (0.5.2, 添加新格式; docs/folders.md "A folder's own formats"), after its documents, drawn as
 *   全部文件's file rows (SidebarAllFiles.tsx EntryFileRow)
 * @typedef {{ name: string, path: string, dim?: string, listed?: boolean }} EntriesFolder
 * @typedef {{ name: string, path: string, link?: boolean, format?: string, doc?: LevelDoc }} EntriesFile
 * @typedef {{ dim?: string, cut: number, more?: boolean, folders: EntriesFolder[], files: EntriesFile[], pages?: LevelPages, wholeSeq?: number }} EntriesLevel
 * @typedef {"loading" | { error: string }} LevelPending
 */

/**
 * One row of a column.
 * @typedef {object} TreeRow
 * @property {string} key  its key (above)
 * @property {"dir" | "doc" | "file" | "db" | "note" | "hole"} kind  `hole`: rows of a level read by pages that are not read yet, one
 *   row for each run of them (`start` the first's place in the level, `span` how many), drawn as rows waiting for their page
 *   (src/workbench/app/features/sidebar/columnWindow.ts): never chosen, never dragged on
 * @property {number} depth  how far in it is drawn (`--depth`)
 * @property {string} parent  the folder of the level it is in ("" the root): for a page's subpages, the page's folder of them
 * @property {string | null} up  the key of the row it is drawn under (null at the column's first level)
 * @property {string} path  a folder's, a document's, a file's path in the column; a database's: its document's; a note's: its level's folder
 * @property {string} name  the name on the disk (a note's and a database's: "")
 * @property {boolean} pick  it can be chosen (it carries `data-pick`)
 * @property {"folder" | "entry" | null} scope  how a drag sees it (`data-scope`): `folder`, a row of the column's that can be dragged
 *   and dropped on; `entry`, a row of 全部文件 that is no folder of 文档 nor a document; null, neither (a database, a note)
 * @property {boolean} expandable  it has a chevron (a folder; a page with subpages)
 * @property {boolean} expanded  its chevron is open and what it holds drawn under it
 * @property {string} [id]  a document's file id (a database's: its document's); none for one listed with no record (0.5.4)
 * @property {string} [format]  a document's format (`data-format`)
 * @property {string} [kids]  a page's (文档 only) folder of subpages, which it stands for (`data-kids`), there or not yet made
 * @property {number} [kidsCount]  how many the page's folder of subpages holds (`data-kids-count`)
 * @property {boolean} [page]  a page that can have subpages (`data-page`): dropped in its middle, a row becomes its subpage
 * @property {boolean} [listed]  a folder of 全部文件 that 文档 lists too (its menu, its drag)
 * @property {string} [dim]  greyed (全部文件: a version store's, a dependency's or a build's folder, or in one): why, as the batch's
 *   blockedOf reads it: the folder's own reason (`vcs`, `dependency` …), else the nearest greyed folder's above it, else `dim`
 * @property {boolean} [link]  a file that is a link
 * @property {string} [db]  a database row's key on its page
 * @property {string} [note]  a note's kind: `loading` (a level being read: said once it has kept the reader waiting, `late`), `error`,
 *   `empty` (the column holds nothing to list), `gaps-root`, `gaps-budget`, `gaps-denied`, `gaps-other` (what a read did not reach),
 *   `direct-failed` (③: a level opened below the first that did not read: its coverage's `direct`),
 *   `cut` (全部文件: a level listed in part)
 * @property {LevelFolder | LevelDoc | EntriesFolder | EntriesFile} [item]  what the level said of the row, which the column draws it from
 *   (a folder's, a document's, 全部文件's file's own object; a document of 全部文件: its `doc`)
 * @property {string} [error]  a note `error`: why its level could not be read
 * @property {number} [cut]  a note `cut`: how many of the level's names were not listed (`more`: at least that many)
 * @property {boolean} [more]
 * @property {LevelCoverage} [coverage]  a note `gaps-…`: what the read did not reach, its words' facts
 * @property {number} [at]  a row of a level read by pages: its place in the level (what the window asks the pages around)
 * @property {number} [start]  a hole's first place in its level (`parent`)
 * @property {number} [span]  how many rows a hole stands for
 */

/** The key a folder's level has among what is expanded (src/workbench/app/state/folders.ts folderKey): `<column>:<path>` */
export const levelKey = (column, dir) => `${column}:${dir}`;

/** The folder a path is in ("" the column's root) */
export const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
/** The last name of a path */
export const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);

/** 文档 does not list a folder's attachments (assets/, SidebarFolder.tsx attachmentsDir) */
const attachments = (folder) => folder.name.toLowerCase() === "assets";
const isRead = (level) => level !== undefined && level !== "loading" && !(typeof level === "object" && level !== null && "error" in level);

/**
 * Whether 文档 lists anything on `level`, one that was read: the one place that says so, for the column's `empty` words and for what a
 * column lists by itself (viewByDefault). A kind of file the level comes to list counts from then on. `hidden`: buildRows'.
 * @param {DocumentsLevel} level
 * @param {(path: string) => boolean} [hidden]
 */
export const listsAny = (level, hidden = () => false) => (level.pages ? level.pages.total > 0
  : level.folders.some((folder) => !attachments(folder) && !folder.paired && !hidden(folder.path)) || level.documents.some((doc) => !hidden(doc.path)) || (level.files ?? []).some((file) => !hidden(file.path)));

/**
 * What a column lists while its reader has not said (state/treeModel.ts; the user's, 2026-12-27: a folder with nothing Gallery lists opens
 * as 全部文件), by its first level of 文档: `documents` where that lists something, `all` where it lists nothing and 全部文件 has something
 * (`extras`), null while it is not known yet, and for a folder with nothing in it at all (either view says so).
 * @param {DocumentsLevel | LevelPending | undefined} root
 * @returns {TreeView | null}
 */
export function viewByDefault(root) {
  if (!isRead(root)) return null;
  const level = /** @type {DocumentsLevel} */ (root);
  if (level.pending || level.unsettled || level.coverage?.direct === "pending") return null;
  if (listsAny(level)) return "documents";
  return level.extras === "yes" ? "all" : null;
}

/** The kind of a folder not read, by why (folder-scan.mjs gaps): "budget", "denied", or "other" (gone while it was read, its disk away, any other error) */
export const gapKind = (reason) => (reason === "budget" || reason === "denied" ? reason : "other");

/**
 * The lines a column's first level says of what a read did not reach (SidebarFolder.tsx FolderGap): the root's alone, or one for each
 * kind. A folder not read because folders have no end there ("budget") is none of them: its row opens like any other.
 */
export function gapNotes(coverage) {
  const gaps = coverage.gaps ?? [];
  if (gaps.some((gap) => gap.path === "")) return ["gaps-root"];
  const counts = { denied: 0, other: 0 };
  for (const [reason, count] of Object.entries(coverage.reasons ?? {})) if (reason !== "budget") counts[gapKind(reason)] += count ?? 0;
  return ["denied", "other"].filter((kind) => counts[kind] > 0).map((kind) => `gaps-${kind}`);
}

/**
 * The rows of one column, top to bottom, as the column draws them (SidebarFolder.tsx FolderLevelRows, FolderDirRow, FolderDocRow;
 * SidebarAllFiles.tsx EntryLevelRows; SidebarDatabases.tsx DatabaseRows).
 * - `view`: `documents` (文档: `levels` are folder/tree's, state/folders.ts `levels`) or `all` (全部文件: folder/entries's, `entries`);
 * - `levels`: the levels read, by their folder ("" the root): a level, `"loading"` or `{ error }`;
 * - `expanded`: what is expanded (state/tree.ts, keys `levelKey(column, dir)`; a page's subpages by their folder's key);
 * - `databases`: the open document's databases, when it is a document of this column (`doc` its file id, `keys` in their order);
 * - `hidden(path)`: rows not drawn (on their way to the bin: state/folders.ts trashingAt), what they hold with them;
 * - `late(dir)`: a level being read (`waitsAt`) that has kept the reader waiting long enough to be said (state/treeModel.ts, 0.5.4).
 * A level being read with no row to show is a `loading` note once it is `late`, and nothing before.
 * @param {{ view: TreeView, column: string, levels?: Record<string, DocumentsLevel | EntriesLevel | LevelPending>, expanded?: Record<string, unknown>,
 *   databases?: { doc: string, keys: string[] } | null, hidden?: (path: string) => boolean, late?: (dir: string) => boolean }} input
 * @returns {TreeRow[]}
 */
export function buildRows({ view, column, levels = {}, expanded = {}, databases = null, hidden = () => false, late = () => false }) {
  /** @type {TreeRow[]} */
  const rows = [];
  const open = (dir) => Boolean(expanded[levelKey(column, dir)]);
  const note = (dir, depth, up, kind, said = {}) => rows.push({ key: `note:${kind}:${dir}`, kind: "note", depth, parent: dir, up, path: dir, name: "", pick: false, scope: null, expandable: false, expanded: false, note: kind, ...said });
  const waits = (dir, depth, up) => { if (late(dir)) note(dir, depth, up, "loading"); };
  const unread = (dir, depth, up, level) => (level === undefined || level === "loading" ? waits(dir, depth, up) : note(dir, depth, up, "error", { error: level.error }));
  const dbRows = (doc, depth, up) => {
    if (!databases || doc.id === undefined || databases.doc !== doc.id) return;
    for (const key of databases.keys) rows.push({ key: `db:${doc.id}:${key}`, kind: "db", depth, parent: parentOf(doc.path), up, path: doc.path, name: "", pick: false, scope: null, expandable: false, expanded: false, id: doc.id, db: key });
  };
  /** The rows of a level read by pages not read yet, places [start, end): one row (`dim`: greyed as what the level holds is, 全部文件's) */
  const hole = (dir, depth, up, start, end, dim) => rows.push({ key: `hole:${dir}:${start}`, kind: "hole", depth, parent: dir, up, path: dir, name: "", pick: false, scope: null, expandable: false, expanded: false, start, span: end - start, ...(dim ? { dim } : {}) });
  /**
   * Each row of `level` in its order, its slot to `each` ({ kind, item }, and its place in a level read by pages), a run of rows not
   * read yet to `gap(start, end)`: a level read whole its lists (`folders`, then `documents` or `files`), one read by pages its places.
   */
  const walk = (level, listKind, each, gap) => {
    const pages = level.pages;
    if (!pages) {
      for (const folder of level.folders) each({ kind: "dir", item: folder });
      for (const item of level[listKind]) each({ kind: listKind === "files" ? "file" : "doc", item });
      if (listKind === "documents") for (const item of level.files ?? []) each({ kind: "file", item });
      return;
    }
    let from = -1;
    for (let at = 0; at < pages.total; at++) {
      const slot = pages.rows[at];
      if (slot === undefined) { if (from < 0) from = at; continue; }
      if (from >= 0) { gap(from, at); from = -1; }
      each(slot, at);
    }
    if (from >= 0) gap(from, pages.total);
  };

  /** 文档: a level of folder/tree (folder/level's) */
  const documentsLevel = (dir, depth, up) => {
    const level = levels[dir];
    if (!isRead(level)) { unread(dir, depth, up, level); return; }
    const gaps = depth === 0 && level.coverage?.state === "partial" ? level.coverage : null;
    const any = listsAny(level, hidden);
    if (!any && (level.coverage?.direct === "pending" || (depth === 0 && level.pending))) { waits(dir, depth, up); return; }
    if (depth === 0 && !any && !gaps) { note(dir, depth, up, "empty"); return; }
    walk(level, "documents", ({ kind, item }, at) => {
      const place = at === undefined ? {} : { at };
      if (kind === "dir") {
        const folder = item;
        if (attachments(folder) || folder.paired || hidden(folder.path)) return;
        const key = pickKey("dir", folder.path);
        const shown = open(folder.path);
        rows.push({ key, kind: "dir", depth, parent: dir, up, path: folder.path, name: folder.name, pick: true, scope: "folder", expandable: true, expanded: shown, item: folder, ...place });
        if (shown) documentsLevel(folder.path, depth + 1, key);
        return;
      }
      if (kind === "file") {
        // 0.5.2: a file of the folder's own formats, as 全部文件 draws one (no drag of its own, chosen with others)
        const file = item;
        if (!hidden(file.path)) rows.push({ key: pickKey("file", file.path), kind: "file", depth, parent: dir, up, path: file.path, name: file.name, pick: true, scope: "entry", expandable: false, expanded: false, ...(file.link ? { link: true } : {}), item: file, ...place });
        return;
      }
      const doc = item;
      if (hidden(doc.path)) return;
      const key = docKey(doc);
      const page = level.subpages !== false && isPageFormat(doc.format);
      const kids = page ? doc.kids : undefined;
      const hasKids = Boolean(kids && (kids.count > 0 || (kids.folders ?? 0) > 0));
      const shown = hasKids && open(kids.dir);
      rows.push({
        key, kind: "doc", depth, parent: dir, up, path: doc.path, name: doc.name, pick: true, scope: "folder", expandable: hasKids, expanded: shown,
        ...(doc.id === undefined ? {} : { id: doc.id }), format: doc.format, ...(page ? { page: true } : {}), ...(kids ? { kids: kids.dir, kidsCount: kids.count } : {}), item: doc, ...place,
      });
      dbRows(doc, depth + 1, key);
      if (shown) documentsLevel(kids.dir, depth + 1, key);
    }, (start, end) => hole(dir, depth, up, start, end));
    if (gaps) for (const kind of gapNotes(gaps)) note(dir, depth, up, kind, { coverage: gaps });
    if (depth > 0 && level.coverage?.direct === "failed") note(dir, depth, up, "direct-failed", { coverage: level.coverage });
  };

  /** 全部文件: a level of folder/entries (folder/level's); `dimmed` what is drawn in it is greyed, `why` the nearest greyed folder's own reason above it */
  const allLevel = (dir, depth, up, dimmed, why) => {
    const level = levels[dir];
    if (!isRead(level)) { unread(dir, depth, up, level); return; }
    const faded = dimmed || Boolean(level.dim);
    const any = level.pages ? level.pages.total > 0 : level.folders.some((folder) => !hidden(folder.path)) || level.files.some((file) => !hidden(file.path));
    if (depth === 0 && !any) { note(dir, depth, up, "empty"); return; }
    walk(level, "files", ({ kind, item }, at) => {
      if (hidden(item.path)) return;
      const place = at === undefined ? {} : { at };
      if (kind === "dir") {
        const folder = item;
        const key = pickKey("dir", folder.path);
        const grey = faded || Boolean(folder.dim);
        const shown = open(folder.path);
        rows.push({
          key, kind: "dir", depth, parent: dir, up, path: folder.path, name: folder.name, pick: true, scope: folder.listed ? "folder" : "entry", expandable: true, expanded: shown,
          ...(folder.listed ? { listed: true } : {}), ...(grey ? { dim: folder.dim ?? why ?? "dim" } : {}), item: folder, ...place,
        });
        if (shown) allLevel(folder.path, depth + 1, key, grey, folder.dim ?? why);
        return;
      }
      const file = item;
      const dim = faded ? { dim: why ?? "dim" } : {};
      if (file.doc) {
        const doc = file.doc;
        const key = docKey(doc);
        rows.push({ key, kind: "doc", depth, parent: dir, up, path: doc.path, name: doc.name, pick: true, scope: "folder", expandable: false, expanded: false, ...(doc.id === undefined ? {} : { id: doc.id }), format: doc.format, ...dim, item: doc, ...place });
        dbRows(doc, depth + 1, key);
      } else {
        rows.push({ key: pickKey("file", file.path), kind: "file", depth, parent: dir, up, path: file.path, name: file.name, pick: true, scope: "entry", expandable: false, expanded: false, ...(file.link ? { link: true } : {}), ...dim, item: file, ...place });
      }
    }, (start, end) => hole(dir, depth, up, start, end, faded ? why ?? "dim" : undefined));
    if (level.cut > 0) note(dir, depth, up, "cut", { cut: level.cut, ...(level.more ? { more: true } : {}) });
  };

  if (view === "all") allLevel("", 0, null, false, undefined);
  else documentsLevel("", 0, null);
  return rows;
}

/**
 * The levels a column shows, which it reads when they are not read yet (state/treeModel.ts useColumnLevels: what to read is the model's,
 * not the rows' that happen to be drawn): its root, and the level under each row expanded (a folder's own; a page's folder of subpages).
 * `dim`: a level of 全部文件 under a greyed folder (a version store's, a dependency's or a build's, or in one), which nothing watches:
 * it is read again each time it comes into view (SidebarAllFiles.tsx).
 * @param {TreeRow[]} rows
 * @returns {{ dir: string, dim: boolean }[]}
 */
export function shownLevels(rows) {
  const levels = [{ dir: "", dim: false }];
  for (const row of rows) {
    if (!row.expanded) continue;
    if (row.kind === "dir") levels.push({ dir: row.path, dim: Boolean(row.dim) });
    else if (row.kind === "doc" && row.kids !== undefined) levels.push({ dir: row.kids, dim: false });
  }
  return levels;
}

/**
 * Whether a level has nothing to show yet because it is still being read: not answered, or answered before it was read (`coverage.direct`
 * "pending"; the column's `first` one while the folder is read, too) with no row. What the column says of it after a while (`late`).
 * @param {DocumentsLevel | EntriesLevel | LevelPending | undefined} level
 * @param {boolean} first
 */
export function waitsAt(level, first) {
  if (level === undefined || level === "loading") return true;
  if (!isRead(level)) return false;
  const read = /** @type {any} */ (level);
  const rows = read.pages ? read.pages.total : read.folders.length + (read.documents ?? []).length + (read.files ?? []).length;
  return rows === 0 && (read.coverage?.direct === "pending" || (first && Boolean(read.pending)));
}

/** The key of document `doc`'s row: by its file id, or by its path while it has none (0.5.4) @param {{ id?: string, path: string }} doc */
export const docKey = (doc) => (doc.id === undefined ? pickKey("file", doc.path) : pickKey("doc", doc.id));
/** What a document is called by where a level's documents are told apart (`levelOrder`, a drop's `ref` and `under`): its file id, or its row's key while it has none */
export const docRef = (doc) => doc.id ?? docKey(doc);
/** The key of the row such a word names @param {string} ref */
export const refKey = (ref) => (ref.startsWith("file:") ? ref : pickKey("doc", ref));

/**
 * What a chosen row says of itself (state/selection.ts PickFact): its kind (a document with no file id yet a document's too), its path, its name; why it is greyed; a link; a document's
 * format; a page's folder of subpages (what goes with it). null for a row that is never chosen.
 * @param {TreeRow | undefined | null} row
 */
export function pickFact(row) {
  if (!row || !row.pick) return null;
  const kind = keyKind(row.key);
  if (!kind) return null;
  return {
    kind: row.kind === "doc" ? "doc" : kind, path: row.path, name: nameOf(row.path),
    ...(row.dim ? { dim: row.dim } : {}), ...(row.link ? { link: true } : {}), ...(row.kind === "doc" && row.format ? { format: row.format } : {}), ...(row.kids !== undefined ? { kids: row.kids } : {}),
  };
}

// ---- dragging (src/workbench/app/features/sidebar/useTreeDnd.ts; docs/folders.md "Dragging") ----

/** Where a drop lands that is on no row: the column's title (into its root), below its last row */
export const HEAD = "head";
export const END = "end";

/**
 * @typedef {{ paths: ReadonlySet<string>, dirs: string[], kids: string[], parents: ReadonlySet<string>, docs?: string[] }} DragMany
 * @typedef {{ key?: string, path: string, dir: boolean, kids?: string, many?: DragMany }} DragFrom
 * What is dragged: the row pressed (its key, its path, whether it is a folder, a page's folder of subpages that goes with it), and
 * with a choice dragged together the choice's paths, chosen folders, pages' folders of subpages and the folders they are all in.
 * @typedef {{ dir: string, pos: "before" | "after" | "start" | "end" | "inside", ref?: string, spot: string, level: number, linePos?: "before" | "after", under?: string }} DropAt
 * Where a drop lands: into folder `dir` ("" the root), before or after `ref` (a document's file id, docRef's; a folder's name) or first, last,
 * or anywhere (`inside`); `under`: as a subpage of that page (its file id, docRef's); `spot` the row the line or the fill is drawn on (a key,
 * HEAD or END), `level` how far in the line starts, `linePos` which edge of the spot it is drawn at.
 */

/** A path the choice dragged holds: a chosen row, or in a chosen folder, or in a chosen page's folder of subpages (none is a place to drop) */
export const heldIn = (many, path) => many.paths.has(path) || many.dirs.some((dir) => path.startsWith(`${dir}/`)) || many.kids.some((dir) => path === dir || path.startsWith(`${dir}/`));
/** All of the choice dragged is in folder `dir` already */
export const allIn = (many, dir) => many.parents.size === 1 && many.parents.has(dir);
/** A page's folder of subpages when it has none yet: its name without the extension, beside it; null for a row that is no page */
export const kidsDirOf = (path, format) => {
  const stem = pageStem(nameOf(path), format ?? "");
  if (!stem) return null;
  const dir = parentOf(path);
  return dir ? `${dir}/${stem}` : stem;
};

/**
 * The model of a column's rows (`buildRows`): each row by its place and its key, the range of a Shift+click, the next row for ↑ ↓,
 * a row's rows above it, and where a drop lands.
 * `unsettled`: a level of it waits for its empty folders to go (docs/folders.md "A level from its names").
 * @param {TreeRow[]} rows
 * @param {{ unsettled?: boolean }} [facts]
 */
export function createTreeModel(rows, { unsettled = false } = {}) {
  /** @type {Map<string, number>} */
  const at = new Map();
  rows.forEach((row, index) => { if (!at.has(row.key)) at.set(row.key, index); });
  /** The keys that can be chosen, top to bottom (`.row[data-pick]` in the column's order) */
  const picks = rows.filter((row) => row.pick).map((row) => row.key);
  /** @type {Map<string, number>} */
  const pickAt = new Map(picks.map((key, index) => [key, index]));
  /** @type {Map<string, TreeRow>} */
  const folderRows = new Map();
  /** @type {Map<string, TreeRow>} */
  const pageRows = new Map();
  /** @type {Map<string, TreeRow>} */
  const pathRows = new Map();
  for (const row of rows) {
    if (row.kind === "dir" && !folderRows.has(row.path)) folderRows.set(row.path, row);
    if (row.kind === "doc" && row.kids !== undefined && !pageRows.has(row.kids)) pageRows.set(row.kids, row);
    if (row.pick && !pathRows.has(row.path)) pathRows.set(row.path, row);
  }
  /**
   * The key a row has now: a document listed by its name (`file:<path>`) that has been registered since is found by the key it had (the
   * focus, a choice, the row the scroll holds on to), at its path.
   * @param {string} key
   */
  const keyNow = (key) => (at.has(key) || !key.startsWith("file:") ? key : pathRows.get(key.slice(5))?.key ?? key);
  /** @param {string} key */
  const rowOf = (key) => { const index = at.get(keyNow(key)); return index === undefined ? undefined : rows[index]; };
  /**
   * The row a drop into folder `dir` is drawn on: its own row; a page's folder of subpages has none, it is the page's row (`data-kids`)
   * @param {string} dir
   */
  const spotOf = (dir) => folderRows.get(dir) ?? pageRows.get(dir) ?? null;

  /**
   * Where something dragged in this column lands when the pointer is on the row `key` (or HEAD, END), `ratio` down it (0 its top, 1 its
   * bottom): useTreeDnd.ts's rules, as they were read from the page.
   * - a page's row (Gallery document, Markdown): its middle half makes the dragged its subpage (a choice: into its folder of subpages
   *   if there is one), its top and bottom quarters before or after it (the bottom of an open page: first of its subpages); a folder
   *   dragged on it lands in the page's folder (its level);
   * - a folder's row: a folder dragged lands before it in its top quarter, after it in its bottom (the bottom of an open one: first in
   *   it), and in its middle into it; a document dragged lands into it;
   * - a document's row: a document before or after it (its halves), a folder into the folder it is in;
   * - the title: into the root; below the last row: a document last in the root, a folder into the root;
   * - never on what is dragged nor in it, nor into the folder it is all in already; never on a row no drag takes (`scope` not `folder`).
   * @param {string} key
   * @param {number} ratio
   * @param {DragFrom} drag
   * @returns {DropAt | null}
   */
  function resolveDrop(key, ratio, drag) {
    const many = drag.many;
    const from = parentOf(drag.path);
    const mine = (path) => (drag.dir && (path === drag.path || path.startsWith(`${drag.path}/`))) || Boolean(drag.kids && (path === drag.kids || path.startsWith(`${drag.kids}/`)));
    const held = (path) => (many ? heldIn(many, path) : mine(path));
    const there = (dir) => (many ? allIn(many, dir) : dir === from);
    /** @param {TreeRow} row @returns {DropAt | null} */
    const intoPage = (row) => {
      const dir = row.kids ?? kidsDirOf(row.path, row.format);
      if (dir === null || (many && row.kids === undefined) || there(dir) || held(dir) || held(row.path)) return null;
      return { dir, pos: "inside", spot: row.key, level: row.depth, ...(many ? {} : { under: docRef(row) }) };
    };
    /** @param {string} dir @returns {DropAt | null} */
    const into = (dir) => {
      if (there(dir) || held(dir)) return null;
      if (!dir) return { dir, pos: "inside", spot: HEAD, level: 0 };
      const spot = spotOf(dir);
      if (!spot) return null;
      return spot.kind === "doc" ? intoPage(spot) : { dir, pos: "inside", spot: spot.key, level: 0 };
    };
    if (key === HEAD) return into("");
    if (key === END) return drag.dir ? into("") : { dir: "", pos: "end", spot: END, level: 0, linePos: "after" };
    const row = rowOf(key);
    if (!row || row.scope !== "folder") return null;
    const path = row.path;
    if ((drag.key !== undefined && row.key === drag.key) || held(path)) return null;
    const depth = row.depth;
    const dir = parentOf(path);
    if (row.page) {
      if (ratio >= 0.25 && ratio <= 0.75) { const inside = intoPage(row); if (inside || !many) return inside; }
      if (drag.dir) return into(dir);
      if (ratio > 0.75 && row.expanded && row.kids !== undefined && !held(row.kids)) return { dir: row.kids, pos: "start", spot: row.key, level: depth + 1, linePos: "after" };
      return { dir, pos: ratio < 0.5 ? "before" : "after", ref: docRef(row), spot: row.key, level: depth };
    }
    if (row.kind === "dir") {
      if (drag.dir && ratio < 0.25) return { dir, pos: "before", ref: row.name, spot: row.key, level: depth };
      if (drag.dir && ratio > 0.75) {
        return row.expanded
          ? { dir: path, pos: "start", spot: row.key, level: depth + 1, linePos: "after" }
          : { dir, pos: "after", ref: row.name, spot: row.key, level: depth };
      }
      return into(path);
    }
    if (!drag.dir) return { dir, pos: ratio < 0.5 ? "before" : "after", ref: docRef(row), spot: row.key, level: depth };
    return into(dir);
  }

  /**
   * Where something dragged from another column lands in this one (3p): always into a folder, anywhere in it: a folder's row that
   * folder, a document's the folder it is in (a page with subpages: its folder of them), the title, a note or the blank the root.
   * `key` the row under the pointer (null for none).
   * @param {string | null} key
   * @returns {DropAt | null}
   */
  function resolveAcross(key) {
    const row = key === null ? undefined : rowOf(key);
    const dir = row && row.scope === "folder" ? (row.kind === "dir" ? row.path : row.kids ?? parentOf(row.path)) : "";
    if (!dir) return { dir, pos: "inside", spot: HEAD, level: 0 };
    const spot = spotOf(dir);
    return spot ? { dir, pos: "inside", spot: spot.key, level: 0 } : null;
  }

  return {
    rows,
    size: rows.length,
    unsettled,
    /** @param {number} index */
    rowAt: (index) => rows[index],
    /** @param {string} key */
    indexOf: (key) => at.get(keyNow(key)) ?? -1,
    row: rowOf,
    keyNow,
    /** The first row that can be chosen at `path` @param {string} path */
    rowAtPath: (path) => pathRows.get(path),
    /** The keys that can be chosen, top to bottom */
    picks: () => picks,
    /** Where a key that can be chosen stands among them (-1: not shown) @param {string} key */
    pickIndex: (key) => pickAt.get(keyNow(key)) ?? -1,
    /**
     * The keys from `from` to `to` among those that can be chosen, both in, top to bottom (selection.mjs rangeKeys: a `from` not shown
     * is no anchor, `to` alone; a `to` not shown, nothing). What a folded folder holds is never in it: it is no row.
     * @param {string | null} from
     * @param {string} to
     */
    range: (from, to) => rangeKeys(picks, from === null ? null : keyNow(from), keyNow(to)),
    /**
     * The keys of the rows `key` is drawn under, the nearest first
     * @param {string} key
     */
    ancestors: (key) => {
      const out = [];
      for (let up = rowOf(key)?.up ?? null; up !== null; up = rowOf(up)?.up ?? null) out.push(up);
      return out;
    },
    /**
     * The key that can be chosen `by` rows on from `key` (1 down, -1 up), null at either end or for a key not shown
     * @param {string} key
     * @param {number} by
     */
    next: (key, by) => {
      const index = pickAt.get(keyNow(key));
      if (index === undefined) return null;
      return picks[index + by] ?? null;
    },
    /**
     * The rows of a level not read yet (holes) between rows `from` and `to`, both in (a `from` not shown: none), top to bottom: what a
     * Shift+click's range holds besides the keys of `range` (state/selection.ts asks their keys of the server).
     * @param {string | null} from
     * @param {string} to
     */
    holesBetween: (from, to) => {
      const a = from === null ? -1 : at.get(keyNow(from)) ?? -1;
      const b = at.get(keyNow(to)) ?? -1;
      if (a < 0 || b < 0) return [];
      const out = [];
      for (let index = Math.min(a, b); index <= Math.max(a, b); index++) if (rows[index].kind === "hole") out.push(rows[index]);
      return out;
    },
    /** Every hole of the column, top to bottom (全选) */
    holes: () => rows.filter((row) => row.kind === "hole"),
    /**
     * The row ↑ ↓ goes to from `key` (`by` 1 down, -1 up): a key that can be chosen, or a hole when rows not read yet come first
     * (state/selection.ts reads its page, then asks again); null at either end or for a key not shown
     * @param {string} key
     * @param {number} by
     * @returns {{ key: string } | { hole: TreeRow } | null}
     */
    step: (key, by) => {
      const index = at.get(keyNow(key));
      if (index === undefined) return null;
      for (let next = index + by; next >= 0 && next < rows.length; next += by) {
        const row = rows[next];
        if (row.pick) return { key: row.key };
        if (row.kind === "hole") return { hole: row };
      }
      return null;
    },
    spotOf,
    resolveDrop,
    resolveAcross,
  };
}

/** @typedef {ReturnType<typeof createTreeModel>} TreeModel */

/**
 * A folder/tree level's order as the server keeps it (folder/order: the documents' file ids, one with none yet by its row's key: docRef; the folders' names, every one of the level:
 * those 文档 does not draw too, a page's paired folder, assets/), to put a dragged row in. null for a level not read.
 * @param {DocumentsLevel | LevelPending | undefined} level
 * @returns {{ docs: string[], folders: string[] } | null}
 */
export function levelOrder(level) {
  if (!isRead(level) || !("documents" in /** @type {object} */ (level))) return null;
  const read = /** @type {DocumentsLevel} */ (level);
  if (read.pages) return null; // read by pages (more than WINDOW_FROM rows): its order is the server's, a drag moves by its anchor
  return { docs: read.documents.map(docRef), folders: read.folders.map((folder) => folder.name) };
}

// ---- a level read by pages, and the window that draws a long column (0.5.2, the file tree's ⑤; docs/workbench.md "Local folder columns") ----

/** A column of more rows than this is drawn by its window (the rows in view and BUFFER on each side); one of this many or fewer whole, as before */
export const WINDOW_FROM = 300;
/** How many rows a page of a level is (folder/level's LEVEL_PAGE): the pages a column asks for start at multiples of it */
export const LEVEL_PAGE = 200;
/** Rows drawn above and below the ones in view */
export const BUFFER = 8;

/** A level's facts besides its rows, from an answer of folder/level: 文档's pending, unsettled, subpages, coverage, extras; 全部文件's dim, cut, more */
function levelHead(view, answer) {
  if (view === "documents") {
    return { ...(answer.pending ? { pending: true } : {}), ...(answer.unsettled ? { unsettled: true } : {}), ...(answer.subpages === false ? { subpages: false } : {}), ...(answer.coverage ? { coverage: answer.coverage } : {}), ...(answer.extras ? { extras: answer.extras } : {}) };
  }
  return { ...(answer.dim ? { dim: answer.dim } : {}), cut: answer.cut ?? 0, ...(answer.more ? { more: true } : {}) };
}
/** A row of folder/level as a level's slot: its kind and what the column draws it from (the row without its key and kind) */
function slotOf(view, row) {
  const { key: _key, kind, ...item } = row;
  return { kind: kind === "dir" ? "dir" : view === "documents" && kind !== "file" ? "doc" : "file", item };
}
/**
 * A level's lists from its slots in their order: 文档's folders and documents, a page's subpages' folder among the folders again as
 * folder/tree listed it (`paired`: what a column's menu and 全部展开 read), 全部文件's folders and files
 */
function levelLists(view, slots) {
  const folders = [];
  const items = [];
  const files = []; // 文档's files of the folder's own formats (0.5.2)
  for (const slot of slots) {
    if (slot === undefined) continue;
    (slot.kind === "dir" ? folders : view === "documents" && slot.kind === "file" ? files : items).push(slot.item);
  }
  if (view !== "documents") return { folders, files: items };
  for (const doc of items) if (doc.kids) folders.push({ name: nameOf(doc.kids.dir), path: doc.kids.dir, count: doc.kids.count, paired: true, ...(doc.kids.partial ? { partial: true } : {}) });
  return { folders, documents: items, ...(files.length ? { files } : {}) };
}
/** The documents among slots (what the workspace learns: 文档's documents, 全部文件's files the registry knows; none by its name alone) */
const slotDocs = (view, slots) => slots.flatMap((slot) => (slot === undefined || slot.kind === "dir" ? [] : view === "documents" ? (slot.kind === "doc" && slot.item.id !== undefined ? [slot.item] : []) : slot.item.doc ? [slot.item.doc] : []));

/**
 * An answer of folder/level (`answer`: its version, total, start, rows and the level's facts) put into what the column has read of
 * that level (`level`; undefined, "loading" or an error for none); `seq` the number of the request it answers, counted up as they are
 * sent. Answers { level, docs, whole, reset }, or null for an answer to drop (another version than the level's, from a request sent
 * before the one that set it):
 * - one answer from the start holding every row: the level whole (its lists, no `pages`); keep its request number
 *   (`wholeSeq`) so a late page cannot bring back a larger level after it shrank;
 * - else the level by pages: the answer's rows in their places; an answer of another version than the level's (a newer request's) starts
 *   the level again with its rows alone (`reset`: pages of two versions are never one list, the rest read again as the column needs them);
 * - `docs`: the documents to learn; `whole`: every row of the level read at one version (`docs` then all of them, so that what is no longer
 *   there can go: the workspace's learnFolderDocs takes a whole level's difference), else only those of this page, added.
 * @param {TreeView} view
 * @param {DocumentsLevel | EntriesLevel | LevelPending | undefined} level
 * @param {{ version: string, total: number, start: number, rows: object[] }} answer
 * @param {number} seq
 */
export function mergeLevelPage(view, level, answer, seq) {
  const read = isRead(level) ? /** @type {DocumentsLevel | EntriesLevel} */ (level) : undefined;
  const pages = read?.pages;
  const fresh = !pages || answer.version !== pages.version;
  if (fresh && seq < (pages?.seq ?? read?.wholeSeq ?? 0)) return null;
  const own = answer.rows.map((row) => slotOf(view, row));
  if (answer.start === 0 && own.length >= answer.total) {
    return { level: { ...levelLists(view, own), ...levelHead(view, answer), wholeSeq: seq }, docs: slotDocs(view, own), whole: true, reset: Boolean(pages) && fresh };
  }
  const slots = fresh ? new Array(answer.total) : pages.rows.slice();
  let loaded = fresh ? 0 : pages.loaded;
  own.forEach((slot, at) => {
    const index = answer.start + at;
    if (index >= slots.length) return;
    if (slots[index] === undefined) loaded++;
    slots[index] = slot;
  });
  const whole = loaded >= answer.total;
  return {
    level: { ...levelLists(view, slots), ...levelHead(view, answer), pages: { version: answer.version, total: answer.total, rows: slots, loaded, seq: fresh ? seq : pages.seq } },
    docs: slotDocs(view, whole ? slots : own),
    whole,
    reset: Boolean(pages) && fresh,
  };
}

/**
 * The pages to ask for so that places [from, to) of a level are read: the starts (multiples of LEVEL_PAGE) of the pages holding a
 * place not read yet. `pages` the level's (none: nothing to ask, it is whole).
 * @param {LevelPages | undefined} pages
 * @param {number} from
 * @param {number} to
 */
export function pagesWanted(pages, from, to) {
  if (!pages) return [];
  const out = [];
  const end = Math.min(to, pages.total);
  for (let start = Math.floor(Math.max(0, from) / LEVEL_PAGE) * LEVEL_PAGE; start < end; start += LEVEL_PAGE) {
    for (let at = Math.max(start, from); at < Math.min(start + LEVEL_PAGE, end); at++) {
      if (pages.rows[at] === undefined) { out.push(start); break; }
    }
  }
  return out;
}

/**
 * The pages of a level (their starts) that hold a document listed by its name alone: it gets its file id with the level's version
 * unmoved, so a page read before that and not in view when the folder said so is read again as it comes into view (0.5.4).
 * @param {LevelPages | undefined} pages
 */
export function namelessPages(pages) {
  const out = new Set();
  pages?.rows.forEach((slot, at) => { if (slot?.kind === "doc" && slot.item.id === undefined) out.add(Math.floor(at / LEVEL_PAGE) * LEVEL_PAGE); });
  return [...out];
}

/** How many rows a column draws (a hole as many as it stands for) */
export const rowCount = (rows) => rows.reduce((count, row) => count + (row.kind === "hole" ? row.span ?? 0 : 1), 0);

/**
 * Where each row of a column starts, in px from the column's top, and the column's height (the last entry): a row `pitch` high (a
 * row's height and the 1px under it, measured on the page: the sidebar's density changes it), a hole as many of those as it stands
 * for, a note or a database row its own height as measured (`heights` by key; `guess` for one not measured yet).
 * @param {TreeRow[]} rows
 * @param {number} pitch
 * @param {ReadonlyMap<string, number>} [heights]
 * @param {number} [guess]
 */
export function rowTops(rows, pitch, heights = new Map(), guess = pitch) {
  const tops = new Float64Array(rows.length + 1);
  let y = 0;
  for (let index = 0; index < rows.length; index++) {
    tops[index] = y;
    const row = rows[index];
    y += row.kind === "hole" ? (row.span ?? 0) * pitch : row.kind === "note" || row.kind === "db" ? heights.get(row.key) ?? guess : pitch;
  }
  tops[rows.length] = y;
  return tops;
}

/** The first row whose bottom is below `y` (binary search over `tops`) */
function rowAtY(tops, size, y) {
  let lo = 0;
  let hi = size;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid + 1] <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** At most how many rows hold a column's place (anchorsFrom) */
export const ANCHORS_MOST = 64;
/**
 * The rows that hold a column's place while others come and go (src/workbench/app/features/sidebar/columnWindow.ts): those in view from
 * the top down, then the nearest ones below and above in turn, each with where the view's top is from its own (`delta`): the first of
 * them still there is put back where it stood. More than the one on top (0.5.4): that one may be an empty folder, gone with the others
 * once its level settles. None with the column's top in view; a hole (rows not read) holds nothing.
 * @param {{ rows: TreeRow[], tops: Float64Array, top: number, height: number }} input
 */
export function anchorsFrom({ rows, tops, top, height }) {
  /** @type {{ key: string, parent: string, pick: boolean, delta: number }[]} */
  const out = [];
  if (top <= 0) return out;
  const add = (index) => {
    const row = rows[index];
    if (row.kind !== "hole" && tops[index + 1] > tops[index]) out.push({ key: row.key, parent: row.parent, pick: Boolean(row.pick), delta: top - tops[index] });
  };
  let below = rowAtY(tops, rows.length, top);
  let above = below - 1;
  while (below < rows.length && tops[below] < top + height && out.length < ANCHORS_MOST) add(below++);
  while (out.length < ANCHORS_MOST && (below < rows.length || above >= 0)) {
    if (below < rows.length) add(below++);
    if (above >= 0 && out.length < ANCHORS_MOST) add(above--);
  }
  return out;
}

/**
 * The window of a column (src/workbench/app/features/sidebar/columnWindow.ts): which rows to draw when the part of the column in view
 * is [top, top + height) px from its top (the scrolling box's top minus the column's: negative while the column starts below it).
 * - The band drawn: the rows in view and `buffer` rows' worth above and below, in whole rows of `pitch` (so that it changes once a row
 *   scrolled, not each pixel), clamped to the column.
 * - `units`: each row in the band (`index` in `rows`), a hole each of its rows in the band (`slot`: which of them), and the rows
 *   `pinned` (their indexes: the row with the focus, the one being renamed, the one dragged) that are outside it, which stay drawn
 *   (`pinned: true`: what is in view is the band alone), all top to bottom.
 * - A column of WINDOW_FROM rows or fewer (`rowCount`) is drawn whole: every row a unit, through the same path (`windowed` false).
 * @param {{ rows: TreeRow[], tops: Float64Array, pitch: number, top: number, height: number, buffer?: number, pinned?: number[] }} input
 * @returns {{ windowed: boolean, from: number, to: number, units: { index: number, slot?: number, pinned?: boolean }[] }}
 */
export function columnWindow({ rows, tops, pitch, top, height, buffer = BUFFER, pinned = [] }) {
  const total = tops[rows.length];
  // (a hole here too each of its rows: a level by pages in a column of this many rows or fewer, one that came down to them or whose rows
  // are being moved to the bin, its rows not read yet drawn as waiting and their pages asked for, never nothing: the review of 052-ft4-window)
  if (rowCount(rows) <= WINDOW_FROM) return { windowed: false, from: 0, to: total, units: rows.flatMap((row, index) => (row.kind === "hole" ? Array.from({ length: row.span ?? 0 }, (_, slot) => ({ index, slot })) : [{ index }])) };
  // In whole rows from the first in view: as many as the box holds (a row cut at the bottom is in the buffer), so that a box 21 rows high
  // draws 21 + 2 × BUFFER wherever it is scrolled to
  const first = Math.floor(top / pitch);
  const from = Math.max(0, (first - buffer) * pitch);
  const to = Math.min(total, Math.max(from, (first + Math.ceil(height / pitch) + buffer) * pitch));
  const units = [];
  const inBand = new Set();
  for (let index = rowAtY(tops, rows.length, from); index < rows.length && tops[index] < to; index++) {
    const row = rows[index];
    if (tops[index + 1] === tops[index]) continue;
    inBand.add(index);
    if (row.kind !== "hole") { units.push({ index }); continue; }
    const first = Math.max(0, Math.floor((from - tops[index]) / pitch));
    const last = Math.min(row.span ?? 0, Math.ceil((to - tops[index]) / pitch));
    for (let slot = first; slot < last; slot++) units.push({ index, slot });
  }
  // The pinned rows in their places among the others (top to bottom, as the page's order is): a row kept while the band moves onto it
  // stays where it stood among the elements, never moved in the page (a move takes the focus away from what is in it: a rename's field)
  const kept = [...new Set(pinned)].filter((index) => index >= 0 && index < rows.length && !inBand.has(index) && rows[index].kind !== "hole").sort((a, b) => a - b);
  if (!kept.length) return { windowed: true, from, to, units };
  const above = kept.filter((index) => !units.length || index < units[0].index).map((index) => ({ index, pinned: true }));
  const below = kept.filter((index) => units.length && index > units[0].index).map((index) => ({ index, pinned: true }));
  return { windowed: true, from, to, units: [...above, ...units, ...below] };
}
