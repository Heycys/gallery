import { randomBytes } from "node:crypto";
import path from "node:path";
import { hostOrigin } from "../shared/embed.mjs";
import { isHostId } from "./host-registry.mjs";

// A host's grants (docs/embed.md "Hosts, keys and requests"): what a host (./host-registry.mjs) said one of its
// windows may do with one document, for a while. A panel is made of one (./host-routes.mjs), and lives no longer than it:
//   { id, host, workspace   the host's own word for where the document is: opaque, what it withdraws a workspace's by
//     doc: { provider, id }  the document: "snapshot" and its id (the one provider that has panels so far), "buffer", "file"
//     actions                what the window may ask: of GRANT_ACTIONS ("view", without which no panel is made)
//     origin                 the page that frames its panels, alone (src/shared/embed.mjs hostOrigin)
//     made, until            when it was made and when it ends whatever happens (GRANT_LIFE at most), and it ends sooner left
//                            unused GRANT_IDLE: a panel made of it or asked of one is a use }
// In memory alone: a server that starts again has none, and the host asks again. One host's are that host's alone: it is asked of
// each function here, and a grant of another host's is answered as none at all. Past GRANTS_MOST of one host's, its one used
// longest ago goes, never another's.
// What ends a grant closes its panels: the embed source (./embed-source.mjs) asks `use` at every request of a panel, so that a
// grant gone answers nothing from that moment, whether or not anyone closed them.

/** A grant left unused this long (ms) is gone. */
export const GRANT_IDLE = 12 * 60 * 60 * 1000;
/** A grant lives at most this long (ms), however used. */
export const GRANT_LIFE = 7 * 24 * 60 * 60 * 1000;
/** One host's grants at once at most. */
export const GRANTS_MOST = 512;
/** What a window may be let do with its document. */
export const GRANT_ACTIONS = Object.freeze(["view", "quote", "edit", "export", "commit"]);
/** Where a grant's document comes from. */
export const GRANT_PROVIDERS = Object.freeze(["snapshot", "buffer", "file"]);
/** The characters of a host's word for a workspace at most, and of a document's id (the second protocol's doc.id, embed-wire's). */
export const WORKSPACE_MOST = 128;
const DOC_ID_MOST = 256;
/** A grant's id: Gallery's, random. */
export const GRANT_ID = /^[A-Za-z0-9_-]{24}$/;

const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// A host's own word (a workspace's, a document's id): 1 to `most` characters, none a control character.
const word = (value, most) => typeof value === "string" && value.length >= 1 && value.length <= most && !/[\u0000-\u001f\u007f]/.test(value);
/** Whether `value` is a host's word for a workspace. */
export const isWorkspace = (value) => word(value, WORKSPACE_MOST);
/** A document as a grant names one, cleaned ({ provider, id }), or null. */
export const grantDoc = (value) => (plain(value) && GRANT_PROVIDERS.includes(value.provider) && word(value.id, DOC_ID_MOST) ? Object.freeze({ provider: value.provider, id: value.id }) : null);

/**
 * What a host asks a grant for (`body`), checked: { ok: true, wanted: { workspace, doc, actions, origin, life } } or { ok: false,
 * reason: "shape" | "origin", detail }. `life` (ms, GRANT_LIFE when not said): how long at most, never longer than that.
 */
export function checkGrant(body) {
  const no = (detail, reason = "shape") => ({ ok: false, reason, detail });
  if (!plain(body)) return no("a JSON object");
  if (!isWorkspace(body.workspace)) return no(`workspace: the host's word for it, 1 to ${WORKSPACE_MOST} characters`);
  const doc = grantDoc(body.doc);
  if (!doc) return no(`doc: { provider (${GRANT_PROVIDERS.join(", ")}), id }`);
  if (!Array.isArray(body.actions) || !body.actions.length || body.actions.some((action) => !GRANT_ACTIONS.includes(action))) return no(`actions: some of ${GRANT_ACTIONS.join(", ")}`);
  const origin = hostOrigin(body.origin);
  if (!origin) return no("scheme://host[:port], nothing after it", "origin");
  if (body.life !== undefined && (!Number.isSafeInteger(body.life) || body.life < 1 || body.life > GRANT_LIFE)) return no(`life: ms, ${GRANT_LIFE} at most`);
  return { ok: true, wanted: { workspace: body.workspace, doc, actions: GRANT_ACTIONS.filter((action) => body.actions.includes(action)), origin, life: body.life ?? GRANT_LIFE } };
}

/** The grants of every host (above): { issue, get, use, revoke, forget, list }. `now()`, `idle`, `most`: the tests'. */
export function createHostGrants({ now = () => Date.now(), idle = GRANT_IDLE, most = GRANTS_MOST } = {}) {
  const grants = new Map(); // id -> { id, host, workspace, doc, actions, origin, made, until, used }
  const ended = new Set(); // hosts removed: what was still being answered for one gives it nothing more (its id is never another's)

  const over = (grant) => now() >= grant.until || now() - grant.used > idle;
  // The live grant `id`, or null: one that has ended is dropped as it is looked at.
  const live = (id) => {
    const grant = typeof id === "string" ? grants.get(id) : undefined;
    if (!grant) return null;
    if (!over(grant)) return grant;
    grants.delete(id);
    return null;
  };
  const prune = () => {
    for (const [id, grant] of grants) if (over(grant)) grants.delete(id);
  };
  const shown = (grant) => Object.freeze({
    id: grant.id, host: grant.host, workspace: grant.workspace, doc: grant.doc, actions: [...grant.actions], origin: grant.origin,
    made: new Date(grant.made).toISOString(), expires: new Date(grant.until).toISOString(), idle,
  });
  const take = (wanted) => {
    const ids = [];
    for (const [id, grant] of grants) {
      if (!wanted(grant)) continue;
      grants.delete(id);
      ids.push(id);
    }
    return ids;
  };

  return Object.freeze({
    /** A grant of host `host` for what checkGrant let through (`wanted`): the grant, or null for a host that was removed. */
    issue(host, { workspace, doc, actions, origin, life = GRANT_LIFE }) {
      if (!isHostId(host)) throw new Error("a grant is a host's");
      if (ended.has(host)) return null;
      prune();
      const own = [...grants.values()].filter((grant) => grant.host === host).sort((a, b) => a.used - b.used);
      for (const grant of own.slice(0, Math.max(0, own.length - most + 1))) grants.delete(grant.id);
      const at = now();
      const grant = { id: randomBytes(18).toString("base64url"), host, workspace, doc, actions: Object.freeze([...actions]), origin, made: at, until: at + Math.min(life, GRANT_LIFE), used: at };
      grants.set(grant.id, grant);
      return shown(grant);
    },
    /** Host `host`'s live grant `id`, or null: none, one that ended, or another host's, all alike. */
    get(host, id) {
      const grant = live(id);
      return grant && grant.host === host ? shown(grant) : null;
    },
    /** Grant `id` used by a panel of host `host`: whether it is live and that host's (its time of use moves then). */
    use(host, id) {
      const grant = live(id);
      if (!grant || grant.host !== host) return false;
      grant.used = now();
      return true;
    },
    /**
     * Host `host`'s grants withdrawn, its own alone: `{ grant }` that one, `{ workspace }` and `{ doc: { provider, id } }` those of
     * it (given both, of both), `{ all: true }` every one. The ids gone (none for nothing of the kind).
     */
    revoke(host, { grant: id = null, workspace = null, doc = null, all = false } = {}) {
      prune();
      if (id === null && workspace === null && doc === null && all !== true) return [];
      return take((grant) => grant.host === host && (id === null || grant.id === id) && (workspace === null || grant.workspace === workspace) && (doc === null || (grant.doc.provider === doc.provider && grant.doc.id === doc.id)));
    },
    /** Host `host` removed: its grants gone, and none made for it again. The ids gone. */
    forget(host) {
      ended.add(host);
      return take((grant) => grant.host === host);
    },
    /** The live grants, of host `host` or (null) of every one. */
    list(host = null) {
      prune();
      return [...grants.values()].filter((grant) => host === null || grant.host === host).map(shown);
    },
  });
}

// ---------- what is written in the log ----------

// What a line of the log never holds: a panel's address (its capability lets whoever has it read the panel), a key, and any
// run of characters that may be one of them, a long hash among them (nothing tells it from a key).
const LINE_MOST = 400;
/**
 * A line of the log with nothing in it that opens anything: the capability of a panel's address (/e/…/), what follows "Bearer",
 * a run of 24 or more characters of base64url (a key, a capability, a panel's or a grant's id; a snapshot's id and an object's hash
 * are such runs too, and go with them) written …; cut at LINE_MOST characters, on one line.
 */
export function redactLine(line) {
  return String(line ?? "")
    .replace(/\s+/g, " ")
    .replace(/\/e\/[^/\s"'<>?#]+/g, "/e/…")
    .replace(/\bBearer\s+\S+/gi, "Bearer …")
    .replace(/[A-Za-z0-9_-]{24,}/g, "…")
    .slice(0, LINE_MOST);
}
/**
 * What went wrong (`error`) as the log has it: its code, else its name, and the place in Gallery's own source it came from (a
 * file's name and line). Never its message: one of a reader of a document, of JSON or of an address holds what it was reading.
 */
export function errorCode(error) {
  const code = /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(String(error?.code ?? "")) ? String(error.code) : /^[A-Za-z]{1,60}$/.test(String(error?.name ?? "")) ? String(error.name) : "error";
  const message = String(error?.message ?? "");
  const stack = String(error?.stack ?? "");
  const from = message && stack.includes(message) ? stack.indexOf(message) + message.length : 0;
  const frame = [...stack.slice(from).matchAll(/\n\s+at [^\n]*?([^\s()]+?):(\d+):\d+\)?(?=\n|$)/g)].find((each) => !each[1].startsWith("node:"));
  const name = frame ? path.posix.basename(frame[1].replace(/\\/g, "/").split(/[?#]/)[0]) : "";
  return redactLine(/^[A-Za-z0-9._-]{1,80}$/.test(name) ? `${code} (${name}:${frame[2]})` : code);
}
