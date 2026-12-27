// A plain static file server that answers as GitHub Pages does (looked at on public github.io sites, 2026-12-26): node src/site/serve.mjs <folder> [--port 5200] [--base /gallery/]
//   what it says of a file   gzip and nothing better (no brotli, though a browser asks for it), of any size, for text, scripts, JSON, SVG and WebAssembly; images, faces and
//                            whatever has no type of its own (.bin) go as they are; max-age=600 for all of it, however its address is made; an ETag of its time and size, weak
//                            where it was packed, and 304 for one that still holds; 404.html, kept by nobody, for what is not there; no header of the site's own
//   what it does not do      Pages speaks HTTP/2, which a browser asks for over TLS alone: a page here gets six answers at a time, there a hundred; and what nobody near the
//                            visitor has asked for in ten minutes comes from the origin, .2 to .4 s later
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { gzipSync } from "node:zlib";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };
const TYPES = { html: "text/html; charset=utf-8", js: "application/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8", xml: "application/xml", svg: "image/svg+xml", wasm: "application/wasm", png: "image/png", jpg: "image/jpeg", webp: "image/webp", woff2: "font/woff2" };
const PACKED = /^text\/|javascript|json|xml|wasm/;

/** What such a host answers: `(pathname, headers) => { status, headers, body (null: nothing of it is sent) }`, for the files of `folder` under `base`. */
export function answers(folder, base = "/gallery/") {
  const packed = new Map();
  return (pathname, asked = {}) => {
    if (`${pathname}/` === base) return { status: 301, headers: { location: base }, body: null };
    let file = pathname.startsWith(base) ? path.join(folder, decodeURIComponent(pathname.slice(base.length)) || "index.html") : null;
    if (file?.endsWith(path.sep)) file = path.join(file, "index.html");
    let status = 200;
    let about = file && fs.statSync(file, { throwIfNoEntry: false });
    if (!about?.isFile()) { status = 404; file = path.join(folder, "404.html"); about = fs.statSync(file); }
    const type = TYPES[path.extname(file).slice(1)] ?? "application/octet-stream";
    const zip = PACKED.test(type) && /\bgzip\b/.test(asked["accept-encoding"] ?? "");
    const tag = `"${Math.floor(about.mtimeMs / 1000).toString(16)}-${about.size.toString(16)}"`;
    const headers = { "content-type": type, etag: zip ? `W/${tag}` : tag, "last-modified": about.mtime.toUTCString(), vary: "Accept-Encoding", "access-control-allow-origin": "*", ...(status === 200 ? { "cache-control": "max-age=600" } : {}) };
    if (status === 200 && asked["if-none-match"]?.replace(/^W\//, "") === tag) return { status: 304, headers, body: null };
    let body = fs.readFileSync(file);
    if (zip) {
      const key = `${file}:${about.mtimeMs}`;
      if (!packed.has(key)) packed.set(key, gzipSync(body, { level: 5 })); // (as large as Pages' own to 1 %)
      body = packed.get(key);
      headers["content-encoding"] = "gzip";
    }
    headers["content-length"] = body.length;
    return { status, headers, body };
  };
}

export function serveSite(folder, { port = 5200, base = "/gallery/", log = null, line = null, instead = null } = {}) {
  const answer = answers(folder, base);
  // `instead(pathname)`: another answer ({ status, headers, body }) than the folder's, or null, for a check.
  // `line`: { mbit, latency }, one slow line all the answers share (ms before the first byte of each), for a measure.
  let free = 0;
  const sent = async (response, body) => {
    await new Promise((resolve) => setTimeout(resolve, line.latency));
    const perByte = 8 / (line.mbit * 1000); // ms
    for (let at = 0; at < body.length; at += 16384) {
      const part = body.subarray(at, at + 16384);
      free = Math.max(free, performance.now() - 40) + part.length * perByte; // (a timer that rings late costs the line nothing)
      const left = free - performance.now();
      if (left > 1) await new Promise((resolve) => setTimeout(resolve, left));
      response.write(part);
    }
    response.end();
  };
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const { status, headers, body } = instead?.(pathname) ?? answer(pathname, request.headers);
    log?.(status, pathname, body?.length ?? 0);
    response.writeHead(status, headers);
    if (line && body) sent(response, body);
    else response.end(body);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
if (import.meta.filename === path.resolve(process.argv[1] ?? "")) {
  const [port, base] = [Number(option("--port", 5200)), option("--base", "/gallery/")];
  await serveSite(path.resolve(process.argv[2]), { port, base });
  console.log(`http://localhost:${port}${base}`);
}
