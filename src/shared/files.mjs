import { createHash, randomBytes } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { UNSAID, lookAt, unsaidError } from "./there.mjs";

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Folder `folder` made where it is not there, and kept the owner's alone on POSIX (0o700: no other user lists it or reads
 * what is in it, whatever the rights of the files in it): one of this user's that lets others in has their rights taken
 * away; one of another user's is left as it is. On Windows it is made and nothing else (a folder of the user's profile,
 * %LOCALAPPDATA%\gallery, inherits the rights of the user, the system and the administrators). What Gallery keeps in the data
 * folder (keys.json, the settings, each custom page's kept versions, the net route's cache) asks it of the data folder
 * (./places.mjs globalFolderFor, ./net-keys.mjs; the gallery command as it starts, src/cli/gallery.mjs). Never throws: { tightened } or { skipped: why } (`platform`, `fsys`, `uid`: the tests').
 */
export function ownerOnlyFolder(folder, { platform = process.platform, fsys = fsSync, uid = process.getuid?.() } = {}) {
  try {
    fsys.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (platform === "win32") return { skipped: "windows" };
    const stat = fsys.statSync(folder);
    if ((stat.mode & 0o077) === 0) return { tightened: false };
    if (uid === undefined || stat.uid !== uid) return { skipped: "owner" };
    fsys.chmodSync(folder, stat.mode & 0o700);
    return { tightened: true };
  } catch (error) {
    return { skipped: error.code ?? "error" };
  }
}

// Write a sibling temp file, then rename it over the report. Windows can refuse the rename while
// another process (editor, antivirus, indexer) holds the file, so retry briefly before failing.
// With `expect`, the file must still hold exactly that text right before each rename attempt;
// otherwise nothing is written and the result is false. That is a check, not a lock: a writer
// that does not go through this service can still change the file between it and the rename.
// With `sync`, the temp file is flushed to the disk before it is renamed over (a crash right after the rename never leaves
// an empty or torn file in its place: the FileRegistry's shards). With `mode`, the temp file is made with it (0o600: the
// owner's alone on POSIX, the keys' file of the data folder), which the rename keeps; none, the system's default. A temp
// file with a mode is made new (its name random, "wx"): one there already would keep its own rights (a mode is given only
// to a file made), and the rename would carry them (the 3a security review's low). With `landed`, it is called right after the
// rename, nothing awaited between (never throwing: as src/server/document-writes.mjs writeWhole's, a mount's writeText made of this one).
// Whether file bytes `now` (null: no file) are text `expect` (null: no file), byte for byte.
const sameBytes = (now, expect) => (expect === null ? now === null : now !== null && now.equals(Buffer.from(expect)));

export async function writeAtomic(file, text, { expect, sync = false, mode = undefined, landed = null } = {}) {
  const own = mode === undefined ? "" : `.${randomBytes(4).toString("hex")}`;
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}${own}.tmp`);
  const flag = mode === undefined ? "w" : "wx";
  if (sync) {
    const handle = await fs.open(temp, flag, mode);
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
  } else await fs.writeFile(temp, text, mode === undefined ? undefined : { mode, flag });
  for (let attempt = 0; ; attempt++) {
    try {
      // Byte for byte: a file of bytes that read as no UTF-8 is never taken for a lossy reading of it (the reviews' F1 mid 2).
      if (expect !== undefined && !sameBytes(await fs.readFile(file).catch(() => null), expect)) {
        await fs.rm(temp, { force: true });
        return false;
      }
      await fs.rename(temp, file);
      landed?.();
      return true;
    } catch (error) {
      if (attempt >= 9 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) {
        await fs.rm(temp, { force: true });
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
}

/**
 * `from` moved to `to` (3p, the review's M1: Windows' rename writes over a file there, and a look before it leaves a gap), never
 * over anything there: a file by a hard link made at `to` (the system refuses one where a file is: EEXIST, at once, no gap) and
 * its old name then taken away (the same file, its inode and its time of making kept; a name that cannot be taken away, a file
 * another program holds, takes the new link away again and throws); a folder by a rename, which no system lets replace a folder
 * that holds anything (Windows refuses any folder there: said as EEXIST). Throws EEXIST where something is at `to`, EXDEV across
 * volumes (a hard link is one volume's), the disk's error else. A disk of no hard links (FAT, exFAT, some network shares: EPERM, ENOTSUP, ENOSYS, EINVAL,
 * EMLINK or EISDIR from the link): looked at, then renamed (the gap said here, not closed). Here in src/shared/ since 5a-E (写作偏好's
 * rename, src/shared/preference-documents.mjs); src/server/document-writes.mjs hands it on.
 *
 * Each name a file's move takes away is the file linked, looked at right before (the GPT cross-check of 2026-12-13, S3-6: the
 * old name tried again for up to 1.8 s while another program holds it, and the new name taken away again when it never lets go):
 * its volume and inode the same as the new name's (a bigint stat's: the file index on Windows). The old name another file by
 * then (a program's save renamed over it meanwhile) stays, and the move is done all the same (the new name holds the file moved):
 * resolves to { left: "changed" } then, both there (src/server/document-lifecycle.mjs moveAcross says it as `kept: "changed"`;
 * other callers leave the new file to the folder's scan); one gone by then (taken away by that program) is the move done too.
 * Given up, the new name is taken away only while it is still the file linked and the old name holds it as well; another file
 * there by then (a program's, put at the free name) stays, and the error is thrown all the same. A disk that gives no inode
 * (0: some network shares) is told by size and time of last write alone. What a look cannot close is the moment between it and
 * the unlink (docs/folders.md "Not yet"). Resolves to undefined when moved cleanly.
 *
 * Every look has three answers (docs/folders.md "Three answers"): a name the disk does not say of is not free, not gone and no other file.
 * It is asked again as long as a held name is tried again. The new name never said: the file is the one looked at before the link,
 * while the old name still is; the old name never said: given up, by the count of the file's names (one more than before: both are
 * there, and the new one goes). "UNSAID" thrown then, one name left. Only where neither name can be looked at are both left.
 */
export async function moveNoReplace(from, to) {
  const taken = () => Object.assign(new Error(`EEXIST: something is at ${to}`), { code: "EEXIST" });
  const look = (target) => lookAt(target, { bigint: true });
  const pause = (attempt) => new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
  // `act` until it answers something else than UNSAID, for as long as a held name is tried.
  const said = async (act) => {
    for (let attempt = 0; ; attempt++) {
      const answer = await act();
      if (answer !== UNSAID || attempt >= 9) return answer;
      await pause(attempt);
    }
  };
  // Whether something is at the new name (thrown where that is not said: nothing done yet).
  const there = async () => {
    const now = await said(() => look(to));
    if (now === UNSAID) throw unsaidError(to);
    return now !== null;
  };
  const before = await said(() => look(from));
  if (before === UNSAID) throw unsaidError(from);
  if (before === null) throw Object.assign(new Error(`ENOENT: no such file or directory, ${from}`), { code: "ENOENT" });
  if (before.isDirectory()) {
    if (await there()) throw taken();
    try {
      return await fs.rename(from, to);
    } catch (error) {
      const now = ["EPERM", "ENOTEMPTY", "EEXIST"].includes(error.code) ? await look(to) : null;
      if (now !== null && now !== UNSAID) throw taken();
      throw error;
    }
  }
  try {
    await fs.link(from, to);
  } catch (error) {
    if (error.code === "EEXIST" || error.code === "EXDEV") throw error;
    if (!["EPERM", "ENOTSUP", "ENOSYS", "EINVAL", "EMLINK", "EISDIR"].includes(error.code)) throw error;
    if (await there()) throw taken();
    return fs.rename(from, to); // no hard links here: renamed after a look
  }
  // The file linked: what the new name holds right after the link. None there by then (taken away at once): the move not
  // done, the old name left as it is. Not said: the file there was before the link, if the old name holds it still.
  let linked = await said(() => look(to));
  if (linked === null) throw Object.assign(new Error(`ENOENT: ${to} gone right after it was linked`), { code: "ENOENT" });
  if (linked === UNSAID) {
    const now = await said(() => look(from));
    if (now === UNSAID) throw unsaidError(to);
    if (now === null) return undefined;
    if (!sameFile(before, now)) return { left: "changed" };
    linked = before;
  }
  // What name `file` holds now: "linked" (the file moved; `names`: how many names it has), "gone", "other" (another file) or "unsaid".
  const holds = async (file) => {
    const now = await look(file);
    if (now === UNSAID) return { is: "unsaid" };
    if (now === null) return { is: "gone" };
    return sameFile(linked, now) ? { is: "linked", names: now.nlink } : { is: "other" };
  };
  for (let attempt = 0; ; attempt++) {
    const old = (await holds(from)).is;
    if (old === "gone") return undefined; // taken away by another program: the new name is the file's
    if (old === "other") return { left: "changed" }; // another file at the old name now: never taken away
    let failed;
    try {
      if (old === "unsaid") throw unsaidError(from);
      return await fs.unlink(from);
    } catch (error) {
      failed = error;
    }
    if (attempt < 9 && failed.code === "ENOENT") continue; // gone between the look and the unlink: looked at again
    if (attempt < 9 && ["EBUSY", "EPERM", "EACCES", "UNSAID"].includes(failed.code)) {
      await pause(attempt);
      continue;
    }
    // Given up: the new name taken away while it is still the file linked and the old name holds it too (one of the two not said: by the
    // names the file has, one more than before the link).
    const [made, back] = [await holds(to), await holds(from)];
    const both = (one, other) => one.is === "linked" && (other.is === "linked" || (other.is === "unsaid" && one.names > before.nlink));
    if (both(made, back) || both(back, made)) {
      for (let again = 0; again < 10; again++) {
        const gone = await fs.unlink(to).then(() => true, (error) => error.code === "ENOENT");
        if (gone) break;
        await pause(again);
      }
    } else if (made.is === "linked" && back.is === "gone") return undefined;
    else if (made.is === "linked" && back.is === "other") return { left: "changed" };
    throw failed;
  }
}

// Whether bigint lstats `a` and `b` are of one file: its volume and inode; where a disk gives no inode (0: some network shares),
// its size and time of last write, all a look can tell there (docs/folders.md "Not yet").
function sameFile(a, b) {
  if (!a || !b || a.isDirectory() || b.isDirectory()) return false;
  if (a.ino && b.ino) return a.dev === b.dev && a.ino === b.ino;
  return a.size === b.size && a.mtimeNs === b.mtimeNs;
}
