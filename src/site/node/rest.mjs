// The rest of Node's modules, as far as Gallery's server asks them something it can do without here.
import { EventEmitter } from "./events.mjs";
import { Stream } from "./stream.mjs";
import fs, { readFileSync } from "./fs.mjs";
import path from "./path.mjs";

const refused = (what) => () => { throw Object.assign(new Error(`${what}: not in a browser`), { code: "ENOSYS" }); };
// os
export const homedir = () => "/Users/you";
export const tmpdir = () => "/tmp";
export const userInfo = () => ({ username: "you", uid: 501, gid: 20, homedir: "/Users/you", shell: "/bin/zsh" });
export const networkInterfaces = () => ({});
export const platform = () => "darwin";
export const hostname = () => "gallery";
export const release = () => "25.0.0";
export const arch = () => "arm64";
export const totalmem = () => 16 * 2 ** 30;
export const freemem = () => 8 * 2 ** 30;
export const cpus = () => Array.from({ length: 8 }, () => ({ model: "", speed: 0, times: {} }));
export const availableParallelism = () => 8;
export const EOL = "\n";
export const constants = { signals: {} };
// child_process: no program is started; each says it was not found.
const none = (name) => Object.assign(new Error(`spawn ${name} ENOENT`), { code: "ENOENT", errno: -2, syscall: `spawn ${name}`, path: name });
export function spawn(name) {
  const child = Object.assign(new EventEmitter(), { pid: undefined, stdin: Object.assign(new Stream(), { write() {}, end() {} }), stdout: new Stream(), stderr: new Stream(), kill() {}, unref() {}, ref() {}, exitCode: null });
  queueMicrotask(() => { child.emit("error", none(name)); child.emit("close", -2); });
  return child;
}
export function execFile(name, ...rest) { const done = rest.findLast((each) => typeof each === "function"); queueMicrotask(() => done?.(none(name), "", "")); return spawn(name).on("error", () => {}); }
execFile[Symbol.for("nodejs.util.promisify.custom")] = (name) => Promise.reject(none(name));
export const exec = execFile;
export const fork = spawn;
export const spawnSync = (name) => ({ status: null, signal: null, error: none(name), stdout: "", stderr: "", output: [] });
export const execFileSync = (name) => { throw none(name); };
export const execSync = execFileSync;
// url
export const fileURLToPath = (url) => { const { protocol, pathname } = new URL(url); return protocol === "file:" ? decodeURIComponent(pathname) : `/app/dist/${pathname.split("/").at(-1)}`; };
export const pathToFileURL = (file) => new URL(`file://${file.split("/").map(encodeURIComponent).join("/")}`);
const ownURL = globalThis.URL;
const ownSearch = globalThis.URLSearchParams;
export { ownURL as URL, ownSearch as URLSearchParams };
// util
export const promisify = (run) => run[Symbol.for("nodejs.util.promisify.custom")] ?? ((...values) => new Promise((resolve, reject) => run(...values, (error, answer) => (error ? reject(error) : resolve(answer)))));
promisify.custom = Symbol.for("nodejs.util.promisify.custom");
export function isDeepStrictEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Map || a instanceof Set) return isDeepStrictEqual([...a], [...b]);
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && isDeepStrictEqual(a[key], b[key]));
}
export const inspect = (value) => { try { return typeof value === "string" ? value : JSON.stringify(value); } catch { return String(value); } };
export const types = { isUint8Array: (value) => value instanceof Uint8Array };
export const deprecate = (run) => run;
export const inherits = (a, b) => Object.setPrototypeOf(a.prototype, b.prototype);
export const format = (...values) => values.map(inspect).join(" ");
// v8
export const getHeapStatistics = () => ({ heap_size_limit: 4 * 2 ** 30, total_heap_size: 3e7, used_heap_size: 2e7, total_available_size: 4 * 2 ** 30 });
export const setFlagsFromString = () => {};
export const serialize = refused("v8.serialize");
// vm
export const runInNewContext = refused("vm");
export class Script { constructor() { throw new Error("vm: not in a browser"); } }
// module
// A CommonJS file of the disk, required by its path (TypeScript, which a document's chart scripts are read with: src/render/typescript.mjs).
const required = new Map();
export const createRequire = () => (file) => {
  if (globalThis.gallerySite?.require) return globalThis.gallerySite.require(file); // (as the site is built, in Node)
  if (!String(file).startsWith("/")) refused(`require("${file}")`)();
  if (!required.has(file)) {
    const module = { exports: {} };
    required.set(file, module);
    new Function("module", "exports", "require", "__filename", "__dirname", readFileSync(file, "utf8"))(module, module.exports, (name) => ({ fs, path, os: {}, crypto: {} })[name.replace(/^node:/, "")] ?? {}, file, path.dirname(file));
  }
  return required.get(file).exports;
};
// async_hooks: one task's store while it runs, until it first waits. Gallery's server asks it only to tell a mistake of its own early.
export class AsyncLocalStorage { #now; run(store, task, ...values) { const before = this.#now; this.#now = store; try { return task(...values); } finally { this.#now = before; } } getStore() { return this.#now; } enterWith(store) { this.#now = store; } exit(task) { return this.run(undefined, task); } }
// dns, net, tls, https: no network but the page's.
const noNetwork = () => Object.assign(new Error("no network here"), { code: "ENETUNREACH" });
export const lookup = (name, options, done) => queueMicrotask(() => (done ?? options)(noNetwork()));
export const promises = { lookup: async () => { throw noNetwork(); }, readFile: refused("dns.promises") };
export const connect = () => { const socket = Object.assign(new Stream(), { destroy() {}, end() {}, write() {}, setTimeout() {}, unref() {}, ref() {} }); queueMicrotask(() => { if (socket.listenerCount("error")) socket.emit("error", noNetwork()); }); return socket; };
export const createServer = () => { const server = Object.assign(new EventEmitter(), { listen() { queueMicrotask(() => server.emit("listening")); return server; }, close(done) { queueMicrotask(() => done?.()); return server; }, address: () => ({ port: 0 }), unref() { return server; }, ref() { return server; } }); return server; };
export const isIP = (text) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(text) ? 4 : text.includes(":") ? 6 : 0);
export const isIPv4 = (text) => isIP(text) === 4;
export const isIPv6 = (text) => isIP(text) === 6;
export class Socket extends Stream {}
export const rootCertificates = [];
export const request = () => { const asked = Object.assign(new Stream(), { end() { queueMicrotask(() => { if (asked.listenerCount("error")) asked.emit("error", noNetwork()); }); return asked; }, write() {}, destroy() {}, setTimeout() { return asked; } }); return asked; };
export class Agent { destroy() {} }
// timers/promises
export const setTimeout = (ms, value) => new Promise((resolve) => globalThis.setTimeout(() => resolve(value), ms));
// string_decoder
export class StringDecoder { constructor(name = "utf-8") { this.own = new TextDecoder(name); } write(part) { return this.own.decode(part, { stream: true }); } end(part) { return this.own.decode(part ?? new Uint8Array(0)); } }
export const performance = globalThis.performance;

import * as all from "./rest.mjs";
export default all;
