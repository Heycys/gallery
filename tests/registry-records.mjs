import { existsSync } from "node:fs";
import path from "node:path";
import { connect, storeFile } from "../src/server/registry-db.mjs";
import { openRegistryStoreSync } from "../src/server/registry-store.mjs";

// What the FileRegistry wrote down of a data folder's files, for the tests that look at the disk itself and not at what a registry
// answers (src/server/registry-store.mjs: <data>/files.db; until 0.5.3 a files.json a folder).

/** The records data folder `data` has on its disk now of folder `folderId` (null: of the files opened by themselves), by their file ids; none for a data folder never written to. */
export function recordsOnDisk(data, folderId = null) {
  if (!existsSync(storeFile(data))) return {};
  const db = connect(storeFile(data), { readOnly: true });
  try {
    const rows = db.prepare("SELECT id, record FROM records WHERE shard = ? AND record IS NOT NULL ORDER BY id").all(folderId ?? "");
    return Object.fromEntries(rows.map(({ id, record }) => [id, JSON.parse(record)]));
  } finally {
    db.close();
  }
}

/** The same changed as another process would: `change(records)` answers the records it changed or made, by their file ids (null: one taken out). */
export async function changeOnDisk(data, folderId, change) {
  const store = openRegistryStoreSync({ data: path.resolve(data), logger: { warn() {}, info() {} } });
  try {
    const shard = folderId ?? "";
    const changed = Object.entries(change(Object.fromEntries(store.read(shard))) ?? {});
    const { written } = await store.write({ put: changed.filter(([, record]) => record).map(([id, record]) => ({ id, shard, record })), remove: changed.filter(([, record]) => !record).map(([id]) => id) });
    if (!written) throw new Error("the records changed while a test changed them");
  } finally {
    await store.close();
  }
}

/** Every record of the data folder taken out, as another process would: what a server that has files.db open, which Windows then lets nobody delete, is begun again with. */
export async function emptyOnDisk(data) {
  if (!existsSync(storeFile(data))) return;
  const store = openRegistryStoreSync({ data: path.resolve(data), logger: { warn() {}, info() {} } });
  try {
    for (let tries = 0; tries < 20; tries++) {
      if ((await store.write({ remove: store.shards().flatMap((shard) => [...store.read(shard).keys()]) })).written) return;
      store.changes(); // (the server wrote meanwhile)
    }
    throw new Error("the records changed each time they were taken out");
  } finally {
    await store.close();
  }
}
