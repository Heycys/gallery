// What Node has as globals and a browser has not, given to every module of the bundle (esbuild's `inject`).
import { Buffer } from "./buffer.mjs";
import { EventEmitter } from "./events.mjs";

const started = performance.now();
const emitter = new EventEmitter();
export const process = Object.assign(emitter, {
  platform: "darwin", arch: "arm64", pid: 4242, ppid: 1, env: {}, argv: ["/usr/local/bin/node", "/app/dist/server.mjs"], argv0: "node", execArgv: [], execPath: "/usr/local/bin/node", exitCode: 0,
  version: "v24.0.0", versions: { node: "24.0.0", v8: "13.0" }, release: { name: "node" }, features: {}, title: "gallery",
  cwd: () => "/Users/you", chdir() {}, umask: () => 0o022, getuid: () => 501, getgid: () => 20, uptime: () => (performance.now() - started) / 1000,
  kill(pid) { if (pid === 4242) return true; throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH", errno: -3, syscall: "kill" }); },
  exit(code) { console.warn(`[gallery] the server asked to end (${code})`); }, emitWarning(warning) { console.warn(String(warning)); }, getBuiltinModule: () => undefined,
  nextTick: (run, ...values) => queueMicrotask(() => run(...values)),
  hrtime: Object.assign(() => { const now = performance.now(); return [Math.floor(now / 1000), Math.round((now % 1000) * 1e6)]; }, { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
  memoryUsage: Object.assign(() => ({ rss: 2e8, heapTotal: 1e8, heapUsed: 5e7, external: 0, arrayBuffers: 0 }), { rss: () => 2e8 }),
  stdout: { write() {}, isTTY: false }, stderr: { write() {}, isTTY: false }, stdin: { isTTY: false },
});

// Timers that are objects (.unref(), .refresh()), as Node's are.
const begin = { timeout: globalThis.setTimeout.bind(globalThis), interval: globalThis.setInterval.bind(globalThis) };
const end = { timeout: globalThis.clearTimeout.bind(globalThis), interval: globalThis.clearInterval.bind(globalThis) };
class Timer {
  constructor(kind, run, ms, values) { Object.assign(this, { kind, run, ms: Math.min(Number(ms) || 0, 2 ** 31 - 1), values }); this.id = begin[kind](run, this.ms, ...values); }
  unref() { return this; } ref() { return this; } hasRef() { return true; }
  refresh() { this.close(); this.id = begin[this.kind](this.run, this.ms, ...this.values); return this; }
  close() { end[this.kind](this.id); return this; }
  [Symbol.toPrimitive]() { return this.id; }
}
export const setTimeout = (run, ms, ...values) => new Timer("timeout", run, ms, values);
export const setInterval = (run, ms, ...values) => new Timer("interval", run, ms, values);
export const clearTimeout = (timer) => { if (timer instanceof Timer) timer.close(); else if (timer) end.timeout(timer); };
export const clearInterval = clearTimeout;
// A turn of the loop, without the 4 ms a browser makes a nested timer wait.
const channel = new globalThis.MessageChannel();
const turns = new Map();
let turn = 0;
channel.port1.onmessage = ({ data }) => { const run = turns.get(data); turns.delete(data); run?.(); };
export const setImmediate = (run, ...values) => { const id = ++turn; turns.set(id, () => run(...values)); channel.port2.postMessage(id); return { id, unref() { return this; }, ref() { return this; } }; };
export const clearImmediate = (made) => { turns.delete(made?.id); };

// One thread: what waits on a flag has its answer already (./worker_threads.mjs), and a pause is none.
const length = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength").get;
export class SharedArrayBuffer extends ArrayBuffer {
  // (Each getter throws for a buffer that is not one, as the real ones do: what asks a value which it is reads it so.)
  get byteLength() { if (!(this instanceof SharedArrayBuffer)) throw new TypeError("not a SharedArrayBuffer"); return length.call(this); }
  get growable() { if (!(this instanceof SharedArrayBuffer)) throw new TypeError("not a SharedArrayBuffer"); return false; }
}
const own = globalThis.Atomics;
export const Atomics = { load: own.load, store: own.store, add: own.add, notify: () => 0, wait: () => "timed-out" };
export const global = globalThis;
export { Buffer };
