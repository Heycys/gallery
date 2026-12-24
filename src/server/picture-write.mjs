import { createHash, randomBytes } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { stampOfStat } from "../render/media-ref.mjs";
import { COPY_FILE, fileWords } from "../shared/file-language.mjs";
import { extensionOf, previewLimit, previewOf } from "../shared/format-rows.mjs";
import { said, saying } from "../shared/i18n/index.mjs";
import { JPEG_MOST, imageSize } from "../shared/image-size.mjs";
import { pictureKind } from "../shared/picture-bytes.mjs";
import { takeUploads } from "../transfer/uploads.mjs";
import { nameRefusal } from "./document-lifecycle.mjs";
import { moveNoReplace, namedPlainly, reachedPlainly, sweepBeside, writeWhole } from "./document-writes.mjs";
import { freeName } from "./folder-attachments.mjs";
import { goodLevel } from "./folder-entries.mjs";
import { inVersionStore } from "./folder-scan.mjs";
import { openStamped } from "./media-route.mjs";

// A picture turned or cropped in the workbench, written (docs/folders.md "A picture turned or cropped"): POST /__gallery/folder/picture
// of a folder's runtime, the one way Gallery writes a picture's file. The page makes the new file (features/preview/pictureEdit.ts) and
// uploads it as an import's (POST /__gallery/transfer/upload); this looks at what it is given and puts it in its place:
//
//   save   over the file, only while it is still the version the page showed (its stamp: another program's write since is never
//          written over), only by a file of the very format it holds, one frame, whole and within the limits a picture is shown by.
//          What it held before is kept first, byte for byte, in the data folder (below); not kept, nothing is written;
//   copy   beside it, <name> 副本.<extension> (创建副本's name for a file, " 2" after it when taken), never over anything;
//   undo   what a save kept put back, byte for byte, while the file is still what that save wrote.
//
// The token, the Host and the Origin are the runtime's own (edits.check, as every route of it). Here: a path of the folder, by its own
// names, through plain folders, the file itself no link; not a version store's (.git), not a file with another name (a hard link), not a
// read-only one; a file opened by itself (a preview grant, a loose file) has none of the three.

/** What a save keeps at most: the bytes of every folder's together, and how many; the newest always stays, the oldest go first. */
export const KEPT_BYTES = 512 * 1024 * 1024;
export const KEPT_COUNT = 200;
const KEPT_ID = /^p-[a-f0-9]{16}$/;
/** The extensions a picture of each format goes by, the first the one a copy is given where its original's is another's. */
const EXTENSIONS = { png: [".png"], jpeg: [".jpg", ".jpeg"], webp: [".webp"] };

const CHANGED = "这张图刚被别的程序改过，没有保存";
const GONE = "找不到这个文件";
const failure = (status, reason, message = null) => [status, { ok: false, reason, ...saying(message) }];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// What the disk refused, in the reader's words, or null (an error of another kind: thrown on).
function diskRefusal(error) {
  switch (error?.code) {
    case "LINKED": return failure(409, "readonly", "这个文件还有别的名字（硬链接），Gallery 只能看、不改它");
    case "FENCE": case "ENOENT": case "ENOTDIR": return failure(404, "missing", GONE);
    case "ENOSPC": return failure(409, "space", "磁盘空间不够，没有保存");
    case "EROFS": return failure(409, "readonly", "这个文件夹不能写入，没有保存");
    case "EBUSY": case "EPERM": case "EACCES": return failure(409, "locked", "这张图正被别的程序占着，或者这里不让写入，没有保存");
    default: return null;
  }
}

/**
 * The pictures of folder `root` written (above). `folder`: its id (a kept original is its own alone), `data`: Gallery's data folder (the
 * originals in <data>/pictures/), `platform` (the disk's: store.platform), `single`: a file opened by itself (nothing written),
 * `settle(relatives)`: the folder told of what was written, as of a watcher's news; `keptBytes`, `keptCount`: the tests' other caps.
 */
export function createPictureWrites({ root, folder, data, platform = () => process.platform, single = false, settle = async () => {}, logger = console, keptBytes = KEPT_BYTES, keptCount = KEPT_COUNT }) {
  const directory = path.join(data, "pictures");
  // One at a time in a folder (two saves of one picture never between each other's look and write; the write looks again itself).
  let queue = Promise.resolve();
  const inTurn = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  // The picture at `relative` (posix) as it may be asked for: { target, row, name }, or a refusal.
  function placeOf(relative) {
    if (single) return { refused: failure(409, "readonly", "单独打开的文件只能看，不能在这里保存") };
    if (typeof relative !== "string" || !relative || !goodLevel(relative)) return { refused: failure(400, "path", "要文件夹里的一个文件的路径") };
    const row = previewOf(relative);
    if (!row?.sized) return { refused: failure(415, "kind", "这个文件不是图片") };
    if (inVersionStore(relative)) return { refused: failure(409, "readonly", "这个文件在版本库自己的文件夹里（例如 .git），Gallery 只能看、不改它") };
    return { target: path.join(root, ...relative.split("/")), row, name: path.posix.basename(relative) };
  }
  // Where the picture at `target` is now: itself, a plain file through plain folders by its own names, or null.
  const still = async (target) => {
    const stat = await fs.lstat(target).catch(() => null);
    if (!stat?.isFile()) return null;
    return (await reachedPlainly(root, target, { platform: platform() })) && (await namedPlainly(root, target, { platform: platform() })) ? target : null;
  };
  const fenced = async (target) => {
    if (!(await still(target))) throw Object.assign(new Error(`${target} is not the folder's`), { code: "FENCE" });
  };
  // The whole file at `target` read through one handle that is still it: { bytes, stamp }, "large", or null (none, or written as it was
  // read). Throws the disk's own word where another program holds it so that it cannot be read (never taken for changed).
  async function readPicture(target, row, name) {
    const opened = await openStamped(target, () => still(target));
    if (!opened) {
      await fs.open(target, "r").then((handle) => handle.close(), (error) => { if (error.code !== "ENOENT") throw error; });
      return null;
    }
    const { handle, before } = opened;
    try {
      if (previewLimit(row, { name, size: before.size })) return "large";
      const bytes = await handle.readFile();
      const after = await handle.stat();
      return bytes.length === before.size && stampOfStat(after) === stampOfStat(before) ? { bytes, stamp: stampOfStat(before) } : null;
    } finally {
      await handle.close().catch(() => {});
    }
  }
  // The new file of a request, out of the uploads (its temporary file gone after): { bytes, kind }, or a refusal. A picture of one of the
  // three formats, one frame, whole, within the limits a picture is shown by (a file no picture view would show is never made one).
  async function taken(upload, row) {
    let got = null;
    try {
      [got] = takeUploads([upload]) ?? [];
    } catch {
      return { refused: failure(400, "body", "新的图没有给") };
    }
    if (!got) return { refused: failure(410, "upload", "新的图没有传到，请再试一次") };
    try {
      const { size } = await fs.stat(got.file);
      if (previewLimit(row, { size })) return { refused: failure(413, "size", "改过的图太大了，没有保存") };
      const bytes = await fs.readFile(got.file);
      const kind = pictureKind(bytes);
      const measured = kind.format ? imageSize(bytes.subarray(0, JPEG_MOST)) : null;
      if (!kind.format || kind.animated || !kind.whole || !measured?.width) return { refused: failure(415, "picture", "传来的不是一张完整的图，没有保存") };
      if (previewLimit(row, { size, width: measured.width, height: measured.height })) return { refused: failure(413, "size", "改过的图太大了，没有保存") };
      return { bytes, kind };
    } finally {
      await fs.rm(got.file, { force: true }).catch(() => {});
    }
  }

  // ---------- what a save keeps: <data>/pictures/<id>.json ({ id, folder, path, at, size, was, wrote }) and <id>.original (its bytes) ----------
  const originalAt = (id) => path.join(directory, `${id}.original`);
  const wordsAt = (id) => path.join(directory, `${id}.json`);
  const forget = async (id) => {
    await fs.rm(wordsAt(id), { force: true }).catch(() => {});
    await fs.rm(originalAt(id), { force: true }).catch(() => {});
  };
  async function keep(relative, was, wrote) {
    const id = `p-${randomBytes(8).toString("hex")}`;
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    try {
      const handle = await fs.open(originalAt(id), "wx", 0o600);
      try {
        await handle.writeFile(was);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.writeFile(wordsAt(id), `${JSON.stringify({ id, folder, path: relative, at: Date.now(), size: was.length, was: sha256(was), wrote: sha256(wrote) })}\n`, { flag: "wx", mode: 0o600 });
    } catch (error) {
      await forget(id);
      throw error;
    }
    return id;
  }
  const readKept = async (id) => {
    try {
      const entry = JSON.parse(await fs.readFile(wordsAt(id), "utf8"));
      return entry?.id === id ? entry : null;
    } catch {
      return null;
    }
  };
  // The oldest gone past the caps (`newest` never), and an original whose words are gone (a process ended between the two).
  async function prune(newest) {
    const names = await fs.readdir(directory).catch(() => []);
    const entries = [];
    for (const name of names) {
      const id = /^(p-[a-f0-9]{16})\.(?:original|json)$/.exec(name)?.[1];
      if (!id || entries.some((entry) => entry.id === id)) continue;
      const stat = await fs.stat(originalAt(id)).catch(() => null);
      entries.push({ id, at: stat?.mtimeMs ?? 0, size: stat?.size ?? 0 });
    }
    entries.sort((a, b) => (a.id === newest ? -1 : b.id === newest ? 1 : b.at - a.at));
    let bytes = 0;
    for (const [at, entry] of entries.entries()) {
      bytes += entry.size;
      if (at > 0 && (at >= keptCount || bytes > keptBytes)) await forget(entry.id);
    }
  }

  async function save({ path: relative, stamp, upload }) {
    const place = placeOf(relative);
    const made = await taken(upload, place.row ?? previewOf("x.png"));
    if (place.refused || made.refused) return place.refused ?? made.refused;
    const { target, row, name } = place;
    if (typeof stamp !== "string" || !stamp) return failure(400, "stamp");
    if (!(await still(target))) return failure(404, "missing", GONE);
    if ((await fs.stat(target)).nlink > 1) return diskRefusal({ code: "LINKED" });
    if (!(await fs.access(target, fsSync.constants.W_OK).then(() => true, () => false))) return failure(409, "readonly", "这个文件是只读的，没有保存");
    const now = await readPicture(target, row, name);
    if (now === "large") return failure(413, "size", "这张图太大了，没有保存");
    if (!now || now.stamp !== stamp) return (await still(target)) ? failure(409, "changed", CHANGED) : failure(404, "missing", GONE);
    const held = pictureKind(now.bytes);
    if (!held.format || held.animated) return failure(415, "format", "这种图不能改原文件，可以另存为副本");
    if (held.format !== made.kind.format) return failure(415, "format", "改过的图和原来的格式不一样，没有保存");
    if (now.bytes.equals(made.bytes)) return [200, { ok: true, stamp, undo: null }];
    let kept;
    try {
      kept = await keep(relative, now.bytes, made.bytes);
    } catch (error) {
      logger.warn?.(`[gallery] ${relative}: the picture as it was could not be kept (${error.message})`);
      return failure(409, "keep", "原来的图没能留下一份，所以没有保存");
    }
    let written = false;
    try {
      written = await writeWhole(target, made.bytes, { expect: now.bytes, guard: () => fenced(target) });
    } finally {
      if (!written) await forget(kept);
    }
    if (!written) return failure(409, "changed", CHANGED);
    await prune(kept).catch(() => {});
    await settle([relative]);
    return [200, { ok: true, stamp: await stampNow(target), undo: kept }];
  }
  const stampNow = async (target) => fs.stat(target).then(stampOfStat, () => null);

  async function copy({ path: relative, upload }) {
    const place = placeOf(relative);
    const made = await taken(upload, place.row ?? previewOf("x.png"));
    if (place.refused || made.refused) return place.refused ?? made.refused;
    const dir = path.dirname(place.target);
    // Its folder, by its own names, through plain folders (the picture itself may be gone meanwhile: what is seen can still be kept).
    const inside = path.resolve(dir) === path.resolve(root) || ((await reachedPlainly(root, dir, { platform: platform() })) && (await namedPlainly(root, dir, { platform: platform() })));
    if (!inside || !(await fs.stat(dir).then((stat) => stat.isDirectory(), () => false))) return failure(404, "missing", "找不到这个文件夹");
    const own = extensionOf(place.name);
    const extension = EXTENSIONS[made.kind.format].includes(own) ? place.name.slice(place.name.length - own.length) : EXTENSIONS[made.kind.format][0];
    const stem = `${place.name.slice(0, place.name.length - own.length)}${fileWords(COPY_FILE)}`;
    const key = (name) => name.normalize("NFC").toLowerCase();
    for (let attempt = 0; attempt < 5; attempt++) {
      const names = new Set((await fs.readdir(dir)).map(key));
      const name = freeName(stem, extension, (each) => names.has(key(each)));
      const refused = nameRefusal(name);
      if (refused) return failure(409, "name", refused);
      const target = path.join(dir, name);
      await sweepBeside(target);
      const temp = path.join(dir, `.${name}.${process.pid}.${Date.now()}.${randomBytes(3).toString("hex")}.tmp`);
      try {
        const handle = await fs.open(temp, "wx");
        try {
          await handle.writeFile(made.bytes);
          await handle.sync();
        } finally {
          await handle.close();
        }
        await moveNoReplace(temp, target);
      } catch (error) {
        if (error.code === "EEXIST") continue; // its name taken since the look
        throw error;
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {});
      }
      const at = path.posix.dirname(relative);
      const beside = at === "." ? name : `${at}/${name}`;
      await settle([beside]);
      return [200, { ok: true, path: beside, name, stamp: await stampNow(target) }];
    }
    return failure(409, "taken", "没能另存：这个名字一直被占用");
  }

  async function undo({ path: relative, undo: id }) {
    const place = placeOf(relative);
    if (place.refused) return place.refused;
    const { target, row, name } = place;
    const kept = typeof id === "string" && KEPT_ID.test(id) ? await readKept(id) : null;
    const original = kept && kept.folder === folder && kept.path === relative ? await fs.readFile(originalAt(id)).catch(() => null) : null;
    if (!original || sha256(original) !== kept.was) return failure(404, "undo", "原来的图已经不在了，没法撤销");
    const now = await readPicture(target, row, name);
    if (now === null || now === "large" || sha256(now.bytes) !== kept.wrote) return (await still(target)) ? failure(409, "changed", said("「{0}」保存以后又被改过，没有撤销", name)) : failure(404, "missing", GONE);
    if (!(await writeWhole(target, original, { expect: now.bytes, guard: () => fenced(target) }))) return failure(409, "changed", said("「{0}」保存以后又被改过，没有撤销", name));
    await forget(id);
    await settle([relative]);
    return [200, { ok: true, stamp: await stampNow(target) }];
  }

  const HOW = { save, copy, undo };
  return {
    /** The answer ([status, body]) to a request's `body`: { how: "save", path, stamp, upload } | { how: "copy", path, upload } | { how: "undo", path, undo }. */
    async answer(body) {
      const run = Object.hasOwn(HOW, body?.how) ? HOW[body.how] : null;
      if (!run) return failure(400, "how");
      try {
        return await inTurn(() => run(body));
      } catch (error) {
        const refused = diskRefusal(error);
        if (!refused) throw error;
        return refused;
      }
    },
    /**
     * What may be written of the picture at `relative` (`stat` its lstat), told with its facts so that the picture view offers no more:
     * "save" (over it, and a copy), "copy" (a file with another name, a read-only one: beside it alone), or null (neither). Its format is
     * no part of it (the facts say that themselves).
     */
    async mayOf(relative, stat) {
      if (placeOf(relative).refused) return null;
      if (stat.nlink > 1) return "copy";
      return (await fs.access(path.join(root, ...relative.split("/")), fsSync.constants.W_OK).then(() => true, () => false)) ? "save" : "copy";
    },
  };
}
