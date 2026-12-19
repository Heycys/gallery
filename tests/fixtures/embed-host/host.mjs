#!/usr/bin/env node
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// A mock host (docs/embed.md "Trying it: the mock hosts"): a program of this computer that keeps versions of
// documents and shows one in a window of its own, as Gallery's host contract has it, made of two parts as such a host is:
//   - its process (this module): it holds the host's key (read from Gallery's data folder, <data>/host.key, as a host is
//     given it), hands Gallery each version as a bundle, withdraws what it no longer grants, makes and disposes the panels
//     that show one, and serves its own page; every request it makes of Gallery is kept in `asks` (a test reads that it asked
//     /__gallery/host/* and nothing else of Gallery's);
//   - its page (./index.html, at its own origin, http://127.0.0.1:<its port>): it frames each panel's page, speaks the embed's
//     messages with it (gallery/embed v1) and keeps what it was told: the messages it took, the ones it dropped and why (a
//     window or an origin not the panel's, a message of a panel it no longer shows, a quote not of its strict shape), each
//     panel's last place (what it makes a panel again with), its quotes; or, a slot opened raw, the second protocol's messages
//     as they are (v2 原始消息: its hello as each page loads, by the frame's window or by a port it hands the page, an open
//     after the page's hello, and whatever a test posts, word for word, with nothing of an SDK between);
//   - as a host of the second protocol (v2()): it registers itself with Gallery's management key (POST /__gallery/host/v2/hosts:
//     a host's own key, given once), then hands in its bundles, asks grants and makes their panels with that key alone.
// It never opens Gallery's workbench, adds no folder and has nothing scanned: Gallery's server is all it needs.
//
// The samples it hands in are tests/fixtures/embed-host/snapshots/ (written up for these tests, kept byte for byte by
// .gitattributes): v1/ and v2/, two versions of docs/report.md (the words on line 120, then on line 140 below 20 lines the second
// one adds) each with its own docs/chart.png; disk/, what a local disk holds under the same two paths; lines/, one text with LF,
// CRLF, a CR alone and a byte order mark; raw-html/, a document with HTML of its own (a block, a script, a frame, an on…
// attribute); kinds/, one of each other kind a snapshot takes (KIND_SAMPLES: a code file, a plain text, a CSV with a header and a
// line break inside a quoted cell, a JSONL, a plain page with a script of its own, a YAML with CRLF line endings, a picture).
//
// Run alone, it is a host to try by hand, beside a Gallery server of its own data folder (gallery sandbox's, say):
//   node tests/fixtures/embed-host/host.mjs [--data <Gallery's data folder>] [--port <the host's port>] [--lang zh|en]
// It hands in v1 and v2, makes a panel of each and says the address of its page, which shows them side by side with the
// messages they say (its own data folder by default: GALLERY_DATA_DIR, else Gallery's default one; the server's port that
// folder's server.json says).

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The samples' folder. */
export const SAMPLES = path.join(HERE, "snapshots");
const PAGE = path.join(HERE, "index.html");
const ROUTES = new Set(["snapshot", "revoke", "panel", "dispose"]);
const V2_ROUTES = new Set(["snapshot", "grant", "panel", "revoke", "dispose", "receipt", "supports", "buffer", "writer"]);

/** The SHA-256 of `bytes` (a Buffer or a string as UTF-8), lowercase hex. */
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * The samples of kinds/ by their format's row (src/shared/format-rows.mjs): the file each is, and where the host's tree has it.
 * kindBundle(format) makes one a bundle.
 */
export const KIND_SAMPLES = Object.freeze({
  code: { file: "parse.ts", path: "src/parse.ts" },
  text: { file: "notes.txt", path: "memo/weekly.txt" },
  csv: { file: "sales.csv", path: "data/sales.csv" },
  jsonl: { file: "events.jsonl", path: "data/events.jsonl" },
  "web-html": { file: "page.html", path: "site/page.html" },
  yaml: { file: "config.yaml", path: "config.yaml" },
  image: { file: "chart.png", path: "docs/chart.png" },
});

/** The sample of format `format` (KIND_SAMPLES) as a bundle, its version `id`: { bundle, source, path }. */
export async function kindBundle(format, { id = `kind-${format}` } = {}) {
  const { file, path: where } = KIND_SAMPLES[format];
  const source = await sample(`kinds/${file}`);
  return { bundle: bundleOf({ id, path: where, source, format }), source, path: where };
}

/** A sample's bytes, by its path under the samples' folder ("v1/report.md"). */
export const sample = (relative) => fs.readFile(path.join(SAMPLES, ...relative.split("/")));

/**
 * A bundle as a host hands it in (POST /__gallery/host/snapshot): the document `source` (bytes or a string) at `path` in the
 * host's tree, its version's id `id`, its files `resources` ([{ path, bytes }]), every hash the host's own; `digest` a hash to
 * say instead of the source's (a host's mistake), `dialect` how its Markdown reads, `format` the format row's id it is of
 * (Markdown's by default).
 */
export function bundleOf({ id, path: where, source, resources = [], digest = null, dialect = undefined, format = "markdown" }) {
  const bytes = Buffer.isBuffer(source) ? source : Buffer.from(String(source), "utf8");
  return {
    artifact: { id, sha256: digest ?? sha256(bytes) },
    path: where,
    format,
    source: bytes.toString("base64"),
    resources: resources.map((each) => ({ path: each.path, sha256: each.digest ?? sha256(each.bytes), bytes: Buffer.from(each.bytes).toString("base64") })),
    ...(dialect ? { dialect } : {}),
  };
}

/** Version `name` of docs/report.md (the samples' v1, v2 or disk) as a bundle, with its docs/chart.png: { bundle, source, chart }. */
export async function reportBundle(name, { id = `report-${name}`, path: where = "docs/report.md" } = {}) {
  const source = await sample(`${name}/report.md`);
  const chart = await sample(`${name}/chart.png`);
  const folder = path.posix.dirname(where);
  return { bundle: bundleOf({ id, path: where, source, resources: [{ path: `${folder === "." ? "" : `${folder}/`}chart.png`, bytes: chart }] }), source, chart };
}

// A port of GALLERY_TEST_PORTS ("15120-15159"), from its top down (the studio's server takes the first one from its bottom),
// free now; else one the system gives.
const free = (port) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once("error", () => resolve(false));
  probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
});
async function hostPort() {
  const range = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
  if (!range) return 0;
  for (let port = Number(range[2]); port >= Number(range[1]); port--) if (await free(port)) return port;
  return 0;
}

/**
 * The mock host (above), beside Gallery's server at `gallery.port` whose data folder is `gallery.data` (where its key is). Its
 * page's server listens at `port` (GALLERY_TEST_PORTS' top by default, else the system's). Returns { origin, port, asks, key(),
 * push(bundle), panel({ snapshot, view?, place?, lang?, origin? }), revoke(body), dispose(panel), raw(route, body, headers),
 * v2(name) (the same host registered for the second protocol under `name`: { id, key, push(bundle), grant(body), panel(body),
 * revoke(body), dispose(panel), supports(body), buffer(body), ask(route, body) }), panels (what its page opens by itself: run alone), close() };
 * each request of Gallery's answers { status, json }.
 */
export async function startMockHost({ gallery, port = null } = {}) {
  if (!gallery?.port || !gallery?.data) throw new Error("a mock host needs Gallery's server: { port, data }");
  const asks = [];
  const panels = [];
  // A request of Gallery's main server, with `headers` (the key's or none).
  const request = (route, body, headers = {}) => new Promise((resolve, reject) => {
    const text = typeof body === "string" ? body : JSON.stringify(body ?? {});
    const asked = http.request({ host: "127.0.0.1", port: gallery.port, path: `/__gallery/host/${route}`, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {}
        asks.push({ route: `/__gallery/host/${route}`, status: response.statusCode, reason: json?.reason ?? null });
        resolve({ status: response.statusCode, json });
      });
    });
    asked.on("error", reject);
    asked.end(text);
  });
  // The host's key: the data folder's, which Gallery writes the first time a host asks (a request without it, refused).
  let key = null;
  const keyOf = async () => {
    if (key) return key;
    const file = path.join(gallery.data, "host.key");
    let kept = (await fs.readFile(file, "utf8").catch(() => "")).trim();
    if (!kept) {
      await request("panel", {});
      kept = (await fs.readFile(file, "utf8").catch(() => "")).trim();
    }
    if (!/^[0-9a-f]{64}$/.test(kept)) throw new Error(`no host key in ${file}`);
    return (key = kept);
  };
  const ask = async (route, body) => {
    if (!ROUTES.has(route)) throw new Error(`no host route ${route}`);
    return request(route, body, { Authorization: `Bearer ${await keyOf()}` });
  };
  // The host registered for the second protocol (its key given once, by the management key), its requests made with that key.
  const v2 = async (name) => {
    const made = await request("v2/hosts", { action: "add", name }, { Authorization: `Bearer ${await keyOf()}` });
    if (made.status !== 201) throw new Error(`no v2 host ${name}: ${made.status} ${JSON.stringify(made.json)}`);
    const { key: own, host: { id } } = made.json;
    const askV2 = (route, body) => {
      if (!V2_ROUTES.has(route)) throw new Error(`no v2 host route ${route}`);
      return request(`v2/${route}`, body, { Authorization: `Bearer ${own}` });
    };
    return {
      id, key: own, ask: askV2,
      push: (bundle) => askV2("snapshot", bundle),
      grant: (body) => askV2("grant", body),
      panel: (body) => askV2("panel", body),
      revoke: (body) => askV2("revoke", body),
      dispose: (panel) => askV2("dispose", { panel }),
      supports: (body) => askV2("supports", body),
      buffer: (body) => askV2("buffer", body),
    };
  };

  const page = await fs.readFile(PAGE);
  const server = http.createServer((incoming, response) => {
    const pathname = new URL(incoming.url ?? "/", "http://127.0.0.1").pathname;
    if (incoming.method !== "GET" && incoming.method !== "HEAD") {
      response.writeHead(405).end();
      return;
    }
    if (pathname === "/" || pathname === "/index.html") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      response.end(incoming.method === "HEAD" ? undefined : page);
      return;
    }
    if (pathname === "/panels.json") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(panels));
      return;
    }
    response.writeHead(pathname === "/favicon.ico" ? 204 : 404, { "Cache-Control": "no-store" });
    response.end();
  });
  const wanted = port ?? (await hostPort());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(wanted, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const own = server.address().port;
  const origin = `http://127.0.0.1:${own}`;
  return {
    origin,
    port: own,
    asks,
    panels,
    key: keyOf,
    push: (bundle) => ask("snapshot", bundle),
    panel: ({ snapshot, view, place, lang, origin: framedBy = origin }) => ask("panel", { snapshot, origin: framedBy, ...(view ? { view } : {}), ...(place ? { place } : {}), ...(lang ? { lang } : {}) }),
    revoke: (body) => ask("revoke", body),
    dispose: (panel) => ask("dispose", { panel }),
    /** A request as given: no key unless `headers` has one (what a page, a wrong key, a browser would send). */
    raw: (route, body, headers = {}) => request(route, body, headers),
    v2,
    async close() {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

// ---------- run alone: a host to try by hand ----------

async function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const { dataDirectory } = await import("../../../src/shared/gallery-paths.mjs");
  const data = path.resolve(option("--data") ?? process.env.GALLERY_DATA_DIR ?? dataDirectory());
  const record = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8").catch(() => "null"));
  if (!record?.port) throw new Error(`no Gallery server runs with the data folder ${data} (no server.json): start one first`);
  const host = await startMockHost({ gallery: { port: record.port, data }, port: option("--port") ? Number(option("--port")) : 0 });
  const lang = option("--lang");
  for (const name of ["v1", "v2"]) {
    const { bundle } = await reportBundle(name);
    const kept = await host.push(bundle);
    if (kept.status >= 300) throw new Error(`${name}: ${kept.status} ${JSON.stringify(kept.json)}`);
    const made = await host.panel({ snapshot: kept.json.snapshot, ...(lang ? { lang } : {}) });
    if (made.status >= 300) throw new Error(`${name}: ${made.status} ${JSON.stringify(made.json)}`);
    host.panels.push({ slot: name, ...made.json, init: { snapshot: kept.json.snapshot, sha256: bundle.artifact.sha256 }, version: bundle.artifact });
  }
  console.log(`The mock host's page: ${host.origin}/?panels (Ctrl+C stops it)`);
  process.on("SIGINT", () => void host.close().then(() => process.exit(0)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
