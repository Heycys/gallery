// What Gallery's pages keep in the browser, held here for one live window (./shim.mjs puts it in the place of the browser's own):
// localStorage and sessionStorage alike, gone with the page. A write is told to the window's other pages, as a browser tells it.
// `wrote(key, value)`: told of what one of Gallery's pages wrote in localStorage (value null: taken away).
// Two things are not kept. What a document's page notes of the words it saved, to miss them in the file as it is opened the next time (src/editor/page/autosave.mjs,
// "journal"): here nobody takes words back but an act (./acts.mjs), and those were its own. And the browser tab's id (src/editor/page/editor.mjs, TAB), under which a page keeps
// words until they are in the file: each page has its own from the start. Here a page often stands beside the one that follows it (./change.mjs); that one would begin with the
// same id and take another a sixth of a second later, and what was typed in it until then would stay behind under the first, to be said lost as the file is opened again.
const NOTED = /(^|:)gallery-edit:(tab|[^:]+:journal)$/;
export function createKeep({ wrote = () => {} } = {}) {
  const stores = new Map(); // name -> { map, windows: Set, proxies: WeakMap(window -> Storage) }
  const of = (name) => { if (!stores.has(name)) stores.set(name, { map: new Map(), windows: new Set(), proxies: new WeakMap() }); return stores.get(name); };
  const tell = (name, from, key, oldValue, newValue) => {
    const { windows } = of(name);
    for (const each of windows) {
      if (each === from) continue;
      try { if (each.closed || !each.document) { windows.delete(each); continue; } each.dispatchEvent(new each.StorageEvent("storage", { key, oldValue, newValue, url: from?.location?.href ?? "" })); } catch { windows.delete(each); }
    }
  };
  const write = (name, from, key, value) => {
    if (value !== null && NOTED.test(key)) return;
    const { map } = of(name);
    const before = map.get(key) ?? null;
    if (before === value) return;
    if (value === null) map.delete(key); else map.set(key, value);
    tell(name, from, key, before, value);
    if (from && name === "localStorage") wrote(key, value);
  };
  return {
    /** The `name` ("localStorage", "sessionStorage") of the page in `view`. */
    store(name, view) {
      const held = of(name);
      held.windows.add(view);
      const { map } = held;
      const methods = {
        getItem: (key) => map.get(String(key)) ?? null,
        setItem: (key, value) => { write(name, view, String(key), String(value)); },
        removeItem: (key) => { write(name, view, String(key), null); },
        key: (at) => [...map.keys()][at] ?? null,
        clear: () => { const had = map.size; map.clear(); if (had) tell(name, view, null, null, null); },
      };
      const read = (key) => (key === "length" ? map.size : Object.hasOwn(methods, key) ? methods[key] : map.get(key));
      return new Proxy({}, {
        get: (_, key) => (typeof key === "string" ? read(key) : undefined),
        set: (_, key, value) => { methods.setItem(key, value); return true; },
        has: (_, key) => typeof key === "string" && read(key) !== undefined,
        deleteProperty: (_, key) => { methods.removeItem(key); return true; },
        ownKeys: () => [...map.keys()],
        getOwnPropertyDescriptor: (_, key) => (map.has(key) ? { value: map.get(key), writable: true, enumerable: true, configurable: true } : undefined),
      });
    },
    /** The site's own hand: `key` of localStorage (or of `name`), null to take it away. */
    set: (key, value, name = "localStorage") => write(name, null, key, value),
    get: (key, name = "localStorage") => of(name).map.get(key) ?? null,
    /** Every key `test` is true of, in both, gone. */
    drop(test) { for (const [name, { map }] of stores) for (const key of [...map.keys()]) if (test(key)) write(name, null, key, null); },
  };
}
