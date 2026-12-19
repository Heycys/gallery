#!/usr/bin/env node
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { reportBundle } from "./host.mjs";
import { createMemoryHost } from "./memory-host.mjs";

// The mock host of the SDK (docs/folders.md "The mock host", "The SDK"): a host as a program that ships Gallery's SDK would be,
// written with nothing of the protocol's own words: its process speaks to Gallery through the SDK's Node side (src/embed/host.mjs
// createHostClient, managementKey), its page through the built client (embed/client.mjs, src/embed/client.ts bundled as the release
// build bundles it). Several of them at once, each on an origin of its own with a key of its own (a host registered by the
// management key: POST /__gallery/host/v2/hosts, its key given once), none knowing the other's.
//   - its process (startSdkHost below): registers itself, hands in bundles, asks grants and makes their panels with its own key
//     (`client`: every request of v2 by name; every one it made of Gallery kept in `asks`), holds files in its memory alone
//     (`memory`: ./memory-host.mjs, its buffers, each save a panel's page asks of them applied there), and serves its page, the
//     SDK's client beside it (/client.mjs) and the page's own requests of its process (POST /host/save, /host/read: a buffer's
//     words; /host/receipt: what became of a file panel's batch, asked of Gallery by request id), of its own origin alone;
//   - its page (./index-v2.html): each panel framed in a slot through the SDK's connectPanel, its events kept, and the reader's
//     quote draft (引用草稿: quotes added from a panel's selection, one taken away, a note written, the text to send previewed and
//     edited, 发送 kept in a log of what was sent; the text the SDK's quoteAsText writes, which a host that takes text alone sends).
// A test drives the page through window.sdkHost and the process through what startSdkHost answers.
//
// GALLERY_TEST_EMBED_SDK=<a package's embed/ folder> (release/npm/embed, the release build's): that client.mjs served and that
// host.mjs asked, the SDK as it ships; else both of src/embed/, the client bundled here as the release build does.
//
// Run alone, it is two hosts to try by hand, beside a Gallery server of a data folder of its own (gallery sandbox's, say):
//   node tests/fixtures/embed-host/host-v2.mjs [--data <Gallery's data folder>] [--lang zh|en]
// Each hands in docs/report.md's first version, makes a panel of it and says its page's address (/?panels).

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const PAGE = path.join(HERE, "index-v2.html");
const SDK_DIR = process.env.GALLERY_TEST_EMBED_SDK ? path.resolve(process.env.GALLERY_TEST_EMBED_SDK) : null;

// The client as the release build bundles it (src/cli/release-build.mjs sdkBuild): for the browser, ESM, nothing of a package.
let clientBuilt = null;
/** The SDK's client for a host's page, as it ships: { text, inputs (the files of the repository it is made of, none where given built) }. */
export function sdkClient() {
  clientBuilt ??= (async () => {
    if (SDK_DIR) return { text: await fs.readFile(path.join(SDK_DIR, "client.mjs"), "utf8"), inputs: [] };
    const made = await build({ absWorkingDir: ROOT, entryPoints: ["src/embed/client.ts"], bundle: true, platform: "browser", format: "esm", target: "es2022", write: false, legalComments: "none", logLevel: "error", metafile: true });
    return { text: made.outputFiles[0].text, inputs: Object.keys(made.metafile.inputs).map((input) => input.replaceAll("\\", "/")) };
  })();
  return clientBuilt;
}
/** The files of the repository the SDK's Node side is made of (src/embed/host.mjs bundled for Node, as the release build does). */
export async function sdkHostInputs() {
  if (SDK_DIR) return [];
  const made = await build({ absWorkingDir: ROOT, entryPoints: ["src/embed/host.mjs"], bundle: true, platform: "node", format: "esm", target: "node22", write: false, logLevel: "error", metafile: true });
  return Object.keys(made.metafile.inputs).map((input) => input.replaceAll("\\", "/"));
}
let nodeSide = null;
const sdkNode = () => (nodeSide ??= import(pathToFileURL(SDK_DIR ? path.join(SDK_DIR, "host.mjs") : path.join(ROOT, "src", "embed", "host.mjs")).href));

// A port of GALLERY_TEST_PORTS from its top down, below `below` (another host's), free now; else one the system gives.
const free = (port) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once("error", () => resolve(false));
  probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
});
const taken = new Set();
async function hostPort() {
  const range = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
  if (!range) return 0;
  // (The mock host of ./host.mjs takes the top one: these start below it.)
  for (let port = Number(range[2]) - 1; port >= Number(range[1]); port--) {
    if (taken.has(port)) continue;
    if (await free(port)) {
      taken.add(port);
      return port;
    }
  }
  return 0;
}

const readJson = (incoming, most = 4_000_000) => new Promise((resolve) => {
  const chunks = [];
  let size = 0;
  incoming.on("data", (chunk) => {
    size += chunk.length;
    if (size > most) incoming.destroy();
    else chunks.push(chunk);
  });
  incoming.on("end", () => {
    try {
      resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      resolve(null);
    }
  });
  incoming.on("error", () => resolve(null));
});

/**
 * A host of the SDK named `name` beside Gallery's server at `gallery.port` (its data folder `gallery.data`, where the management key
 * is), its page at its own origin (a port of GALLERY_TEST_PORTS below the top, else the system's). `files`: what its memory holds
 * ({ path: words | Buffer }). Answers { name, id, key, origin, port, page (its page's address), client (the SDK's requests of v2, by
 * this host's key), asks (each request it made of Gallery: { route, status, reason }), memory, push(bundle), grant(doc, { actions,
 * workspace }), panel(bundle | snapshot, { actions, view, place, lang }), close() }; push answers { status, json } as the other mock
 * host does, panel { status, json: the panel and `grant`, `snapshot` }.
 */
export async function startSdkHost({ gallery, name, files = {}, port = null } = {}) {
  if (!gallery?.port || !gallery?.data) throw new Error("a host of the SDK needs Gallery's server: { port, data }");
  if (typeof name !== "string" || !name) throw new Error("a host of the SDK needs a name");
  const { createHostClient, managementKey } = await sdkNode();
  const url = `http://127.0.0.1:${gallery.port}`;
  const asks = [];
  // Each request kept as the host makes it: its route, its status, why it was refused.
  const kept = (client) => Object.fromEntries(Object.entries(client).map(([key, value]) => [key, typeof value !== "function" ? value : async (...args) => {
    const answer = await value(...args);
    asks.push({ route: `/__gallery/host/v2/${key}`, status: answer?.status ?? null, reason: answer?.reason ?? null });
    return answer;
  }]));
  // The management key (made by the server at the first request of a host: one without it, refused, as a host's first start does).
  let management = await managementKey({ data: gallery.data });
  if (!management) {
    await new Promise((resolve) => {
      const asked = http.request({ host: "127.0.0.1", port: gallery.port, path: "/__gallery/host/v2/hosts", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": 2 } }, (response) => {
        response.resume();
        response.on("end", resolve);
      });
      asked.on("error", resolve);
      asked.end("{}");
    });
    management = await managementKey({ data: gallery.data });
  }
  if (!management) throw new Error(`no management key in ${gallery.data}`);
  const added = await kept(createHostClient({ url, key: management })).hosts({ action: "add", name });
  if (added.status !== 201 || !added.key) throw new Error(`no host ${name}: ${added.status} ${JSON.stringify(added)}`);
  const own = added.key;
  const client = kept(createHostClient({ url, key: own }));
  const answer = (said) => {
    const { status, ...json } = said ?? {};
    return { status, json };
  };
  const v2 = {
    buffer: async (body) => answer(await client.buffer(body)),
    grant: async (body) => answer(await client.grant(body)),
    panel: async (body) => answer(await client.panel(body)),
  };

  let server = null;
  let origin = null;
  const host = {
    name,
    id: added.host.id,
    key: own,
    asks,
    client,
    memory: null,
    get origin() {
      return origin;
    },
    /** A bundle handed in (./host.mjs bundleOf's: its bytes base64, which the SDK passes on as they are). */
    push: async (bundle) => answer(await client.snapshot(bundle)),
    /** A grant of `doc` ({ provider, id } or a file's { provider: "file", path, root? }) for this host's page. */
    grant: async (doc, { actions = ["view", "quote"], workspace = "w", life } = {}) => answer(await client.grant({ workspace, doc, actions, origin, ...(life ? { life } : {}) })),
    /**
     * A panel of `of` (a bundle, handed in first; or a snapshot's id): granted for this host's page (`actions`), made (`view`,
     * `place`, `lang`): { status, json: { …the panel, grant, snapshot } }.
     */
    async panel(of, { actions = ["view", "quote"], view = null, place = null, lang = null, workspace = "w" } = {}) {
      let snapshot = typeof of === "string" ? of : null;
      if (!snapshot) {
        const put = await host.push(of);
        if (put.status !== 201 && put.status !== 200) return put;
        snapshot = put.json.snapshot;
      }
      const granted = await host.grant({ provider: "snapshot", id: snapshot }, { actions, workspace });
      if (granted.status !== 201) return granted;
      const made = await v2.panel({ grant: granted.json.grant.id, ...(view ? { view } : {}), ...(place ? { place } : {}), ...(lang ? { lang } : {}) });
      return made.status === 201 ? { status: 201, json: { ...made.json, grant: granted.json.grant, snapshot } } : made;
    },
    revoke: async (body) => answer(await client.revoke(body)),
    dispose: async (panel) => answer(await client.dispose(panel)),
    async close() {
      if (!server) return;
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      if (port === null && host.port) taken.delete(host.port);
    },
  };

  // The page's own requests of its process: its origin's alone (a page of another origin, a frame of the embed's, never).
  const pageAsks = {
    save: ({ doc, ask }) => host.memory.save(doc, ask),
    read: ({ doc }) => host.memory.read(doc),
    async receipt({ grant, id }) {
      const said = await client.receipt({ grant, requestId: id });
      if (said.status === 404) return { state: "none" };
      if (said.status !== 200) return { state: "none", reason: said.reason ?? String(said.status) };
      return { state: said.state, ...(said.version ? { version: String(said.version) } : {}), ...(said.reason ? { reason: said.reason } : {}) };
    },
  };
  const page = await fs.readFile(PAGE);
  server = http.createServer(async (incoming, response) => {
    const pathname = new URL(incoming.url ?? "/", "http://127.0.0.1").pathname;
    const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (incoming.method === "POST" && pathname.startsWith("/host/")) {
      const route = pageAsks[pathname.slice("/host/".length)];
      if (!route || incoming.headers.origin !== origin || !String(incoming.headers["content-type"] ?? "").startsWith("application/json")) {
        response.writeHead(403, headers).end();
        return;
      }
      const body = await readJson(incoming);
      let said;
      try {
        said = await route(body ?? {});
      } catch (error) {
        said = { state: "refused", reason: "internal", detail: error.message };
      }
      response.writeHead(200, { ...headers, "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(said));
      return;
    }
    if (incoming.method !== "GET" && incoming.method !== "HEAD") {
      response.writeHead(405, headers).end();
      return;
    }
    if (pathname === "/" || pathname === "/index.html") {
      response.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" });
      response.end(incoming.method === "HEAD" ? undefined : page);
      return;
    }
    if (pathname === "/client.mjs") {
      const { text } = await sdkClient();
      response.writeHead(200, { ...headers, "Content-Type": "text/javascript; charset=utf-8" });
      response.end(incoming.method === "HEAD" ? undefined : text);
      return;
    }
    if (pathname === "/panels.json") {
      response.writeHead(200, { ...headers, "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(host.shown ?? []));
      return;
    }
    response.writeHead(pathname === "/favicon.ico" ? 204 : 404, headers);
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
  host.port = server.address().port;
  origin = `http://127.0.0.1:${host.port}`;
  host.page = `${origin}/?name=${encodeURIComponent(name)}`;
  // (Its buffers' grants are for this origin, known now.)
  host.memory = createMemoryHost(v2, { files, workspace: "memory", origin });
  return host;
}

// ---------- run alone: two hosts to try by hand ----------

async function main(argv) {
  const option = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const { dataDirectory } = await import("../../../src/shared/gallery-paths.mjs");
  const data = path.resolve(option("--data") ?? process.env.GALLERY_DATA_DIR ?? dataDirectory());
  const record = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8").catch(() => "null"));
  if (!record?.port) throw new Error(`no Gallery server runs with the data folder ${data} (no server.json): start one first`);
  const lang = option("--lang");
  const hosts = [];
  for (const name of ["host-a", "host-b"]) {
    const host = await startSdkHost({ gallery: { port: record.port, data }, name: `${name}-${Date.now().toString(36)}` });
    const { bundle } = await reportBundle("v1");
    const made = await host.panel(bundle, lang ? { lang } : {});
    if (made.status !== 201) throw new Error(`${name}: ${made.status} ${JSON.stringify(made.json)}`);
    host.shown = [{ slot: "report", made: made.json, version: bundle.artifact }];
    hosts.push(host);
    console.log(`${name}: ${host.origin}/?panels`);
  }
  console.log("(Ctrl+C stops them)");
  process.on("SIGINT", () => void Promise.all(hosts.map((host) => host.close())).then(() => process.exit(0)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
