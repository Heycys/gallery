import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform, Writable } from "node:stream";
import { PURPOSE, resolveResource } from "../core/resources.mjs";
import { keptName } from "../editor/media-store.mjs";
import { diskFiles } from "../shared/disk-files.mjs";
import { IMPORT_LIMIT } from "../shared/import-types.mjs";
import { sameIdentity } from "../shared/same-file.mjs";

// The pictures a Markdown or HTML file of the disk shows, found where it says they are (import-pictures, the user's 2026-12-17:
// 导入 .md 带相对路径图片; docs/folders.md "Importing", "Pictures of the disk"): what gallery import and the desktop app's 导入 hand the
// server by the file's path (POST …/folder/import { path }) read the pictures beside it, and nothing else of the disk.
//   - Only the file's own folder and the folders in it: an address is resolved by the ResourceResolver's relative rule
//     (src/core/resources.mjs resolveResource, the file's folder its root as well as its base, read on the disk: diskFiles), so a
//     path that leaves the folder (`../x.png`), a drive, a UNC path, a NUL, a ":" (an NTFS stream), a device's name, a part ending in
//     a dot or a space, a secret's folder (.git, .ssh, .env…) or Gallery's own data folders are refused by their words, and a
//     symbolic link or a junction whose real path leaves the folder by the disk (its real path, `fs.realpathSync.native`, held to
//     the folder's real path). A leading "/" is from the file's folder, as the import always read one (no page's site root there).
//   - Only pictures: an extension a page shows as a picture (png, jpg, jpeg, gif, webp, avif, svg, ico), and bytes that say so
//     (media-store.mjs keptName's reading of an upload's, the first 512 bytes): a text file named x.png is no picture, read no
//     further.
//   - Each at most `each` bytes, all of them together at most `total` and `most` pictures (the import's own limits: a file of 5 GB,
//     an import of 1000 files: DISK_PICTURES), one picture named by several addresses counted once.
//   - Read only: a picture kept is copied, once, into the import's scratch folder while it is hashed (pictureCopy), and the document
//     is written with that copy (the bytes named are the bytes written), read through a handle that must be the very file checked
//     (its volume and file id, `same`: a link or another file put in its place after the check is refused, nothing of it read).
//     The file and the pictures are never written, moved or touched.
// What is refused is said by its reason (the page's notes: noteOf, its `reason` too), never read; the document keeps an empty picture
// block in its place (the placeholder a reader of the page fills in later: the import's one rule for a picture not brought in). A full
// path of this computer's (a drive's, a UNC path, a file: address) is never read either, wherever it points: only relative addresses
// are (`absolute`). The file itself is taken by its real path (a link to a Markdown file elsewhere: the pictures of the folder it
// is really in), which must be there (none: every picture refused, as not there).

/** The limits of the pictures of one file: each picture's bytes, all of them together, how many. */
export const DISK_PICTURES = Object.freeze({ each: IMPORT_LIMIT, total: IMPORT_LIMIT, most: 1000 });

const NO_HASH = "0".repeat(64);
/** Whether `head` (a file's first bytes, 512 of them) are a picture's a page shows (PNG, JPEG, GIF, WebP, AVIF, SVG, ICO), by its bytes as an upload is read. */
export function pictureBytes(head) {
  try {
    keptName("image", NO_HASH, head, "");
    return true;
  } catch {
    return false;
  }
}

/** The first 512 bytes of `file` (fewer for a smaller one). */
export function headOf(file) {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(512);
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, 512, 0));
  } finally {
    fs.closeSync(fd);
  }
}

const fold = (value) => (process.platform === "win32" || process.platform === "darwin" ? value.toLowerCase() : value);
// Why the resolver refused an address, in the words of the notes (noteOf): one out of the folder, one of another type, or none
// there to read (a secret's folder, a stream, a drive, another scheme: said as not found, nothing of the disk told).
const REASONS = { outside: "outside", escape: "outside", type: "type" };
/** Whether address `value` is a full path of a computer's (a drive's, a UNC path, a file: address): never read, said so. */
export const absoluteAddress = (value) => /^(?:[a-z]:[\\/]|\\\\|file:)/i.test(String(value ?? "").trim());

/**
 * The pictures of file `file` (a Markdown or HTML file of the disk, by its path): `find(address)` (an address as the document
 * writes it: its query and fragment, its %-escapes, a backslash or a leading "/") answers { file (its real path), name (its file's
 * name), target (its path from the file's folder), size, id (its volume and file id: pictureCopy's `same`) } for a picture that may
 * be read, else { refused } (`missing`, `outside`, `type`,
 * `size`, `many`, `absolute`). `limits`: DISK_PICTURES' shape; `files`: the disk (diskFiles; a test's own).
 */
export function diskPictures(file, { limits = DISK_PICTURES, files = diskFiles } = {}) {
  let own;
  try {
    own = fs.realpathSync.native(path.resolve(file));
  } catch {
    return () => ({ refused: "missing" });
  }
  const folder = path.dirname(own);
  // The file's folder its resource root and its base: the relative rule (resourceRule: a source right at its root is a folder's).
  const place = Object.freeze({ fileId: null, baseDir: folder, resourceRoot: folder, sourcePath: own, relativePath: path.basename(own) });
  const kept = new Map(); // a real path (folded) -> its answer
  let count = 0;
  let bytes = 0;
  return (address) => {
    if (absoluteAddress(address)) return { refused: "absolute" };
    const value = String(address ?? "").trim().replace(/^\/(?!\/)/, ""); // a leading "/" from the file's folder ("//host" stays a host's)
    const resolved = resolveResource(place, value, PURPOSE.picture, files);
    if (!resolved.allowed || !resolved.path) return { refused: REASONS[resolved.reason] ?? "missing" };
    const real = resolved.path;
    if (kept.has(fold(real))) return kept.get(fold(real));
    let answer;
    try {
      const stat = fs.lstatSync(real, { bigint: true });
      const size = Number(stat.size);
      if (!stat.isFile()) answer = { refused: "missing" };
      else if (size > limits.each) answer = { refused: "size" };
      else if (!pictureBytes(headOf(real))) answer = { refused: "type" };
      else if (count + 1 > limits.most || bytes + size > limits.total) answer = { refused: "many" };
      else {
        count += 1;
        bytes += size;
        answer = { file: real, name: path.basename(real), target: resolved.target, size, id: Object.freeze({ dev: String(stat.dev), ino: String(stat.ino) }) };
      }
    } catch {
      answer = { refused: "missing" };
    }
    kept.set(fold(real), answer);
    return answer;
  };
}

/**
 * What the import says of a picture `address` refused for `reason` (diskPictures' and the upload set's): the note's words. `kept`:
 * its address stays as written (an HTML block kept as written, a picture a Markdown page keeps as its Markdown); `dropped`: it was
 * in a paragraph's words and is left out; else the document holds an empty picture block in its place.
 */
export function noteOf(address, reason, { kept = false, dropped = false } = {}) {
  const left = kept ? "照原样留着" : dropped ? "没有带进来" : "留成空的图片块";
  if (reason === "outside") return `图片 ${address} 不在文件所在的文件夹里（只带同一文件夹和子文件夹里的图片）：${left}`;
  if (reason === "absolute") return `图片 ${address} 写的是完整路径（只带文件所在文件夹和子文件夹里、按相对路径写的图片）：${left}`;
  if (reason === "type") return `${address} 不是图片：${left}`;
  if (reason === "size") return `图片 ${address} 太大（最多 5GB）：${left}`;
  if (reason === "many") return `图片太多（一个文件最多带 ${DISK_PICTURES.most} 张，共 5GB）：${address} ${left}`;
  return `找不到图片 ${address}：${left}`;
}

/** Whether a picture refused for `reason` is one out of the folder (`outside`, a full path: `absolute`), not one not there: the toast says them apart. */
export const awayReason = (reason) => reason === "outside" || reason === "absolute";

// Whether open file `stat` (a handle's, bigint) is the file `same` names (diskPictures' id: its volume and file id, as strings, exact past 2^53) and a file.
const sameFile = (stat, same) => stat.isFile() && (!same || sameIdentity(`${stat.dev}:${stat.ino}`, `${same.dev}:${same.ino}`));
const changed = () => Object.assign(new Error("the picture changed after it was checked"), { reason: "missing" });

/**
 * Picture `from` read once: its sha256 (hex) and its first 512 bytes, and, given `scratch` (the import's folder of its own), a
 * copy of it there, written while it is read (the document is written with the copy: the bytes named are the bytes kept). At most
 * `limit` bytes (more: the read refused, the copy taken away). `same`: the file diskPictures checked (its `id`), the handle read
 * from refused when it is another (a link or a file put at the path since: nothing read). Resolves to { hash, head, file (the
 * copy, or `from` itself) }.
 */
export async function pictureCopy(from, { scratch = null, limit = IMPORT_LIMIT, same = null } = {}) {
  const hash = createHash("sha256");
  const heads = [];
  let read = 0;
  const through = new Transform({
    transform(chunk, _encoding, done) {
      read += chunk.length;
      if (read > limit) return done(Object.assign(new Error("too large"), { reason: "size" }));
      if (heads.reduce((sum, part) => sum + part.length, 0) < 512) heads.push(chunk.subarray(0, 512));
      hash.update(chunk);
      done(null, chunk);
    },
  });
  const handle = await fs.promises.open(from, "r");
  try {
    if (!sameFile(await handle.stat({ bigint: true }), same)) throw changed();
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
  const copy = scratch ? path.join(scratch, `picture-${randomUUID()}`) : null;
  try {
    await pipeline(handle.createReadStream(), through, copy ? fs.createWriteStream(copy, { flags: "wx" }) : nowhere());
  } catch (error) {
    if (copy) await fs.promises.rm(copy, { force: true }).catch(() => {});
    throw error;
  }
  return { hash: hash.digest("hex"), head: Buffer.concat(heads).subarray(0, 512), file: copy ?? from };
}
// A stream that keeps nothing (a picture hashed with no scratch folder to copy it into).
const nowhere = () => new Writable({ write(_chunk, _encoding, done) { done(); } });

/**
 * A picture diskPictures found (`found`), as the import's readers take a file of the set (import.mjs diskContext): its bytes and
 * its file read through a handle that must be the file checked (pictureCopy's `same`), the file a copy in the import's scratch
 * folder, made once.
 */
export function pictureSource(found) {
  let copied = null;
  return {
    name: found.name,
    size: found.size,
    read() {
      const fd = fs.openSync(found.file, "r");
      try {
        if (!sameFile(fs.fstatSync(fd, { bigint: true }), found.id)) throw changed();
        return fs.readFileSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    },
    head: () => null, // the copy's (import.mjs reads it there)
    file: (scratch) => (copied ??= pictureCopy(found.file, { scratch, same: found.id }).then((copy) => copy.file)),
  };
}
