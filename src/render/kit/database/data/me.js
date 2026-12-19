// "我" of a filter: a select's or a multi's filter value "__me" (`ME`) is the option that bears the reader's own name.
// Gallery has no accounts and no column of people (a person is an option of a select), so "me" is a name the reader
// picks once, from the options of a column that has them: kept in this browser (localStorage, the key
// NEW_KEYS.databaseMe of src/shared/renamed-storage.mjs; the kit does not load that module, which acts as it loads, so
// the key is written again here and tests/unit/database.mjs holds the two the same), the one name for every database
// of every document of this Gallery, never written into a file or an export (whoever reads a file picks their own).
// Where the name is not in the column, "me" is no one in that database: "is 我" keeps no record, "is not 我" every one.
//
// The name is read once and kept; it changes where this page sets it (`setMyName`) and where another page of the
// browser does (the storage event), and then those who listen (`onMyName`: each database drawn) draw anew. Where there
// is no page (gallery check, the tests) storage is not read: the name is none there until `setMyName` says one, which
// is the count gallery check gives (as if no reader had picked).

/** What a filter's value names for "me" (kept in the file as it is). */
export const ME = "__me";
/** The key of the name in localStorage. */
export const ME_KEY = "gallery:database-me";
const EVENT = "doc-database-me";

const storage = () => {
  try {
    return typeof document === "undefined" ? null : globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
const read = () => {
  try {
    return String(storage()?.getItem(ME_KEY) ?? "").trim();
  } catch {
    return "";
  }
};

let current = null; // the name once read
const listeners = new Set();
const announce = () => {
  for (const run of [...listeners]) {
    try {
      run(current);
    } catch (error) {
      console.error("[database]", error);
    }
  }
};

/** The name the reader is ("" until one is picked). */
export function myName() {
  if (current === null) current = read();
  return current;
}

/** The name set (kept in this browser, told to every database drawn here and to the other pages of the browser). */
export function setMyName(name) {
  const next = String(name ?? "").trim();
  if (next === myName()) return;
  current = next;
  try {
    if (next) storage()?.setItem(ME_KEY, next);
    else storage()?.removeItem(ME_KEY);
  } catch {
    // storage full or blocked: the name lasts for this page
  }
  announce();
  // Each copy of the kit on this page, as the storage event tells those of the other pages (the name in its detail).
  try {
    globalThis.dispatchEvent?.(new CustomEvent(EVENT, { detail: next }));
  } catch {
    // no page
  }
}

/** `run(name)` as the name changes, until the returned function is called. */
export function onMyName(run) {
  listeners.add(run);
  return () => listeners.delete(run);
}

if (typeof globalThis.addEventListener === "function" && typeof document !== "undefined") {
  const changed = (name) => {
    const next = String(name ?? "").trim();
    if (next === current) return;
    current = next;
    announce();
  };
  // Another page of the browser set it (or cleared the keys: key null).
  globalThis.addEventListener("storage", (event) => {
    if (event.key === ME_KEY || event.key === null) changed(read());
  });
  // Another copy of this module on this page (its own `current`) did.
  globalThis.addEventListener(EVENT, (event) => changed(event.detail));
}

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The option of `prop` (a select or a multi) that bears the name `name`, spaces round it and letter case not counted, or null. */
export function meOption(prop, name = myName()) {
  if (!name || !name.trim()) return null;
  return (prop?.options ?? []).find((option) => same(option.name, name)) ?? null;
}

/** A filter's list of option ids with "me" put as the option of the reader's name in `prop` (left out where there is none). */
export function withMe(list, prop) {
  if (!Array.isArray(list) || !list.includes(ME)) return list;
  const own = meOption(prop);
  return list.flatMap((id) => (id === ME ? (own ? [own.id] : []) : [id]));
}
