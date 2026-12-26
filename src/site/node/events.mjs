// Node's EventEmitter: what Gallery's server uses of it.
export class EventEmitter {
  #heard = new Map();
  on(name, run) { return this.#add(name, run, false, false); }
  addListener(name, run) { return this.on(name, run); }
  prependListener(name, run) { return this.#add(name, run, false, true); }
  once(name, run) { return this.#add(name, run, true, false); }
  #add(name, run, once, first) {
    const list = this.#heard.get(name) ?? [];
    this.#heard.set(name, first ? [{ run, once }, ...list] : [...list, { run, once }]);
    return this;
  }
  off(name, run) {
    const list = this.#heard.get(name) ?? [];
    const at = list.findLastIndex((each) => each.run === run);
    if (at !== -1) this.#heard.set(name, list.toSpliced(at, 1));
    return this;
  }
  removeListener(name, run) { return this.off(name, run); }
  removeAllListeners(name) {
    if (name === undefined) this.#heard.clear();
    else this.#heard.delete(name);
    return this;
  }
  emit(name, ...values) {
    const list = this.#heard.get(name) ?? [];
    if (!list.length && name === "error") throw values[0];
    for (const each of list) {
      if (each.once) this.off(name, each.run);
      each.run.apply(this, values);
    }
    return list.length > 0;
  }
  listenerCount(name) { return this.#heard.get(name)?.length ?? 0; }
  listeners(name) { return (this.#heard.get(name) ?? []).map(({ run }) => run); }
  setMaxListeners() { return this; }
}
export const once = (emitter, name) => new Promise((resolve, reject) => {
  emitter.once(name, (...values) => resolve(values));
  if (name !== "error") emitter.once("error", reject);
});
EventEmitter.EventEmitter = EventEmitter;
export default EventEmitter;
