import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { changeCollections, hintFor } from "../server/collections.mjs";
import { contentEvidence, statEvidence } from "../server/file-registry.mjs";
import { hashOf } from "../editor/source/html.mjs";
import { addFolder, folderKey, readFolders, sameFolder } from "../shared/folders.mjs";
import { ownerOnlyFolder, writeAtomic } from "../shared/files.mjs";
import { withOutlineLock } from "../shared/outline.mjs";
import { WORKSPACE_ID, bareFolderId } from "../shared/project-id.mjs";
import { processRuns } from "../shared/preview-server.mjs";
import { recordHolds } from "../shared/server-record.mjs";
import { openedRecentAll } from "../shared/recent-files.mjs";
import { checkConversion, convertDocument, isGalleryFile } from "./convert.mjs";
import { lockKeysOf, workspaceId, workspaceKey } from "./legacy-ids.mjs";
import { updateRegistry, withLock } from "./legacy-registry.mjs";
import { TEMP_MARK, applyGlobal, backupOnlyOfGlobal } from "./globals.mjs";
import { GALLERY_FOLDER, exists, filesUnder, fromPosix, sha256Of, stateOf, toPosix } from "./legacy.mjs";
import { writeLeftoverList } from "./leftovers.mjs";
import { blockersOf, digestOf, factsFor, workspaceRemovals } from "./plan.mjs";
import { HOLD_BEAT, beating, claimRun, holdLives, idsOfSource, journal, markMigrated, readJournal, readMigration, rootsOfSource, runHeld, unmarkMigrated, workFolder, writeMigration } from "./store.mjs";
import { weblinksMarkdown } from "./weblinks.mjs";

// Steps 3 to 7 of the protocol (7.5: 备份并校验 → 暂存 → 验证 → 提交 → 保留) of a planned migration (4a, docs/folders.md
// "Migration"). Each step can be done again: a run stopped anywhere (the process ended, the disk full, a file held) is run again
// by the same command and goes on where it stopped; nothing is made twice. One run of a migration at a time (its work folder's
// run.lock: ./store.mjs claimRun); a migration planned in another data folder is never run here (refused, said).
//
//   start    what the plan saw checked again before anything is done (./plan.mjs blockersOf: a workspace holding a document that
//            will not migrate, a local folder registered in it since, the backup's place, another migration of the same
//            sources in the middle of its commit): refused (paused at plan, the code the plan's `blocked` would have). In the
//            server, the old runtime of each workspace let go of now (closeWorkspace), so that nothing of Gallery writes its
//            documents from the backup on (the review of 4a, M1); a run that stops before its commit opens it again. Now, at
//            whatever step the run begins (a commit gone on with too), and never under the commit's locks: a runtime's close
//            waits for its edits to drain, which the DocumentService's whole(mount) the commit holds would never let them do
//            (the run stuck at its commit for good once the workbench had shown the workspace: found by 4a-2's card).
//   backup   every file the commit takes away (each document's source, metadata, 批注 and attachments; a workspace's
//            gallery.json, the whole of .gallery/, its global things recognised, its old 说明 page) copied into the backup
//            (<backup>/files/<source>/<path>), each copy's SHA-256 checked against its file's, written to the disk (fsync) with
//            its folders; a copy there already of the same hash is not made again. keys.json's copies owner-only. A
//            manifest.json and a 说明.txt beside them. The free space looked at first (paused `space`). What a link reaches is
//            never one of them (left where it is: ./plan.mjs).
//   stage    each document made its new file in the work folder (<data>/migrations/<id>/staging/<source>/<n>/doc.html), its
//            history made new files (history/), its 批注 and the rest of its state beside it, each written to the disk, a
//            staged.json last; nothing of the user's touched
//   verify   each staged file: the plan's hash, a Gallery file of its Native ID, the source's text outside the places a
//            conversion writes and each reference leading where it led (./convert.mjs checkConversion); each staged version's
//            name its text's hash, a Gallery file; no target taken by another file meanwhile
//   commit   holding the documents' locks (below), what the start checked checked again and the sources' digest (changed:
//            paused `changed`, a new plan wanted; nothing of the commit done yet, the migration goes back to its plan step, so
//            that a new plan supersedes it), then, each step written down in the journal as it is done:
//              mark     the workspace written down as being migrated (migrated.json "committing") before anything of it is
//                       taken away: from then on no Gallery makes a workspace there again (the review of 4a, H3)
//              close    the old runtime let go of the workspace (the server's; none for a command): let go of at the start
//                       already, this one only makes sure, never waiting for its edits (it holds whole(mount))
//              place    each new file put at its name (a link made from a temp file beside it, or a copy where the disk has no
//                       links: never over a file there), written to the disk first
//              asset    each attachment put at its new name (from its file, or the backup's copy where it is gone already)
//              remove   each file taken away, its backup's copy checked first, and the new file it became checked there of the
//                       hash it was put there with (the review of 4a, H5: gone or another, nothing is taken away: paused
//                       `new-file`; a --run puts a gone one back from the staging, a start's recovery never does); folders left
//                       empty taken away
//              folder   the workspace's folder registered as a local folder (gallery.json gone first: folderRefusal)
//              files    each new file registered in the FileRegistry with the file id the plan gave (another where the
//                       server's scan registered it first: that one), and its creation time; a document of a folder that is not
//                       registered, with state to carry, registered as a file opened by itself (its 批注 kept by its file id:
//                       3p's adoptLoose takes it into the folder once that is added: the review of 4a, M5)
//              state    each document's staged state put in documents/<file id>/ (never over one there: 批注 there merged by
//                       their ids, or kept beside as annotations.migrated-<id>.json where either does not read)
//              collection, globals, favorites   the sidebar's nesting kept as a collection, the global things where they go
//                       now, the favorites' entries named anew (under the default sidebar's lock, as changeFavorites writes)
//              forget   the workspace taken off the registry (workspaces.json); migrated.json says the root is migrated
//   keep     the record says done, what each document became (result.map), the backup's place, what is in the backup alone; the
//            staging taken away. The backup stays until the user says to clear it (gallery migrate --clear <id>).
//
// Locks (the real lock 7.5 asks, 9.7's 12): while the commit runs, the documents of each workspace are held by their
// cross-process locks (locks/<mount>-<slug>.lock, and <mount>-all: what a command's write and the workbench's structural
// requests hold) and, in the server, by the DocumentService's whole(mount); a command with no server holds the data folder's
// server lease too (kind "migration": a server starting meanwhile waits). Nothing else of Gallery waits.

const LOCK_NAME = /^[\w-]{1,100}$/;
/** The file of cross-process lock `key` in data folder `data`: the DocumentService names it so (locks/<key>, a hash of one too long). */
export const lockPath = (data, key) => path.join(data, "locks", LOCK_NAME.test(key) ? key : `h-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`);

const BUSY = new Set(["EBUSY", "EPERM", "EACCES"]);
const NO_LINK = new Set(["EPERM", "ENOTSUP", "ENOSYS", "EINVAL", "EMLINK", "EXDEV"]);
const FOREIGN = new RegExp(`^~(${WORKSPACE_ID})/(.+)$`); // a favorite of another workspace's: ~ws-<id>/<slug>
const TEMP = /^\..+\.migrating-\d+-[0-9a-f]{6}$/; // placeFile's temp files: .<name>.migrating-<pid>-<hex>
const active = new Set(); // the nonces of the runs of this process

/** The disk's calls the run makes, which a test breaks (a disk full, a file held, a link across volumes). */
export const defaultIo = Object.freeze({
  copyFile: (from, to, mode) => fs.copyFile(from, to, mode),
  cp: (from, to, options) => fs.cp(from, to, options),
  rename: (from, to) => fs.rename(from, to),
  link: (from, to) => fs.link(from, to),
  unlink: (file) => fs.unlink(file),
  writeFile: (file, data, options) => fs.writeFile(file, data, options),
  statfs: (target) => fs.statfs(target),
});

// What the server's closeWorkspace and reopenWorkspace are told of a workspace besides its root (its real path): every path and
// workspace id it is known by (the registry's spelling, the default folder's: the security review of 4a-2, H1).
const spellingsOf = (source) => ({ roots: rootsOfSource(source), ids: idsOfSource(source) });

/** A run's own error: a pause with its reason's code (`code`: space, busy, permission, changed, taken, verify, server, …). */
export class MigrationPause extends Error {
  constructor(code, message, files = [], extra = null) {
    super(message);
    this.code = code;
    this.files = files;
    this.extra = extra;
  }
}

// What an error of the disk is, said in Chinese (the review of 4a: an English EISDIR was what a link left).
const SAID = {
  ENOENT: "文件不见了",
  EISDIR: "要当成文件处理的是一个文件夹（可能是联接）",
  ENOTDIR: "路径里有一段不是文件夹",
  ELOOP: "链接绕成了圈",
  ENAMETOOLONG: "路径太长",
  EEXIST: "那里已经有文件了",
  EXDEV: "不能跨磁盘移动",
  EMFILE: "打开的文件太多",
  EIO: "磁盘读写出错",
};
const errorSaid = (error) => {
  const where = error?.path ? `：${error.path}` : "";
  const said = SAID[error?.code];
  return said ? `${said}${where}（${error.code}）` : `出了意外的错${where}（${error?.code ?? String(error?.message ?? error)}）`;
};

const pauseOf = (error, file = null) => {
  if (error instanceof MigrationPause) return error;
  const files = file ? [file] : error?.path ? [error.path] : [];
  // (FULL, BUSY, READONLY: the files' records', src/server/registry-db.mjs)
  if (error?.code === "ENOSPC" || error?.code === "FULL") return new MigrationPause("space", "磁盘满了", files);
  if (error?.code === "EBUSY" || error?.code === "BUSY") return new MigrationPause("busy", "有文件被别的程序占着", files);
  if (error?.code === "EPERM" || error?.code === "EACCES" || error?.code === "EROFS" || error?.code === "READONLY") return new MigrationPause("permission", "有文件没有权限读写", files);
  if (error?.code === "ELOCKED") return new MigrationPause("locked", "有文档正被 Gallery 的另一个进程写着", files);
  if (error?.code === "stale") return new MigrationPause("busy", "侧栏的文件正在别处改着（另一个 Gallery 进程）", files);
  return null;
};

// A file's bytes written to the disk (its handle's fsync); a folder's entries where the system lets a folder be synced (not
// Windows: there a file's own fsync is what there is).
async function syncFile(file) {
  const handle = await fs.open(file, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function syncDir(dir) {
  if (process.platform === "win32") return;
  const handle = await fs.open(dir, "r").catch(() => null);
  if (!handle) return;
  try {
    await handle.sync().catch(() => {});
  } finally {
    await handle.close();
  }
}
// Every file under `dir` written to the disk, and its folders.
async function syncTree(dir) {
  for (const relative of await filesUnder(dir)) await syncFile(path.join(dir, ...relative.split("/")));
  const dirs = new Set([dir]);
  for (const relative of await filesUnder(dir)) dirs.add(path.dirname(path.join(dir, ...relative.split("/"))));
  for (const each of dirs) await syncDir(each);
}

// `task` holding the cross-process locks of `keys` (lock order: sorted), each as the DocumentService names it.
async function holdingLocks(data, keys, task) {
  const sorted = [...new Set(keys)].sort();
  const step = async (at) => (at === sorted.length ? task() : withLock(lockPath(data, sorted[at]), () => step(at + 1)));
  return step(0);
}

// A command's hold of the data folder's server lease (kind "migration"), so that no server starts while the commit runs.
// Resolves to a release, or throws a pause `server` where a server (or another run) holds it: one of this very process too
// (a server of this process; the review of 4a: it was taken away), never a lease of a process that runs. Touched while held, as
// a run's claim is (store.mjs HOLD_BEAT, `beat`): another run's lease that says so holds only while touched (holdLives).
async function takeLease(data) {
  const lease = path.join(data, "server.lock");
  const nonce = randomBytes(8).toString("hex");
  const mine = `${JSON.stringify({ pid: process.pid, port: null, kind: "migration", nonce, started: new Date().toISOString(), beat: HOLD_BEAT })}\n`;
  await fs.mkdir(data, { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.writeFile(lease, mine, { flag: "wx", mode: 0o600 });
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || attempt > 2) throw error;
      const text = await fs.readFile(lease, "utf8").catch(() => null);
      let owner = null;
      try {
        owner = JSON.parse(text);
      } catch {}
      // A server's while it answers as that server, another run's while its process runs (../shared/server-record.mjs: a lease
      // left behind by a server that ended without closing, its number another program's by now, holds nothing), and touches it
      // where it says it does (one a run left as its process ended, its number another program's by now, holds nothing either).
      const age = await fs.stat(lease).then(({ mtimeMs }) => Date.now() - mtimeMs, () => null);
      const beats = owner?.kind === "migration" && owner.beat && owner.pid !== process.pid;
      if (owner && Number.isInteger(owner.pid) && (beats ? holdLives(owner, age) : await recordHolds(owner))) throw new MigrationPause("server", "Gallery 的服务开着（或另一个命令在迁移），这次的提交要由它来做");
      // A lease of a process that ended (or written half), or left behind: taken away only while it is still the one judged.
      if ((await fs.readFile(lease, "utf8").catch(() => null)) === text) await fs.rm(lease, { force: true }).catch(() => {});
    }
  }
  const stop = beating(lease);
  return async () => {
    stop();
    const owner = await fs.readFile(lease, "utf8").then(JSON.parse).catch(() => null);
    if (owner?.nonce === nonce) await fs.rm(lease, { force: true }).catch(() => {});
  };
}

// File `file` given the time `modified` (ms; none: left as it is). Never failing the step: a file system that refuses it keeps
// the time of the write.
async function keepTime(file, modified) {
  if (!Number.isFinite(modified) || modified <= 0) return;
  await fs.utimes(file, new Date(), new Date(modified)).catch(() => {});
}

// File `file` (absolute) put at `target`, never over a file there: copied to a temp file beside it and written to the disk,
// then linked to its name (EEXIST where one is there), the temp file taken away. A disk of no hard links (FAT, exFAT, some
// shares): copied to its name the same way (COPYFILE_EXCL), never renamed over one. Resolves to "placed", or "there" for the
// same bytes there already (a step done before), or throws a pause `taken` for others. `modified` (ms): the time the new file
// is given (its old file's: a migration is no edit, and 最近编辑 orders by a file's time), set before it is linked to its name.
async function placeFile(file, target, sha256, io, { modified = null } = {}) {
  const there = await fs.readFile(target).catch((error) => (error.code === "ENOENT" ? null : Promise.reject(pauseOf(error, target) ?? new MigrationPause("error", errorSaid(error), [target]))));
  if (there) {
    if (sha256Of(there) === sha256) return "there";
    throw new MigrationPause("taken", "新文件的名字被别的文件占了（计划之后才有的）", [target]);
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.migrating-${process.pid}-${randomBytes(3).toString("hex")}`);
  try {
    await io.copyFile(file, temp, fs.constants.COPYFILE_EXCL);
    const copied = await fs.readFile(temp);
    if (sha256Of(copied) !== sha256) throw new MigrationPause("verify", "复制出来的文件和原来的不一样", [target]);
    await keepTime(temp, modified);
    await syncFile(temp);
    try {
      await io.link(temp, target);
    } catch (error) {
      if (error.code === "EEXIST") return placeFile(file, target, sha256, io, { modified });
      if (!NO_LINK.has(error.code)) throw error;
      try {
        await io.copyFile(temp, target, fs.constants.COPYFILE_EXCL);
      } catch (again) {
        if (again.code === "EEXIST") return placeFile(file, target, sha256, io, { modified });
        throw again;
      }
      await keepTime(target, modified);
      await syncFile(target);
    }
    await syncDir(path.dirname(target));
    return "placed";
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

// The temp files a run of this migration left (a process ended between its copy and its link): placeFile's beside each new
// file, globals' copyFolder's beside each folder copied. Taken away as a run goes on or stops.
async function sweepTemps(record) {
  const dirs = new Set();
  for (const source of record.sources) {
    for (const doc of source.documents) {
      if (doc.problem || !doc.target) continue;
      dirs.add(path.dirname(fromPosix(source.root, doc.target)));
      for (const asset of doc.assets) dirs.add(path.dirname(fromPosix(source.root, asset.to)));
    }
    if (source.weblinks?.target) dirs.add(path.dirname(fromPosix(source.root, source.weblinks.target)));
    for (const op of source.globals?.ops ?? []) if (op.to) dirs.add(path.dirname(op.to));
    for (const op of source.globals?.ops ?? []) if (op.state?.to) dirs.add(path.dirname(op.state.to)); // a page replaced: its state's
    for (const op of source.globals?.ops ?? []) if (op.action === "pack") dirs.add(op.to);
  }
  for (const dir of dirs) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const name = entry.name;
      const temp = TEMP.test(name) || (entry.isDirectory() && new RegExp(`^.+${TEMP_MARK.replace(".", "\\.")}\\d+$`).test(name));
      if (!temp) continue;
      const pid = Number(/(\d+)(?:-[0-9a-f]{6})?$/.exec(name)?.[1]);
      if (pid && pid !== process.pid && processRuns(pid)) continue; // another live process's
      await fs.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
    }
  }
}

// File `file` taken away, retried a while where another program holds it (Windows); gone already: nothing.
async function removeFile(file, io) {
  for (let attempt = 0; ; attempt++) {
    try {
      await io.unlink(file);
      return;
    } catch (error) {
      if (error.code === "ENOENT") return;
      if (attempt < 8 && BUSY.has(error.code)) {
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
        continue;
      }
      throw pauseOf(error, file) ?? new MigrationPause("error", errorSaid(error), [file]);
    }
  }
}

// The folders of `relative` (posix) up to `stop` (exclusive) taken away where empty.
async function removeEmpty(root, relative, stop = "") {
  for (let at = relative; at && at !== stop && at !== "."; at = at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "") {
    const entries = await fs.readdir(fromPosix(root, at)).catch(() => null);
    if (!entries || entries.length) return;
    await fs.rmdir(fromPosix(root, at)).catch(() => {});
  }
}

// The empty folders under `dir` (absolute) taken away, deepest first, and `dir` itself when it is left empty. A folder holding a
// file is never touched; a link is never followed (nor taken away).
async function pruneEmpty(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!entries) return;
  for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink()) await pruneEmpty(path.join(dir, entry.name));
  if (!(await fs.readdir(dir).catch(() => ["?"])).length) await fs.rmdir(dir).catch(() => {});
}

/** Every file the backup of source `source` holds (relative to its root, posix): what the commit may take away. */
export async function backupList(source) {
  const list = new Set();
  for (const doc of source.documents) {
    if (doc.problem) continue;
    for (const relative of doc.remove) list.add(relative);
  }
  if (source.kind === "workspace") for (const relative of await workspaceRemovals(source)) list.add(relative);
  // The old link.json files stay where they are (their web links are written as one Markdown file: ./weblinks.mjs), copied here.
  for (const relative of source.weblinks?.files ?? []) list.add(relative);
  return [...list].sort();
}

const backupFiles = (record, source) => path.join(record.backup.root, "files", String(source.index));
const backupOf = (record, source, relative) => path.join(backupFiles(record, source), ...relative.split("/"));
const stagingOf = (record, source, index) => path.join(workFolder(record.places.data, record.id), "staging", String(source.index), String(index));
// The Markdown file a workspace's web links become, staged (<work folder>/staging/<source>/weblinks.md).
const stagedWebLinks = (record, source) => path.join(workFolder(record.places.data, record.id), "staging", String(source.index), "weblinks.md");
const liveOf = (source) => source.documents.filter((doc) => !doc.problem);
const factsOf = (record, source) => factsFor({ root: source.root, source, documents: liveOf(source), platform: record.platform });

// ---------- the steps ----------

async function stepBackup(record, ctx) {
  const { io, progress } = ctx;
  const root = record.backup.root;
  await fs.mkdir(root, { recursive: true });
  ownerOnlyFolder(root);
  // The space: what the backup takes and what is staged, against the disk's free bytes (the staging's is the data folder's).
  const needed = record.backup.bytes + (record.backup.same ? record.backup.staging : 0);
  const stats = await io.statfs(root).catch(() => null);
  if (stats && Number(stats.bavail) * Number(stats.bsize) < needed * 1.05 + 16 * 1024 * 1024) throw new MigrationPause("space", `备份放不下：要 ${needed} 字节，${root} 所在的盘只剩 ${Number(stats.bavail) * Number(stats.bsize)} 字节`, [root]);
  const manifest = [];
  const lists = [];
  for (const source of record.sources) lists.push(await backupList(source));
  const count = lists.reduce((total, list) => total + list.length, 0);
  const dirs = new Set([root]);
  let done = 0;
  for (const [at, source] of record.sources.entries()) {
    for (const relative of lists[at]) {
      await ctx.step(`backup:${source.index}:${relative}`);
      const from = fromPosix(source.root, relative);
      const to = backupOf(record, source, relative);
      const bytes = await fs.readFile(from).catch((error) => (error.code === "ENOENT" ? null : Promise.reject(pauseOf(error, from) ?? new MigrationPause("error", errorSaid(error), [from]))));
      if (bytes === null) continue; // gone since the plan: the digest says so at the commit
      const sha256 = sha256Of(bytes);
      const kept = await fs.readFile(to).catch(() => null);
      if (!kept || sha256Of(kept) !== sha256) {
        await fs.mkdir(path.dirname(to), { recursive: true });
        await fs.rm(to, { force: true }).catch(() => {});
        try {
          await io.copyFile(from, to, fs.constants.COPYFILE_EXCL);
        } catch (error) {
          throw pauseOf(error, from) ?? new MigrationPause("error", errorSaid(error), [from]);
        }
        if (/(^|\/)keys\.json$/.test(relative)) await fs.chmod(to, 0o600).catch(() => {});
        const copied = await fs.readFile(to);
        if (sha256Of(copied) !== sha256) throw new MigrationPause("backup", "备份的副本和原文件不一样", [from]);
      }
      // On the disk before anything is taken away (the review of 4a, M8).
      await syncFile(to).catch((error) => Promise.reject(pauseOf(error, to) ?? error));
      for (let dir = path.dirname(to); dir.length > root.length && !dirs.has(dir); dir = path.dirname(dir)) dirs.add(dir);
      manifest.push({ source: source.index, path: relative, size: bytes.length, sha256 });
      done++;
      if (done % 25 === 0) await progress({ step: "backup", done, count });
    }
  }
  const roots = record.sources.map((source) => ({ index: source.index, root: source.root }));
  await writeAtomic(path.join(root, "manifest.json"), `${JSON.stringify({ migration: record.id, created: new Date().toISOString(), roots, files: manifest }, null, 1)}\n`, { sync: true });
  const trash = record.sources.filter((source) => source.globals?.ops?.some((op) => op.what === "trash"));
  await writeAtomic(path.join(root, "说明.txt"), [
    `Gallery 迁移 ${record.id} 的备份。`,
    "files/<编号>/ 下是迁移拿走的每个文件（旧文档的 doc.html、doc.json、附件，旧工作区的 gallery.json 和 .gallery/ 等），编号对应的原文件夹：",
    ...roots.map((each) => `  ${each.index}: ${each.root}`),
    ...(trash.length ? ["旧工作区的回收站只在这里：", ...trash.map((source) => `  ${path.join(backupFiles(record, source), GALLERY_FOLDER, "trash")}`)] : []),
    ...(record.sources.some((source) => source.globals?.ops?.some((op) => op.action === "replace" && op.what === "page")) ? ["replaced/<编号>/ 下是迁移换掉 Gallery 自己建的页面时，从新位置挪出来的页面版本和写入记录（没有删）。"] : []),
    "manifest.json 列出每个文件和它的 SHA-256。要还原，把文件复制回原来的文件夹就行。",
    "确认迁移没问题以后，可以让 Agent 运行 gallery migrate --clear <迁移编号> 删掉这份备份。",
    "",
  ].join("\n"), { sync: true });
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) await syncDir(dir);
  record.backup.verified = done;
  await progress({ step: "backup", done, count });
}

// Document `doc` (the `index`th of `source`) staged: its new file, its history made new files, its 批注 and the rest of its
// state, read from `from` (its source's root; the backup's copy of it where the commit took them away already), each written to
// the disk, staged.json last.
async function stageDocument(record, source, index, doc, facts, from = source.root) {
  const dir = stagingOf(record, source, index);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const text = await fs.readFile(fromPosix(from, doc.html), "utf8");
  const made = convertDocument(text, facts(doc));
  if (made.problem) throw new MigrationPause("verify", `「${doc.title}」转不成新格式了（${made.problem}）`, [fromPosix(source.root, doc.html)]);
  await writeAtomic(path.join(dir, "doc.html"), made.text, { sync: true });
  // Its state (a workspace's documents alone have any but 批注).
  if (doc.annotations) await fs.copyFile(fromPosix(from, doc.annotations), path.join(dir, "annotations.json")).catch(() => {});
  let history = null;
  if (source.kind === "workspace") {
    const dirs = await stateOf(from, doc.slug);
    if (dirs.history) history = await stageHistory(dirs.history, path.join(dir, "history"), facts(doc), record.id);
    for (const [kind, name] of [["rewrites", "rewrites"], ["dropped-annotations", "dropped-annotations"]]) {
      if (dirs[kind]) await fs.cp(dirs[kind], path.join(dir, name), { recursive: true });
    }
  }
  await syncTree(dir);
  await writeAtomic(path.join(dir, "staged.json"), `${JSON.stringify({ history, at: new Date().toISOString() })}\n`, { sync: true });
  return { history };
}

async function stepStage(record, ctx) {
  const { progress } = ctx;
  const count = record.sources.reduce((total, source) => total + liveOf(source).length, 0);
  let done = 0;
  for (const source of record.sources) {
    const facts = factsOf(record, source);
    for (const [index, doc] of source.documents.entries()) {
      if (doc.problem) continue;
      await ctx.step(`stage:${source.index}:${index}`);
      const staged = await stageDocument(record, source, index, doc, facts);
      doc.state.historyStaged = staged.history ?? undefined;
      done++;
      await progress({ step: "stage", done, count, doc: doc.title });
    }
  }
  // The Markdown file a workspace's web links become (./weblinks.mjs), made of the plan's own list of them.
  for (const source of record.sources) {
    if (!source.weblinks?.name) continue;
    await ctx.step(`stage:${source.index}:weblinks`);
    await stageWebLinks(record, source);
  }
}

async function stageWebLinks(record, source) {
  const file = stagedWebLinks(record, source);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, weblinksMarkdown(source.weblinks.items, source.weblinks.lang), { sync: true });
}

// The old versions of `from` made new files in `to`: each converted with the document's facts (a version that will not convert
// left out), named <its time>-<its new hash>.html, its .json beside it saying who made it as before, its `from` (a restore's)
// named anew, and `migrated` (the migration's id: what tells a version made new by a migration from one Gallery kept).
// Resolves to { kept, dropped }.
async function stageHistory(from, to, facts, id) {
  await fs.mkdir(to, { recursive: true });
  const names = (await fs.readdir(from)).filter((name) => /^(\d{8}T\d{6}(?:\d{3})?Z)-([a-f0-9]{16})\.html$/.test(name)).sort();
  const renamed = new Map();
  let dropped = 0;
  const made = [];
  for (const name of names) {
    const text = await fs.readFile(path.join(from, name), "utf8").catch(() => null);
    const converted = text === null ? null : convertDocument(text, facts);
    if (!converted || converted.problem) {
      dropped++;
      continue;
    }
    const [, time] = /^(\d{8}T\d{6}(?:\d{3})?Z)-/.exec(name);
    const next = `${time}-${hashOf(converted.text)}`;
    renamed.set(name.slice(0, -5), next);
    made.push({ name, next, text: converted.text });
  }
  for (const { name, next, text } of made) {
    let sidecar = null;
    try {
      sidecar = JSON.parse(await fs.readFile(path.join(from, `${name.slice(0, -5)}.json`), "utf8"));
    } catch {}
    const meta = { by: sidecar?.by ?? null, kind: sidecar?.kind ?? null, ...(typeof sidecar?.from === "string" && renamed.has(sidecar.from) ? { from: renamed.get(sidecar.from) } : {}), migrated: id };
    await writeAtomic(path.join(to, `${next}.html`), text);
    await writeAtomic(path.join(to, `${next}.json`), `${JSON.stringify(meta)}\n`);
  }
  return { kept: made.length, dropped };
}

// The subpages' folders of source `source` the plan makes (plan.mjs `subfolders`; docs/folders.md "Migration": the sidebar's
// nesting) that are in the way now: one that is not a page's own old folder holding anything the plan does not put there (a file
// or a folder made since the plan: the pages would pair with what is not theirs). A paused `taken` for the first, else nothing.
async function subfoldersInTheWay(source) {
  const keyOf = (relative) => relative.normalize("NFC").toLowerCase();
  const ours = new Map(); // dir key -> the names the plan puts in it (keys)
  const put = (relative) => {
    const parts = relative.split("/");
    for (let at = 1; at < parts.length; at++) {
      const dir = keyOf(parts.slice(0, at).join("/"));
      if (!ours.has(dir)) ours.set(dir, new Set());
      ours.get(dir).add(keyOf(parts[at]));
    }
  };
  for (const doc of source.documents) {
    if (doc.problem || !doc.target) continue;
    put(doc.target);
    for (const asset of doc.assets ?? []) put(asset.to);
  }
  for (const { dir, own } of source.subfolders ?? []) {
    if (own) continue;
    const there = await fs.readdir(fromPosix(source.root, dir)).catch(() => null);
    if (there === null) continue;
    const allowed = ours.get(keyOf(dir)) ?? new Set();
    const stranger = there.find((name) => !allowed.has(keyOf(name)));
    if (stranger !== undefined) throw new MigrationPause("taken", `子页面要放进的文件夹「${dir}」里已经有别的东西（计划之后才有的「${stranger}」）：重新计划`, [fromPosix(source.root, dir)]);
  }
}

// The old sidebar's order of each level of source `source` (plan.mjs `order`) written into its folder's order.json
// (<data>/folders/<folder id>/order.json, ../server/folder-order.mjs) with the files' ids (`ids`: key -> file id), the dirs of a
// workspace in a registered folder under its path there (`prefix`): each level's own list first, then what the file listed
// there already. Resolves to the levels written.
async function writeOrder(data, bare, source, ids, prefix) {
  const file = path.join(data, "folders", bare, "order.json");
  let stored = null;
  try {
    stored = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {}
  const dirs = stored?.dirs && typeof stored.dirs === "object" && !Array.isArray(stored.dirs) ? { ...stored.dirs } : {};
  const strings = (value) => (Array.isArray(value) ? value.filter((each) => typeof each === "string" && each) : []);
  let written = 0;
  for (const level of source.order ?? []) {
    const dir = [prefix, level.dir].filter(Boolean).join("/");
    const docs = level.docs.map((key) => ids.get(key)).filter(Boolean);
    const folders = strings(level.folders);
    if (!docs.length && !folders.length) continue;
    const had = dirs[dir] && typeof dirs[dir] === "object" ? dirs[dir] : {};
    dirs[dir] = {
      docs: [...new Set([...docs, ...strings(had.docs)])],
      folders: [...new Set([...folders, ...strings(had.folders)])],
    };
    written++;
  }
  if (!written) return { written: 0 };
  const sorted = Object.fromEntries(Object.entries(dirs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, `${JSON.stringify({ version: 1, dirs: sorted }, null, 2)}\n`, { sync: true });
  return { written };
}

async function stepVerify(record, ctx) {
  for (const source of record.sources) {
    await subfoldersInTheWay(source);
    const facts = factsOf(record, source);
    for (const [index, doc] of source.documents.entries()) {
      if (doc.problem) continue;
      await ctx.step(`verify:${source.index}:${index}`);
      const dir = stagingOf(record, source, index);
      const staged = await fs.readFile(path.join(dir, "doc.html")).catch(() => null);
      const text = staged?.toString("utf8") ?? "";
      const oldBytes = await fs.readFile(fromPosix(source.root, doc.html)).catch(() => null);
      // Written since the plan (an Agent, the old runtime): what was staged is no longer what it is: a plan made again.
      if (oldBytes && sha256Of(oldBytes) !== doc.sha256) throw new MigrationPause("changed", `「${doc.title}」在计划之后又被改过：重新运行 gallery migrate 做一份新计划`, [fromPosix(source.root, doc.html)]);
      const old = oldBytes?.toString("utf8") ?? null;
      const problems = [];
      if (!staged || sha256Of(staged) !== doc.converted.sha256) problems.push("hash");
      if (!isGalleryFile(text, doc.nativeId)) problems.push("format");
      // The text outside the places a conversion writes the same, each reference leading where it led (the review of 4a, M7).
      if (old !== null) problems.push(...checkConversion(old, text, facts(doc), { renamed: Boolean(doc.converted.renamed) }));
      // Each version: its name its text's hash, a Gallery file of the document's Native ID (what history's preview and restore read).
      const history = path.join(dir, "history");
      for (const name of (await fs.readdir(history).catch(() => [])).filter((each) => each.endsWith(".html"))) {
        const version = await fs.readFile(path.join(history, name), "utf8");
        if (!name.includes(`-${hashOf(version)}.`) || !isGalleryFile(version, doc.nativeId)) problems.push(`history ${name}`);
      }
      const target = fromPosix(source.root, doc.target);
      const there = await fs.readFile(target).catch(() => null);
      if (there && sha256Of(there) !== doc.converted.sha256) throw new MigrationPause("taken", `「${doc.name}」这个名字被别的文件占了（计划之后才有的）：重新计划`, [target]);
      if (problems.length) throw new MigrationPause("verify", `「${doc.title}」没通过验证：${problems.slice(0, 5).join("、")}`, [fromPosix(source.root, doc.html)]);
    }
    // The web links' Markdown: the staged file the plan's, its name still free.
    if (source.weblinks?.name) {
      await ctx.step(`verify:${source.index}:weblinks`);
      const staged = await fs.readFile(stagedWebLinks(record, source)).catch(() => null);
      const target = fromPosix(source.root, source.weblinks.target);
      if (!staged || sha256Of(staged) !== source.weblinks.sha256) throw new MigrationPause("verify", `网页链接的新文件「${source.weblinks.name}」没通过验证`, [target]);
      const there = await fs.readFile(target).catch(() => null);
      if (there && sha256Of(there) !== source.weblinks.sha256) throw new MigrationPause("taken", `「${source.weblinks.name}」这个名字被别的文件占了（计划之后才有的）：重新计划`, [target]);
    }
  }
}

// The favorites' entries named anew (favorites.json), under the default sidebar's lock (what changeFavorites writes under): a
// migrated document's entry (its workspace's own plain slug in the list of that workspace's sidebar, ~<ws id>/<slug> in
// another's) becomes ~fp-<folder>/<file id> (shared/favorites.mjs FOLDER_ENTRY: kept by every reader and writer of the list);
// the list of a workspace migrated whose sidebar was the default one goes to the list of the default one now (the old runtime's
// workspace in the data folder).
async function renameFavorites(record, ctx, ids) {
  const file = path.join(record.places.data, "favorites.json");
  if (!(await exists(file))) return { renamed: 0 }; // none: no lock taken (nor its folder made)
  return withOutlineLock(async () => {
    const text = await fs.readFile(file, "utf8").catch(() => null);
    if (text === null) return { renamed: 0 };
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return { renamed: 0 };
    }
    if (!value || typeof value.workspaces !== "object" || Array.isArray(value.workspaces)) return { renamed: 0 };
    const byWs = new Map();
    for (const source of record.sources) {
      if (source.kind !== "workspace" || !ids.folder.get(source.index)) continue;
      const map = new Map();
      for (const doc of liveOf(source)) if (ids.files.get(doc.key)) map.set(doc.slug, `~${ids.folder.get(source.index)}/${ids.files.get(doc.key)}`);
      for (const ws of idsOfSource(source)) byWs.set(ws, { map, source });
    }
    let renamed = 0;
    const lists = {};
    for (const [owner, list] of Object.entries(value.workspaces)) {
      if (!Array.isArray(list)) continue;
      lists[owner] = list.map((entry) => {
        if (typeof entry !== "string") return entry;
        const foreign = FOREIGN.exec(entry);
        const hit = foreign ? byWs.get(foreign[1])?.map.get(foreign[2]) : byWs.get(owner)?.map.get(entry);
        if (hit) renamed++;
        return hit ?? entry;
      });
    }
    // A migrated default workspace's list: to the default one's list now.
    const internal = workspaceId(ctx.internal);
    for (const { source } of new Set(byWs.values())) {
      if (!source.default) continue;
      for (const ws of idsOfSource(source)) {
        if (!lists[ws]) continue;
        lists[internal] = [...new Set([...(lists[internal] ?? []), ...lists[ws]])];
        delete lists[ws];
      }
    }
    await writeAtomic(file, `${JSON.stringify({ ...value, workspaces: lists }, null, 2)}\n`, { sync: true });
    return { renamed };
  });
}

// 批注 `staged` (a file) put where `target` keeps a document's: there already, merged by note id (theirs where both have one,
// as document-states.mjs merges two records' 批注); where either does not read as a list, the staged one kept beside it.
// Resolves to null (put), { merged: n } or { beside: <file> }.
async function putAnnotations(staged, target, id, io) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await io.copyFile(staged, target, fs.constants.COPYFILE_EXCL);
    return null;
  } catch (error) {
    if (error.code !== "EEXIST") throw pauseOf(error, target) ?? new MigrationPause("error", errorSaid(error), [target]);
  }
  const read = async (file) => {
    try {
      return JSON.parse((await fs.readFile(file, "utf8")).replace(/^﻿/, ""));
    } catch {
      return undefined;
    }
  };
  const [mine, theirs] = [await read(target), await read(staged)];
  const listOf = (value) => (Array.isArray(value) ? value : Array.isArray(value?.annotations) ? value.annotations : null);
  const [a, b] = [listOf(mine), listOf(theirs)];
  if (a && b) {
    const known = new Set(a.filter((item) => typeof item?.id === "string").map((item) => item.id));
    const added = b.filter((item) => !(typeof item?.id === "string" && known.has(item.id)));
    if (added.length) await writeAtomic(target, `${JSON.stringify(Array.isArray(mine) ? [...a, ...added] : { ...mine, annotations: [...a, ...added] }, null, 2)}\n`, { sync: true });
    return { merged: added.length };
  }
  const beside = path.join(path.dirname(target), `annotations.migrated-${id}.json`);
  await io.copyFile(staged, beside, fs.constants.COPYFILE_EXCL).catch((error) => {
    if (error.code !== "EEXIST") throw pauseOf(error, beside) ?? error;
  });
  return { beside };
}

async function stepCommit(record, ctx) {
  const { io, files, states, progress } = ctx;
  const data = record.places.data;
  const done = await readJournal(data, record.id);
  const once = async (key, task) => {
    if (done.has(key)) return done.get(key);
    await ctx.step(`commit:${key}`);
    const result = (await task()) ?? null;
    await journal(data, record.id, key, result);
    done.set(key, result);
    return result;
  };
  // Nothing of the commit done yet: what the start checked, checked again (holding the locks now), and the digest (one begun
  // goes on: its sources are half taken away by it).
  if (!done.size) {
    const blocked = await blockersOf(record, { data });
    if (blocked.length) throw new MigrationPause(blocked[0].code, blocked[0].message, [], blocked[0]);
    if ((await digestOf(record)) !== record.digest) throw new MigrationPause("changed", "计划之后，旧文档或它们的状态又被改过（可能是 Agent 或 Gallery 写的）：重新运行 gallery migrate 做一份新计划");
    for (const source of record.sources) await subfoldersInTheWay(source);
  }
  await sweepTemps(record);
  // Each workspace written down as being migrated before anything of it is taken away (the review of 4a, H3).
  for (const source of record.sources) {
    if (source.kind === "workspace") await once(`mark:${source.index}`, () => markMigrated(data, source.root, record.id, { state: "committing", aliases: source.aliases ?? [] }));
  }
  const ids = { folder: new Map(), files: new Map() };
  const count = record.sources.reduce((total, source) => total + liveOf(source).length, 0);
  let placed = 0;
  for (const source of record.sources) {
    const live = source.documents.map((doc, index) => ({ doc, index })).filter(({ doc }) => !doc.problem);
    if (!live.length && source.kind !== "workspace") continue;
    if (source.kind === "workspace") await once(`close:${source.index}`, () => ctx.closeWorkspace(source.root, { holding: true, ...spellingsOf(source) }));
    for (const { doc, index } of live) {
      await once(`place:${source.index}:${index}`, () => placeFile(path.join(stagingOf(record, source, index), "doc.html"), fromPosix(source.root, doc.target), doc.converted.sha256, io, { modified: doc.modified }));
      for (const [at, asset] of doc.assets.entries()) {
        await once(`asset:${source.index}:${index}:${at}`, async () => placeAsset(asset));
      }
      placed++;
      await progress({ step: "commit", done: placed, count, doc: doc.title });
    }
    async function placeAsset(asset) {
      const original = fromPosix(source.root, asset.from);
      const from = (await exists(original)) ? original : backupOf(record, source, asset.from);
      const sha256 = sha256Of(await fs.readFile(from));
      return placeFile(from, fromPosix(source.root, asset.to), sha256, io, { modified: asset.modified });
    }
    // Its web links as one Markdown file in its folder, never over a file there (the staging made again from the plan where it is gone).
    if (source.weblinks?.name) {
      await once(`weblinks:${source.index}`, async () => {
        if (!(await exists(stagedWebLinks(record, source)))) await stageWebLinks(record, source);
        return placeFile(stagedWebLinks(record, source), fromPosix(source.root, source.weblinks.target), source.weblinks.sha256, io);
      });
    }
    const facts = factsOf(record, source);
    // Document `doc`'s staging there (a run after the staging was lost: made again from its source, or from the backup's copy).
    const ensureStaged = async (doc, index) => {
      if (await exists(path.join(stagingOf(record, source, index), "staged.json"))) return;
      const here = await fs.readFile(fromPosix(source.root, doc.html)).catch(() => null);
      await stageDocument(record, source, index, doc, facts, here && sha256Of(here) === doc.sha256 ? source.root : backupFiles(record, source));
    };
    // Before anything of document `doc` is taken away, the files it became checked where they are (the review of 4a, H5): its
    // new file of the hash it was put there with (or made again with: `reconverted`; or a Gallery file of its Native ID: written
    // since by its user), each attachment's new copy of its bytes. One gone: put back by a --run (`putBack`), else paused
    // `new-file`; one of other bytes: paused `new-file`. Nothing taken away either way.
    const ensureNew = async (doc, index) => {
      const target = fromPosix(source.root, doc.target);
      const there = await fs.readFile(target).catch(() => null);
      const hashes = [doc.converted.sha256, done.get(`reconverted:${source.index}:${index}`)?.sha256].filter(Boolean);
      if (!there) {
        if (!ctx.putBack) throw new MigrationPause("new-file", `新文件「${doc.target}」不见了（迁移停下以后被删掉或挪走了）：旧文件都还在原处，什么都没删。运行 gallery migrate --run ${record.id} 会把它放回去再接着做`, [target]);
        await ensureStaged(doc, index);
        await placeFile(path.join(stagingOf(record, source, index), "doc.html"), target, doc.converted.sha256, io, { modified: doc.modified });
      } else if (!hashes.includes(sha256Of(there)) && !isGalleryFile(there.toString("utf8"), doc.nativeId)) {
        throw new MigrationPause("new-file", `新文件「${doc.target}」不是迁移放进去的那份了（被别的文件换掉了）：旧文件都还在原处，什么都没删。把它挪开以后运行 gallery migrate --run ${record.id}，迁移会把它放回去`, [target]);
      } else await syncFile(target).catch(() => {});
      for (const asset of doc.assets) {
        const to = fromPosix(source.root, asset.to);
        const copy = await fs.readFile(to).catch(() => null);
        const originals = [await fs.readFile(fromPosix(source.root, asset.from)).catch(() => null), await fs.readFile(backupOf(record, source, asset.from)).catch(() => null)].filter(Boolean).map(sha256Of);
        if (!copy) {
          if (!ctx.putBack) throw new MigrationPause("new-file", `附件的新位置「${asset.to}」上没有文件了：旧文件都还在原处，什么都没删。运行 gallery migrate --run ${record.id} 会把它放回去再接着做`, [to]);
          await placeAsset(asset);
        } else if (!originals.includes(sha256Of(copy))) {
          throw new MigrationPause("new-file", `附件的新位置「${asset.to}」上的文件和原来的不一样：旧文件都还在原处，什么都没删。把它挪开以后运行 gallery migrate --run ${record.id}`, [to]);
        } else await syncFile(to).catch(() => {});
      }
    };
    // What the commit takes away: each file only once its backup's copy is checked. One written since its backup (by a program
    // that is not Gallery: Gallery's own writers wait for the commit's locks) is never taken away unread: the document's source
    // converted again (checked as at the verify step, its new file written over the one this commit placed, which nothing
    // else wrote; the newer old source kept in the backup too), a picture taken away where its new copy is what it is now, any
    // other left where it is and said (result.changed).
    const removing = async (relative, doc, index) => {
      const file = fromPosix(source.root, relative);
      const bytes = await fs.readFile(file).catch((error) => (error.code === "ENOENT" ? null : Promise.reject(pauseOf(error, file) ?? new MigrationPause("error", errorSaid(error), [file]))));
      if (bytes === null) return null;
      const kept = await fs.readFile(backupOf(record, source, relative)).catch(() => null);
      const sha256 = sha256Of(bytes);
      if (kept && sha256Of(kept) === sha256) {
        await removeFile(file, io);
        return null;
      }
      if (doc && relative === doc.html) {
        await reconvert(doc, index, bytes, (await fs.stat(file).catch(() => null))?.mtimeMs ?? null);
        await removeFile(file, io);
        return "converted";
      }
      const asset = doc?.assets.find((each) => each.from === relative);
      const copy = asset ? await fs.readFile(fromPosix(source.root, asset.to)).catch(() => null) : null;
      if (copy && sha256Of(copy) === sha256) {
        await removeFile(file, io);
        return null;
      }
      // The old layout's own files (gallery.json, .gallery/…, the global things): never left behind (the folder would be an old
      // workspace still), the newer copy kept in the backup beside the first.
      if (!doc) {
        const saved = `${backupOf(record, source, relative)}.changed-${Date.now()}`;
        await fs.mkdir(path.dirname(saved), { recursive: true });
        await writeAtomic(saved, bytes, { sync: true });
        await removeFile(file, io);
        return "saved";
      }
      return "kept";
    };
    // `modified`: the changed old file's time, which the new file written again keeps (as placeFile's).
    const reconvert = async (doc, index, bytes, modified) => {
      const target = fromPosix(source.root, doc.target);
      const there = await fs.readFile(target).catch(() => null);
      const text = bytes.toString("utf8");
      const made = convertDocument(text, facts(doc));
      const fine = there && sha256Of(there) === doc.converted.sha256 && !made.problem && isGalleryFile(made.text, doc.nativeId)
        && !checkConversion(text, made.text, facts(doc), { renamed: Boolean(doc.converted.renamed) }).length;
      if (!fine) throw new MigrationPause("changed", `「${doc.title}」在迁移的中途被别的程序改过，改过的内容没法自动转换：它的旧文件还在原处，处理后再运行 gallery migrate --run ${record.id}`, [fromPosix(source.root, doc.html)]);
      const saved = `${backupOf(record, source, doc.html)}.changed-${Date.now()}`;
      await writeAtomic(saved, bytes, { sync: true });
      await journal(data, record.id, `reconverted:${source.index}:${index}`, { sha256: sha256Of(Buffer.from(made.text, "utf8")) });
      done.set(`reconverted:${source.index}:${index}`, { sha256: sha256Of(Buffer.from(made.text, "utf8")) });
      await writeAtomic(target, made.text, { sync: true });
      await keepTime(target, modified);
    };
    for (const { doc, index } of live) {
      await once(`remove:${source.index}:${index}`, async () => {
        await ensureStaged(doc, index);
        await ensureNew(doc, index);
        const said = {};
        for (const relative of doc.remove) {
          const what = await removing(relative, doc, index);
          if (what) said[relative] = what;
        }
        for (const relative of [...doc.remove].sort((a, b) => b.length - a.length)) await removeEmpty(source.root, relative.slice(0, relative.lastIndexOf("/")));
        await pruneEmpty(fromPosix(source.root, `${doc.dir}/assets`));
        await removeEmpty(source.root, doc.dir);
        return Object.keys(said).length ? { changed: said } : null;
      });
    }
    if (source.kind === "workspace") {
      await once(`remove-workspace:${source.index}`, async () => {
        const linked = [];
        const list = await workspaceRemovals(source, { linked });
        const saved = [];
        for (const relative of list) if ((await removing(relative, null)) === "saved") saved.push(relative);
        for (const relative of [...list].sort((a, b) => b.length - a.length)) if (relative.includes("/")) await removeEmpty(source.root, relative.slice(0, relative.lastIndexOf("/")));
        // .gallery/ whole: its folders left empty taken away; what is left in it is what a link reaches (left where it is).
        await pruneEmpty(path.join(source.root, GALLERY_FOLDER));
        for (const relative of ["components", "pages", "extensions", "preferences"]) await pruneEmpty(fromPosix(source.root, relative));
        const left = [];
        await filesUnder(path.join(source.root, GALLERY_FOLDER), { links: left }).then((rest) => left.push(...rest)).catch(() => {});
        return { left: left.slice(0, 50).map((each) => `${GALLERY_FOLDER}/${each}`), ...(saved.length ? { saved: saved.slice(0, 50) } : {}), ...(linked.length ? { linked: linked.slice(0, 50) } : {}) };
      });
    }
    // Its folder: the workspace registered as a local folder; one in a registered folder is that one's. A folder registered
    // meanwhile over it (after the commit's check): not registered, said (result.unregistered), its documents taken as files
    // opened by themselves so that their state is kept.
    let folderId = source.folder?.id ?? null;
    let refused = null;
    if (source.register === "add") {
      const said = await once(`folder:${source.index}`, async () => {
        const planned = bareFolderId(source.folder.id);
        try {
          // Nested pages kept as a collection (below): the folder registered with no column of its own, the collection showing it
          // (9.7's 8: 真实目录登记但不重复展示; shared/folders.mjs collectionIn); the default folder's always its column (我的文档).
          const hidden = source.collection && !source.default ? { collection: source.collection.id } : {};
          const added = await addFolder(source.root, { file: path.join(data, "folders.json"), newId: () => planned, ...hidden });
          return { id: added.id, root: added.root };
        } catch (error) {
          if (error.refusal) return { id: null, refused: error.refusal.reason ?? "refused", root: error.refusal.root ?? null };
          throw pauseOf(error) ?? error;
        }
      });
      folderId = said?.id ?? null;
      if (said?.refused) refused = said;
    }
    if (folderId) ids.folder.set(source.index, folderId);
    const folderRoot = source.register === "add" ? (done.get(`folder:${source.index}`)?.root ?? source.root) : source.folder?.root ?? null;
    const loose = (doc) => !folderId && (doc.loose || (source.register === "add" && refused));
    const bare = folderId ? bareFolderId(folderId) : null;
    if (bare && folderRoot) files.knowRoot(bare, folderRoot);
    if ((bare && folderRoot) || live.some(({ doc }) => loose(doc))) {
      const told = await once(`files:${source.index}`, async () => {
        const map = {};
        for (const { doc } of live) {
          if (!bare && !loose(doc)) continue;
          const target = fromPosix(source.root, doc.target);
          const relative = bare ? toPosix(path.relative(folderRoot, target)) : target;
          const bytes = await fs.readFile(target);
          const stat = await fs.stat(target, { bigint: true });
          const record = await files.register({ folderId: bare, relativePath: relative, evidence: { ...statEvidence(stat), ...contentEvidence(bytes, path.basename(target)) }, format: "gallery-html", fileId: doc.fileId, created: doc.created });
          // Registered before (the server's scan of the folder, or a run stopped after it): its record keeps its id, the old
          // document's creation time put on it.
          if (doc.created && record.created !== doc.created) await files.update(record.fileId, { created: doc.created });
          map[doc.key] = record.fileId;
        }
        await files.flush?.();
        return map;
      });
      for (const [key, fileId] of Object.entries(told ?? {})) ids.files.set(key, fileId);
      // Each document's state where its file id keeps it.
      for (const { doc, index } of live) {
        const fileId = ids.files.get(doc.key);
        if (!fileId) continue;
        await once(`state:${source.index}:${index}`, async () => {
          await ensureStaged(doc, index);
          const paths = states.for(fileId);
          const staged = stagingOf(record, source, index);
          const said = {};
          if (await exists(path.join(staged, "history"))) {
            await fs.mkdir(paths.history, { recursive: true });
            for (const name of await fs.readdir(path.join(staged, "history"))) {
              await io.copyFile(path.join(staged, "history", name), path.join(paths.history, name), fs.constants.COPYFILE_EXCL).catch((error) => {
                if (error.code !== "EEXIST") throw pauseOf(error) ?? error;
              });
            }
          }
          if (await exists(path.join(staged, "annotations.json"))) {
            const put = await putAnnotations(path.join(staged, "annotations.json"), paths.annotations, record.id, io);
            if (put) said.annotations = put;
          }
          for (const [name, kind] of [["rewrites", "rewrites"], ["dropped-annotations", "droppedAnnotations"]]) {
            if (await exists(path.join(staged, name))) await fs.cp(path.join(staged, name), paths[kind], { recursive: true, force: false, errorOnExist: false });
          }
          return Object.keys(said).length ? said : null;
        });
      }
      // The old sidebar's order of each level (the subpages' folders included): the folder's order.json, with the files' ids; the
      // folder's runtime, open already (the server's scan after addFolder), told to read it again (`orderWritten`: it writes the
      // file whole from what it read, ../server/folder-order.mjs). A file opened by itself has no order.
      if (bare && source.order?.length) {
        await once(`order:${source.index}`, async () => {
          const prefix = source.register === "within" && folderRoot ? toPosix(path.relative(folderRoot, source.root)) : "";
          return writeOrder(data, bare, source, ids.files, prefix);
        });
        await Promise.resolve().then(() => ctx.orderWritten?.(folderId)).catch(() => {});
      }
      // A plan made before 0.5.0's subpages (docs/folders.md "Migration"): the old sidebar's nesting as a collection (3b's
      // workbench.json), its items by file id with a hint each to find it again. A plan made now has no `collection`.
      if (source.collection && bare) {
        await once(`collection:${source.index}`, async () => {
          const toItem = (item) => {
            const fileId = ids.files.get(item.doc);
            if (!fileId) return null;
            const children = (item.children ?? []).map(toItem).filter(Boolean);
            const hint = hintFor(files, fileId);
            return { file: fileId, ...(hint ? { hint } : {}), ...(children.length ? { children } : {}) };
          };
          const items = source.collection.items.map(toItem).filter(Boolean);
          await changeCollections((value) => {
            if (value.list.some((each) => each.id === source.collection.id)) return {};
            value.list.push({ id: source.collection.id, title: source.collection.title, items });
            return {};
          }, { data });
          return { id: source.collection.id, items: items.length };
        });
      }
    }
    if (source.kind === "workspace") {
      for (const op of source.globals?.ops ?? []) {
        await once(`global:${source.index}:${op.key}`, async () => {
          const away = [];
          const did = await applyGlobalFromBackup(record, source, op, io, away);
          return { did, ...(away.length ? { away } : {}) };
        });
      }
    }
  }
  await once("favorites", () => renameFavorites(record, ctx, ids));
  for (const source of record.sources) {
    if (source.kind !== "workspace") continue;
    await once(`forget:${source.index}`, async () => {
      // Every spelling it was registered by (its aliases, or the same folder by its real path: the security review of 4a-2, H1).
      const spelt = new Set(rootsOfSource(source).map((root) => workspaceKey(root)));
      await updateRegistry((registry) => {
        const workspaces = registry.workspaces.filter((entry) => !spelt.has(workspaceKey(entry.root)) && !sameFolder(entry.root, source.root));
        return workspaces.length === registry.workspaces.length ? null : { ...registry, workspaces };
      }, { file: path.join(data, "workspaces.json") });
      await markMigrated(data, source.root, record.id, { state: "done", aliases: source.aliases ?? [] });
      await ctx.forgotten(source.root);
    });
  }
  return ids;
}

// A global op (./globals.mjs) done from the backup's copy of what it takes (the workspace's own copy is gone once the commit
// took it away; one run again after a stop finds it in the backup alone).
// What an op takes away from the new place (Gallery's own state of a page it replaces) is kept in <backup>/replaced/<source>/ and
// pushed on `away` ({ what, path, kept }: result.backupOnly's).
async function applyGlobalFromBackup(record, source, op, io, away = []) {
  // The backup's copy where it has one: what is left at the old place once the commit took the files away is what a link inside
  // reaches (left where it is: plan.mjs workspaceRemovals), never the thing itself (a pack copied from there was its links alone,
  // and on Windows a junction's copy paused the run: EPERM).
  const backed = await exists(fromPosix(backupFiles(record, source), op.from));
  const there = !backed && (await exists(fromPosix(source.root, op.from)));
  try {
    return await applyGlobal(there ? source.root : backupFiles(record, source), op, io, { aside: path.join(record.backup.root, "replaced", String(source.index)), away });
  } catch (error) {
    throw pauseOf(error) ?? new MigrationPause("error", errorSaid(error), op.to ? [op.to] : []);
  }
}

// ---------- the run ----------

/**
 * Migration `id` (planned: ./plan.mjs, written: ./store.mjs) run from where it stands to its end. `ctx`: { data, files (the
 * FileRegistry), states (the DocumentStateStore), internal (the old runtime's workspace in the data folder), documents (the
 * server's DocumentService: its whole(mount) held while the commit runs; none for a command), server (true: run in the server,
 * no lease taken), closeWorkspace(root, { roots, ids, holding }) (the server lets go of the old runtime of a workspace: `roots`
 * and `ids` every path and workspace id it is known by), reopenWorkspace(root, { roots, ids }) (and takes
 * it again: a run that stopped before its commit), forgotten(root) (after the registry no longer names it), orderWritten(folder
 * id) (after the folder's order.json is written: the server's runtime of it reads it again), recovering (a
 * start's recovery: a new file found gone is never put back), io (defaultIo), onStep(key) (the tests': throws to stop the run
 * there, as a process ended there would) }. Resolves to the record as it stands after (done, paused with `reason`, failed).
 */
export async function runMigration(id, options) {
  const data = options.data;
  let record = await readMigration(data, id);
  if (!record) throw Object.assign(new Error(`没有编号是 ${id} 的迁移`), { code: "MISSING" });
  if (record.status === "done" || record.status === "superseded") return record;
  // Planned in another data folder (GALLERY_DATA_DIR changed, the state file copied): never run here, its files and journal
  // being that folder's (the review of 4a).
  if (folderKey(record.places.data) !== folderKey(path.resolve(data))) {
    throw Object.assign(new Error(`迁移 ${id} 是在数据文件夹 ${record.places.data} 里计划的，现在 Gallery 用的数据文件夹是 ${path.resolve(data)}（GALLERY_DATA_DIR 换过）：用原来的数据文件夹运行 gallery migrate --run ${id}，或者在现在的数据文件夹里重新运行 gallery migrate 做一份新计划`), { code: "DATA_FOLDER" });
  }
  const owner = record.owner;
  // Its owner's run goes on: one of this process's, or its claim held (store.mjs runHeld: a process that ended, its number another
  // program's by now, holds nothing). claimRun below judges the claim again.
  if (record.status === "running" && owner && ((owner.pid !== process.pid && runHeld(data, id)) || (owner.pid === process.pid && active.has(owner.nonce)))) {
    throw Object.assign(new Error(`迁移 ${id} 正在别处运行（进程 ${owner.pid}）`), { code: "BUSY" });
  }
  const nonce = randomBytes(6).toString("hex");
  const release = await claimRun(data, id, nonce);
  active.add(nonce);
  const closed = [];
  try {
    record = (await readMigration(data, id)) ?? record; // as it is now that it is ours
    if (record.status === "done" || record.status === "superseded") return record;
    const ctx = {
      io: options.io ?? defaultIo,
      files: options.files,
      states: options.states,
      internal: options.internal,
      putBack: !options.recovering,
      closeWorkspace: options.closeWorkspace ?? (async () => null),
      forgotten: options.forgotten ?? (async () => null),
      orderWritten: options.orderWritten ?? null,
      step: async (key) => options.onStep?.(key),
      progress: async (value) => {
        record.progress = { ...value, at: new Date().toISOString() };
        const now = Date.now();
        if (!ctx.written || now - ctx.written > 400 || value.done === value.count) {
          ctx.written = now;
          await writeMigration(data, record);
        }
      },
    };
    record.status = "running";
    // `by` "workbench": asked by the migration card's 开始迁移 (the server's POST /__gallery/migrate from the card), else gallery migrate.
    record.owner = { pid: process.pid, nonce, via: options.server ? "server" : "command", started: new Date().toISOString(), ...(options.by === "workbench" ? { by: "workbench" } : {}) };
    record.reason = null;
    await writeMigration(data, record);
    const order = ["backup", "stage", "verify", "commit", "keep"];
    try {
      if (record.step === "plan") {
        // What the plan saw, checked again (a folder registered since, another migration's commit begun since: the review of 4a,
        // M2), then the digest.
        const blocked = await blockersOf(record, { data });
        if (blocked.length) throw new MigrationPause(blocked[0].code, blocked[0].message, [], blocked[0]);
        if ((await digestOf(record)) !== record.digest) throw new MigrationPause("changed", "计划之后，旧文档又被改过：重新运行 gallery migrate 做一份新计划");
        record.step = "backup";
      }
      // In the server, the old runtime of each workspace let go of before the backup (the review of 4a, M1), and before any
      // lock of the commit is taken, whatever the step the run begins at: its close waits for its edits to drain, which the
      // commit's whole(mount) would keep from ever happening (above).
      if (options.server && record.step !== "keep") {
        for (const source of record.sources) {
          if (source.kind !== "workspace") continue;
          await ctx.closeWorkspace(source.root, spellingsOf(source));
          closed.push(source);
        }
      }
      if (record.step === "commit" || record.step === "keep") await sweepTemps(record);
      for (let at = order.indexOf(record.step); at < order.length; at++) {
        record.step = order[at];
        await writeMigration(data, record);
        if (record.step === "backup") await stepBackup(record, ctx);
        else if (record.step === "stage") await stepStage(record, ctx);
        else if (record.step === "verify") await stepVerify(record, ctx);
        else if (record.step === "commit") record.ids = await underLocks(record, options, () => stepCommit(record, ctx));
        else if (record.step === "keep") await stepKeep(record, ctx);
      }
      // Done is never with a reason (the review of 4a: an overlap once rode on a done record): one set on the way is a bug.
      if (record.reason) throw new Error(`迁移做完了却带着暂停的原因（${record.reason.code}）`);
      record.status = "done";
      record.step = "keep";
      record.owner = null;
      record.progress = { step: "keep", done: 1, count: 1, at: new Date().toISOString() };
      await writeMigration(data, record);
      return record;
    } catch (error) {
      if (error?.crash) throw error; // the tests' end of a process: nothing written, as nothing would be
      const pause = pauseOf(error);
      record.status = pause ? "paused" : "failed";
      record.reason = pause
        ? { code: pause.code, message: pause.message, files: pause.files, ...(pause.extra?.id ? { id: pause.extra.id } : {}), ...(pause.extra?.documents ? { documents: pause.extra.documents } : {}), ...(pause.extra?.folders ? { folders: pause.extra.folders } : {}) }
        : { code: "error", message: errorSaid(error), files: error?.path ? [error.path] : [] };
      record.owner = null;
      // Stopped in its commit with nothing of it done (the journal empty): back at its plan step, so that a new plan
      // supersedes it (the review of 4a, M1: it was stuck at the commit for good), and its "committing" mark taken off
      // migrated.json, written by a process that ended before the journal had its line (the re-review of 4a: else the
      // folder is no workspace, and out of Gallery's sight, until a migration of it is done).
      if ((record.step === "commit" || record.step === "keep") && !(await readJournal(data, record.id)).size) {
        record.step = "plan";
        await unmarkMigrated(data, record.id).catch(() => {});
      }
      if (record.step !== "commit" && record.step !== "keep") {
        for (const source of closed) await options.reopenWorkspace?.(source.root, spellingsOf(source));
        await sweepTemps(record).catch(() => {});
      }
      await writeMigration(data, record);
      return record;
    }
  } finally {
    active.delete(nonce);
    await release();
  }
}

// The commit holding what it must (above): each workspace's documents' cross-process locks, the server's whole(mount) of each,
// a command's lease.
async function underLocks(record, options, task) {
  const data = record.places.data;
  const keys = [];
  const mounts = [];
  for (const source of record.sources) {
    if (source.kind !== "workspace") continue;
    const held = lockKeysOf(source.root, source.documents.map((doc) => doc.slug));
    mounts.push(held.mount);
    keys.push(...held.keys);
  }
  const release = options.server ? null : await takeLease(data);
  try {
    const whole = (at) => (at === mounts.length || !options.documents ? holdingLocks(data, keys, task) : options.documents.whole(mounts[at], () => whole(at + 1)));
    return await whole(0);
  } finally {
    await release?.();
  }
}

async function stepKeep(record, ctx) {
  const ids = record.ids ?? { folder: new Map(), files: new Map() };
  const folderOf = (index) => (ids.folder instanceof Map ? ids.folder.get(index) : ids.folder?.[index]) ?? null;
  const fileOf = (key) => (ids.files instanceof Map ? ids.files.get(key) : ids.files?.[key]) ?? null;
  // A run that begins at keep (stopped after the commit): the ids from the journal.
  const done = await readJournal(record.places.data, record.id);
  const map = [];
  for (const source of record.sources) {
    const folder = folderOf(source.index) ?? done.get(`folder:${source.index}`)?.id ?? source.folder?.id ?? null;
    const told = done.get(`files:${source.index}`) ?? {};
    for (const doc of liveOf(source)) {
      map.push({ old: fromPosix(source.root, doc.html), slug: doc.slug, workspace: source.workspaceId, path: fromPosix(source.root, doc.target), folder, fileId: fileOf(doc.key) ?? told[doc.key] ?? null, nativeId: doc.nativeId, title: doc.title, ...(doc.loose && !folder ? { loose: true } : {}) });
    }
  }
  // The documents registered by themselves (their folder not added): first in the sidebar's 临时文件 (src/shared/recent-files.mjs),
  // as a file the user opens is, so that they are found there after the migration as before 0.5.2 (the list names only what is opened).
  const looseIds = map.filter((each) => each.loose && each.fileId).map((each) => each.fileId);
  if (looseIds.length) await openedRecentAll(looseIds, { data: record.places.data, loose: () => ctx.files.records(null) }).catch(() => {});
  const linkNames = {};
  for (const source of record.sources) for (const [slug, name] of Object.entries(source.linkNames ?? {})) {
    const hit = map.find((each) => each.slug === slug && each.workspace === source.workspaceId);
    if (hit) linkNames[name] = hit.path;
  }
  // The history: each document's versions made new files and those left out (a version that would not convert: in the backup
  // alone).
  const versions = { kept: 0, dropped: 0, documents: [] };
  for (const source of record.sources) {
    for (const doc of liveOf(source)) {
      const staged = doc.state?.historyStaged ?? null;
      const planned = doc.state?.history?.versions ?? 0;
      const kept = staged?.kept ?? planned;
      const dropped = staged?.dropped ?? 0;
      versions.kept += kept;
      versions.dropped += dropped;
      if (dropped) versions.documents.push({ path: fromPosix(source.root, doc.target), dropped });
    }
  }
  // What is in the backup alone (what --clear takes away for good): the old trash, the versions that would not convert, the
  // reviews archived, the receipts and snapshots, the old 说明 page, what a global thing was not taken for (one there already).
  const backupOnly = [];
  for (const source of record.sources) {
    const at = (relative) => path.join(backupFiles(record, source), ...relative.split("/"));
    for (const op of source.globals?.ops ?? []) {
      if (op.action === "archive") backupOnly.push({ what: "trash", root: source.root, path: at(op.from), count: op.count ?? null });
      // A thing kept at the new place (planned, or found there by the commit), a pack's blocks and files merged over: the old
      // one in the backup alone (the re-review of 4a: a pack's conflicts were not listed, and --clear --yes lost them).
      else for (const each of await backupOnlyOfGlobal(op, done.get(`global:${source.index}:${op.key}`)?.did ?? null, backupFiles(record, source))) backupOnly.push({ root: source.root, ...each });
      // What the op took away from the new place and kept in the backup (a replaced page's own state, or the page itself written in the
      // moment between): the backup alone holds it.
      for (const each of done.get(`global:${source.index}:${op.key}`)?.away ?? []) backupOnly.push({ root: source.root, ...each });
    }
    const reviews = liveOf(source).filter((doc) => doc.state?.review);
    const pending = reviews.filter((doc) => doc.state.review === "pending").map((doc) => fromPosix(source.root, doc.target));
    if (reviews.length) backupOnly.push({ what: "review", root: source.root, path: at(`${GALLERY_FOLDER}/state/changes`), count: reviews.length, pending });
    const uncarried = liveOf(source).reduce((total, doc) => total + (doc.state?.receipts ?? 0) + (doc.state?.snapshots ?? 0), 0);
    if (uncarried) backupOnly.push({ what: "receipts", root: source.root, path: at(`${GALLERY_FOLDER}/state`), count: uncarried });
    for (const dir of source.instructions ?? []) backupOnly.push({ what: "instructions", root: source.root, path: at(dir) });
  }
  if (versions.dropped) backupOnly.push({ what: "history", count: versions.dropped, documents: versions.documents });
  const globals = record.sources.flatMap((source) => (source.globals?.ops ?? []).map((op) => ({
    what: op.what, from: op.from, to: op.to, action: op.action, did: done.get(`global:${source.index}:${op.key}`)?.did ?? null,
    ...(op.linked ? { linked: true } : {}),
    ...(op.action === "pack" ? { added: op.add, conflicts: op.conflicts } : {}),
    ...(op.action === "aside" || op.action === "instead" ? { id: op.id } : {}),
    // Not taken (globals.mjs): why, and the settings' members not taken.
    ...(op.why ? { why: op.why } : {}),
    ...(op.left?.length ? { left: op.left } : {}),
  })));
  record.result = {
    documents: map.length,
    map,
    linkNames,
    folders: record.sources.map((source) => ({ root: source.root, id: folderOf(source.index) ?? done.get(`folder:${source.index}`)?.id ?? source.folder?.id ?? null, register: source.register })).filter((each) => each.id || each.register !== "none"),
    // A workspace a local folder registered over it meanwhile kept from being one (its documents files opened by themselves).
    unregistered: record.sources.map((source) => ({ root: source.root, refused: done.get(`folder:${source.index}`)?.refused ?? null, over: done.get(`folder:${source.index}`)?.root ?? null })).filter((each) => each.refused),
    loose: map.filter((each) => each.loose).map((each) => each.path),
    collections: record.sources.filter((source) => source.collection && done.get(`collection:${source.index}`)).map((source) => ({ id: source.collection.id, title: source.collection.title })),
    // The old sidebar's nesting kept (plan.mjs): how many documents went into their page's folder as subpages, of each workspace
    // that had any, and whether its order was written (order.json).
    subpages: record.sources.filter((source) => source.tree?.nested).map((source) => ({ root: source.root, count: liveOf(source).filter((doc) => doc.parent).length, order: Boolean(done.get(`order:${source.index}`)?.written) })),
    globals,
    // The web links written as one Markdown file: { root, path, count, skipped } of each workspace that had any that read.
    weblinks: record.sources.filter((source) => source.weblinks?.name).map((source) => ({ root: source.root, path: fromPosix(source.root, source.weblinks.target), count: source.weblinks.count, skipped: source.weblinks.skipped.length })),
    packs: globals.filter((op) => op.action === "pack").map((op) => ({ to: op.to, added: op.added, conflicts: op.conflicts })),
    // 写作偏好 put beside what was there: switched off (`aside`), or switched on in the place of Gallery's own default (`instead`).
    preferences: globals.filter((op) => op.action === "aside" || (op.action === "instead" && (op.did === "instead" || op.did === "aside"))).map((op) => ({ from: op.from, to: op.to, id: op.id, off: op.action === "aside" || op.did === "aside" })),
    favorites: done.get("favorites") ?? null,
    history: versions,
    backupOnly,
    annotations: record.sources.flatMap((source) => liveOf(source).map((doc) => {
      const at = source.documents.indexOf(doc);
      const said = done.get(`state:${source.index}:${at}`)?.annotations ?? null;
      return said ? { path: fromPosix(source.root, doc.target), ...said } : null;
    })).filter(Boolean),
    // What a link reaches, left where it is (./plan.mjs): each document's, and the workspace's own.
    linked: record.sources.map((source) => ({ root: source.root, files: [...new Set([...liveOf(source).flatMap((doc) => doc.linked ?? []), ...(source.linked ?? []), ...(done.get(`remove-workspace:${source.index}`)?.linked ?? [])])].slice(0, 50) })).filter((each) => each.files.length),
    left: record.sources.map((source) => ({ root: source.root, gallery: done.get(`remove-workspace:${source.index}`)?.left ?? [] })).filter((each) => each.gallery.length),
    // Written by another program in the middle of the commit (above, stepCommit's removing): { root, files: { relative: "converted"
    // (the document's source converted again) | "kept" (left where it is) | "saved" (Gallery's own: its newer copy in the backup) } }.
    changed: record.sources.map((source) => ({
      root: source.root,
      files: Object.assign({}, ...source.documents.map((doc, index) => done.get(`remove:${source.index}:${index}`)?.changed ?? {}), Object.fromEntries((done.get(`remove-workspace:${source.index}`)?.saved ?? []).map((relative) => [relative, "saved"]))),
    })).filter((each) => Object.keys(each.files).length),
    backup: record.backup.root,
    places: { assets: record.places.assets, data: record.places.data },
    oneDrive: process.platform === "win32",
  };
  // What it left where it was (./leftovers.mjs, docs/folders.md "What the migration left"): the list written in its work folder,
  // how many of each old workspace's in the result. Optional: one that cannot be written is none (the folder's card then makes it
  // again from this record, as for a migration of before the list), never a reason to stop the run.
  record.result.leftovers = await writeLeftoverList(record).catch(() => []);
  delete record.ids;
  await fs.rm(path.join(workFolder(record.places.data, record.id), "staging"), { recursive: true, force: true }).catch(() => {});
}

/**
 * The migrations a process ended in the middle of (`running`, their process gone): one in its commit run on to its end (7.5's 6:
 * 先恢复或继续迁移，再正常启动编辑器), a new file found gone never put back by it (paused `new-file`: a --run does), one before
 * it paused `interrupted` (gallery migrate --run <id> goes on). `options`: runMigration's. Resolves to [{ id, status }].
 */
export async function recoverMigrations(options, records) {
  const out = [];
  for (const record of records) {
    if (record.status !== "running") continue;
    const owner = record.owner;
    if (owner && ((owner.pid !== process.pid && runHeld(options.data, record.id)) || (owner.pid === process.pid && active.has(owner.nonce)))) continue;
    if (folderKey(record.places.data) !== folderKey(path.resolve(options.data))) continue;
    if (record.step === "commit" || record.step === "keep") {
      const after = await runMigration(record.id, { ...options, recovering: true }).catch((error) => {
        if (error.code === "BUSY") return null;
        throw error;
      });
      if (after) out.push({ id: record.id, status: after.status });
    } else {
      record.status = "paused";
      record.reason = { code: "interrupted", message: "迁移进行到一半，进程停了：运行 gallery migrate --run 接着做", files: [] };
      record.owner = null;
      await writeMigration(options.data, record);
      out.push({ id: record.id, status: "paused" });
    }
  }
  return out;
}

