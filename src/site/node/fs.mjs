// An in-memory disk behind Node's fs: what Gallery's server uses of it (src/site/build.mjs puts this in the place of node:fs and
// node:fs/promises). POSIX names, inodes, hard and symbolic links, watchers told as fs.watch tells them. A file may be left on the
// site and fetched the first time it is read (`remote`): an asynchronous read waits for it, a synchronous one asks for it with the worker standing still.
import { Buffer } from "./buffer.mjs";
import { EventEmitter } from "./events.mjs";
import path from "./path.mjs";
import { Readable, Writable } from "./stream.mjs";

const S = { dir: 0o040000, file: 0o100000, link: 0o120000 };
let inodes = 1;
const born = () => { const now = Date.now(); return { ino: inodes++, nlink: 1, atimeMs: now, mtimeMs: now, ctimeMs: now, birthtimeMs: now }; };
const makeDir = (mode = 0o755) => ({ kind: "dir", mode, children: new Map(), ...born() });
const makeFile = (data = new Uint8Array(0), mode = 0o644) => ({ kind: "file", mode, data, ...born() });
const root = makeDir();

export const constants = {
  F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4,
  O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 0o100, O_EXCL: 0o200, O_TRUNC: 0o1000, O_APPEND: 0o2000, O_NOFOLLOW: 0o400000, O_NONBLOCK: 0o4000, S_IFMT: 0o170000,
};

const NUMBERS = { ENOENT: -2, EEXIST: -17, ENOTDIR: -20, EISDIR: -21, EINVAL: -22, ENOTEMPTY: -39, EBADF: -9, ELOOP: -40, EPERM: -1 };
const WORDS = { ENOENT: "no such file or directory", EEXIST: "file already exists", ENOTDIR: "not a directory", EISDIR: "illegal operation on a directory", EINVAL: "invalid argument", ENOTEMPTY: "directory not empty", EBADF: "bad file descriptor", ELOOP: "too many symbolic links encountered", EPERM: "operation not permitted" };
const failure = (code, call, file) => Object.assign(new Error(`${code}: ${WORDS[code]}, ${call}${file === undefined ? "" : ` '${file}'`}`), { code, errno: NUMBERS[code], syscall: call, path: file });

const textOf = (file) => {
  if (typeof file === "string") return file;
  if (file instanceof URL) return decodeURIComponent(file.pathname);
  if (file instanceof Uint8Array) return Buffer.from(file).toString("utf8");
  throw new TypeError(`The "path" argument must be of type string. Received ${file === null ? "null" : typeof file}`);
};

// ---------- the tree ----------

/** Where `file` leads: { node (null: none there), parent, name, at (its path with no link in it) }. */
function walk(file, { follow = true, call = "stat" } = {}) {
  const written = path.resolve(textOf(file));
  let parts = written.split("/").filter(Boolean);
  let hops = 0;
  let node = root;
  let parent = null;
  let name = "";
  let at = "";
  for (let i = 0; i < parts.length; i++) {
    if (node.kind !== "dir") throw failure("ENOTDIR", call, written);
    parent = node;
    name = parts[i];
    const next = parent.children.get(name) ?? null;
    const last = i === parts.length - 1;
    if (!next) {
      if (!last) throw failure("ENOENT", call, written);
      return { node: null, parent, name, at: `${at}/${name}` };
    }
    if (next.kind === "link" && (!last || follow)) {
      if (++hops > 40) throw failure("ELOOP", call, written);
      const target = path.resolve(at || "/", next.target);
      parts = [...target.split("/").filter(Boolean), ...parts.slice(i + 1)];
      i = -1; node = root; parent = null; name = ""; at = "";
      continue;
    }
    node = next;
    at = `${at}/${name}`;
  }
  return { node, parent, name, at: at || "/" };
}
const there = (file, call, options) => {
  const found = walk(file, { ...options, call });
  if (!found.node) throw failure("ENOENT", call, textOf(file));
  return found;
};

class Stats {
  constructor(node) {
    Object.assign(this, {
      dev: 1, ino: node.ino, mode: S[node.kind] | node.mode, nlink: node.nlink, uid: 501, gid: 20, rdev: 0, blksize: 4096,
      size: sizeOf(node), atimeMs: node.atimeMs, mtimeMs: node.mtimeMs, ctimeMs: node.ctimeMs, birthtimeMs: node.birthtimeMs,
    });
    this.blocks = Math.ceil(this.size / 512);
  }
  get atime() { return new Date(this.atimeMs); }
  get mtime() { return new Date(this.mtimeMs); }
  get ctime() { return new Date(this.ctimeMs); }
  get birthtime() { return new Date(this.birthtimeMs); }
  isFile() { return (Number(this.mode) & constants.S_IFMT) === S.file; }
  isDirectory() { return (Number(this.mode) & constants.S_IFMT) === S.dir; }
  isSymbolicLink() { return (Number(this.mode) & constants.S_IFMT) === S.link; }
  isFIFO() { return false; }
  isSocket() { return false; }
  isBlockDevice() { return false; }
  isCharacterDevice() { return false; }
}
const sizeOf = (node) => (node.kind === "file" ? node.data?.length ?? node.remote.size : node.kind === "link" ? node.target.length : 4096);
function statsOf(node, { bigint = false } = {}) {
  const stats = new Stats(node);
  if (!bigint) return stats;
  for (const key of Object.keys(stats)) stats[key] = BigInt(Math.round(stats[key]));
  for (const key of ["atime", "mtime", "ctime", "birthtime"]) stats[`${key}Ns`] = BigInt(Math.round(node[`${key}Ms`] * 1000)) * 1000n;
  return stats;
}
export class Dirent {
  constructor(name, node, parentPath) { this.name = name; this.parentPath = parentPath; this.path = parentPath; this.kind = node.kind; }
  isFile() { return this.kind === "file"; }
  isDirectory() { return this.kind === "dir"; }
  isSymbolicLink() { return this.kind === "link"; }
  isFIFO() { return false; }
  isSocket() { return false; }
  isBlockDevice() { return false; }
  isCharacterDevice() { return false; }
}

// ---------- the watchers ----------

const watchers = new Set();
const polled = new Map(); // path -> Map(listener -> { interval, last })
/** Told of every change ({ type, path }), before the watchers: the site's own ear (src/site/browser/server.mjs). */
export const heard = new Set();
function tell(type, at) {
  for (const hear of heard) hear(type, at);
  for (const watcher of watchers) watcher.hear(type, at);
  if (polled.has(at)) for (const each of polled.get(at).values()) each.look();
}
export class FSWatcher extends EventEmitter {
  constructor(at, file, recursive, listener) {
    super();
    Object.assign(this, { at, file, recursive });
    if (listener) this.on("change", listener);
    watchers.add(this);
  }
  hear(type, changed) {
    if (changed === this.at) { if (this.file) queueMicrotask(() => watchers.has(this) && this.emit("change", type, path.basename(changed))); return; }
    const from = this.at === "/" ? "/" : `${this.at}/`;
    if (!changed.startsWith(from)) return;
    const name = changed.slice(from.length);
    if (!this.recursive && name.includes("/")) return;
    setTimeout(() => watchers.has(this) && this.emit("change", type, name), 0);
  }
  close() { if (watchers.delete(this)) this.emit("close"); }
  ref() { return this; }
  unref() { return this; }
}
export function watch(file, options, listener) {
  if (typeof options === "function") [options, listener] = [{}, options];
  const { node, at } = there(file, "watch");
  return new FSWatcher(at, node.kind === "file", Boolean(options?.recursive), listener);
}
const NONE = () => Object.assign(Object.create(Stats.prototype), { dev: 0, ino: 0, mode: 0, nlink: 0, size: 0, mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0 });
export function watchFile(file, options, listener) {
  if (typeof options === "function") [options, listener] = [{}, options];
  const at = path.resolve(textOf(file));
  const now = () => { try { return statsOf(there(at, "stat").node); } catch { return NONE(); } };
  const each = { last: now(), look() { const next = now(); const { last } = each; if (next.mtimeMs === last.mtimeMs && next.ino === last.ino && next.size === last.size) return; each.last = next; setTimeout(() => listener(next, last), 0); } };
  if (!polled.has(at)) polled.set(at, new Map());
  polled.get(at).set(listener, each);
  return { ref() {}, unref() {} };
}
export function unwatchFile(file, listener) {
  const at = path.resolve(textOf(file));
  if (listener) polled.get(at)?.delete(listener);
  else polled.delete(at);
}

// ---------- what is asked of it, at once ----------

const encodingOf = (options) => (typeof options === "string" ? options : options?.encoding ?? null);
const as = (bytes, options) => { const encoding = encodingOf(options); return encoding && encoding !== "buffer" ? bytes.toString(encoding) : bytes; };
const bytesOf = (value, encoding) => (typeof value === "string" ? Buffer.from(value, encoding ?? "utf8") : value instanceof Uint8Array ? value : ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(String(value)));
const touched = (node) => { const now = Date.now(); node.mtimeMs = node.mtimeMs >= now ? node.mtimeMs + 0.01 : now; node.ctimeMs = node.mtimeMs; };

/** A file's bytes. One left on the site is fetched as it is read (readFile, a stream: they wait for it); by a synchronous read, with a request this
 *  worker stands still for. */
function bytesHere(node, file) {
  if (node.kind === "dir") throw failure("EISDIR", "read");
  if (!node.data) {
    const request = new XMLHttpRequest();
    request.open("GET", node.remote.url, false);
    request.responseType = "arraybuffer";
    request.send();
    if (request.status !== 200) throw failure("EIO", "read", file);
    node.data = new Uint8Array(request.response);
  }
  return node.data;
}
export function readFileSync(file, options) {
  if (typeof file === "number") return as(Buffer.from(bytesHere(handleOf(file).node, file)), options);
  return as(Buffer.from(bytesHere(there(file, "open").node, file)), options);
}

function opened(file, flags = "r", mode = 0o666) {
  const given = typeof flags === "number" ? flags : null;
  const write = given === null ? /[wa+]/.test(flags) : (given & 3) !== 0;
  const create = given === null ? /[wa]/.test(flags) : Boolean(given & constants.O_CREAT);
  const only = given === null ? flags.includes("x") : Boolean(given & constants.O_EXCL);
  const empty = given === null ? flags.includes("w") : Boolean(given & constants.O_TRUNC);
  const append = given === null ? flags.includes("a") : Boolean(given & constants.O_APPEND);
  const found = walk(file, { call: "open", follow: !only });
  if (found.node && only && create) throw failure("EEXIST", "open", textOf(file));
  if (!found.node) {
    if (!create) throw failure("ENOENT", "open", textOf(file));
    found.node = makeFile(undefined, mode & 0o777 & ~0o022);
    found.parent.children.set(found.name, found.node);
    touched(found.parent);
    tell("rename", found.at);
  } else if (found.node.kind === "dir" && write) throw failure("EISDIR", "open", textOf(file));
  else if (empty && write && sizeOf(found.node)) { found.node.data = new Uint8Array(0); touched(found.node); }
  return { node: found.node, at: found.at, write, append, place: 0, changed: false };
}
const handles = new Map();
let numbers = 10;
const handleOf = (number) => { const handle = handles.get(number); if (!handle) throw failure("EBADF", "read"); return handle; };
export function openSync(file, flags, mode) { const number = numbers++; handles.set(number, opened(file, flags, mode)); return number; }
export function closeSync(number) { const handle = handleOf(number); handles.delete(number); if (handle.changed) tell("change", handle.at); }
function readFrom(handle, target, offset = 0, length = target.byteLength - offset, position = null) {
  const data = bytesHere(handle.node, handle.at);
  const from = position === null || position === undefined || position === -1 ? handle.place : Number(position);
  const part = data.subarray(from, from + length);
  new Uint8Array(target.buffer, target.byteOffset, target.byteLength).set(part, offset);
  if (from === handle.place && (position === null || position === undefined || position === -1)) handle.place += part.length;
  return part.length;
}
function writeTo(handle, bytes, position = null) {
  const data = handle.node.data ?? new Uint8Array(0);
  const from = handle.append ? data.length : position ?? handle.place;
  const next = new Uint8Array(Math.max(data.length, from + bytes.length));
  next.set(data);
  next.set(bytes, from);
  handle.node.data = next;
  if (position === null) handle.place = from + bytes.length;
  handle.changed = true;
  touched(handle.node);
  return bytes.length;
}
export function readSync(number, target, offset, length, position) {
  if (offset && typeof offset === "object") ({ offset = 0, length, position = null } = offset);
  return readFrom(handleOf(number), target, offset, length, position);
}
export const writeSync = (number, value, offset, length, position) => (typeof value === "string" ? writeTo(handleOf(number), Buffer.from(value), offset ?? null) : writeTo(handleOf(number), value.subarray(offset ?? 0, (offset ?? 0) + (length ?? value.length)), position ?? null));
export const fstatSync = (number, options) => statsOf(handleOf(number).node, options);
export const fsyncSync = () => {};
export const ftruncateSync = (number, length = 0) => { const { node } = handleOf(number); const next = new Uint8Array(length); next.set(node.data.subarray(0, length)); node.data = next; touched(node); };

export function writeFileSync(file, value, options) {
  const { flag = "w", mode } = typeof options === "object" && options ? options : {};
  if (typeof file === "number") return void writeTo(handleOf(file), bytesOf(value, encodingOf(options)));
  const handle = opened(file, flag, mode);
  writeTo(handle, bytesOf(value, encodingOf(options)).slice());
  tell("change", handle.at);
}
export const appendFileSync = (file, value, options) => writeFileSync(file, value, { ...(typeof options === "object" ? options : { encoding: options }), flag: "a" });
export function statSync(file, options = {}) {
  try {
    return statsOf(there(file, "stat").node, options ?? {});
  } catch (error) {
    if (options?.throwIfNoEntry === false && error.code === "ENOENT") return undefined;
    throw error;
  }
}
export function lstatSync(file, options = {}) {
  try {
    return statsOf(there(file, "lstat", { follow: false }).node, options ?? {});
  } catch (error) {
    if (options?.throwIfNoEntry === false && error.code === "ENOENT") return undefined;
    throw error;
  }
}
export const existsSync = (file) => { try { return walk(file).node !== null; } catch { return false; } };
export const accessSync = (file) => void there(file, "access");
export const realpathSync = (file) => there(file, "realpath").at;
realpathSync.native = realpathSync;
export function readdirSync(file, options) {
  const { withFileTypes = false, recursive = false } = typeof options === "object" && options ? options : {};
  const { node, at } = there(file, "scandir");
  if (node.kind !== "dir") throw failure("ENOTDIR", "scandir", textOf(file));
  const shown = textOf(file).replace(/(?<=.)\/+$/, "");
  const found = [];
  const list = (folder, prefix) => {
    for (const [name, child] of [...folder.children].sort(([a], [b]) => (a < b ? -1 : 1))) {
      found.push(withFileTypes ? new Dirent(name, child, prefix ? `${shown}/${prefix}` : shown) : prefix ? `${prefix}/${name}` : name);
      if (recursive && child.kind === "dir") list(child, prefix ? `${prefix}/${name}` : name);
    }
  };
  void at;
  list(node, "");
  return found;
}
export function mkdirSync(file, options) {
  const { recursive = false, mode = 0o777 } = typeof options === "object" && options ? options : { mode: options };
  const target = path.resolve(textOf(file));
  if (!recursive) {
    const { node, parent, name, at } = walk(target, { call: "mkdir" });
    if (node) throw failure("EEXIST", "mkdir", textOf(file));
    parent.children.set(name, makeDir(mode & ~0o022));
    touched(parent);
    return void tell("rename", at);
  }
  let first;
  let at = "";
  for (const part of target.split("/").filter(Boolean)) {
    at += `/${part}`;
    const found = walk(at, { call: "mkdir" });
    if (found.node?.kind === "dir") continue;
    if (found.node) throw failure(at === target ? "EEXIST" : "ENOTDIR", "mkdir", textOf(file));
    found.parent.children.set(found.name, makeDir(mode & ~0o022));
    touched(found.parent);
    tell("rename", found.at);
    first ??= at;
  }
  return first;
}
function taken({ node, parent, name, at }) {
  parent.children.delete(name);
  node.nlink--;
  touched(parent);
  tell("rename", at);
}
export function unlinkSync(file) {
  const found = there(file, "unlink", { follow: false });
  if (found.node.kind === "dir") throw failure("EPERM", "unlink", textOf(file));
  taken(found);
}
export function rmdirSync(file, options) {
  if (options?.recursive) return rmSync(file, { recursive: true });
  const found = there(file, "rmdir", { follow: false });
  if (found.node.kind !== "dir") throw failure("ENOTDIR", "rmdir", textOf(file));
  if (found.node.children.size) throw failure("ENOTEMPTY", "rmdir", textOf(file));
  taken(found);
}
export function rmSync(file, { recursive = false, force = false } = {}) {
  let found;
  try {
    found = there(file, "rm", { follow: false });
  } catch (error) {
    if (force && ["ENOENT", "ENOTDIR"].includes(error.code)) return;
    throw error;
  }
  if (found.node.kind === "dir" && !recursive) throw Object.assign(failure("EISDIR", "rm", textOf(file)), { code: "ERR_FS_EISDIR" });
  taken(found);
}
export function renameSync(from, to) {
  const old = there(from, "rename", { follow: false });
  const next = walk(to, { call: "rename", follow: false });
  if (next.node === old.node) return;
  if (next.node) {
    if (next.node.kind === "dir" && old.node.kind !== "dir") throw failure("EISDIR", "rename", textOf(to));
    if (next.node.kind === "dir" && next.node.children.size) throw failure("ENOTEMPTY", "rename", textOf(to));
    if (next.node.kind !== "dir" && old.node.kind === "dir") throw failure("ENOTDIR", "rename", textOf(to));
    next.node.nlink--;
  }
  if (`${next.at}/`.startsWith(`${old.at}/`)) throw failure("EINVAL", "rename", textOf(from));
  old.parent.children.delete(old.name);
  next.parent.children.set(next.name, old.node);
  old.node.ctimeMs = Date.now();
  touched(old.parent);
  touched(next.parent);
  tell("rename", old.at);
  tell("rename", next.at);
}
export function linkSync(from, to) {
  const old = there(from, "link");
  if (old.node.kind === "dir") throw failure("EPERM", "link", textOf(from));
  const next = walk(to, { call: "link", follow: false });
  if (next.node) throw failure("EEXIST", "link", textOf(to));
  next.parent.children.set(next.name, old.node);
  old.node.nlink++;
  touched(next.parent);
  tell("rename", next.at);
}
export function symlinkSync(target, file) {
  const next = walk(file, { call: "symlink", follow: false });
  if (next.node) throw failure("EEXIST", "symlink", textOf(file));
  next.parent.children.set(next.name, { kind: "link", mode: 0o777, target: textOf(target), ...born() });
  tell("rename", next.at);
}
export function readlinkSync(file) {
  const { node } = there(file, "readlink", { follow: false });
  if (node.kind !== "link") throw failure("EINVAL", "readlink", textOf(file));
  return node.target;
}
export function copyFileSync(from, to, mode = 0) {
  const { node } = there(from, "copyfile");
  if (mode & constants.COPYFILE_EXCL && existsSync(to)) throw failure("EEXIST", "copyfile", textOf(to));
  if (!node.data) {
    const made = opened(to, "w");
    made.node.data = null;
    made.node.remote = node.remote;
    return void tell("change", made.at);
  }
  writeFileSync(to, node.data);
}
export function cpSync(from, to, { recursive = false, force = true, filter = () => true } = {}) {
  if (!filter(from, to)) return;
  const { node } = there(from, "cp");
  if (node.kind === "dir") {
    if (!recursive) throw failure("EISDIR", "cp", textOf(from));
    mkdirSync(to, { recursive: true });
    for (const name of node.children.keys()) cpSync(path.join(textOf(from), name), path.join(textOf(to), name), { recursive, force, filter });
  } else if (force || !existsSync(to)) {
    mkdirSync(path.dirname(textOf(to)), { recursive: true });
    copyFileSync(from, to);
  }
}
const inMs = (time) => (time instanceof Date ? time.getTime() : typeof time === "string" ? new Date(time).getTime() : Number(time) * 1000);
export function utimesSync(file, atime, mtime) {
  const { node, at } = there(file, "utime");
  node.atimeMs = inMs(atime);
  node.mtimeMs = inMs(mtime);
  tell("change", at);
}
export const chmodSync = (file, mode) => { there(file, "chmod").node.mode = mode & 0o777; };
export const chownSync = () => {};
export const truncateSync = (file, length) => { const number = openSync(file, "r+"); ftruncateSync(number, length); handleOf(number).changed = true; closeSync(number); };
export function mkdtempSync(prefix) {
  const file = `${prefix}${Math.random().toString(36).slice(2, 8).padEnd(6, "a")}`;
  mkdirSync(file, { recursive: true, mode: 0o700 });
  return file;
}
export const statfsSync = () => ({ type: 0, bsize: 4096, blocks: 2 ** 24, bfree: 2 ** 23, bavail: 2 ** 23, files: 2 ** 20, ffree: 2 ** 19 });

// ---------- what is asked of it, later ----------

const later = (run) => async (...values) => run(...values);
/** The bytes of a file left on the site, fetched once. */
async function fetched(node) {
  if (node.kind !== "file" || node.data) return node;
  node.coming ??= fetch(node.remote.url).then(async (answer) => {
    if (!answer.ok) throw failure("ENOENT", "open", node.remote.url);
    node.data ??= new Uint8Array(await answer.arrayBuffer());
  }).finally(() => { node.coming = null; });
  await node.coming;
  return node;
}
class FileHandle extends EventEmitter {
  constructor(number) { super(); this.fd = number; }
  async stat(options) { return fstatSync(this.fd, options); }
  async read(target, offset, length, position) {
    await fetched(handleOf(this.fd).node);
    if (!ArrayBuffer.isView(target)) { const { buffer = Buffer.alloc(16384), offset: at = 0, length: most, position: from = null } = target ?? {}; [target, offset, length, position] = [buffer, at, most, from]; }
    else if (offset && typeof offset === "object") ({ offset = 0, length, position = null } = offset);
    return { bytesRead: readFrom(handleOf(this.fd), target, offset ?? 0, length ?? target.byteLength - (offset ?? 0), position), buffer: target };
  }
  async readFile(options) { await fetched(handleOf(this.fd).node); return readFileSync(this.fd, options); }
  async write(value, offset, length, position) { return { bytesWritten: writeSync(this.fd, value, offset, length, position), buffer: value }; }
  async writeFile(value, options) { writeFileSync(this.fd, value, options); }
  async appendFile(value, options) { writeFileSync(this.fd, value, options); }
  async truncate(length) { ftruncateSync(this.fd, length); }
  async utimes(atime, mtime) { const { node } = handleOf(this.fd); node.atimeMs = inMs(atime); node.mtimeMs = inMs(mtime); }
  async chmod(mode) { handleOf(this.fd).node.mode = mode & 0o777; }
  async sync() {}
  async datasync() {}
  async close() { if (handles.has(this.fd)) { closeSync(this.fd); this.emit("close"); } }
  createReadStream(options) { return createReadStream(null, { ...options, handle: this }); }
  [Symbol.asyncDispose]() { return this.close(); }
}
class Dir {
  constructor(file) { this.path = textOf(file); this.list = readdirSync(file, { withFileTypes: true }); }
  async read() { return this.list.shift() ?? null; }
  async close() {}
  closeSync() {}
  async *[Symbol.asyncIterator]() { while (this.list.length) yield this.list.shift(); }
}
export const promises = {
  constants,
  stat: later(statSync), lstat: later(lstatSync), readdir: later(readdirSync), mkdir: later(mkdirSync), rm: later(rmSync), rmdir: later(rmdirSync),
  unlink: later(unlinkSync), rename: later(renameSync), link: later(linkSync), symlink: later(symlinkSync), readlink: later(readlinkSync),
  copyFile: later(copyFileSync), cp: later(cpSync), utimes: later(utimesSync), chmod: later(chmodSync), access: later(accessSync), realpath: later(realpathSync),
  mkdtemp: later(mkdtempSync), statfs: later(statfsSync), truncate: later(truncateSync),
  async readFile(file, options) {
    if (file instanceof FileHandle) return file.readFile(options);
    options?.signal?.throwIfAborted?.();
    const { node } = there(file, "open");
    return as(Buffer.from(bytesHere(await fetched(node), file)), options);
  },
  async writeFile(file, value, options) {
    if (file instanceof FileHandle) return file.writeFile(value, options);
    if (value?.[Symbol.asyncIterator]) { const parts = []; for await (const part of value) parts.push(bytesOf(part)); value = Buffer.concat(parts); }
    writeFileSync(file, value, options);
  },
  appendFile: later(appendFileSync),
  async open(file, flags, mode) { return new FileHandle(openSync(file, flags, mode)); },
  async opendir(file) { return new Dir(file); },
  async *watch() {},
};

// The callbacks Gallery's server still uses.
const calledBack = (run) => (...values) => { const done = values.pop(); run(...values).then((answer) => done(null, answer), (error) => done(error)); };
export const stat = calledBack(promises.stat);
export const fstat = calledBack(later(fstatSync));
export const close = calledBack(later(closeSync));
export const open = calledBack(later(openSync));
export const read = (number, target, offset, length, position, done) => fetched(handleOf(number).node).then(() => readFrom(handleOf(number), target, offset, length, position)).then((bytes) => done(null, bytes, target), done);

export function createReadStream(file, { start = 0, end = Infinity, encoding = null, highWaterMark = 65536, fd = null, handle = null, autoClose = true } = {}) {
  const stream = new Readable({ read() {} });
  if (encoding) stream.setEncoding?.(encoding);
  (async () => {
    const node = fd !== null ? handleOf(typeof fd === "number" ? fd : fd.fd).node : handle ? handleOf(handle.fd).node : there(file, "open").node;
    await fetched(node);
    const data = bytesHere(node, file).subarray(start, end === Infinity ? undefined : end + 1);
    for (let at = 0; at < data.length; at += highWaterMark) stream.push(Buffer.from(data.subarray(at, at + highWaterMark)));
    stream.push(null);
    if (handle && autoClose) await handle.close();
    if (fd !== null && autoClose) typeof fd === "number" ? closeSync(fd) : await fd.close();
  })().catch((error) => stream.destroy(error));
  return stream;
}
export function createWriteStream(file, { flags = "w", mode, fd = null } = {}) {
  const number = fd ?? openSync(file, flags, mode);
  const stream = new Writable({
    write(part, encoding, done) { writeSync(number, typeof part === "string" ? Buffer.from(part, encoding) : part); done(); },
    final(done) { closeSync(number); done(); },
  });
  queueMicrotask(() => stream.emit("open", number));
  return stream;
}

/** Put on the disk before the server starts: `files` ({ path: string | Uint8Array | { url, size } }), and folders (a path ending in "/"). */
export function seed(files) {
  for (const [file, value] of Object.entries(files)) {
    if (file.endsWith("/")) { mkdirSync(file, { recursive: true }); continue; }
    mkdirSync(path.dirname(file), { recursive: true });
    if (value && value.url) {
      const { parent, name } = walk(file);
      parent.children.set(name, { ...makeFile(), data: null, remote: value });
    } else writeFileSync(file, value);
  }
}

/** Where a file of the disk is left on the site ({ url, size }), or null: read already, or never there. */
export const remoteOf = (file) => { const { node } = walk(file); return node?.kind === "file" && !node.data ? node.remote : null; };

/** What the disk holds under `folders`: { [path]: a Uint8Array, or the `remote` of a file left on the site }, an empty folder's path ending in "/". */
export function snapshot(folders) {
  const found = {};
  const list = (node, at) => {
    if (node.kind === "file") found[at] = node.data ? new Uint8Array(node.data) : { ...node.remote };
    if (node.kind !== "dir") return;
    if (!node.children.size) found[`${at}/`] = null;
    for (const [name, child] of node.children) list(child, `${at}/${name}`);
  };
  for (const folder of folders) { const { node } = walk(folder); if (node) list(node, folder); }
  return found;
}

export default {
  constants, promises, Dirent, FSWatcher, Stats, watch, watchFile, unwatchFile, readFileSync, openSync, closeSync, readSync, writeSync, fstatSync, fsyncSync, ftruncateSync, writeFileSync,
  appendFileSync, statSync, lstatSync, existsSync, accessSync, realpathSync, readdirSync, mkdirSync, unlinkSync, rmdirSync, rmSync, renameSync, linkSync, symlinkSync, readlinkSync,
  copyFileSync, cpSync, utimesSync, chmodSync, chownSync, truncateSync, mkdtempSync, statfsSync, stat, fstat, close, open, read, createReadStream, createWriteStream, seed,
};
