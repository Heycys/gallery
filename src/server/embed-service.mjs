import fs from "node:fs/promises";
import path from "node:path";
import { recordHolds } from "../shared/server-record.mjs";
import { LOCAL_HOST } from "./host-registry.mjs";
import { createHostRoutes } from "./host-routes.mjs";

// The in-process service (docs/folders.md "The SDK", "In the host's own process"; the multi-host plan's D14): for a program of its
// own that shows a document in a panel without Gallery running, the hosts' requests (./host-routes.mjs) answered within its process,
// over no port of the main server's and asked by no key, the embed source (./embed-source.mjs, an origin of its own, a port only
// it listens on) serving the panels' pages. It keeps what it is handed in `data`, the host's own folder for it (never Gallery's
// data folder while a Gallery server runs on it: refused, `running`), and does nothing but that: snapshots, buffers (in memory
// alone, ./buffer-store.mjs), grants, panels. No workbench, no folders (folders.json is never read or written), no documents of
// Gallery's, no watcher. The npm package carries it as embed/service.mjs (dist/embed-service.mjs, the release build:
// src/cli/release-build.mjs).
//
// createEmbedService({ data, language, logger }) → a service, each of whose requests answers as the route of v2 of its name does
// (with its `status`, the route's HTTP status, beside its fields), asked as the built-in host:
//   snapshot(bundle)  a bundle (src/core/snapshots.mjs checkSnapshot's), its bytes a Uint8Array (or base64)
//   buffer(ask)       { action: "put" | "update", id, path, version, text, resources? (each `bytes` a Uint8Array, or base64) |
//                     resourcesFrom?, … }, { action: "drop", buffer } or { action: "list" }: the host's words for a document, in
//                     memory alone (its panels' pages told `changed` by the host as it puts another version)
//   grant(ask)        { workspace, doc: { provider, id }, actions, origin, life? }
//   panel(ask)        { grant, view?, place?, lang? } → { ok, panel, address, origin, addresses, grant }
//   revoke(ask), dispose(panel), receipt(ask), supports(ask)
//   close()           every panel closed and the embed source's port with them; what it was handed stays in `data`.

/** Why an in-process service of a data folder is not made. */
export const SERVICE_REFUSALS = Object.freeze(["shape", "running"]);

const V2 = (name) => `/__gallery/host/v2/${name}`;
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// Bytes as the route takes them: base64 (a string given is taken as it is, the route checking it).
const base64Of = (value) => (value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64") : value);

/**
 * An in-process service of the host's data folder `data` (above). `language` "zh" or "en", or a function of none that says one:
 * the language of the panels' pages where a request says none (Gallery's file language by default). `files`: the kit's folders
 * (the tests'); `idle`, `most`, `now`: the panels' (the embed source's) and the grants'.
 */
export async function createEmbedService({ data, language, logger = console, files, idle, most, now } = {}) {
  if (typeof data !== "string" || !path.isAbsolute(data)) throw Object.assign(new TypeError("createEmbedService: data, the host's own folder, an absolute path"), { reason: "shape" });
  if (language !== undefined && language !== "zh" && language !== "en" && typeof language !== "function") throw Object.assign(new TypeError("createEmbedService: language zh or en"), { reason: "shape" });
  // (Gallery running on the same folder writes its snapshots and its key there too: two writers of one store.)
  let record = null;
  try {
    record = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8"));
  } catch {}
  if (record && (await recordHolds(record))) throw Object.assign(new Error("createEmbedService: a Gallery server runs on this data folder; ask it (embed/host.mjs) or give the service a folder of its own"), { reason: "running" });

  const embedOptions = {
    ...(files ? { files } : {}),
    ...(idle ? { idle } : {}),
    ...(most ? { most } : {}),
    ...(now ? { now } : {}),
    ...(language === undefined ? {} : { language: typeof language === "function" ? language : () => language }),
  };
  const routes = createHostRoutes({ data, logger, embedOptions, grantOptions: now ? { now } : {} });
  let closed = false;
  const ask = async (name, body) => {
    if (closed) return { ok: false, reason: "closed", status: 410 };
    if (!plain(body)) return { ok: false, reason: "shape", detail: "a JSON object", status: 400 };
    const { status, body: answer } = await routes.call(V2(name), body, { host: LOCAL_HOST });
    return { ...answer, status };
  };

  return {
    snapshot(bundle) {
      if (!plain(bundle)) return ask("snapshot", bundle);
      const resources = Array.isArray(bundle.resources) ? bundle.resources.map((each) => (plain(each) ? { ...each, bytes: base64Of(each.bytes) } : each)) : bundle.resources;
      return ask("snapshot", { ...bundle, source: base64Of(bundle.source), ...(resources === undefined ? {} : { resources }) });
    },
    buffer(body) {
      if (!plain(body)) return ask("buffer", body);
      const resources = Array.isArray(body.resources) ? body.resources.map((each) => (plain(each) ? { ...each, bytes: base64Of(each.bytes) } : each)) : body.resources;
      return ask("buffer", { ...body, ...(resources === undefined ? {} : { resources }) });
    },
    grant: (body) => ask("grant", body),
    panel: (body) => ask("panel", body),
    revoke: (body) => ask("revoke", body),
    dispose: (panel) => ask("dispose", { panel }),
    receipt: (body) => ask("receipt", body),
    supports: (body) => ask("supports", body),
    /** The embed source's origin (http://127.0.0.1:<port>), once a panel made it; null before and once closed. */
    get origin() {
      const embed = routes.embed;
      return !closed && embed?.origin ? embed.origin : null;
    },
    /** The live panels' count (the tests', a host's own count). */
    panels: () => (closed || !routes.embed ? 0 : routes.embed.panelsOf(LOCAL_HOST).length),
    get closed() {
      return closed;
    },
    async close() {
      if (closed) return;
      closed = true;
      await routes.close();
    },
  };
}
