import { randomBytes, timingSafeEqual } from "node:crypto";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { PRESCAN_BYTES, headScan, pageCharsets } from "../shared/page-charset.mjs";
import { PROBLEM_LIMITS } from "../shared/web-view.mjs";
import { sameFile } from "../shared/same-file.mjs";
import { frameInplace } from "./web-inplace-frame.mjs";
import { frameNotes } from "./web-notes-frame.mjs";
import { frameScrollbar } from "./web-scrollbar-frame.mjs";
import { answerFile, heldAlready } from "./file-answer.mjs";

// A local folder's content source (stage P5; docs/folders.md
// "Plain HTML"): a second HTTP server on this computer, 127.0.0.1 at a port of its own, that does one thing: it serves
// the files of one folder by a capability address, /c/<capability>/<folder id>/<relative path>, to the sandboxed frame
// that shows a plain .html of the folder as it is (its scripts, its styles, its relative paths all working). Its origin
// is not Gallery's: a page there can read nothing of Gallery's (no cookie of Gallery's exists, the token rides in no
// request of it, Gallery's answers carry no CORS header), and each folder has a port, so an origin, of its own: one
// folder's pages reach no other folder's storage, service worker or files.
//   - the capability: 18 random bytes for each folder each time it starts, and again each time the folder's trust
//     changes (a page, a worker or a frame of the old trust keeps no address that answers), known to Gallery's own pages
//     alone (the host page's frame address); a request without it is answered 404, as one for a path that is not there.
//   - the Host header: 127.0.0.1:<its port> exactly (DNS rebinding: a site's name made to point at 127.0.0.1 is refused);
//     a request another site started (Sec-Fetch-Site: cross-site) refused; GET and HEAD alone; no CORS header, ever;
//     Cross-Origin-Resource-Policy: same-origin (no page of another origin, Gallery's included, embeds what it serves).
//     Never a page of its own at the top (Sec-Fetch-Dest: document, refused: a page sent to a tab of its own would run
//     there with no sandbox), nor in an <embed> or <object>, nor a shared or service worker (each outlives the page and
//     its trust); an HTML page only to a frame (iframe, frame) or to a fetch of the source's own (empty).
//   - what it serves: what the folder's runtime says it may (`servable`: no dot name, no name of a tool's folder, nothing
//     a .gitignore or the settings exclude, nothing in a workspace inside it, the real path still in the folder) of the
//     types a web page uses (TYPES: html, css, js, json, csv, pictures, fonts, sound and video, wasm); anything else 404.
//   - its policy (CSP, on every answer): restricted (the folder's default) every fetch, script, style, picture, font,
//     sound, frame, worker and form held to the source itself, data: and blob:; trusted, https: (and wss:) besides, never
//     http: (this computer's and the local network's services are http: at another port of a name it shares). Either way
//     it may be framed by the page that hosts it and by its own pages (frame-ancestors).
//     Restricted is the network shut as far as a page's policy reaches, not a wall: a <link rel="preconnect"> or
//     dns-prefetch looks a name up (and opens a connection, its TLS naming the host) and WebRTC reaches STUN and TURN
//     servers, none of which CSP governs (docs/folders.md "Plain HTML").
//   - an HTML page served has the frame's script first in it (frameScript below): it tells the host page where the reader
//     scrolled (the page shown again goes back there), what the policy stopped (the host page's bar: 这个页面要联网…),
//     the problems it has (a script that threw, a file that did not load: the host page's list, MF-4), a web link pressed
//     (opened in a tab of its own), and the workbench's keys; it changes nothing else of the page.
//   - its port kept in the folder's state (content.json) and taken again as the folder's runtime starts again, so that a
//     page's localStorage stays where it was (another one when that port is taken by then).
// A service worker is refused (its script's request, Service-Worker: script): it would outlive the page and the capability.


/** The types it serves, by extension: what a web page uses and nothing else. */
export const TYPES = Object.freeze({
  ".html": "text/html", ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript", ".mjs": "text/javascript",
  ".json": "application/json",
  ".csv": "text/csv",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".bmp": "image/bmp",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".m4a": "audio/mp4", ".aac": "audio/aac",
  ".flac": "audio/flac", ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".ogv": "video/ogg", ".mov": "video/quicktime",
  ".vtt": "text/vtt",
  ".wasm": "application/wasm",
});
/** The types whose bytes are words: their charset said (utf-8) when they read as UTF-8. */
const TEXTS = new Set(["text/css", "text/javascript", "application/json", "text/csv", "text/vtt"]);
/** The type of file name `name` it serves, or null. */
export const typeOf = (name) => TYPES[path.extname(String(name)).toLowerCase()] ?? null;
/** A page larger than this is served as it is, with no frame script (and so no scroll kept, no bar). */
const PAGE_MOST = 20_000_000;

/**
 * The policy (Content-Security-Policy) of everything the content source serves, by the folder's trust: restricted holds
 * every kind of request to the source itself (and data:, blob:), so that a page reaches nothing on the network (the
 * frame's own navigation is held by the host page's frame-src: folder-web.mjs); trusted leaves the network open. Either
 * way framed by `ancestors` alone (the host page's origin).
 */
export function policyOf(trust, ancestors) {
  const open = trust === "trusted";
  const own = `'self' data: blob:${open ? " https:" : ""}`;
  return [
    `default-src ${own}`,
    `script-src ${own} 'unsafe-inline' 'unsafe-eval'`,
    `style-src ${own} 'unsafe-inline'`,
    `img-src ${own}`, `font-src ${own}`, `media-src ${own}`, `connect-src ${own}${open ? " wss:" : ""}`,
    `frame-src ${own}`, `child-src ${own}`, `worker-src 'self' data: blob:`, `manifest-src 'self'`,
    "object-src 'none'", "base-uri 'self'", `form-action 'self'${open ? " https:" : ""}`,
    `frame-ancestors 'self' ${ancestors}`,
  ].join("; ");
}

/** What a request is for (Sec-Fetch-Dest) that the content source never answers: a page at the top, a plugin's, a worker that outlives the page. */
export const REFUSED_DESTS = new Set(["document", "embed", "object", "sharedworker", "serviceworker", "fencedframe", "webidentity"]);
/** What an HTML page is served to: a frame, the source's own fetch (empty), or a browser that says nothing of it. */
const PAGE_DESTS = new Set(["iframe", "frame", "empty"]);

/**
 * The file `servable` gives for `relative` (its real path), opened, and read from that one handle: asked again once it is open,
 * `servable` must give a path that is the very file the handle holds (its device and inode), so that a folder swapped for a link
 * to one outside the folder between the check and the open hands nothing out (the check and the open are two moments, the
 * handle one file: ./media-route.mjs holds its files so; Astra's security review of 2026-12-12, its finding on the content source).
 * { handle (the caller's to close, or ./file-answer.mjs answerFile's once handed to it), stat, file }, or null.
 */
export async function openServable(servable, relative) {
  const file = await servable(relative);
  if (!file) return null;
  const handle = await fsp.open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const [ours, now] = await Promise.all([handle.stat({ bigint: true }), servable(relative)]);
    const theirs = now ? await fsp.stat(now, { bigint: true }).catch(() => null) : null;
    if (ours.isFile() && sameFile(ours, theirs)) return { handle, stat: await handle.stat(), file };
  } catch {}
  await handle.close().catch(() => {});
  return null;
}

// The relative path of a request's path past /c/<capability>/<id>/: its parts decoded, or null for one Gallery never
// serves whatever is there (an empty part, "." or "..", a dot name, a slash or a backslash written into a part, a colon (a
// drive, an NTFS stream), a NUL or another control character, a part that does not decode).
export function requestedPath(rest) {
  if (typeof rest !== "string" || !rest || rest.length > 4096) return null;
  const parts = [];
  for (const raw of rest.split("/")) {
    let part;
    try {
      part = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!part || part === "." || part === ".." || part.startsWith(".") || /[\\/:\0]/.test(part) || /[\u0000-\u001f]/.test(part)) return null;
    parts.push(part);
  }
  return parts.join("/");
}

// Where in a page's text (each byte a character) the frame's script goes: right after the first <meta> that says its encoding
// in its first 1024 bytes as a browser reads them (../shared/page-charset.mjs headScan: never one in a comment, a script's
// words or a <noscript>, nor a <meta> that only mentions "charset=", MF-5b's recheck, its fifth), so that the declaration
// stays where the browser reads it; else right in its <head>, else after its doctype and <html>, else first; never before a
// doctype (the page would be read in quirks mode).
export function withFrameScript(text, script) {
  const at = frameScriptAt(text);
  // A page whose own script comes before the place it goes (a <script> before its <meta charset>) is not edited in place (D30):
  // its script ran first, and could have changed what the frame's script reads by. The frame's script says so (`FIRST`).
  const own = scriptBefore(text.slice(0, at));
  const tag = `<script data-gallery-frame>${own ? script.replace(FIRST_MARK, "var FIRST = false;") : script}</script>`;
  return text.slice(0, at) + tag + text.slice(at);
}
const FIRST_MARK = "var FIRST = true;";
function frameScriptAt(text) {
  const after = headScan(text.slice(0, PRESCAN_BYTES)).after;
  if (after !== null) return after;
  const head = /<head\b[^>]*>/i.exec(text);
  if (head) return head.index + head[0].length;
  const opening = /^(﻿?\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype[^>]*>)?\s*(?:<!--[\s\S]*?-->\s*)*(?:<html\b[^>]*>)?)/i.exec(text);
  return opening ? opening[0].length : 0;
}
/**
 * Whether page `text` (its bytes read as latin1, as the frame's script is put in) has a script of its own before the place the
 * frame's script goes (D30 of the hi-inplace plan): its words are then not edited in place, the server's edit target says so
 * (`first`) whatever the frame says (a script that ran first could have taken the frame's channel).
 */
export function pageScriptFirst(text) {
  return scriptBefore(text.slice(0, frameScriptAt(text)));
}
/** Whether `text` (a page's start, up to where the frame's script goes) holds a <script> of its own: none in a comment or a <noscript>. */
export function scriptBefore(text) {
  const plain = text.replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/<noscript\b[\s\S]*?(?:<\/noscript\s*>|$)/gi, "");
  return /<script[\s>/]/i.test(plain);
}

const readsAsUtf8 = (bytes) => {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
};

/**
 * The script put first in every HTML page the content source serves (withFrameScript): `host` the origin of the page that
 * hosts the frame (Gallery's, http://127.0.0.1:<port>), whom alone it tells, by postMessage, as { gallery: "web-frame",
 * type, … }; it hears { gallery: "web-host", type: "restore", x, y } from that page alone. In the frame's own top page:
 *   hello { path }             as it starts (the host answers where to scroll: restore)
 *   dark-canvas { dark }       change the frame's backdrop for an unpainted page that follows the host's color scheme
 *   scroll { x, y, path }      where the reader is, as they scroll (at most every 120 ms)
 *   ready                      loaded and back where the host said (or as far as the page reaches by then)
 *   web { href }               a link to another site pressed (the host opens it in a tab of its own, the press its own)
 *   key { key, … }             a key combination with Ctrl or ⌘ the page left alone (the host hands it to the workbench)
 *   select, places, hit        批注 (MF-12, ./web-notes-frame.mjs): what the reader selected, where the host's anchors are
 *                              (it hears find and reveal from the host), a press on an anchor's words
 * and in that page and any frame of the source in it:
 *   blocked { uri, directive } the policy stopped a request to the network (a CSP violation: the event, and a
 *                              ReportingObserver, buffered, for what was stopped before the script ran)
 *   problem { kind, message, uri, line, count }
 *                              what the page reports of itself (MF-4, the host page's 这个网页有 N 处报错): kind "script" (a
 *                              script threw: its message, file and line), "promise" (a rejection nobody caught), "resource" (an
 *                              element's file did not load: its tag, its address), "csp" (the policy stopped a request: the
 *                              directive, the address); the same one again with its count so far (at most every 800 ms);
 *                              kind "more" with a count alone: how many different ones past the frame's limit it did not tell
 * It touches nothing of the page but the scroll position it was asked to restore (and an anchor's words brought into view: reveal),
 * and, where the page says nothing of its scrollbars, their color (./web-scrollbar-frame.mjs: a stylesheet the document adopts).
 */
export function frameScript(host) {
  return `(function () {
  "use strict";
  var HOST = ${JSON.stringify(host)};
  var self = document.currentScript;
  if (self && self.parentNode) self.parentNode.removeChild(self);
  var host = null, own = false;
  var FIRST = true;
  try {
    var w = window;
    while (w !== w.parent) {
      var p = w.parent, same = false;
      try { same = p.location.origin === location.origin; } catch (e) { same = false; }
      if (!same) { host = p; own = w === window; break; }
      w = p;
    }
  } catch (e) {}
  if (!host) return;
  // The mark of its messages defined, never set: a setter a page put on Object.prototype never sees one (hi-inplace review).
  var defineOwn = Object.defineProperty;
  var send = function (message) { defineOwn(message, "gallery", { value: "web-frame", enumerable: true, writable: true, configurable: true }); try { host.postMessage(message, HOST); } catch (e) {} };
  var said = {};
  var blocked = function (uri, directive) {
    uri = String(uri || "");
    if (!/^(https?|wss?):/i.test(uri)) return;
    var key = uri.split(/[?#]/)[0] + " " + directive;
    if (said[key]) return;
    said[key] = true;
    send({ type: "blocked", uri: uri.slice(0, 500), directive: String(directive || "") });
  };
  // What the page reports of itself (the host page's list: 这个网页有 N 处报错): a script that threw, a promise nobody caught, a
  // file that did not load, a request the policy stopped. Each different one told once as it comes, then again, at most every
  // 800 ms, with its count so far; at most LIMIT.entries different ones told (those past it counted: kind "more"). The host
  // takes only text out of it, cut short (shared/web-view.mjs cleanProblem), and draws it as text.
  var LIMIT = ${JSON.stringify(PROBLEM_LIMITS)};
  var table = Object.create(null), distinct = 0, left = 0, leftKeys = Object.create(null), leftTold = 0, tick = 0;
  var short = function (text, max) { text = String(text == null ? "" : text); return text.length > max ? text.slice(0, max) : text; };
  var tellProblem = function (entry) { entry.sent = entry.count; send({ type: "problem", kind: entry.kind, message: entry.message, uri: entry.uri, line: entry.line, count: entry.count }); };
  var flush = function () {
    tick = 0;
    for (var key in table) if (table[key].sent !== table[key].count) tellProblem(table[key]);
    if (left !== leftTold) { leftTold = left; send({ type: "problem", kind: "more", count: left }); }
  };
  var later = function () { if (!tick) tick = setTimeout(flush, 800); };
  var report = function (kind, message, uri, line, once) {
    message = short(message, LIMIT.message);
    uri = short(uri, LIMIT.uri);
    line = line > 0 ? Math.floor(line) : 0;
    var key = kind + "\\n" + uri + "\\n" + message + "\\n" + line;
    var entry = table[key];
    if (entry) {
      if (!once && entry.count < LIMIT.count) { entry.count++; later(); }
      return;
    }
    if (distinct >= LIMIT.entries) {
      if (!leftKeys[key] && left < LIMIT.entries * 20) { leftKeys[key] = true; left++; later(); }
      return;
    }
    distinct++;
    entry = table[key] = { kind: kind, message: message, uri: uri, line: line, count: 1, sent: 0 };
    tellProblem(entry);
  };
  addEventListener("securitypolicyviolation", function (event) {
    var directive = event.effectiveDirective || event.violatedDirective;
    blocked(event.blockedURI, directive);
    report("csp", directive, event.blockedURI, 0, true);
  });
  try {
    new ReportingObserver(function (reports) {
      for (var i = 0; i < reports.length; i++) {
        if (reports[i].type !== "csp-violation" || !reports[i].body) continue;
        blocked(reports[i].body.blockedURL, reports[i].body.effectiveDirective);
        report("csp", reports[i].body.effectiveDirective, reports[i].body.blockedURL, 0, true);
      }
    }, { types: ["csp-violation"], buffered: true }).observe();
  } catch (e) {}
  // An error event of an element does not bubble: heard on its way down. A file that did not load (the element's, its
  // address); any other error event is a script that threw.
  addEventListener("error", function (event) {
    var node = event.target;
    if (node && node !== window && node.nodeType === 1) {
      var tag = String(node.localName || "");
      if (/^(img|script|link|audio|video|source|track|embed|object|input)$/.test(tag)) report("resource", tag, node.currentSrc || node.src || node.href || "", 0, false);
      return;
    }
    report("script", event.message, event.filename, event.lineno, false);
  }, true);
  addEventListener("unhandledrejection", function (event) {
    var text;
    try { var reason = event.reason; text = reason && typeof reason === "object" && "message" in reason ? (reason.name ? reason.name + ": " : "") + reason.message : String(reason); } catch (e) { text = "?"; }
    report("promise", text, "", 0, false);
  });
  if (!own) return;${frameScrollbar()}
  var target = null, moved = false, loaded = false, ready = false, answered = false, until = 0;
  var tellReady = function () { if (ready) return; ready = true; send({ type: "ready" }); };
  var reached = function () { return !target || moved || (Math.abs(scrollY - target.y) < 2 && Math.abs(scrollX - target.x) < 2); };
  // Back where the host said, every frame until the page reaches it: ready once it has, or 600 ms after the load
  // (a page drawing more as its data comes is followed 1.5 s more), or at once when the reader moves the page. Instant, whatever
  // the page says (html { scroll-behavior: smooth } would make each step an animation of the page running past the reader).
  var put = function () {
    if (!target || moved) return;
    scrollTo({ left: target.x, top: target.y, behavior: "instant" });
    if (!loaded) return;
    if (reached()) { target = null; tellReady(); return; }
    if (Date.now() > until) tellReady();
    if (Date.now() > until + 1500) target = null;
  };
  var stepping = false;
  var step = function () { put(); stepping = Boolean(target && !moved); if (stepping) requestAnimationFrame(step); };
  var walk = function () { if (!stepping) { stepping = true; requestAnimationFrame(step); } };
  var stop = function () { moved = true; target = null; if (loaded) tellReady(); };
  ["wheel", "touchstart", "keydown", "pointerdown"].forEach(function (type) { addEventListener(type, stop, { capture: true, passive: true, once: true }); });
  addEventListener("message", function (event) {
    var message = event.data;
    if (!event.isTrusted || event.source !== host || event.origin !== HOST || !message || message.gallery !== "web-host") return;
    if (message.type === "restore") {
      answered = true;
      var x = Number(message.x) || 0, y = Number(message.y) || 0;
      target = x || y ? { x: x, y: y } : null;
      if (target) walk();
      else if (loaded) tellReady();
    } else heardNotes(message);
  });
  addEventListener("load", function () {
    loaded = true;
    until = Date.now() + 600;
    if (!target) { if (answered) requestAnimationFrame(function () { requestAnimationFrame(tellReady); }); else setTimeout(tellReady, 300); }
    else walk();
  });
  var timer = 0;
  var where = function () { timer = 0; send({ type: "scroll", x: Math.round(scrollX), y: Math.round(scrollY), path: location.pathname }); };
  addEventListener("scroll", function () { if (!target && !timer) timer = setTimeout(where, 120); }, { passive: true });
  addEventListener("pagehide", function () { if (!target) where(); });
  addEventListener("click", function (event) {
    if (event.defaultPrevented || event.button !== 0) return;
    var node = event.target;
    while (node && !(node.tagName === "A" && node.href)) node = node.parentNode;
    if (!node) return;
    var url;
    try { url = new URL(node.href, location.href); } catch (e) { return; }
    if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
    event.preventDefault();
    send({ type: "web", href: url.href });
  });
  addEventListener("keydown", function (event) {
    if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey)) return;
    send({ type: "key", key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey });
  });${frameNotes()}${frameInplace()}
  send({ type: "hello", path: location.pathname });
})();`;
}

/**
 * The content source of folder `id` at `root` (above). `servable(relative)` -> the real path of a file it may serve, or
 * null (the runtime's rules); `trust()` -> "restricted" | "trusted", asked for each answer; `onServed(from, relative)`:
 * a file served, `from` the relative path of the page or sheet that asked for it (its Referer, on this source), null
 * for none (the frame's own page: what the runtime follows to show the page again when one of its files changes);
 * `portFile`: where its port is kept (content.json). Returns { start() -> its origin, address(relative, host) -> the
 * frame's address of a file (host: the origin of the page that frames it), origin, port, handle (the tests'), close() }.
 */
export function createContentSource({ id, servable, trust = () => "restricted", onServed = () => {}, portFile = null, avoid = () => new Set(), logger = console }) {
  // The capability, bound to the trust it was made under: the trust changed, a new one (current() as anything is served or addressed).
  let capability = randomBytes(18).toString("base64url");
  let issued = trust();
  const current = () => {
    const now = trust();
    if (now !== issued) {
      issued = now;
      capability = randomBytes(18).toString("base64url");
    }
    return capability;
  };
  let server = null;
  let port = 0;
  let starting = null;
  let closed = false;
  const hosts = new Set(); // the origins of the pages framing it (frame-ancestors)
  const ancestors = () => (hosts.size ? [...hosts].join(" ") : "'none'");
  const prefix = () => `/c/${capability}/${id}/`;

  const plain = (response, status, text) => {
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'", "Cross-Origin-Resource-Policy": "same-origin" });
    response.end(text);
  };
  const sameCapability = (given) => {
    const a = Buffer.from(String(given));
    const b = Buffer.from(current());
    return a.length === b.length && timingSafeEqual(a, b);
  };
  // The relative path on this source of a page that asked for a file (its Referer), or null.
  const referrerOf = (request) => {
    const referer = request.headers.referer;
    if (typeof referer !== "string") return null;
    try {
      const url = new URL(referer);
      if (url.origin !== `http://127.0.0.1:${port}` || !url.pathname.startsWith(prefix())) return null;
      return requestedPath(url.pathname.slice(prefix().length));
    } catch {
      return null;
    }
  };

  async function handle(request, response) {
    let held = null; // the file's handle while it is this answer's to close (openServable)
    try {
      if (request.method !== "GET" && request.method !== "HEAD") return plain(response, 405, "Method not allowed");
      if (request.headers.host !== `127.0.0.1:${port}`) return plain(response, 403, "Forbidden");
      if (request.headers["service-worker"] !== undefined) return plain(response, 403, "Forbidden");
      const dest = request.headers["sec-fetch-dest"];
      if (REFUSED_DESTS.has(dest)) return plain(response, 403, "Forbidden");
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (request.headers["sec-fetch-site"] === "cross-site") return plain(response, 403, "Forbidden");
      const parts = /^\/c\/([^/]+)\/([^/]+)\/(.+)$/.exec(pathname);
      if (!parts || !sameCapability(parts[1]) || parts[2] !== id) return plain(response, 404, "Not found");
      const relative = requestedPath(parts[3]);
      if (!relative) return plain(response, 404, "Not found");
      if (!typeOf(relative)) return plain(response, 404, "Not found");
      const opened = await openServable(servable, relative);
      const type = opened ? typeOf(opened.file) : null;
      if (!type) {
        await opened?.handle.close().catch(() => {});
        return plain(response, 404, "Not found");
      }
      held = opened.handle;
      const { stat } = opened;
      onServed(referrerOf(request), relative);
      const headers = {
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": policyOf(trust(), ancestors()),
        "Referrer-Policy": "same-origin",
        "X-DNS-Prefetch-Control": "off",
      };
      if (type === "text/html" && dest !== undefined && !PAGE_DESTS.has(dest)) return plain(response, 403, "Forbidden");
      if (type === "text/html" && stat.size <= PAGE_MOST) {
        const bytes = await held.readFile();
        // What the page says of its encoding, read as the edit of its words reads it (../shared/page-charset.mjs pageCharsets:
        // a byte-order mark, an XML declaration, a <meta> Chrome's prescan reads; MF-5b's recheck, its fifth: an og:description
        // that mentioned "charset=" was taken for one, and a page of Chinese in UTF-8 shown garbled).
        const said = pageCharsets(bytes);
        const host = [...hosts].at(-1) ?? "null";
        // The script goes in between the page's bytes as they are (latin1 keeps every byte: its ASCII is ASCII in any
        // charset a page is written in but UTF-16's, whose page is served untouched). Its charset said in the header only
        // where the page says none and its bytes read as UTF-8.
        const body = said.utf16 ? bytes : Buffer.from(withFrameScript(bytes.toString("latin1"), frameScript(host)), "latin1");
        response.writeHead(200, { ...headers, "Content-Type": `text/html${!said.declared && readsAsUtf8(bytes) ? "; charset=utf-8" : ""}`, "Content-Length": body.length, "Cache-Control": "no-store" });
        return response.end(request.method === "HEAD" ? undefined : body);
      }
      let charset = "";
      if (TEXTS.has(type) && stat.size <= PAGE_MOST && !heldAlready(request, stat)) charset = readsAsUtf8(await held.readFile()) ? "; charset=utf-8" : "";
      // Its bytes by the one answer every route that sends a file as it is shares (./file-answer.mjs answerFile: its stamp its tag, a
      // range of a video or a sound sought 206, one past the end 416, If-Range, If-None-Match 304, HEAD; cut off when the file changes
      // or `servable` no longer gives that very file as it is sent).
      const handle = held;
      held = null;
      return await answerFile(request, response, { handle, stat, headers: { ...headers, "Content-Type": type + charset, "Cache-Control": "no-cache" }, still: () => servable(relative) });
    } catch (error) {
      logger.warn?.(`[gallery] content source ${id}: ${error.message}`);
      if (!response.headersSent) plain(response, 500, "Error");
      else response.destroy();
    } finally {
      // A handle no stream took (a refusal, a page, a 304, a HEAD, a range past the end, a failure): closed here.
      await held?.close().catch(() => {});
    }
  }

  const listen = (at) => new Promise((resolve, reject) => {
    const made = http.createServer((request, response) => void handle(request, response));
    made.keepAliveTimeout = 5000;
    made.once("error", reject);
    made.listen(at, "127.0.0.1", () => {
      made.off("error", reject);
      resolve(made);
    });
  });
  async function start() {
    if (closed) throw new Error("closed");
    if (server) return `http://127.0.0.1:${port}`;
    starting ??= (async () => {
      let kept = 0;
      try {
        kept = Number(JSON.parse(await fsp.readFile(portFile, "utf8"))?.port) || 0;
      } catch {}
      let made = null;
      if (kept > 1024 && kept < 65536) made = await listen(kept).catch(() => null);
      // Another port the system gives: never one another folder keeps (its pages' localStorage is that origin's).
      const others = made ? new Set() : await Promise.resolve(avoid()).catch(() => new Set());
      for (let tries = 0; !made && tries < 20; tries++) {
        const given = await listen(0);
        if (!others.has(given.address().port)) made = given;
        else given.close();
      }
      made ??= await listen(0);
      if (closed) {
        made.close();
        throw new Error("closed");
      }
      server = made;
      port = server.address().port;
      if (portFile && port !== kept) {
        await fsp.mkdir(path.dirname(portFile), { recursive: true }).catch(() => {});
        await fsp.writeFile(portFile, `${JSON.stringify({ port })}\n`).catch(() => {});
      }
      return `http://127.0.0.1:${port}`;
    })().finally(() => { starting = null; });
    return starting;
  }

  return {
    start,
    /** The frame's address of file `relative` (posix, relative to the folder), framed by a page of origin `host`. */
    async address(relative, host) {
      const origin = await start();
      if (typeof host === "string" && /^http:\/\/127\.0\.0\.1:\d+$/.test(host)) {
        hosts.delete(host);
        hosts.add(host);
      }
      current();
      return `${origin}${prefix()}${relative.split("/").map(encodeURIComponent).join("/")}`;
    },
    get origin() { return port ? `http://127.0.0.1:${port}` : null; },
    get port() { return port; },
    /** The capability (the tests'), as the trust now has it. */
    get capability() { return current(); },
    handle,
    async close() {
      closed = true;
      await starting?.catch(() => {});
      if (!server) return;
      const was = server;
      server = null;
      await new Promise((resolve) => {
        was.close(() => resolve());
        was.closeAllConnections?.();
      });
    },
  };
}
