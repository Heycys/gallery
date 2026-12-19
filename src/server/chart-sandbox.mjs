import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { ASSETS, publicFileOf } from "../render/assets.mjs";
import { framePolicy, OFFLINE_POLICY, policyText } from "../core/security.mjs";
import { createPdfReaderHost } from "./pdf-reader-host.mjs";

// The chart sandbox (stage 1e;
// docs/render.md "Charts on the trusted page"): a second HTTP server of Gallery's on this computer, 127.0.0.1 at a port of its
// own (an origin that is not Gallery's), one for the whole server (src/server/projects.mjs makes it, closes it with the
// server), that serves three things and nothing else:
//   - a chart frame: /f/<stamp>/frame.html, the page a trusted page's chart frames load (<iframe sandbox="allow-scripts">:
//     src/render/kit/chart-frames/), and the two files it loads, d3 and the frame's runtime (/kit/chart-frame.js as the kit
//     build made it), under a stamp of their contents, kept by the browser a year (immutable; a sandboxed frame's own
//     requests are not cached, so a page draws its static charts with one frame and d3 is read once a page). The frame
//     page's policy (src/core/security.mjs framePolicy): `sandbox allow-scripts` (an opaque origin however it is framed,
//     even by a document's own <iframe> written without the attribute), scripts of this origin and the document's code it
//     is given, nothing loaded besides (no fetch, no picture but data: and blob:, no frame, no worker, no form, no
//     <base>), framed by Gallery's pages alone (the origins `allow` was told: the server's own, http://127.0.0.1:<port>).
//   - an isolated preview (隔离预览): /p/<id>/, a page of the sandbox's own with no script that frames /p/<id>/doc, the
//     document as an offline file runs it (its scripts inline, in a sandbox of scripts alone: OFFLINE_POLICY with
//     `sandbox allow-scripts`); the outer page's frame-src names that one address alone, so the document's frame goes
//     nowhere else (a navigation of its own to the web, a meta refresh, a form: each a navigation of the frame, which its
//     parent's policy decides), and the document reads nothing of the network itself (its own policy). Held a while under a
//     random id that Gallery's page asking for it was told (`preview(html)`), read only by a frame, the document's page
//     once (a second load of it, the document reloading itself, finds none): its bytes let go as it is sent, and those of the
//     previews not yet taken kept to PREVIEW_BYTES in all (the oldest let go first, the newest kept whatever its size).
//   - the PDF reader: /pdf/<stamp>/…, its page and the files it loads (src/server/pdf-reader-host.mjs; docs/render.md "The PDF
//     reader"), framed by Gallery's pages alone, an opaque origin too.
// Refused: anything but GET and HEAD, a Host that is not 127.0.0.1:<its port> (DNS rebinding), either page at the top
// (Sec-Fetch-Dest: document: it would run with no frame's sandbox attribute, though its policy keeps the sandbox), a
// worker, anything not listed (404). Cross-Origin-Resource-Policy: cross-origin on the frame's files (the frame that loads
// them is an opaque origin, which same-origin would refuse; they are public files).

const PAGE_DESTS = new Set(["iframe", "frame"]);
const REFUSED = new Set(["document", "embed", "object", "sharedworker", "serviceworker", "worker", "fencedframe"]);
/** How long an isolated preview is held, how many at most, and the most bytes the pages of those not yet taken hold in all. */
const PREVIEW_MS = 10 * 60_000;
const PREVIEWS_MOST = 24;
export const PREVIEW_BYTES = 64 * 1024 * 1024;

const assetOf = (id) => ASSETS.find((asset) => asset.id === id);

/**
 * The chart sandbox (above). `port`: the port to listen on (0: one the system gives). Returns { start() -> its origin, origin
 * (null until it listens), allow(origin) (a Gallery origin whose pages frame it: http://127.0.0.1:<port> alone), frameAddress()
 * (the frame page's address now), readerAddress() (the PDF reader's page's), preview(html) -> its address, close() }. `previewBytes`: PREVIEW_BYTES, the tests' smaller.
 */
export function createChartSandbox({ port: wanted = 0, logger = console, previewBytes = PREVIEW_BYTES } = {}) {
  const framers = new Set();
  let server = null;
  let starting = null;
  let closed = false; // closed for good: a request still coming in starts no listener again
  let port = 0;
  const origin = () => `http://127.0.0.1:${port}`;
  // The frame's files as they are now (a kit built again under the dev server makes a new stamp): read again when a file changed.
  let made = null;
  const files = () => {
    const sources = [["d3.js", publicFileOf(assetOf("d3"))], ["chart-frame.js", publicFileOf(assetOf("chart-frame"))]];
    const stats = sources.map(([, file]) => fs.statSync(file, { throwIfNoEntry: false }));
    const key = stats.map((stat) => (stat ? `${stat.size}:${stat.mtimeMs}` : "none")).join(" ");
    if (made?.key === key) return made;
    const map = new Map();
    const hash = createHash("sha256");
    for (const [name, file] of sources) {
      const bytes = fs.readFileSync(file);
      hash.update(name).update(bytes);
      map.set(name, bytes);
    }
    made = { key, map, stamp: hash.digest("hex").slice(0, 16) };
    return made;
  };
  const reader = createPdfReaderHost();
  const previews = new Map(); // id -> { body (null once taken), until, theme, taken }
  let previewHeld = 0; // the bytes of the bodies kept
  const letGo = (id) => {
    const held = previews.get(id);
    if (!held) return;
    previewHeld -= held.body?.length ?? 0;
    previews.delete(id);
  };
  const expire = (now) => {
    for (const [id, held] of previews) if (held.until < now) letGo(id);
  };
  const framePage = (stamp) => `<!doctype html><html><head><meta charset="utf-8"><script src="/f/${stamp}/d3.js"></script><script src="/f/${stamp}/chart-frame.js"></script></head><body></body></html>`;
  const frameAncestors = () => (framers.size ? [...framers] : null);
  const plain = (response, status) => {
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff" });
    response.end(String(status));
  };
  function handle(request, response) {
    if (request.method !== "GET" && request.method !== "HEAD") return plain(response, 405);
    if (request.headers.host !== `127.0.0.1:${port}`) return plain(response, 403);
    const dest = request.headers["sec-fetch-dest"];
    if (REFUSED.has(dest) || request.headers["service-worker"] !== undefined) return plain(response, 403);
    let pathname;
    try {
      pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      return plain(response, 400);
    }
    const page = (body, policy, cache) => {
      if (dest !== undefined && !PAGE_DESTS.has(dest)) return plain(response, 403);
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": policy, "Cache-Control": cache, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "cross-origin", "X-DNS-Prefetch-Control": "off" });
      return response.end(request.method === "HEAD" ? undefined : body);
    };
    const preview = /^\/p\/([A-Za-z0-9_-]{16,64})\/(doc)?$/.exec(pathname);
    if (preview) {
      const [, id, inner] = preview;
      expire(Date.now());
      const held = previews.get(id);
      const framers = frameAncestors();
      if (!held || held.until < Date.now() || !framers) return plain(response, 404);
      if (!inner) {
        // The outer page: no script, framed by Gallery's pages alone, its one frame the document's page and nothing else.
        const doc = `${origin()}/p/${id}/doc`;
        // In the workbench's theme (its request's &theme=) from the first frame, else the system's: a page of another color scheme than the frame it
        // stands in is drawn on an opaque white ground (a flash, a white strip where the document's scrollbar is, in the dark).
        const scheme = held.theme ?? "light dark";
        return page(`<!doctype html><html><head><meta charset="utf-8"><style>:root { color-scheme: ${scheme}; } html, body { margin: 0; height: 100%; background: light-dark(#ffffff, #181818); } iframe { display: block; width: 100%; height: 100%; border: 0; }</style></head><body><iframe sandbox="allow-scripts" src="/p/${id}/doc" title="preview"></iframe></body></html>`,
          policyText({ "default-src": ["'none'"], "style-src": ["'unsafe-inline'"], "frame-src": [doc], "base-uri": ["'none'"], "form-action": ["'none'"], "frame-ancestors": framers }), "no-store");
      }
      // The document's page, once: framed by the outer page (this origin) inside Gallery's (every ancestor named); OFFLINE_POLICY with the sandbox,
      // its frames of the web left out too (a document's online embed shows nothing there).
      if (held.taken) return plain(response, 404);
      const body = held.body;
      held.taken = true;
      held.body = null; // sent: kept no longer (a second load finds none anyway)
      previewHeld -= body.length;
      return page(body, policyText({ sandbox: ["allow-scripts"], ...OFFLINE_POLICY, "frame-src": ["data:", "blob:"], "frame-ancestors": [origin(), ...framers] }), "no-store");
    }
    if (pathname.startsWith("/pdf/")) return reader.answer(pathname, { request, response, origin: origin(), framers: frameAncestors(), page, plain });
    const parts = /^\/f\/([0-9a-f]{16})\/([\w.-]+)$/.exec(pathname);
    if (!parts) return plain(response, 404);
    let now;
    try {
      now = files();
    } catch (error) {
      logger.warn?.(`[gallery] chart sandbox: ${error.message}`);
      return plain(response, 503);
    }
    if (parts[1] !== now.stamp) return plain(response, 404);
    if (parts[2] === "frame.html") {
      const framers = frameAncestors();
      if (!framers) return plain(response, 403);
      return page(framePage(now.stamp), policyText(framePolicy(framers)), "public, max-age=31536000, immutable");
    }
    const bytes = now.map.get(parts[2]);
    if (!bytes) return plain(response, 404);
    response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Content-Length": bytes.length, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin" });
    return response.end(request.method === "HEAD" ? undefined : bytes);
  }
  return {
    /** Listen (once), resolving to its origin. */
    start() {
      if (closed) return Promise.reject(new Error("the chart sandbox is closed"));
      starting ??= new Promise((resolve, reject) => {
        server = http.createServer(handle);
        server.keepAliveTimeout = 5000;
        server.unref(); // the server's sandbox: it never keeps a process alive by itself (Gallery's own server does)
        server.once("error", reject);
        server.listen(wanted, "127.0.0.1", () => {
          server.off("error", reject);
          port = server.address().port;
          resolve(origin());
        });
      });
      return starting;
    },
    get origin() { return port ? origin() : null; },
    allow(given) {
      if (/^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/.test(given)) framers.add(given);
    },
    /** The frame page's address now (its stamp the frame's files' as they are), or null before it listens or when they are not built. */
    frameAddress() {
      if (!port) return null;
      try {
        return `${origin()}/f/${files().stamp}/frame.html`;
      } catch {
        return null;
      }
    },
    /** The PDF reader's page's address now, or null before the sandbox listens or when the reader is not built. */
    readerAddress: () => (port ? reader.address(origin()) : null),
    /** Hold an isolated preview `html` a while: its address (a frame's alone). */
    preview(html, { theme = null } = {}) {
      const now = Date.now();
      expire(now);
      while (previews.size >= PREVIEWS_MOST) letGo(previews.keys().next().value);
      const id = randomBytes(18).toString("base64url");
      const body = Buffer.from(html);
      previews.set(id, { body, until: now + PREVIEW_MS, theme: theme === "light" || theme === "dark" ? theme : null, taken: false });
      previewHeld += body.length;
      // Past the bytes kept: the oldest not yet taken let go first, never the one just made.
      for (const [old, held] of previews) {
        if (previewHeld <= previewBytes || old === id) break;
        if (held.body) letGo(old);
      }
      return `${origin()}/p/${id}/`;
    },
    async close() {
      closed = true;
      // A listen on its way when the close came: closed once it listens (none started after: start() refuses).
      await starting?.catch(() => {});
      const was = server;
      server = null;
      port = 0;
      previews.clear();
      previewHeld = 0;
      if (!was) return;
      await new Promise((resolve) => {
        was.close(() => resolve());
        was.closeAllConnections?.();
      });
    },
  };
}
