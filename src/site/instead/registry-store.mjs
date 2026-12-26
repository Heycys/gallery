// In the place of src/server/registry-store.mjs, whose database is Node's SQLite: the same store, kept in memory. One Gallery, one
// thread, nothing kept past the page: no other process writes, nothing breaks, nothing is moved in. src/site/build.mjs checks that this
// gives the names and the store's methods that module does.
export const SMALL = 100;

function createStore({ data, now }) {
  const rows = new Map(); // id -> { shard, text (null: removed), at }
  const facts = new Map();
  const write = ({ put = [], remove = [], facts: said = {} }) => {
    for (const { id, shard, record } of put) rows.set(id, { shard, text: JSON.stringify(record), at: now() });
    for (const id of remove) if (rows.get(id)) rows.set(id, { ...rows.get(id), text: null, at: now() });
    for (const [name, value] of Object.entries(said)) value === null ? facts.delete(name) : facts.set(name, String(value));
    return { written: true };
  };
  const read = (shard) => new Map([...rows].filter(([, row]) => row.shard === shard && row.text !== null).map(([id, row]) => [id, JSON.parse(row.text)]));
  return {
    data, mode: "memory", only: null, behind: false,
    shards: () => [...new Set([...rows.values()].map(({ shard }) => shard))].sort(),
    read,
    async readSlices(shard) { return read(shard); },
    get: (id) => { const row = rows.get(id); return row && row.text !== null ? { shard: row.shard, record: JSON.parse(row.text) } : null; },
    writtenAt: (id) => rows.get(id)?.at ?? 0,
    changes: () => null,
    async write(change) { return write(change); },
    writeNow: (change) => write(change),
    fact: (name) => facts.get(name) ?? null,
    lost: () => false,
    async backup() { return { kept: "memory" }; },
    async close() {},
  };
}
const kept = new Map(); // one store a data folder, as one database is
export function openRegistryStoreSync({ data = "/data", now = Date.now } = {}) {
  if (!kept.has(data)) kept.set(data, createStore({ data, now }));
  return kept.get(data);
}
export async function openRegistryStore(options) { return openRegistryStoreSync(options); }
