// The files uploaded to be imported (POST /__gallery/transfer/upload of a transfer service, ./service.mjs), by their ids,
// one store for the process: a transfer service keeps its own in it (each in its own temporary folder, swept and removed
// with it), and what imports them reads any one's by its id, the workbench's 导入 into a local folder among them (a folder
// runtime's /__gallery/folder/import, ./folder-import.mjs; uploaded to the home's transfer service, imported by the
// folder's runtime). An id is 64 random bits: none is guessed.

/** An upload's id: u- and 16 hex digits. */
export const UPLOAD_ID = /^u-[a-f0-9]{16}$/;

const kept = new Map(); // id -> { file, name, at, owner }

/**
 * A transfer service's view of the store (a Map's get, set, delete, clear and iteration): `get` and `delete` any upload by its
 * id, `set` one of its own, iteration and `clear` its own alone.
 */
export function uploadStore() {
  const owner = Symbol("uploads");
  const own = () => [...kept].filter(([, entry]) => entry.owner === owner).map(([id, { owner: _, ...entry }]) => [id, entry]);
  return {
    get: (id) => {
      const entry = kept.get(id);
      if (!entry) return undefined;
      const { owner: _, ...rest } = entry;
      return rest;
    },
    set: (id, entry) => { kept.set(id, { ...entry, owner }); },
    delete: (id) => kept.delete(id),
    clear: () => { for (const [id] of own()) kept.delete(id); },
    [Symbol.iterator]: () => own()[Symbol.iterator](),
  };
}

/**
 * Uploads `ids` taken out of the store for an import: [{ file, name }] in their order, or null when one is not there (gone
 * after its hour, imported already, never uploaded); a list that is no list of ids (1 to 1000) throws.
 */
export function takeUploads(ids) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 1000 || !ids.every((id) => typeof id === "string" && UPLOAD_ID.test(id))) {
    throw Object.assign(new Error("uploads"), { reason: "body" });
  }
  const chosen = ids.map((id) => kept.get(id));
  if (chosen.some((entry) => !entry)) return null;
  for (const id of ids) kept.delete(id);
  return chosen.map(({ file, name }) => ({ file, name }));
}
