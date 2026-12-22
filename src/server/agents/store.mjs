import { readdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DOCUMENTS_FOLDER } from "../../core/documents/state.mjs";
import { isFileId } from "../../core/ids.mjs";
import { withLock } from "../../shared/file-lock.mjs";
import { writeAtomic } from "../../shared/files.mjs";

// What 发送给 Agent keeps of a document (docs/workbench.md "Sending notes to an Agent"): documents/<file id>/agent.json, the
// DocumentStateStore's kind `agent` (src/core/documents/state.mjs), so that it follows the file id as its history and its notes do (a
// move, a rename, a merge of two records: src/server/document-states.mjs MERGES' agent.json, the target's binding kept and the
// deliveries of both by their ids), and is set aside with them when the file is forgotten (archive/).
//
//   { version: 1,
//     binding: { provider, sessionId, title, cwd, cwdId: { dev, ino } | null, fileAt: { folderId, relativePath }, boundAt, checkedAt } | null,
//     deliveries: [{ id: "d-<26 base32>", provider, sessionId, cwd, cwdId, ref, notes: [ids], version, quotes: [{ id, quote }], textHash,
//                    createdAt, state, states: [{ state, at, detail? }], receipt: { kind, ref } | null, attempts }] }
//
// The last DELIVERIES_KEPT deliveries are kept (those ended first to go). Written as the data folder's other JSON: under the file's
// lock (another process: a second server on the same data folder is refused, but a command may read), one change at a time in this
// process, read again and the change made again where it changed between the read and the rename (writeAtomic's `expect`); a file
// that does not read is set aside beside (agent.broken-<time>.json), never written over.

export const AGENT_FILE_VERSION = 1;
/** The most deliveries agent.json keeps of a document. */
export const DELIVERIES_KEPT = 50;
const ENDED = new Set(["done", "failed", "unknown"]);
const EMPTY = () => ({ version: AGENT_FILE_VERSION, binding: null, deliveries: [] });
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

/** What agent.json's text says, as a record ({ version, binding, deliveries }); null for a text that is none (not JSON, not an object). */
export function agentRecordOf(text) {
  let value;
  try {
    value = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const binding = value.binding && typeof value.binding === "object" && !Array.isArray(value.binding) && typeof value.binding.provider === "string" && typeof value.binding.sessionId === "string" ? value.binding : null;
  const deliveries = Array.isArray(value.deliveries) ? value.deliveries.filter((each) => each && typeof each === "object" && typeof each.id === "string" && typeof each.state === "string") : [];
  return { version: AGENT_FILE_VERSION, binding, deliveries };
}

/** `deliveries` cut to DELIVERIES_KEPT: the oldest ended ones go first, then the oldest. */
export function keptDeliveries(deliveries, most = DELIVERIES_KEPT) {
  if (deliveries.length <= most) return deliveries;
  const drop = new Set();
  for (const each of deliveries) {
    if (deliveries.length - drop.size <= most) break;
    if (ENDED.has(each.state)) drop.add(each);
  }
  const left = deliveries.filter((each) => !drop.has(each));
  return left.slice(Math.max(0, left.length - most));
}

/**
 * agent.json merged (a record 待确认 decided: src/server/document-states.mjs merge, `mine` the target's): the target's binding
 * (the source's where the target has none), every delivery of both by its id (the target's where both have one), in the order they
 * were made. Null for two that are not agent.json's (kept beside then).
 */
export function mergeAgentRecords(mine, theirs) {
  const [a, b] = [agentRecordOf(JSON.stringify(mine)), agentRecordOf(JSON.stringify(theirs))];
  if (!a || !b) return null;
  const known = new Set(a.deliveries.map((each) => each.id));
  const deliveries = [...a.deliveries, ...b.deliveries.filter((each) => !known.has(each.id))].sort((x, y) => String(x.createdAt ?? "").localeCompare(String(y.createdAt ?? "")));
  return { version: AGENT_FILE_VERSION, binding: a.binding ?? b.binding, deliveries: keptDeliveries(deliveries) };
}

/**
 * The store of `states` (the DocumentStateStore: src/server/document-states.mjs): { read(fileId), update(fileId, change), scan() }.
 * read: the record of a file (an empty one where none is kept). update: `change(record)` (a copy, to change in place or replace)
 * answers the record to write, or null/undefined for nothing to write; resolves to the record written, or the one there when
 * nothing was. scan: every documents/<file id>/agent.json there, [{ fileId, record }] (a server's start: the deliveries that had
 * not ended).
 */
export function createAgentStore({ states }) {
  const fileOf = (fileId) => states.for(fileId).agent;
  const chains = new Map(); // file id -> the last change's promise (one change at a time of a file in this process)
  const readText = (file) => fs.readFile(file, "utf8").catch((error) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? null : Promise.reject(error)));
  async function read(fileId) {
    if (!isFileId(fileId)) return EMPTY();
    const text = await readText(fileOf(fileId));
    return (text === null ? null : agentRecordOf(text)) ?? EMPTY();
  }
  function update(fileId, change) {
    if (!isFileId(fileId)) return Promise.reject(new Error(`no file id ${JSON.stringify(fileId)}`));
    const file = fileOf(fileId);
    const run = (chains.get(fileId) ?? Promise.resolve()).then(() => withLock(file, async () => {
      for (let attempt = 0; ; attempt++) {
        const text = await readText(file);
        let record = text === null ? EMPTY() : agentRecordOf(text);
        if (record === null) {
          // One that does not read: set aside, never written over.
          await fs.rename(file, path.join(path.dirname(file), `agent.broken-${stamp()}.json`)).catch(() => {});
          record = EMPTY();
        }
        const copy = structuredClone(record);
        const next = change(copy);
        const written = next === undefined || next === null ? null : next;
        if (!written) return record;
        written.version = AGENT_FILE_VERSION;
        written.deliveries = keptDeliveries(Array.isArray(written.deliveries) ? written.deliveries : []);
        await fs.mkdir(path.dirname(file), { recursive: true });
        if (await writeAtomic(file, `${JSON.stringify(written, null, 1)}\n`, { expect: text })) return written;
        if (attempt >= 4) throw new Error(`${file} kept changing while it was written: try again`);
      }
    }));
    const settled = run.catch(() => {});
    chains.set(fileId, settled);
    void settled.then(() => { if (chains.get(fileId) === settled) chains.delete(fileId); });
    return run;
  }
  async function scan() {
    let names = [];
    try {
      names = readdirSync(path.join(states.data, DOCUMENTS_FOLDER));
    } catch {
      return [];
    }
    const found = [];
    for (const name of names) {
      if (!isFileId(name)) continue;
      const text = await readText(fileOf(name)).catch(() => null);
      const record = text === null ? null : agentRecordOf(text);
      if (record) found.push({ fileId: name, record });
    }
    return found;
  }
  return Object.freeze({ fileOf, read, update, scan });
}
