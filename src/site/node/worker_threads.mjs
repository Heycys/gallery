// Node's worker threads, run in this one thread: each of Gallery's worker modules is made a function of what it is started with
// (src/site/build.mjs), and `new Worker(url)` calls it by its file's name. A message to a port with a listener that asked for them is handed over
// at once, so that a caller that waits on a flag for its answer (src/formats/markdown/bounded.mjs) has it as it looks.
import { EventEmitter } from "./events.mjs";

const starts = new Map(); // a worker module's file name -> what starts it
export const workers = (list) => { for (const [name, start] of Object.entries(list)) starts.set(name, start); };

const copy = (value) => { try { return structuredClone(value); } catch { return value; } };
export class MessagePort extends EventEmitter {
  other = null; kept = []; closed = false; at = false; due = false;
  /** `at`: its messages handed to it as they are sent (a worker's side); else a turn later, or taken by receiveMessageOnPort first. */
  postMessage(value) {
    const to = this.other;
    if (!to || to.closed) return;
    to.kept.push(copy(value));
    if (to.at && to.listenerCount("message")) return to.give();
    to.later();
  }
  later() {
    if (this.due || !this.listenerCount("message")) return;
    this.due = true;
    setTimeout(() => { this.due = false; this.give(); }, 0);
  }
  give() { while (this.kept.length && !this.closed && this.listenerCount("message")) this.emit("message", this.kept.shift()); }
  on(name, run) { super.on(name, run); if (name === "message" && this.kept.length) this.later(); return this; }
  once(name, run) { super.once(name, run); if (name === "message" && this.kept.length) this.later(); return this; }
  start() {} ref() { return this; } unref() { return this; }
  close() { if (this.closed) return; this.closed = true; this.emit("close"); if (this.other && !this.other.closed) this.other.close(); }
}
export class MessageChannel {
  constructor() { this.port1 = new MessagePort(); this.port2 = new MessagePort(); this.port1.other = this.port2; this.port2.other = this.port1; }
}
export const receiveMessageOnPort = (port) => (port.kept.length ? { message: port.kept.shift() } : undefined);
export const SHARE_ENV = Symbol("SHARE_ENV");
export const isMainThread = true;
export const parentPort = null;
export const workerData = null;
export const threadId = 0;

export class Worker extends EventEmitter {
  threadId = 1;
  constructor(url, { workerData: given = null } = {}) {
    super();
    const name = String(url).split(/[\\/]/).at(-1).split("?")[0];
    const start = starts.get(name);
    if (!start) { setTimeout(() => { this.emit("error", new Error(`no worker ${name} here`)); this.emit("exit", 1); }, 0); return; }
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    port1.on("message", (message) => this.emit("message", message));
    if (given?.port instanceof MessagePort) given.port.at = true;
    start({ parentPort: port2, workerData: given });
    setTimeout(() => this.emit("online"), 0);
  }
  postMessage(value) { this.port?.postMessage(value); }
  async terminate() { this.port?.close(); setTimeout(() => this.emit("exit", 1), 0); return 1; }
  ref() { return this; } unref() { return this; }
}
export default { Worker, MessageChannel, MessagePort, receiveMessageOnPort, SHARE_ENV, isMainThread, parentPort, workerData, threadId };
