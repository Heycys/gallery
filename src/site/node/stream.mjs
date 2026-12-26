// Node's streams, as far as Gallery's server goes: whole answers and small files, in memory, with no back pressure.
import { Buffer } from "./buffer.mjs";
import { EventEmitter } from "./events.mjs";

export class Stream extends EventEmitter {}

export class Readable extends Stream {
  #kept = []; #ended = false; #flowing = false; #turn = false; #encoding = null;
  destroyed = false;
  readableEnded = false;
  constructor({ read = null, destroy = null } = {}) { super(); this.read_ = read; this.destroy_ = destroy; }
  static from(list) {
    const made = new Readable();
    (async () => { for await (const part of list) made.push(part); made.push(null); })().catch((error) => made.destroy(error));
    return made;
  }
  setEncoding(name) { this.#encoding = name; return this; }
  push(part) {
    if (part === null) this.#ended = true;
    else this.#kept.push(part);
    this.#go();
    return true;
  }
  on(name, run) { super.on(name, run); if (name === "data") this.resume(); return this; }
  once(name, run) { super.once(name, run); if (name === "data") this.resume(); return this; }
  resume() { this.#flowing = true; this.#go(); return this; }
  pause() { this.#flowing = false; return this; }
  get readableFlowing() { return this.#flowing; }
  #go() {
    if (!this.#flowing || this.#turn || this.destroyed) return;
    this.#turn = true;
    queueMicrotask(() => {
      this.#turn = false;
      while (this.#flowing && this.#kept.length && !this.destroyed) {
        const part = this.#kept.shift();
        this.emit("data", this.#encoding && typeof part !== "string" ? Buffer.from(part).toString(this.#encoding) : part);
      }
      if (this.#ended && !this.#kept.length && !this.readableEnded && !this.destroyed && this.#flowing) {
        this.readableEnded = true;
        this.emit("end");
        queueMicrotask(() => { if (!this.destroyed) { this.destroyed = true; this.emit("close"); } });
      }
    });
  }
  pipe(target, { end = true } = {}) {
    this.on("data", (part) => target.write(part));
    if (end) this.once("end", () => target.end());
    return target;
  }
  unpipe() { return this; }
  destroy(error) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.destroy_?.(error ?? null, () => {});
    queueMicrotask(() => { if (error) this.emit("error", error); this.emit("close"); });
    return this;
  }
  async *[Symbol.asyncIterator]() {
    const parts = [];
    let wake = null;
    let done = false;
    let failed = null;
    this.on("data", (part) => { parts.push(part); wake?.(); });
    this.once("end", () => { done = true; wake?.(); });
    this.once("error", (error) => { failed = error; wake?.(); });
    this.once("close", () => { done = true; wake?.(); });
    for (;;) {
      if (parts.length) { yield parts.shift(); continue; }
      if (failed) throw failed;
      if (done) return;
      await new Promise((resolve) => { wake = resolve; });
      wake = null;
    }
  }
}

export class Writable extends Stream {
  destroyed = false; writableEnded = false; writableFinished = false;
  #line = Promise.resolve();
  constructor({ write = null, final = null, destroy = null } = {}) { super(); this.write_ = write; this.final_ = final; this.destroy_ = destroy; }
  #then(run) { this.#line = this.#line.then(() => (this.destroyed ? undefined : new Promise((resolve, reject) => run((error) => (error ? reject(error) : resolve()))))).catch((error) => { this.destroy(error); }); }
  write(part, encoding, done) {
    if (typeof encoding === "function") [encoding, done] = [undefined, encoding];
    this.#then((next) => this.write_ ? this.write_(typeof part === "string" ? Buffer.from(part, encoding) : part, encoding, next) : next());
    if (done) this.#line.then(() => done());
    return true;
  }
  end(part, encoding, done) {
    if (typeof part === "function") [part, done] = [undefined, part];
    if (part !== undefined && part !== null) this.write(part, encoding);
    if (this.writableEnded) return this;
    this.writableEnded = true;
    this.#then((next) => (this.final_ ? this.final_(next) : next()));
    this.#line.then(() => { if (this.destroyed) return; this.writableFinished = true; this.emit("finish"); this.emit("close"); done?.(); });
    return this;
  }
  destroy(error) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.destroy_?.(error ?? null, () => {});
    queueMicrotask(() => { if (error) this.emit("error", error); this.emit("close"); });
    return this;
  }
}

export class Transform extends Readable {
  writableEnded = false;
  #line = Promise.resolve();
  constructor({ transform, flush = null, ...rest } = {}) { super(rest); this.transform_ = transform; this.flush_ = flush; }
  #then(run) { this.#line = this.#line.then(() => (this.destroyed ? undefined : new Promise((resolve, reject) => run((error, part) => { if (error) return reject(error); if (part !== undefined && part !== null) this.push(part); resolve(); })))).catch((error) => { this.destroy(error); }); }
  write(part, encoding) { this.#then((next) => this.transform_(typeof part === "string" ? Buffer.from(part, encoding) : part, encoding, next)); return true; }
  end(part) {
    if (part !== undefined && part !== null) this.write(part);
    this.writableEnded = true;
    if (this.flush_) this.#then((next) => this.flush_(next));
    this.#line.then(() => { this.push(null); this.emit("finish"); });
    return this;
  }
}
export class PassThrough extends Transform { constructor(options) { super({ ...options, transform: (part, encoding, next) => next(null, part) }); } }

export function finished(stream) {
  return new Promise((resolve, reject) => { stream.once("error", reject); stream.once("finish", resolve); stream.once("close", resolve); });
}
export async function pipelined(...streams) {
  if (streams.at(-1) && !streams.at(-1).write) streams.pop(); // (its options)
  const last = streams.at(-1);
  await new Promise((resolve, reject) => {
    for (const each of streams) each.once("error", (error) => { for (const other of streams) if (other !== each) other.destroy?.(error); reject(error); });
    last.once("finish", resolve);
    for (let at = 0; at < streams.length - 1; at++) streams[at].pipe(streams[at + 1]);
  });
}
export const pipeline = (...streams) => {
  const done = typeof streams.at(-1) === "function" ? streams.pop() : () => {};
  pipelined(...streams).then(() => done(null), done);
  return streams.at(-1);
};
Object.assign(Stream, { Stream, Readable, Writable, Transform, PassThrough, Duplex: Transform, pipeline, finished });
export { Transform as Duplex };
export default Stream;
