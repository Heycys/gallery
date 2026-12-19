import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { withLock } from "../shared/file-lock.mjs";

// The hosts (docs/embed.md "Hosts, keys and requests"): the programs of this computer that show Gallery's
// documents in windows of their own, each registered by a name and known by a key of its own, so that what one asks of Gallery
// (the snapshots it handed in, its grants, its panels) is that host's alone: ./host-routes.mjs tells who asks by the key.
//   <data>/hosts.json   { "version": 1, "hosts": [{ "id", "name", "key": "<SHA-256 of its key, hex>", "added": "<ISO time>" }] }
// A host's key is 32 random bytes in hex, given once as the host is registered and kept nowhere: the file holds its SHA-256 (a
// key of 256 random bits is found from it by nobody). Its id is random, lower case (it names a file, ./snapshot-store.mjs's claim
// of the host, on disks that take a name in either case) and never given again: a host removed and registered anew by the same
// name is another, with nothing of the one before.
// The built-in host (LOCAL_HOST) is in no file: it is who asks by the management key, <data>/host.key (./host-routes.mjs
// hostKey), at the four requests of v1. The management key is also what registers and removes the others.
// This keeps hosts apart, it does not guard against a program of the same user: one that runs as the user can read the management
// key, and the data folder with it.
// The file is read at every request (it is small, and a host removed by a command is gone at the next one), changed whole under
// its lock. One that cannot be read as it should be registers no host and lets none in, and is never written over.

/** The registry's file under the data folder. */
export const HOSTS_FILE = "hosts.json";
/** The built-in host's id and name: who asks by the management key. */
export const LOCAL_HOST = "local";
/** Hosts registered at once at most, and a name's characters. */
export const HOSTS_MOST = 64;
export const HOST_NAME_MOST = 80;
const VERSION = 1;
const ID = /^h-[0-9a-f]{20}$/;
const KEY = /^[0-9a-f]{64}$/;

/** Whether `value` is a host's id: a registered host's, or the built-in one's. Safe as a file's name. */
export const isHostId = (value) => typeof value === "string" && (value === LOCAL_HOST || ID.test(value));
const digestOf = (key) => createHash("sha256").update(key).digest();

const entryOf = (value) => {
  if (!value || typeof value !== "object" || !ID.test(value.id ?? "") || typeof value.name !== "string" || !value.name || typeof value.key !== "string" || !KEY.test(value.key)) return null;
  return { id: value.id, name: value.name, key: value.key, added: typeof value.added === "string" && Number.isFinite(Date.parse(value.added)) ? value.added : new Date(0).toISOString() };
};
const shown = ({ id, name, added }) => Object.freeze({ id, name, added });

/**
 * A name as a host is registered by (`value`, trimmed): 1 to HOST_NAME_MOST characters, none a control character, not the
 * built-in host's; or null.
 */
export function hostName(value) {
  const name = typeof value === "string" ? value.trim().normalize("NFC") : "";
  if (!name || [...name].length > HOST_NAME_MOST || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(name) || name.toLowerCase() === LOCAL_HOST) return null;
  return name;
}

/**
 * The hosts of data folder `data`: { list, ids, add, remove, hostOf, has }. `now()`: the clock its times go by.
 */
export function createHostRegistry({ data, now = () => Date.now() }) {
  const file = path.join(data, HOSTS_FILE);

  // The registry as its file has it: { hosts } (none for no file), or { problem: true } for one that is not the registry's (cut
  // short, changed by hand, of a version this Gallery does not know). What keeps it from being read (a disk's refusal) is thrown.
  async function read() {
    let text;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return { hosts: [] };
      throw error;
    }
    let value = null;
    try {
      value = JSON.parse(text);
    } catch {}
    if (value?.version !== VERSION || !Array.isArray(value.hosts)) return { hosts: [], problem: true };
    const hosts = value.hosts.map(entryOf);
    return hosts.includes(null) ? { hosts: [], problem: true } : { hosts };
  }
  // The registry changed under its lock: `change(hosts)` gives { hosts?, answer }, written when it gives hosts.
  const changed = (change) => withLock(file, async () => {
    const { hosts, problem } = await read();
    if (problem) return { ok: false, reason: "registry", detail: `${HOSTS_FILE} is not a registry of hosts: mend it, or delete it and register them again` };
    const { hosts: next = null, answer } = change(hosts);
    if (next) await writeAtomic(file, `${JSON.stringify({ version: VERSION, hosts: next }, null, 2)}\n`, { sync: true, mode: 0o600 });
    return answer;
  });

  return Object.freeze({
    /** The hosts registered, in the order they were: [{ id, name, added }]. Never a key, nor what is kept of one. */
    list: async () => (await read()).hosts.map(shown),
    /** The ids registered (a Set, without the built-in host's), or null where the file is not the registry's: not known, never none. */
    ids: async () => {
      const { hosts, problem } = await read();
      return problem ? null : new Set(hosts.map((host) => host.id));
    },
    /**
     * A host registered by `name`: { ok: true, host: { id, name, added }, key (its key, given here and never again) } or
     * { ok: false, reason: "shape" (no name of one) | "conflict" (a host of that name, in any case) | "too-large" (HOSTS_MOST
     * of them) | "registry" (its file is not the registry's), detail }.
     */
    async add(name) {
      const wanted = hostName(name);
      if (!wanted) return { ok: false, reason: "shape", detail: `name: 1 to ${HOST_NAME_MOST} characters, not "${LOCAL_HOST}"` };
      const key = randomBytes(32).toString("hex");
      return changed((hosts) => {
        if (hosts.some((host) => host.name.toLowerCase() === wanted.toLowerCase())) return { answer: { ok: false, reason: "conflict", detail: "a host of that name is registered" } };
        if (hosts.length >= HOSTS_MOST) return { answer: { ok: false, reason: "too-large", detail: `${HOSTS_MOST} hosts at most` } };
        const host = { id: `h-${randomBytes(10).toString("hex")}`, name: wanted, key: digestOf(key).toString("hex"), added: new Date(now()).toISOString() };
        return { hosts: [...hosts, host], answer: { ok: true, host: shown(host), key } };
      });
    },
    /**
     * Host `id` taken off: its key opens nothing from here on. { ok: true, host } or { ok: false, reason: "missing" |
     * "registry" }. What Gallery holds of it (its grants, its claims of snapshots) its caller lets go: ./host-routes.mjs, or a
     * command with no server running, the store's `forget`.
     */
    remove: (id) => changed((hosts) => {
      const host = hosts.find((each) => each.id === id);
      if (!host) return { answer: { ok: false, reason: "missing" } };
      return { hosts: hosts.filter((each) => each !== host), answer: { ok: true, host: shown(host) } };
    }),
    /** The host whose key is `key`, or null: every one compared, each in constant time, by the key's hash. */
    async hostOf(key) {
      const asked = digestOf(typeof key === "string" ? key : "");
      let found = null;
      for (const host of (await read()).hosts) if (timingSafeEqual(Buffer.from(host.key, "hex"), asked)) found = host;
      return found && typeof key === "string" && KEY.test(key) ? shown(found) : null;
    },
    /** Whether host `id` is registered (the built-in one always). */
    has: async (id) => id === LOCAL_HOST || (await read()).hosts.some((host) => host.id === id),
  });
}
