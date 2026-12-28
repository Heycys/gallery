import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isFileId } from "../core/ids.mjs";
import { said, saying } from "../shared/i18n/index.mjs";
import { UNSAID, lookAt, mayBeThereSync } from "../shared/there.mjs";
import { UNDO_FOR, itemOf, unsaidSaid, unseenOf } from "./document-lifecycle.mjs";
import { namedPlainly, reachedPlainly } from "./document-writes.mjs";
import { dimOf } from "./folder-entries.mjs";
import { looseItemOf } from "./folder-store.mjs";
import { beyondRoots, movesOf, relinkHtml, relinkMarkdown } from "./folder-relink.mjs";
import { inVersionStore } from "./folder-scan.mjs";

// A column's selection moved or deleted at once (batch-core; docs/folders.md "Batch operations"): the server, never the
// workbench looping over the one-item routes, owns the whole batch, so that what a directory listing changed between two
// calls is never what a later call acts on (a path taken by another file meanwhile), links between what moves are written
// once, and one 撤销 puts the whole back. A folder's runtime (./folder-runtime.mjs) makes one and only wires its routes:
//
//   POST folder/batch-plan { op: "move" | "trash", items: [{ doc } | { dir } | { file }], to?, later? }
//        read only: each item's verdict (ok, noop, refused and why; `covered`: in a folder of the batch, done with it), what
//        is chosen kept by its identity (a document its file id and path, a folder itemOf: its inode and every path below
//        it), the impact (how many of each kind, the documents that link to them, favorites, collections, the bin), `ask`
//        "links" for a move that other documents' links lead to. Kept as `batch` (UNDO_FOR, BATCHES_KEPT a column).
//        `later` (a delete's): answered as soon as its items are known, its impact without `links` and `bin` (a large folder's notes
//        asked, the system asked: seconds, sometimes, and neither says what may be deleted), which are looked for meanwhile
//   POST folder/batch-impact { batch, of: "links" | "bin" }   { [of]: that part of such a plan's impact }, once it is known
//   POST folder/batch-run { batch, links?, gallery?, confirms?, only? }
//        the batch's own items only, never paths sent again, each checked again under its hold (another at its path, one
//        added in a folder, a document renamed since: skipped). A move: the lifecycle's moveMany (one hold, one link plan); a
//        delete: the lifecycle's removeMany (the system's bin, 16 a block, one PowerShell a block on Windows; one it cannot
//        take asked as `binAsk`, `gallery: true` with `only` puts those into Gallery's own trash, the lifecycle's remove for
//        each). Each item's result its own: done, skipped, failed or cancelled.
//   GET  folder/batch?id=        its progress { total, done, running, cancelled }
//   POST folder/batch-cancel     what is not started yet left as it is (the one being done is finished: a delete's block)
//   POST folder/batch-undo { batch, only? }   a move moved back in the reverse order, each file the batch wrote put back
//        (byte for byte while it is what the batch wrote, else its links alone); a delete put back item by item
//   GET  folder/dirs?q=          the folders the column lists (移动到…'s list)
//
// Subpages (docs/folders.md "Subpages", S2b): a page of the batch with its subpages' folder takes it along (its item's `with`: the
// folder's path, kept by itemOf as a folder is; `subpages` how many documents it holds), what is chosen inside it besides `covered`
// by it; a folder holding files of others' (`mixed` { folder, others, names, cut? } of the item, the plan's `mixed` list) asked
// once before the run ({ ask: "mixed" }), the run's `folder` "with" | "without" the answer for all of them.
//
// The one-item 撤销 of a move (POST folder/unmove) is this module's too: unmoveOne, settleBack and linksBack, which a batch's
// 撤销 runs for each of its moves.

/** The most items one batch takes (D14 of the plan: its 撤销 is kept in memory; a Windows bin takes half a minute at that). */
export const BATCH_MOST = 500;
/** The batches a column keeps at most (their progress and 撤销): the oldest let go first. */
export const BATCHES_KEPT = 20;
/** The folders GET folder/dirs answers at most. */
export const DIRS_MOST = 200;

const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
// A path of the folder as the workbench names one (posix, relative, no "." or ".." part); "" (the root) is none.
const goodPath = (relative) => typeof relative === "string" && relative !== "" && relative.length <= 4096 && !relative.startsWith("/") && !relative.includes("\\") && !relative.includes("\u0000") && relative.split("/").every((part) => part && part !== "." && part !== "..");
const splicedOf = (out) => (out.changes.length ? { file: out.text, splices: out.changes.map(({ start, end, after: written }) => ({ start, end, after: written })) } : null);
// A refusal's reasons that mean the item is not what was chosen any more (gone, renamed, changed): skipped, never failed.
const SKIPPED = new Set(["missing", "renamed", "changed", "noop", "registered"]);
const LINKERS = new Set(["markdown", "gallery-html"]);
// The kind of a batch's item that is a file no document is (`{ file }`, loose-files; beside "doc" and "dir").
const LOOSE = "file";

/**
 * The splices that put a file a move wrote (`after`) back as it was (`before`): the move's own the other way, or, not known,
 * the one stretch between what the two have alike at their start and their end.
 */
export function undoSplices({ before, after, splices }) {
  if (splices?.length) {
    let shift = 0;
    return [...splices].sort((a, b) => a.start - b.start).map(({ start, end, after: written }) => {
      const at = start + shift;
      shift += written.length - (end - start);
      return { start: at, end: at + written.length, after: before.slice(start, end) };
    });
  }
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < before.length - start && tail < after.length - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return [{ start, end: after.length - tail, after: before.slice(start, before.length - tail) }];
}

/**
 * Where the texts of links a move changed (`labels`: its splices of them, { start, end, after } of the text before it, the file's
 * `splices` all of them) stand in what it wrote (`after`): [{ start, end }]; none when the splices are not known.
 */
export function labelsWritten({ splices, labels }) {
  if (!splices?.length || !labels?.length) return [];
  const sorted = [...splices].sort((a, b) => a.start - b.start);
  return labels.map((label) => {
    let shift = 0;
    for (const splice of sorted) {
      if (splice.start >= label.start) break;
      shift += splice.after.length - (splice.end - splice.start);
    }
    return { start: label.start + shift, end: label.start + shift + label.after.length };
  });
}
/**
 * `places` ([{ start, end }] of `after`) where they stand in `text`, `after` written since: `text` and `after` alike but for one
 * stretch (what they have alike at their start and their end, as undoSplices reads them), a place before it as it is, one after
 * it moved by what the stretch grew; one in it is gone (what stands there now is someone else's).
 */
export function placesIn(text, after, places) {
  if (text === after || !places.length) return places;
  let start = 0;
  while (start < text.length && start < after.length && text[start] === after[start]) start++;
  let tail = 0;
  while (tail < text.length - start && tail < after.length - start && text[text.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const changed = after.length - tail;
  const shift = text.length - after.length;
  return places.flatMap((place) => (place.end <= start ? [place] : place.start >= changed ? [{ start: place.start + shift, end: place.end + shift }] : []));
}

/**
 * A folder's batches (above). What it is given is its runtime's: `root`, `side(more)` (its FolderSide), the server's
 * `lifecycle`, `store()` (its folder store, made once the runtime is open), `order` and `folderMeta` (order.json, meta.json),
 * `docsMoved(list)`, `treeChanged(folders?)` (what it lists read again and the workbench told, for a move of no document; `folders` [{ from, to }] those that moved),
 * `passedPart(relative, directory)` (the part of a path its column passes over: its rules alone, as a move's 撤销 has read
 * them), `listed()` (the folders it lists), `pagesOf(dirs)` (of those folders, the ones paired with a page: { [dir]: the page }, for
 * 移动到…'s list), `orderDirs(dirs)` (those folders in the order the sidebar draws them: 移动到…'s list; none, by their paths), `hold(ids, task)` (`task` holding its tree and those documents), `readEntry(id)`
 * and `listedEntry(entry)` (Gallery's trash), `settle()` (what a refused delete leaves read again), `use(paths)` (0.5.4: files it lists with
 * no record yet given one: a move is a use, a delete none), `logger`.
 */
export function createFolderBatch({ root, side, lifecycle, store, order, folderMeta, docsMoved, treeChanged, passedPart, listed, pagesOf = async () => ({}), orderDirs = null, hold, readEntry, listedEntry, settle = async () => {}, use = async () => {}, logger = console }) {
  const batches = new Map();
  const prune = () => {
    for (const [id, batch] of batches) if (!batch.running && Date.now() - batch.at > UNDO_FOR) batches.delete(id);
    const idle = [...batches.values()].filter((batch) => !batch.running).sort((a, b) => a.at - b.at);
    while (batches.size > BATCHES_KEPT && idle.length) batches.delete(idle.shift().id);
  };
  const no = (status, reason, message, extra = {}) => [status, { ok: false, reason, ...saying(message), ...extra }];
  const absolute = (relative) => path.join(root, ...relative.split("/").filter(Boolean));
  const exists = (relative) => mayBeThereSync(absolute(relative)); // (what the disk does not say of now is not gone: ../shared/there.mjs)
  const warn = (what) => (error) => logger.warn?.(`[gallery] ${root}: ${what} not written: ${error.message}`);
  const linkers = () => store().list().filter((doc) => LINKERS.has(doc.format)).map((doc) => doc.id);

  // ---------- one move's 撤销 (POST folder/unmove's, and each of a batch's) ----------
  /**
   * The move `kept` ({ kind, slug (a document's file id), from, dest, inside: [{ docId, from, to }], seen? (a file no document
   * is, loose-files: its inode, `{ top }`; back by the store's moveLoose) }) moved back: refused,
   * nothing done, where what moved is no longer where the move put it (409 moved), something is at the place it came from
   * (409 taken, `retry`), its column passes over that place now (409 passed); what moved not moved back (another program
   * holds it, a name taken in that moment: 409 unmove or taken, `retry`). `made()` told once it is renamed back. Resolves to
   * { ok, back: [{ docId, from, to }] } or { ok: false, status, reason, message, retry? }.
   * A page moved with its subpages' folder (`dir` { from, to }: docs/folders.md "Subpages") goes back with it, one thing: the folder
   * where the move put it and nothing at its old place, or nothing done; the folder back first, then the file (the file not back:
   * the folder forward again, nothing done). `madeDir`: the subpages' folder the move made for it (成为子页面), taken away again
   * once the page is out of it and it is empty (never what anyone put in it since).
   */
  async function unmoveOne(kept, { made = () => {} } = {}) {
    const refused = (status, reason, message, retry = false) => ({ ok: false, status, reason, message, ...(retry ? { retry: true } : {}) });
    const files = store();
    for (const { docId, to } of kept.inside) {
      const record = files.recordOf(docId);
      if (!record || record.gone || record.path !== to) return refused(409, "moved", said("「{0}」已经不在移过去的地方了，没有撤销", nameOf(to)));
    }
    if (kept.kind === "dir" && !exists(kept.dest)) return refused(409, "moved", said("「{0}」已经不在移过去的地方了，没有撤销", nameOf(kept.dest)));
    for (const at of [kept.dest, ...(kept.dir ? [kept.dir.to] : [])]) if ((await lookAt(absolute(at))) === UNSAID) return refused(409, "unmove", unsaidSaid(nameOf(at)), true);
    if (kept.dir && !(await fs.stat(absolute(kept.dir.to)).catch(() => null))?.isDirectory()) return refused(409, "moved", said("「{0}」已经不在移过去的地方了，没有撤销", nameOf(kept.dir.to)));
    if (kept.dir && exists(kept.dir.from)) return refused(409, "taken", said("「{0}」原来的位置已经有同名的了，没有撤销", nameOf(kept.dir.from)), true);
    // loose-files: a file no document is, back only while the file where the move put it is that one (its inode).
    if (kept.kind === LOOSE && (await looseItemOf(absolute(kept.dest)))?.top !== kept.seen?.top) return refused(409, "moved", said("「{0}」已经不在移过去的地方了，没有撤销", nameOf(kept.dest)));
    if (exists(kept.from)) return refused(409, "taken", said("「{0}」原来的位置已经有同名的了，没有撤销", nameOf(kept.from)), true);
    // 5a-S: never back where its column passes over now (a .gitignore or the settings changed since the move), the thing moved or
    // a document in it, as a move refuses one (document-lifecycle.mjs movedOut); a file no document is loses no record there.
    if (kept.kind !== LOOSE && (passedPart(kept.from, kept.kind === "dir") || (kept.dir && passedPart(kept.dir.from, true)) || kept.inside.some(({ from }) => passedPart(from, false)))) {
      const back = parentOf(kept.from);
      return refused(409, "passed", said("移到「{0}」以后，侧栏不再列出「{1}」（那里的 .gitignore 写了它，或者文件夹设置排除了它）：换个地方", back ? nameOf(back) : path.basename(root), nameOf(kept.from)));
    }
    const back = kept.inside.map(({ docId, from, to }) => ({ docId, from: to, to: from }));
    const dones = back.map(({ from, to }) => files.expectMove(from, to));
    // Why what is at `at` did not go back: a folder on its way a link to one outside now (the store's fence: it is not there, or the
    // place it came from is not), the disk that says nothing of it, another error.
    const notBack = (error, at) => {
      if (error.code === "FENCE") return error.away === "from" ? refused(409, "moved", said("「{0}」已经不在移过去的地方了，没有撤销", nameOf(at)), true) : refused(404, "dir", "找不到这个文件夹", true);
      return refused(409, "unmove", error.code === "UNSAID" ? unsaidSaid(nameOf(at)) : said("没能撤销：{0}", error.message), true);
    };
    try {
      // A page's subpages' folder back first (the one more likely to be held), then the page.
      if (kept.dir) {
        let folderBack = false;
        try {
          folderBack = await files.renameDir(kept.dir.to, kept.dir.from);
        } catch (error) {
          return notBack(error, kept.dir.to);
        }
        if (!folderBack) return refused(409, "taken", said("「{0}」原来的位置已经有同名的了，没有撤销", nameOf(kept.dir.from)), true);
      }
      // The page not back: its folder forward again where the move had put it (nothing done), said where it could not be.
      const forward = async () => {
        if (!kept.dir) return null;
        const again = await files.renameDir(kept.dir.from, kept.dir.to).catch(() => false);
        if (again) return null;
        await treeChanged();
        return refused(409, "left", said("没能撤销，子页面的文件夹已经移回了「{0}」，页面还在「{1}」", kept.dir.from, kept.dest));
      };
      let moved;
      try {
        moved = kept.kind === "doc" ? await files.rename(kept.slug, kept.from)
          : kept.kind === LOOSE ? await files.moveLoose(kept.dest, kept.from, { seen: kept.seen })
          : await files.renameDir(kept.dest, kept.from);
      } catch (error) {
        if (kept.kind === LOOSE && (error.code === "CHANGED" || error.code === "ENOENT")) return refused(409, "moved", said("「{0}」已经不在移过去的地方了，没有撤销", nameOf(kept.dest)));
        // Told by the watcher as a document where it went (a file of a format the column lists, moved out of where it passes over):
        // its record follows it now, never the store's door for a file no document is.
        if (kept.kind === LOOSE && error.code === "FENCE") return refused(409, "registered", said("「{0}」移过去以后成了 Gallery 认得的文档，没有撤销", nameOf(kept.dest)));
        return (await forward()) ?? notBack(error, kept.dest);
      }
      if (!moved) return (await forward()) ?? refused(409, "taken", said("「{0}」原来的位置已经有同名的了，没有撤销", nameOf(kept.from)), true);
      made();
      for (const { docId, to } of back) await files.moveDoc(docId, to, { carried: docId !== kept.slug });
      if (kept.kind === "dir") files.moveDirs(kept.dest, kept.from);
      if (kept.dir) files.moveDirs(kept.dir.to, kept.dir.from);
    } finally {
      for (const done of dones) done();
    }
    // The subpages' folder the move made (成为子页面): taken away while empty, never what came into it since.
    if (kept.madeDir) await fs.rmdir(absolute(kept.madeDir)).catch(() => {});
    return { ok: true, back };
  }

  /** The bookkeeping of moves put back (`moves`, in the order they went back): the order as it was, a folder's icons, docsMoved. */
  async function settleBack(moves, back) {
    for (const each of moves) await order.restore(each.order ?? {}).catch(warn("order.json"));
    for (const each of moves) if (each.kind === "dir") await folderMeta.moveDirs(each.dest, each.from).catch(warn("meta.json"));
    for (const each of moves) if (each.dir) await folderMeta.moveDirs(each.dir.to, each.dir.from).catch(warn("meta.json"));
    if (back.length) await docsMoved(back);
    else await treeChanged();
  }

  /**
   * Each file `files` a move wrote ({ docId, from, to, before, after, splices }) once `moves` ({ from, dest }) are back: as it
   * was when it is still what the move wrote and `whole` (every move of it back at once), else the links those moves changed
   * alone written back (relinkMarkdown the other way: nothing of anyone else's written over; a link's text only where the move
   * changed it, `labels`, never one the reader wrote that is the new name or path). `back`: the documents moved back
   * now, `earlier`: those moved back by an earlier 撤销 of the same batch (where each stands). Resolves to the names of the
   * files that were written since, or not written (`kept`).
   */
  async function linksBack(files, moves, { whole = true, back = new Set(), earlier = new Set() } = {}) {
    const own = side();
    // A page's subpages' folder (`dir`) moved with it: its move the other way too.
    const pairs = moves.flatMap(({ from, dest, dir }) => [{ from, dest }, ...(dir ? [{ from: dir.from, dest: dir.to }] : [])]);
    const forward = movesOf(pairs.map(({ from, dest }) => ({ from, to: dest })));
    const reverse = movesOf(pairs.map(({ from, dest }) => ({ from: dest, to: from })));
    const docsNow = store().list({ light: true });
    const docsThen = docsNow.map((doc) => ({ ...doc, path: forward(doc.path) ?? doc.path }));
    const there = (relative) => exists(relative) || Boolean(reverse(relative) && exists(reverse(relative)));
    const linking = own.linking();
    const beyond = beyondRoots(root, await Promise.resolve(own.registeredRoots?.() ?? []).catch(() => []));
    const left = [];
    for (const file of files) {
      const [from, to] = back.has(file.docId) ? [file.to, file.from] : earlier.has(file.docId) ? [file.from, file.from] : [file.to, file.to];
      // The texts of links the move changed, where they stand in the file as it was last written by a 撤销 of it (`placed`, a later one
      // of the same batch), else as the move wrote it.
      const placed = file.placed ?? { text: file.after, at: labelsWritten(file) };
      const changeBack = own.isGallery(file.docId)
        ? (text) => splicedOf(relinkHtml(text, { from, to, moved: reverse, beyond }))
        : (text) => splicedOf(relinkMarkdown(text, { from, to, moved: reverse, dialect: linking, docsBefore: docsThen, docsAfter: docsNow, exists: there, beyond, html: true, labels: placesIn(text, placed.text, placed.at) }));
      let same = false;
      const done = await own.rewrite(file.docId, (text) => {
        same = text === file.after;
        return same && whole ? { file: file.before, splices: undoSplices(file) } : changeBack(text);
      }, { kind: "links", review: changeBack }).catch(() => ({ ok: false }));
      if (done.ok && done.wrote) {
        own.hooks.wrote(file.docId);
        if (!whole && typeof done.after === "string") { // a later 撤销 of the same batch: written since only by others
          file.placed = { text: done.after, at: placesIn(done.after, placed.text, placed.at) };
          file.after = done.after;
        }
      }
      if (!done.ok || !same) left.push(nameOf(file.from));
    }
    return left;
  }

  // ---------- the plan ----------
  // The part of `relative` its column passes over (the side's passedOver: the lifecycle's passedAt), or null.
  const passedAt = (own, relative, directory) => {
    if (!own.passedOver) return null;
    const parts = relative.split("/");
    for (let at = 1; at <= parts.length; at++) {
      const part = parts.slice(0, at).join("/");
      if (own.passedOver(part, at < parts.length || directory)) return part;
    }
    return null;
  };
  const dimSaid = (dim, name) => (dim === "vcs"
    ? said("「{0}」在版本库自己的文件夹里（例如 .git），不能批量移动或删除", name)
    : said("「{0}」在依赖或构建输出的文件夹里（例如 node_modules），不能批量移动或删除", name));
  const refuse = (entry, reason, message) => ({ ...entry, verdict: "refused", reason, message });

  // An item looked at, refused where whose file it is is not said now (the lifecycle's waitingAt).
  const saidOr = (entry, quiet) => {
    const waits = entry.verdict === "ok" && entry.kind !== LOOSE ? quiet(entry.path) : null;
    return waits ? refuse(entry, waits.reason, waits.message) : entry;
  };
  // One item of a plan as it is now: { key, kind, name, path, verdict, reason?, message?, fileId? (a document's), seen? (a
  // folder's itemOf), files? (what a folder holds) }.
  async function look(own, key, kind, value) {
    if (kind === LOOSE) return lookFile(own, key, value);
    if (kind === "doc") {
      const record = isFileId(value) ? store().recordOf(value) : null;
      if (!record || record.gone) return refuse({ key, kind, name: "", path: "" }, "missing", "找不到这份文档");
      const entry = { key, kind, name: nameOf(record.path), path: record.path, fileId: value };
      if (own.isLegacy(value)) return refuse(entry, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
      const dim = dimOf(parentOf(record.path));
      if (dim) return refuse(entry, "dim", dimSaid(dim, entry.name));
      if (inVersionStore(record.path)) return refuse(entry, "readonly", dimSaid("vcs", entry.name));
      return { ...entry, verdict: "ok" };
    }
    if (!goodPath(value)) return refuse({ key, kind, name: "", path: "" }, "missing", "找不到这个文件夹");
    const entry = { key, kind, name: nameOf(value), path: value };
    const dim = dimOf(value);
    if (dim) return refuse(entry, "dim", dimSaid(dim, entry.name));
    if (inVersionStore(value)) return refuse(entry, "readonly", dimSaid("vcs", entry.name));
    const stat = await lookAt(absolute(value));
    if (stat === UNSAID) return refuse(entry, "unsaid", unsaidSaid(entry.name));
    if (!stat) return refuse(entry, "missing", "找不到这个文件夹");
    if (stat.isSymbolicLink() || !(await reachedPlainly(root, absolute(value)))) return refuse(entry, "link", said("「{0}」是一个链接（快捷方式），或者在链接里面：不能批量移动或删除", entry.name));
    // Another spelling of a folder's name (GIT~1, an 8.3 short name: namedPlainly) is no folder's: never past the looks by name above.
    if (!stat.isDirectory() || !(await namedPlainly(root, absolute(value)))) return refuse(entry, "missing", "找不到这个文件夹");
    const seen = await itemOf(absolute(value));
    if (!seen) return refuse(entry, "missing", "找不到这个文件夹");
    return { ...entry, verdict: "ok", seen, files: [...seen.paths.values()].filter((each) => each !== "d").length };
  }
  // loose-files (docs/folders.md "Files and folders"): a `{ file }`, a file of the folder no document is (the 全部文件 list's row
  // of a picture, a PDF, a file of a format the column does not list or of a place it passes over), done by the lifecycle's own
  // door for it (moveMany's `{ file }`, remove's `file`: the store's moveLoose, never a registration). A path a present record
  // holds is that document's (`was` the key asked for: the workbench's selection takes the new one). Refused: dim and a version
  // store's as a folder is, a link or reached through one (`link`), no plain file (`missing`; another spelling of a name too, as a
  // folder's), a file of more than one name (`hardlink`). Kept by looseItemOf: its inode, size and time (another put at its path,
  // or written since: skipped `changed`).
  async function lookFile(own, key, value) {
    if (!goodPath(value)) return refuse({ key, kind: LOOSE, name: "", path: "" }, "missing", "找不到这个文件");
    const entry = { key, kind: LOOSE, name: nameOf(value), path: value };
    const known = store().idOf(absolute(value));
    if (known && store().recordOf(known) && !store().recordOf(known).gone) return { ...(await look(own, `doc:${known}`, "doc", known)), was: key };
    const dim = dimOf(parentOf(value));
    if (dim) return refuse(entry, "dim", dimSaid(dim, entry.name));
    if (inVersionStore(value)) return refuse(entry, "readonly", dimSaid("vcs", entry.name));
    const stat = await lookAt(absolute(value));
    if (stat === UNSAID) return refuse(entry, "unsaid", unsaidSaid(entry.name));
    if (!stat) return refuse(entry, "missing", "找不到这个文件");
    if (stat.isSymbolicLink() || !(await reachedPlainly(root, absolute(value)))) return refuse(entry, "link", said("「{0}」是一个链接（快捷方式），或者在链接里面：不能批量移动或删除", entry.name));
    const seen = await looseItemOf(absolute(value));
    if (!seen) return refuse(entry, "missing", "找不到这个文件");
    if (seen.nlink > 1) return refuse(entry, "hardlink", said("「{0}」还有别的名字（硬链接）：Gallery 不移动、也不删除它", entry.name));
    if (!(await namedPlainly(root, absolute(value)))) return refuse(entry, "missing", "找不到这个文件");
    return { ...entry, verdict: "ok", seen };
  }

  /** POST folder/batch-plan (above). */
  async function plan({ op = null, items = null, to = "", later = false } = {}) {
    if (op !== "move" && op !== "trash") return no(400, "op", "不认识的批量操作");
    if (!Array.isArray(items) || !items.length) return no(400, "items", "没有选中任何项");
    if (items.length > BATCH_MOST) return no(400, "most", said("一次最多处理 {0} 项：请分几次做", BATCH_MOST));
    if (op === "move" && (typeof to !== "string" || (to !== "" && (!goodPath(to) || !listed().has(to))))) return no(404, "dir", "找不到要移到的文件夹");
    const own = side();
    const keyed = new Map();
    for (const item of items) {
      const kind = item && typeof item === "object" ? ["doc", "dir", LOOSE].find((each) => typeof item[each] === "string") : null;
      if (!kind) return no(400, "items", "选中的项不对");
      const key = `${kind}:${item[kind]}`;
      if (!keyed.has(key)) keyed.set(key, { key, kind, value: item[kind] });
    }
    // Folders no read reached yet read first (docs/folders.md "A folder never read").
    const chosen = [...keyed.values()];
    const missed = await lifecycle.readFirst(own, { fileIds: chosen.filter((item) => item.kind === "doc").map((item) => item.value), dirs: chosen.filter((item) => item.kind === "dir" && item.value && goodPath(item.value)).map((item) => item.value), ...(op === "move" ? { into: to } : {}) });
    if (op === "move") await use([...keyed.values()].filter(({ kind }) => kind === LOOSE).map(({ value }) => value));
    const looked = new Map();
    const quiet = await lifecycle.waitingAt(own, chosen.map((item) => (item.kind === "doc" ? store().recordOf(item.value)?.path : item.kind === "dir" ? item.value : null)).filter(Boolean));
    for (const { key, kind, value } of keyed.values()) {
      const entry = saidOr(await look(own, key, kind, value), quiet);
      // A file that is a document now (lookFile's `was`), chosen besides as that document: once, as the document chosen.
      const had = looked.get(entry.key);
      if (!had || (had.was && !entry.was)) looked.set(entry.key, entry);
    }
    const entries = [...looked.values()];
    // What a folder of the batch holds goes with it, done once (its outermost folder of the batch), never by itself as well.
    const under = (relative, folder) => own.nameKey(relative) === own.nameKey(folder) || own.nameKey(relative).startsWith(`${own.nameKey(folder)}/`);
    const covers = entries.filter((entry) => entry.kind === "dir" && entry.verdict === "ok").sort((a, b) => a.path.length - b.path.length);
    for (const entry of entries) {
      const cover = entry.path ? covers.find((dir) => dir !== entry && under(entry.path, dir.path)) : null;
      if (cover) entry.covered = cover.path;
    }
    // A page with its subpages' folder takes it along (its `with`), what is chosen in that folder besides done with it.
    for (const entry of entries) {
      if (entry.kind !== "doc" || entry.covered || entry.verdict !== "ok") continue;
      const along = await lifecycle.pageAlong(own, entry.fileId).catch(() => ({ ok: false }));
      if (!along.ok || (!along.pair && !along.ask)) continue;
      const folder = along.pair ? along.pair.dir : joinPath(parentOf(entry.path), along.folder);
      const seen = await itemOf(absolute(folder));
      if (!seen) continue;
      Object.assign(entry, { with: folder, withName: nameOf(folder), withSeen: seen, subpages: store().list({ light: true }).filter((doc) => under(doc.path, folder) && doc.path !== folder).length });
      if (along.ask) entry.mixed = { folder: along.folder, others: along.others, names: along.names, ...(along.cut ? { cut: true } : {}) };
      for (const other of entries) if (other !== entry && !other.covered && other.path && under(other.path, folder)) Object.assign(other, { covered: folder, coveredBy: entry.key });
    }
    if (op === "move") {
      const where = to ? nameOf(to) : path.basename(root);
      const names = await own.namesIn(to);
      for (const entry of entries) {
        if (entry.covered || entry.verdict !== "ok") continue;
        const dest = joinPath(to, entry.name);
        const inside = entry.kind === "doc" ? [dest] : entry.kind === LOOSE ? [] : store().list().filter((doc) => under(doc.path, entry.path)).map((doc) => `${dest}${doc.path.slice(entry.path.length)}`);
        if (own.nameKey(parentOf(entry.path)) === own.nameKey(to)) Object.assign(entry, { verdict: "noop", reason: "noop", message: said("「{0}」已经在「{1}」里了", entry.name, where) });
        else if (entry.kind === "dir" && under(to, entry.path)) Object.assign(entry, refuse(entry, "inside", "文件夹不能移到它自己里面"));
        else if (entry.with && under(to, entry.with)) Object.assign(entry, refuse(entry, "inside", "页面不能移进它自己的子页面文件夹里"));
        else if (names.has(own.nameKey(entry.name))) Object.assign(entry, refuse(entry, "taken", said("「{0}」里已经有「{1}」了", where, entry.name)));
        else if (entry.with && names.has(own.nameKey(entry.withName))) Object.assign(entry, refuse(entry, "taken", said("「{0}」里已经有「{1}」了，「{2}」的子页面文件夹放不进去", where, entry.withName, entry.name)));
        else if (entry.with && passedAt(own, joinPath(to, entry.withName), true)) Object.assign(entry, refuse(entry, "passed", said("移到「{0}」以后，侧栏不再列出「{1}」（那里的 .gitignore 写了它，或者文件夹设置排除了它）：换个地方", where, entry.name)));
        // A file no document is loses no record where its column passes over (the lifecycle's looseRefusal): never `passed`.
        else if (entry.kind !== LOOSE && (passedAt(own, dest, entry.kind === "dir") || (entry.kind === "dir" && inside.some((each) => passedAt(own, each, false))))) Object.assign(entry, refuse(entry, "passed", said("移到「{0}」以后，侧栏不再列出「{1}」（那里的 .gitignore 写了它，或者文件夹设置排除了它）：换个地方", where, entry.name)));
      }
      const byName = new Map();
      for (const entry of entries.filter((each) => !each.covered && each.verdict === "ok")) for (const name of [entry.name, ...(entry.with ? [entry.withName] : [])]) byName.set(own.nameKey(name), [...(byName.get(own.nameKey(name)) ?? []), entry]);
      for (const group of byName.values()) if (group.length > 1) for (const entry of group) Object.assign(entry, refuse(entry, "clash", said("这一批里有几项都叫「{0}」，移到「{1}」会重名，都没有移动", entry.name, where)));
    }
    const live = entries.filter((entry) => !entry.covered && entry.verdict === "ok");
    let all = null; // (the documents of the folder, thousands of them, listed once for the whole batch)
    const inFolder = (dir) => (all ??= store().list()).filter((doc) => under(doc.path, dir)).map((doc) => doc.id);
    const inside = (entry) => (entry.kind === "doc" ? [entry.fileId, ...(entry.with ? inFolder(entry.with) : [])] : entry.kind === LOOSE ? [] : inFolder(entry.path));
    const ids = [...new Set(live.flatMap(inside))];
    const impact = {
      docs: live.filter((entry) => entry.kind === "doc").length,
      subpages: live.reduce((sum, entry) => sum + (entry.subpages ?? 0), 0),
      dirs: live.filter((entry) => entry.kind === "dir").length,
      files: live.filter((entry) => entry.kind === LOOSE).length,
      inside: live.reduce((sum, entry) => sum + (entry.files ?? 0), 0),
      refused: entries.filter((entry) => !entry.covered && entry.verdict === "refused").length,
      links: { count: 0, names: [] },
    };
    let ask = null;
    let asked = null; // what of the impact is still looked for (`later`): { links, bin }, a promise each
    if (op === "move" && live.length) {
      const moves = live.flatMap((entry) => [{ from: entry.path, to: joinPath(to, entry.name) }, ...(entry.with ? [{ from: entry.with, to: joinPath(to, entry.withName) }] : [])]);
      const notes = lifecycle.notesOf(own);
      const others = (await lifecycle.relinkPlan(own, moves, { own: new Set(ids), notes }).catch(notes.broke)).filter((entry) => !entry.own);
      impact.links = { count: others.length, names: others.slice(0, 5).map(({ from }) => nameOf(from)), ...notes.said(), ...missed };
      // batch-ui: the plain pages of them (never written, relinkPlan's `page`), counted apart for the question's words.
      const pages = others.filter((entry) => entry.page).length;
      if (pages) impact.links.pages = pages;
      // ob-relink: those whose front matter keeps links as written (relinkPlan's `left`), and of them those with nothing else to write.
      const props = others.filter((entry) => entry.left).length;
      if (props) Object.assign(impact.links, { props, propsOnly: others.filter((entry) => entry.leftOnly).length });
      if (others.length) ask = "links";
    }
    if (op === "trash" && live.length) {
      Object.assign(impact, lifecycle.namedIn(ids));
      const found = lifecycle.linksToMany(own, ids, live.flatMap((entry) => [entry.path, ...(entry.with ? [entry.with] : [])]));
      const links = found.then((said) => ({ count: said.links, names: said.names, ...unseenOf(said), ...missed }), (error) => {
        logger.warn?.(`[gallery] ${root}: which documents link to what is to be deleted is not known: ${error.message}`);
        return { count: 0, names: [], partial: true, ...missed };
      });
      // The bin asked once of the column's root (D12's note: never an item at a time, a PowerShell each on Windows); whether it
      // takes each item is known as it is put there (binAsk). Of its place alone (tree-place: `volume`, none of the root read, which
      // Check() would read whole before the card could show).
      const bin = Promise.resolve(lifecycle.trash.available?.(root, { volume: true }) ?? { ok: true })
        .catch(() => ({ ok: false, reason: "shell" }))
        .then((said) => (said.ok ? { ok: true } : { ok: false, reason: said.reason ?? "check" }));
      if (later === true) {
        asked = { links, bin };
        delete impact.links;
      } else [impact.links, impact.bin] = await Promise.all([links, bin]);
    }
    prune();
    const id = randomBytes(9).toString("base64url");
    batches.set(id, { id, op, to: op === "move" ? to : null, at: Date.now(), entries, running: false, cancelled: false, total: 0, done: 0, results: new Map(), undo: null, asks: new Map(), ran: false, folder: null, asked });
    const mixed = live.filter((entry) => entry.mixed).map((entry) => ({ key: entry.key, ...entry.mixed }));
    return [200, { ok: true, batch: id, op, ...(op === "move" ? { to } : {}), items: entries.map(shown), impact, ...(ask ? { ask } : {}), ...(mixed.length ? { mixed } : {}) }];
  }
  /** POST folder/batch-impact (above): a batch run meanwhile, or done, is answered the same. */
  async function impactOf({ batch: id = null, of = null } = {}) {
    const batch = batchOf(id);
    if (!batch) return gone();
    const found = of === "links" || of === "bin" ? batch.asked?.[of] : null;
    if (!found) return gone();
    return [200, { ok: true, batch: batch.id, [of]: await found }];
  }
  // An item as the plan's answer says it (its identity is the batch's alone).
  const shown = (entry) => ({
    key: entry.key, kind: entry.kind, name: entry.name, path: entry.path, verdict: entry.verdict,
    ...(entry.reason ? { reason: entry.reason } : {}), ...(entry.message ? saying(entry.message) : {}),
    ...(entry.covered ? { covered: entry.covered } : {}), ...(entry.files !== undefined ? { files: entry.files } : {}),
    ...(entry.was ? { was: entry.was } : {}), ...(entry.with ? { with: entry.with, subpages: entry.subpages } : {}),
    ...(entry.mixed ? { mixed: entry.mixed } : {}),
  });

  // ---------- run ----------
  const batchOf = (id) => {
    prune();
    return typeof id === "string" ? batches.get(id) ?? null : null;
  };
  const gone = () => no(404, "batch", "这批操作已经过期了（超过 10 分钟，或者服务重启过）：请重新选择");

  /** POST folder/batch-run (above). */
  async function run({ batch: id = null, limitMB = 0, links = null, gallery = false, confirms = null, only = null, folder = null } = {}) {
    const batch = batchOf(id);
    if (!batch) return gone();
    if (batch.running) return no(409, "busy", "这批操作正在进行");
    if (links !== null && links !== "update" && links !== "keep") return no(400, "links", "链接怎么处理没说对");
    if (folder === "with" || folder === "without") batch.folder = folder;
    // A page's subpages' folder holding files of others': asked once for the batch (the first one's words), nothing done.
    const mixed = batch.entries.find((entry) => entry.mixed && !entry.covered && entry.verdict === "ok");
    if (mixed && !batch.folder) return [200, { ok: true, batch: batch.id, ask: "mixed", folder: mixed.mixed.folder, others: mixed.mixed.others, names: mixed.mixed.names, ...(mixed.mixed.cut ? { cut: true } : {}), pages: batch.entries.filter((entry) => entry.mixed && !entry.covered).length }];
    if (only !== null && (!Array.isArray(only) || only.some((key) => typeof key !== "string"))) return no(400, "only", "选中的项不对");
    if (batch.op === "move" && batch.ran) return no(409, "ran", "这一批已经移动过了：要再移动请重新选择");
    const wanted = only ? new Set(only) : null;
    const todo = batch.entries.filter((entry) => !entry.covered && entry.verdict === "ok" && (!wanted || wanted.has(entry.key)) && batch.results.get(entry.key)?.state !== "done");
    Object.assign(batch, { running: true, cancelled: false, total: todo.length, done: 0 });
    try {
      const answer = batch.op === "move" ? await runMove(batch, todo, links) : await runTrash(batch, todo, { limitMB, gallery: gallery === true, confirms: confirms && typeof confirms === "object" ? confirms : {} });
      batch.at = Date.now();
      return answer;
    } finally {
      batch.running = false;
    }
  }

  // Every item's result (`extra`: the answer's own), a folder's covered ones as their folder's.
  function results(batch) {
    return batch.entries.map((entry) => {
      if (entry.covered) {
        // In a page's subpages' folder (`coveredBy` the page): done with the page where its folder went along.
        const cover = batch.results.get(entry.coveredBy ?? `dir:${entry.covered}`) ?? null;
        const coverTo = entry.coveredBy ? cover?.dir?.to : cover?.to;
        if (cover?.state === "done" && entry.coveredBy && batch.op === "trash" && cover.dir) return { key: entry.key, state: "done", covered: entry.covered, from: entry.path };
        if (cover?.state === "done" && coverTo !== undefined) return { key: entry.key, state: "done", covered: entry.covered, from: entry.path, to: `${coverTo}${entry.path.slice(entry.covered.length)}` };
        return { key: entry.key, state: cover?.state === "done" ? "skipped" : cover?.state ?? "skipped", covered: entry.covered };
      }
      if (entry.verdict === "noop") return { key: entry.key, state: "skipped", reason: "noop", ...saying(entry.message) };
      if (entry.verdict !== "ok") return { key: entry.key, state: "failed", reason: entry.reason, ...saying(entry.message) };
      return batch.results.get(entry.key) ?? { key: entry.key, state: "skipped", reason: "idle" };
    });
  }

  async function runMove(batch, todo, links) {
    const taken = new Map();
    const done = await lifecycle.moveMany(side({
      // As a move's (folder-runtime.mjs moveEntry): each one's order and a folder's icons following, then docsMoved once.
      moved: async (inside, info) => {
        // A page's subpages' folder left away from its old name, the page not moved and the folder not back (the lifecycle's
        // folderBack: kind "dir", `left`): one folder's move, its order and icons following it, nothing of it for 撤销.
        if (info.kind !== "many") {
          const folderMoved = { from: info.from, to: info.dest ?? info.to };
          await order.moved({ dir: folderMoved }).catch(warn("order.json"));
          await folderMeta.moveDirs(folderMoved.from, folderMoved.to).catch(warn("meta.json"));
          if (inside.length) await docsMoved(inside);
          else await treeChanged();
          return;
        }
        for (const each of info.items) {
          if (each.kind === LOOSE) continue; // a file no document is has no place in the order (order.json lists documents and folders)
          // A page's subpages' folder (`dir`): its order and icons as a folder's, the page alone leaving its folder's list.
          taken.set(each.key, order.snapshot([parentOf(each.from), batch.to, ...order.under(each.from), ...order.under(each.dest), ...(each.dir ? [...order.under(each.dir.from), ...order.under(each.dir.to)] : [])]));
          await order.moved({ docs: each.kind === "doc" ? each.inside.slice(0, each.dir ? 1 : undefined) : [], dir: each.kind === "dir" ? { from: each.from, to: each.dest } : each.dir ?? null }).catch(warn("order.json"));
          if (each.kind === "dir") await folderMeta.moveDirs(each.from, each.dest).catch(warn("meta.json"));
          if (each.dir) await folderMeta.moveDirs(each.dir.from, each.dir.to).catch(warn("meta.json"));
        }
        if (inside.length) await docsMoved(inside);
        else await treeChanged(info.items.filter((each) => each.kind === "dir").map(({ from, dest }) => ({ from, to: dest })));
      },
    }), {
      items: todo.map((entry) => (entry.kind === "doc" ? { key: entry.key, fileId: entry.fileId, path: entry.path, ...(entry.with && batch.folder !== "without" ? { folder: { dir: entry.with, seen: entry.withSeen } } : {}) } : entry.kind === LOOSE ? { key: entry.key, file: entry.path, seen: entry.seen } : { key: entry.key, dir: entry.path, seen: entry.seen })),
      to: batch.to, links, cancelled: () => batch.cancelled, step: () => { batch.done++; },
    });
    if (done.ask) return [200, { ok: true, batch: batch.id, ask: "links", count: done.count, names: done.names, ...(done.pages ? { pages: done.pages } : {}), ...(done.props ? { props: done.props, propsOnly: done.propsOnly } : {}) }];
    batch.ran = true;
    for (const item of done.items) {
      if (item.state === "done") batch.results.set(item.key, { key: item.key, state: "done", from: item.from, to: item.dest, ...(item.kind === "doc" ? { doc: todo.find((entry) => entry.key === item.key)?.fileId } : {}), ...(item.dir ? { dir: item.dir } : {}), docs: item.inside.map(({ docId, from, to }) => ({ id: docId, from, to })) });
      else batch.results.set(item.key, { key: item.key, state: item.state, ...(item.reason ? { reason: item.reason } : {}), ...(item.message ? saying(item.message) : {}) });
    }
    if (done.moved.length) {
      batch.undo = {
        kind: "move",
        // A file no document is kept by its inode (`seen.top`): its 撤销 moves back that file, wherever it was written since.
        moves: done.moved.map((each) => ({ key: each.key, kind: each.kind, slug: each.fileId, from: each.from, dest: each.dest, inside: each.inside, order: taken.get(each.key) ?? {}, back: false, ...(each.dir ? { dir: each.dir } : {}), ...(each.kind === LOOSE ? { seen: { top: each.seen.top } } : {}) })),
        files: done.files,
      };
    }
    return [200, { ok: true, batch: batch.id, results: results(batch), undo: Boolean(batch.undo), ...unseenOf(done), updated: done.updated, missed: done.missed, propsLeft: done.propsLeft ?? [] }];
  }

  async function runTrash(batch, todo, { limitMB, gallery, confirms }) {
    const own = side();
    const binAsk = [];
    let refused = false;
    // What one item's delete answered (the lifecycle's remove, or its part of removeMany's), as the batch keeps it.
    const settleOne = (entry, done) => {
      if (done.cancelled) {
        batch.results.set(entry.key, { key: entry.key, state: "cancelled" });
        return;
      }
      if (!done.ok) {
        refused = true;
        batch.results.set(entry.key, { key: entry.key, state: SKIPPED.has(done.reason) ? "skipped" : "failed", reason: done.reason, ...saying(done.message) });
        return;
      }
      if (done.ask) {
        batch.asks.set(entry.key, done.confirm);
        binAsk.push({ key: entry.key, reason: done.reason, confirm: done.confirm });
        batch.results.set(entry.key, { key: entry.key, state: "failed", reason: "bin", bin: done.reason, ...saying(said("系统回收站收不下「{0}」：可以放进 Gallery 自己的回收区", entry.name)) });
        return;
      }
      batch.asks.delete(entry.key);
      batch.undo ??= { kind: "trash", items: [] };
      // A page with its subpages' folder (kind "folder-page"): its `dir` and `subpages` (the toast's), one 撤销 for the two.
      const pair = done.kind === "folder-page" ? { dir: { from: done.dir }, subpages: done.subpages } : {};
      if (done.where === "system") {
        batch.undo.items.push({ key: entry.key, name: entry.name, undo: done.undo ?? null, back: false });
        batch.results.set(entry.key, { key: entry.key, state: "done", where: "system", from: entry.path, undo: Boolean(done.undo), ...(done.lost ? { lost: true } : {}), docs: done.docs, ...pair });
      } else {
        batch.undo.items.push({ key: entry.key, name: entry.name, entry: done.entry.id, back: false });
        batch.results.set(entry.key, { key: entry.key, state: "done", where: "gallery", from: entry.path, undo: true, entry: listedEntry(done.entry), docs: done.docs, ...(done.partial ? { partial: done.partial } : {}), ...pair });
      }
    };
    const failedOf = (entry, error) => ({ ok: false, reason: "trash", message: said("没能删除「{0}」：{1}", entry.name, error.message) });
    if (!gallery) {
      // trash-many: into the system's bin by the lifecycle's removeMany, a block of PUT_MANY_MOST a hold and (on Windows) a
      // PowerShell, each item's answer its own; stopped between two blocks (a folder bin's: between two items).
      let many = null;
      try {
        many = await lifecycle.removeMany(own, todo.map((entry) => ({ key: entry.key, fileId: entry.kind === "doc" ? entry.fileId : null, dir: entry.kind === "dir" ? entry.path : null, file: entry.kind === LOOSE ? entry.path : null, seen: entry.kind === "doc" ? entry.path : entry.seen, ...(entry.with && batch.folder !== "without" ? { folder: { seen: entry.withSeen } } : {}) })), { limitMB, cancelled: () => batch.cancelled, step: () => { batch.done++; } });
      } catch (error) {
        for (const entry of todo) settleOne(entry, failedOf(entry, error)); // never: removeMany answers each item, its own failures said
      }
      const byKey = new Map((many?.items ?? []).map((each) => [each.key, each]));
      if (many) for (const entry of todo) settleOne(entry, byKey.get(entry.key) ?? { cancelled: true });
    } else {
      // Gallery's own trash: each by the question it was asked (its own `confirm`), an item at a time.
      for (const entry of todo) {
        if (batch.cancelled) {
          settleOne(entry, { cancelled: true });
          continue;
        }
        const confirm = typeof confirms[entry.key] === "string" ? confirms[entry.key] : batch.asks.get(entry.key) ?? null;
        let done;
        try {
          done = await lifecycle.remove(own, { fileId: entry.kind === "doc" ? entry.fileId : null, dir: entry.kind === "dir" ? entry.path : null, file: entry.kind === LOOSE ? entry.path : null, gallery: true, confirm, seen: entry.kind === "doc" ? entry.path : entry.seen, references: false, ...(entry.with ? (batch.folder === "without" ? { folder: "without" } : { folder: "with", pair: entry.withSeen }) : { folder: "without" }) });
        } catch (error) {
          done = failedOf(entry, error);
        }
        batch.done++;
        settleOne(entry, done);
      }
    }
    if (refused) await settle();
    const undoable = Boolean(batch.undo?.items.some((each) => !each.back && (each.undo || each.entry)));
    return [200, { ok: true, batch: batch.id, results: results(batch), undo: undoable, ...(binAsk.length ? { binAsk } : {}) }];
  }

  /** GET folder/batch?id= (above). */
  function status(id) {
    const batch = batchOf(id);
    if (!batch) return gone();
    return [200, { ok: true, batch: batch.id, op: batch.op, total: batch.total, done: batch.done, running: batch.running, cancelled: batch.cancelled }];
  }

  /** POST folder/batch-cancel (above): those not started yet stay as they are. */
  function cancel({ batch: id = null } = {}) {
    const batch = batchOf(id);
    if (!batch) return gone();
    if (batch.running) batch.cancelled = true;
    return [200, { ok: true, batch: batch.id, running: batch.running }];
  }

  // ---------- 撤销 ----------
  /** POST folder/batch-undo (above). */
  async function undo({ batch: id = null, only = null } = {}) {
    const batch = batchOf(id);
    if (!batch) return no(404, "undo", "这批操作已经没法撤销了");
    if (batch.running) return no(409, "busy", "这批操作正在进行");
    if (!batch.undo) return no(404, "undo", "这批操作已经没法撤销了");
    if (only !== null && (!Array.isArray(only) || only.some((key) => typeof key !== "string"))) return no(400, "only", "选中的项不对");
    const wanted = only ? new Set(only) : null;
    batch.running = true;
    try {
      const answer = batch.undo.kind === "move" ? await undoMoves(batch, wanted) : await undoTrash(batch, wanted);
      batch.at = Date.now();
      return answer;
    } finally {
      batch.running = false;
    }
  }

  async function undoMoves(batch, wanted) {
    const record = batch.undo;
    const pending = record.moves.filter((each) => !each.back && (!wanted || wanted.has(each.key)));
    const backBefore = record.moves.filter((each) => each.back);
    const ids = [...new Set([...pending.flatMap((each) => each.inside.map(({ docId }) => docId)), ...linkers()])];
    return hold(ids, async () => {
      const answers = [];
      const back = [];
      const moves = [];
      // The reverse of the order they moved in.
      for (const each of [...pending].reverse()) {
        const one = await unmoveOne(each);
        if (one.ok) {
          each.back = true;
          back.push(...one.back);
          moves.push(each);
          answers.push({ key: each.key, state: "undone", from: each.dest, to: each.from, docs: one.back.map(({ docId, from, to }) => ({ id: docId, from, to })) });
        } else answers.push({ key: each.key, state: "failed", reason: one.reason, ...saying(one.message), ...(one.retry ? { retry: true } : {}) });
      }
      let kept = [];
      if (moves.length) {
        await settleBack(moves, back);
        const whole = !backBefore.length && moves.length === record.moves.length;
        const earlier = new Set(backBefore.flatMap((each) => each.inside.map(({ docId }) => docId)));
        kept = await linksBack(record.files, moves, { whole, back: new Set(back.map(({ docId }) => docId)), earlier });
      }
      if (record.moves.every((each) => each.back)) batch.undo = null;
      return [200, { ok: true, batch: batch.id, results: answers, kept, retry: answers.some((each) => each.retry), undo: Boolean(batch.undo) }];
    });
  }

  async function undoTrash(batch, wanted) {
    const own = side();
    const answers = [];
    for (const each of [...batch.undo.items].reverse()) {
      if (each.back || (wanted && !wanted.has(each.key))) continue;
      let done;
      try {
        if (each.undo) done = await lifecycle.restore(own, { undo: each.undo });
        else if (each.entry) {
          const entry = await readEntry(each.entry);
          done = entry ? await lifecycle.restore(own, { entry }) : { ok: false, reason: "missing", message: "回收区里没有这一项了" };
        } else done = { ok: false, reason: "lost", message: said("「{0}」进了系统回收站，但 Gallery 找不到它在那里的位置：可以在系统回收站里还原", each.name) };
      } catch (error) {
        done = { ok: false, reason: "restore", message: said("没能恢复：{0}", error.message) };
      }
      if (done.ok) {
        each.back = true;
        answers.push({ key: each.key, state: "undone", to: done.relative, docs: done.docs.map((doc) => ({ id: doc.id, to: doc.path })), ...(done.parted ? { parted: done.parted, ...saying(done.message) } : {}) });
      } else answers.push({ key: each.key, state: "failed", reason: done.reason, ...saying(done.message) });
    }
    if (batch.undo.items.every((each) => each.back || (!each.undo && !each.entry))) batch.undo = null;
    return [200, { ok: true, batch: batch.id, results: answers, kept: [], retry: false, undo: Boolean(batch.undo) }];
  }

  // ---------- 移动到…'s list ----------
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  /**
   * GET folder/dirs?q= (above): the folders the column lists, those whose name has `q` (any case), DIRS_MOST at most; `pages`: those
   * of them a page is paired with (docs/folders.md "Subpages": { [dir]: { id, name, format, icon? } }, the list shows them as the
   * page; moving into one makes a subpage). `dirs` stays a list of paths, in the sidebar's order (orderDirs).
   */
  async function dirs(q = "") {
    const word = String(q ?? "").trim().toLowerCase();
    // In the sidebar's order (each level's folders first, then those it shows as a page, by name as the tree sorts them, the
    // reader's order over it; each folder's own under it: sub-tree's check), the runtime's; else by their paths.
    const named = [...listed()].filter((dir) => dir !== "");
    const all = orderDirs ? await orderDirs(named).catch((error) => { logger.warn?.(`[gallery] ${root}: the move list's folders not put in the sidebar's order: ${error.message}`); return named.sort((a, b) => collator.compare(a, b)); }) : named.sort((a, b) => collator.compare(a, b));
    const hits = word ? all.filter((dir) => nameOf(dir).toLowerCase().includes(word)) : all;
    const shown = hits.slice(0, DIRS_MOST);
    const pages = await pagesOf(shown).catch((error) => { logger.warn?.(`[gallery] ${root}: the pages of the move list's folders not read: ${error.message}`); return {}; });
    return [200, { ok: true, dirs: shown, cut: Math.max(0, hits.length - DIRS_MOST), pages }];
  }

  return {
    plan, impact: impactOf, run, status, cancel, undo, dirs, unmoveOne, settleBack, linksBack,
    // What a selection moved into another column (./folder-batch-across.mjs) looks at its items by, as a plan here does.
    look, saidOr, passedAt, use,
    /** A batch still kept (the tests'). */
    batchOf: (id) => batches.get(id) ?? null,
  };
}
