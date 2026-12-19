import { X509Certificate } from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import tls from "node:tls";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { addressKind, keptHere, localName, mapsHere, ownAddress, proxyHere } from "../shared/net-policy.mjs";

// The fetch the server reaches the web with (a bookmark's page and pictures, whether a page lets
// frames show it, a picture given by its link): through the proxy this computer's browser goes
// through. The pages are fetched by this computer, not by a server elsewhere, and Node's own fetch
// takes no proxy, so a site that blocks some regions (403 "Not available in your region") left a
// bookmark with its address alone.
// The proxy, the first there is:
//   1. HTTPS_PROXY / HTTP_PROXY / ALL_PROXY (either case), hosts in NO_PROXY going direct;
//   2. Windows: Internet Options' proxy (ProxyEnable / ProxyServer, ProxyOverride going direct);
//   3. macOS: scutil --proxy (HTTPSEnable / HTTPSProxy / HTTPSPort, ExceptionsList going direct).
// The system's is read again every 30s (a proxy switched on or off needs no restart). This computer
// and the local network always go direct. Only HTTP proxies (the "system proxy" of Clash, v2rayN).
// Through a proxy: Node's http / https / tls (no dependency): an https address through a CONNECT
// tunnel, an http one sent whole to the proxy; redirects followed (10 at most), gzip / deflate / br
// unpacked, a standard Response (its url where the redirects ended). A proxy that cannot be reached
// (not running) is passed over for a direct fetch; a timeout (the caller's signal) is not retried.
// A web address's fetch (fetchWeb, below: a bookmark, an embed's check, a picture by its link) goes hop by hop by where each
// hop stands (startOf, 5a-Q): a hop of this computer or of a local network (every address this computer's resolver gives its
// name one of them) is made direct at the addresses checked, no proxy, its name never resolved again; from the first hop of the
// public internet on (any other), every hop is held to it, each hop's machine checked as a custom block's are (pinnedHop: its
// name resolved here once, the request made to the address checked; src/server/net-route.mjs's route).

const run = promisify(execFile);
const LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$|0\.0\.0\.0)/i;

// Hosts that go direct: NO_PROXY's (comma separated, ".example.com" or "example.com" with its
// subdomains, "*" all), Windows' ProxyOverride (semicolons, * a wildcard, <local> a name with no dot).
function bypassed(host, rules) {
  const name = host.toLowerCase();
  for (const raw of rules) {
    const rule = raw.trim().toLowerCase();
    if (!rule) continue;
    if (rule === "*") return true;
    if (rule === "<local>") {
      if (!name.includes(".")) return true;
      continue;
    }
    if (rule.includes("*")) {
      if (new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name)) return true;
      continue;
    }
    const bare = rule.replace(/^\./, "").replace(/:\d+$/, "");
    if (name === bare || name.endsWith(`.${bare}`)) return true;
  }
  return false;
}

const withScheme = (address) => (/^[a-z]+:\/\//i.test(address) ? address : `http://${address}`);

function environmentProxy(env = process.env) {
  const url = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy;
  return url ? { url: withScheme(url), bypass: (env.NO_PROXY || env.no_proxy || "").split(",") } : null;
}

// Windows: ProxyServer is "host:port", or by protocol "http=h:p;https=h:p;socks=h:p".
async function windowsProxy() {
  const { stdout } = await run("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"], { windowsHide: true, timeout: 3000 });
  const value = (name) => new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*)$`, "mi").exec(stdout)?.[1]?.trim();
  if (Number.parseInt(value("ProxyEnable") || "0", 16) !== 1) return null;
  const server = value("ProxyServer");
  if (!server) return null;
  let target = server;
  if (server.includes("=")) {
    const parts = Object.fromEntries(server.split(";").map((part) => part.split("=").map((each) => each.trim())));
    target = parts.https || parts.http;
    if (!target) return null;
  }
  return { url: withScheme(target), bypass: (value("ProxyOverride") || "").split(";") };
}

async function macProxy() {
  const { stdout } = await run("scutil", ["--proxy"], { timeout: 3000 });
  const value = (name) => new RegExp(`\\b${name}\\s*:\\s*(\\S+)`).exec(stdout)?.[1];
  if (value("HTTPSEnable") !== "1" || !value("HTTPSProxy")) return null;
  const exceptions = [...stdout.matchAll(/^\s*\d+\s*:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  return { url: `http://${value("HTTPSProxy")}:${value("HTTPSPort") || 80}`, bypass: exceptions };
}

let cached = null;
let cachedAt = 0;
async function systemProxy() {
  const fromEnvironment = environmentProxy();
  if (fromEnvironment) return fromEnvironment;
  if (cached !== null && Date.now() - cachedAt < 30000) return cached || null;
  let found = null;
  try {
    if (process.platform === "win32") found = await windowsProxy();
    else if (process.platform === "darwin") found = await macProxy();
  } catch {
    found = null;
  }
  cached = found || false;
  cachedAt = Date.now();
  return found;
}

/** The proxy `url` goes through, or null (direct). Only an http or https address goes to a proxy: a data: one (a site's icon written in its page) is read as it is. */
export async function proxyFor(url) {
  let host;
  try {
    const target = new URL(url);
    if (target.protocol !== "http:" && target.protocol !== "https:") return null;
    host = target.hostname;
  } catch {
    return null;
  }
  if (LOCAL.test(host)) return null;
  const proxy = await systemProxy();
  return proxy && !bypassed(host, proxy.bypass) && /^http:/i.test(proxy.url) ? proxy.url : null;
}

// ---------- one request through an HTTP proxy ----------

const proxyAuthorization = (proxy) => (proxy.username
  ? { "proxy-authorization": `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}` }
  : {});

// An https address: a CONNECT to the proxy, the socket it opens.
function tunnel(proxy, host, port, signal, lookup = null) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: proxy.hostname, port: proxy.port || 80, method: "CONNECT", path: `${host}:${port}`, headers: { host: `${host}:${port}`, ...proxyAuthorization(proxy) }, signal, ...(lookup ? { lookup } : {}) });
    request.once("connect", (response, socket) => {
      if (response.statusCode === 200) resolve(socket);
      else {
        socket.destroy();
        reject(Object.assign(new Error(`the proxy answered ${response.statusCode}`), { proxyAnswered: response.statusCode }));
      }
    });
    request.once("error", reject);
    request.end();
  });
}

function requestOnce(url, { method, headers, signal }, proxyUrl) {
  const target = new URL(url);
  const proxy = new URL(proxyUrl);
  const head = { "accept-encoding": "gzip, deflate, br", ...headers };
  return new Promise((resolve, reject) => {
    const send = (request) => {
      request.once("response", resolve);
      request.once("error", reject);
      request.end();
    };
    if (target.protocol === "http:") {
      send(http.request({ host: proxy.hostname, port: proxy.port || 80, method, path: target.href, headers: { ...head, host: target.host, ...proxyAuthorization(proxy) }, signal }));
      return;
    }
    tunnel(proxy, target.hostname, target.port || 443, signal).then((socket) => {
      send(https.request(target, { method, headers: { ...head, host: target.host }, defaultPort: 443, signal, createConnection: () => tls.connect({ socket, servername: target.hostname, ALPNProtocols: ["http/1.1"] }) }));
    }, reject);
  });
}

// Node's answer as a standard Response: unpacked, its url where the redirects ended.
function toResponse(answer, url) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(answer.headers)) headers.set(name, Array.isArray(value) ? value.join(", ") : String(value));
  const encoding = (answer.headers["content-encoding"] || "").toLowerCase();
  const decode = { gzip: zlib.createGunzip, "x-gzip": zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[encoding];
  const stream = decode ? answer.pipe(decode()) : answer;
  if (decode) {
    answer.on("error", (error) => stream.destroy(error));
    headers.delete("content-encoding");
    headers.delete("content-length");
  }
  const empty = [101, 204, 205, 304].includes(answer.statusCode);
  if (empty) answer.resume();
  const response = new Response(empty ? null : Readable.toWeb(stream), { status: answer.statusCode, statusText: answer.statusMessage, headers });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

async function proxiedFetch(url, { method = "GET", headers = {}, signal } = {}, proxy) {
  for (let hops = 0; ; hops++) {
    const answer = await requestOnce(url, { method, headers, signal }, proxy);
    const location = answer.headers.location;
    if ([301, 302, 303, 307, 308].includes(answer.statusCode) && location && hops < 10) {
      answer.resume();
      url = new URL(location, url).href;
      if (answer.statusCode === 303) method = "GET";
      continue;
    }
    return toResponse(answer, url);
  }
}

// ---------- one request to an address checked before (a custom block's: src/server/net-route.mjs) ----------

// An IPv6 address as a host of an address or a CONNECT's target: in brackets.
const hostOf = (address) => (address.includes(":") ? `[${address}]` : address);
const isAddress = (name) => /^[\d.]+$/.test(name) || name.includes(":");

// The certificates NODE_EXTRA_CA_CERTS names (5a-Q): a file of PEM certificates that a user or an administrator set this
// computer's Node to trust besides the public CAs (a company's own CA, the one its TLS-inspecting proxy signs with), which Node
// reads as it starts, and npm and its kind trust; read here as a fetch by a name first asks, again only when the variable names
// another file. Each one that does not parse is left out, and none is had of a file not read (Node too then warns and trusts the
// public CAs alone). NODE_TLS_REJECT_UNAUTHORIZED, which turns every check off, is never read so (fetchPinned). A web address's
// fetch alone trusts them by a name (fetchWeb's bookmarks, which 0.4.3 fetched with Node's own trust, these besides the public
// CAs); a custom block's by a name (net-route.mjs: a name a proxy of this computer maps to an address of its own) keeps to the
// public CAs alone, as it has since 2026-11-09.
let extraFile = null;
let extraPems = [];
function extraRoots(env = process.env) {
  const file = env.NODE_EXTRA_CA_CERTS || null;
  if (file !== extraFile) {
    extraFile = file;
    let text = "";
    try {
      text = file ? fs.readFileSync(file, "latin1") : "";
    } catch {
      text = "";
    }
    extraPems = (text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).filter((pem) => {
      try {
        return Boolean(new X509Certificate(pem));
      } catch {
        return false;
      }
    });
  }
  return extraPems;
}

/**
 * One GET of `url` (a URL) at the machine `address` (an IP address the caller checked: no name is
 * resolved here, so that what was checked is what is reached), its redirects not followed (the caller
 * checks where each goes), through `proxy` (an http proxy's URL, or null: direct) by a CONNECT to that
 * address at the address's port (an https address and, 5a-Q2, an http one: the request sent in the tunnel), the host's name kept
 * for TLS (its certificate is held to it) and the Host header. `address` null hands the name itself to
 * `proxy` (a CONNECT to <name>:<port>, an https address alone), which resolves it: TLS is then what
 * checks the machine, its certificate held to the name against the public CAs (tls.rootCertificates; and, `extraCa` set: a web
 * address's, the ones NODE_EXTRA_CA_CERTS names, extraRoots, a trust the user or an administrator set; never the system's store,
 * `ca` besides), whatever NODE_TLS_REJECT_UNAUTHORIZED says. Through a proxy, TLS is done before the
 * request is handed its socket, so that nothing of it goes to a machine whose certificate failed.
 * `connect(host, port)`: the socket a direct request goes out on (net.connect's, a test's own); `ca`: the
 * certificates TLS trusts besides the system's (a test's own); `proxyLookup`: how the proxy's own name is looked up (dns.lookup's
 * shape: a test's, which reaches a proxy of "another machine" on this one). Its Response (unpacked as netFetch's); a
 * proxy that cannot be reached throws with `proxyFailed` (the caller may go direct, checked again for
 * that), one that answers the CONNECT with another status than 200 with `proxyAnswered` (for an http address the caller may go
 * direct too: a proxy that opens tunnels to 443 alone).
 */
export function fetchPinned(url, { address, proxy = null, headers = {}, signal, connect = (host, port) => net.connect({ host, port }), ca = null, proxyLookup = null, extraCa = false }) {
  const port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
  const byName = address === null;
  if (byName && !(proxy && url.protocol === "https:")) return Promise.reject(new Error("fetchPinned: only an https address is handed to a proxy by its name"));
  const servername = isAddress(url.hostname) ? undefined : url.hostname;
  const head = { "accept-encoding": "gzip, deflate, br", ...headers, host: url.host };
  const path = `${url.pathname}${url.search}`;
  const roots = byName || ca ? [...tls.rootCertificates, ...(extraCa ? extraRoots() : []), ...(ca ? [ca] : [])] : null;
  // By its name the certificate is checked whatever NODE_TLS_REJECT_UNAUTHORIZED says ("0" turns Node's
  // default off): it is all that guards that path.
  const secure = (socket) => tls.connect({ socket, servername, ALPNProtocols: ["http/1.1"], ...(roots ? { ca: roots } : {}), ...(byName ? { rejectUnauthorized: true } : {}) });
  // TLS over a proxy's tunnel, the socket once its handshake is done and its certificate checked.
  const secured = (socket) => new Promise((resolve, reject) => {
    if (signal?.aborted) {
      socket.destroy();
      return reject(signal.reason);
    }
    const tlsSocket = secure(socket);
    const abort = () => tlsSocket.destroy(signal.reason);
    signal?.addEventListener("abort", abort, { once: true });
    tlsSocket.on("error", (error) => {
      signal?.removeEventListener("abort", abort);
      reject(error);
    });
    tlsSocket.once("close", () => reject(new Error("the connection closed before TLS was done"))); // nothing once resolved
    tlsSocket.once("secureConnect", () => {
      signal?.removeEventListener("abort", abort);
      if (byName && !tlsSocket.authorized) {
        const error = Object.assign(new Error(`the certificate failed (${tlsSocket.authorizationError})`), { code: String(tlsSocket.authorizationError) });
        tlsSocket.destroy();
        return reject(error);
      }
      resolve(tlsSocket);
    });
  });
  return new Promise((resolve, reject) => {
    const send = (options) => {
      const request = (url.protocol === "https:" ? https : http).request({ method: "GET", signal, ...options }); // no agent: createConnection is the socket
      request.once("response", (answer) => resolve(toResponse(answer, url.href)));
      request.once("error", reject);
      request.end();
    };
    if (!proxy) {
      send({ host: address, port, path, headers: head, createConnection: () => (url.protocol === "https:" ? secure(connect(address, port)) : connect(address, port)) });
      return;
    }
    const through = new URL(proxy);
    const failed = (error) => reject(error?.proxyAnswered || signal?.aborted ? error : Object.assign(error ?? new Error("the proxy was not reached"), { proxyFailed: true }));
    // An http address too is a CONNECT to the checked address at its port (5a-Q2), the request sent in the tunnel as a direct one
    // is (its path, the name its Host), so that the site reads the name it serves and the proxy reaches the address checked. Sent
    // whole to the proxy with that address in its request line, a proxy goes by the request line (RFC 7230 §5.4) and sends the
    // address on as the Host too (Squid rewrites it so; Go's proxies, Clash's mihomo, v2ray's Xray, sing-box, read the Host from
    // the line): a site that tells its sites by their names (a CDN's) answered another or none. A proxy that will not open the
    // tunnel (Squid's and Privoxy's defaults allow 443 alone) answers with another status (`proxyAnswered`: pinnedHop tries the
    // same address direct).
    const plain = url.protocol === "http:";
    tunnel(through, byName ? url.hostname : hostOf(address), port, signal, proxyLookup).then(
      (socket) => (plain
        ? send({ host: address, port, path, headers: head, createConnection: () => socket })
        : secured(socket).then((tlsSocket) => send({ host: byName ? url.hostname : address, port, path, headers: head, createConnection: () => tlsSocket }), reject)),
      failed,
    );
  });
}

/** fetch(url, init) through this computer's proxy (init: method, headers, signal; redirects always followed). */
export async function netFetch(url, init = {}) {
  const proxy = await proxyFor(url);
  if (proxy) {
    try {
      return await proxiedFetch(url, init, proxy);
    } catch (error) {
      if (init.signal?.aborted) throw error; // a timeout: no direct try after it
      // The proxy not running or not reached: a direct try.
    }
  }
  return fetch(url, init);
}

// ---------- the machine a hop reaches, checked (a custom block's: src/server/net-route.mjs; a web address's: fetchWeb) ----------

/** A refusal of the net route's (src/server/net-route.mjs): { ok: false, code, …fields }. */
export const refused = (code, fields = {}) => ({ ok: false, code, ...fields });
/**
 * A refusal on the way (a hop, the answer), which the net route gives as its own (`refusal`); `detail`, what the server's log
 * says in place of its why (the proxy's address, what failed by a name: never the block's to read). fetchWeb tells none of it:
 * any is its `unreachable`.
 */
export const stop = (code, fields = {}, detail) => Object.assign(new Error(code), { refusal: refused(code, fields), ...(detail === undefined ? {} : { detail }) });

/** dns.lookup's addresses of `host`, all of them, as the system gives them. */
const lookup = (host) => dns.promises.lookup(host, { all: true, verbatim: true });
// A resolver given up as `signal` aborts (a name the system is slow to answer, within the fetch's time).
const bounded = (resolve, signal) => (host) => (signal
  ? Promise.race([resolve(host), new Promise((_, reject) => (signal.aborted ? reject(signal.reason) : signal.addEventListener("abort", () => reject(signal.reason), { once: true })))])
  : resolve(host));
// A proxy as a refusal's why names it: its host and port (never a user or password in its URL).
const proxyName = (proxy) => URL.parse(proxy)?.host || "?";
// What an address that is none of the public internet is, as a refusal's why says it.
const whatIs = (address) => (addressKind(address) === "fake-ip" ? "an address a fake-ip proxy's DNS gives" : "an address of this computer or of a private network");
const OWN = "an address of this computer's own (one of its network interfaces')";
// This computer's network interfaces, as ownAddress reads them (5a-Q2's review): the test's (`interfaces`, a function), else the
// system's; none where the system will not say. Kept INTERFACES_KEPT ms (os.networkInterfaces() takes some 5 ms, and blocks), so
// that a VPN or a TUN turned on or off is seen within it; asked again after, or when the clock (`now`: a test's, else Date.now)
// went back, or another function asks.
export const INTERFACES_KEPT = 1500;
let interfacesSeen = null;
const interfacesOf = (interfaces, now = Date.now) => {
  const ask = interfaces ?? os.networkInterfaces;
  const at = now();
  if (interfacesSeen?.ask === ask && at >= interfacesSeen.at && at - interfacesSeen.at < INTERFACES_KEPT) return interfacesSeen.list;
  let list;
  try {
    list = ask() ?? {};
  } catch {
    list = {};
  }
  interfacesSeen = { ask, at, list };
  return list;
};
// IPv4 first, the system's order kept within each: what a proxy is handed and a direct dial tries first.
const fourFirst = (addresses) => [...addresses.filter((address) => !address.includes(":")), ...addresses.filter((address) => address.includes(":"))];
// The socket a direct request to `name` goes out on, to one of `addresses` (each of them checked): the first that answers,
// IPv4 and IPv6 tried as Node tries a name's (autoSelectFamily), nothing looked up but these (exported for tests/unit/web-fetch.mjs).
export const dialAny = (name, addresses) => (_address, port) => net.connect({
  host: name,
  port,
  autoSelectFamily: true,
  lookup: (_name, options, done) => (options?.all
    ? done(null, addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })))
    : done(null, addresses[0], addresses[0].includes(":") ? 6 : 4)),
});

/**
 * The machine a hop's `url` is to be reached at, `proxy` the one it goes through (a URL or null):
 * { address } (its host's one address of the public internet, or of 198.18.0.0/15 where that proxy is a
 * program of this computer: a fake-ip one, its name's answer, never one written in the address: 5a-Q2), { address: null, resolved, said } (an https address whose
 * name resolves here to addresses of this computer or unique-local ones, `resolved` one of them, while
 * that proxy is a program of this computer: its name handed to it, TLS the guard), or a refusal
 * ("private" with the host, the address that is not and a why naming both, a private network's address
 * first; "offline" for a name that does not resolve).
 * `web`: a hop of a web address's fetch held to the public internet (fetchWeb), which differs in four things. An https address
 * through a proxy of this computer is handed to it by its name wherever this computer's answer for the name holds no address of
 * a private network (a public one, or none: a resolver here that answers a blocked site with another site's address, as the
 * resolver of the machine this was written on does, www.youtube.com with a Facebook address of 69.171.235.0/24; the proxy
 * then reaches the site its own way, as the browser's request does), TLS the guard as above, `direct` the public addresses it
 * gave, for a proxy that is not running. A fake-ip address is taken with no proxy too (a TUN of this computer, or of the
 * router, maps it, as Clash's TUN mode does with no system proxy). A name only a local network answers (net-policy.mjs
 * localName) is never reached. And a direct dial is given every address checked (`addresses`, IPv4 first). An https address
 * whose name this computer's resolver does not answer at all goes by its name to the proxy the system names wherever that
 * proxy runs (5a-Q: a company's network whose machines resolve no name of the internet, a proxy of another machine its one way
 * out, as the browser's request goes): TLS is the guard, the certificate held to the name against the public CAs, which
 * certify no name of a private network's alone, and the ones NODE_EXTRA_CA_CERTS names (fetchPinned); an http one is not
 * (nothing proves the machine the proxy reached), nor one whose name is answered (its addresses checked as above, the one
 * checked reached).
 */
async function machineOf(url, { resolve, proxy, web = false, interfaces, now }) {
  const host = url.hostname;
  const here = proxyHere(proxy);
  // An address of this computer's own interfaces (a global IPv6 one of its Wi-Fi, a TUN's 198.18.0.1, a public IPv4 one a server
  // holds): this computer, whatever addressKind calls it, a server of it on [::] or 0.0.0.0 answering there (5a-Q2's review).
  const mine = interfacesOf(interfaces, now);
  const own = (address) => ownAddress(address, mine);
  // (What it is said to be: a private one, loopback among them, as ever.)
  const whatHere = (address) => (addressKind(address) !== "private" && own(address) ? OWN : whatIs(address));
  const named = web && here && url.protocol === "https:";
  // A web address's https name this computer's resolver does not answer, through any proxy the system names: by its name.
  const unanswered = web && Boolean(proxy) && url.protocol === "https:" && !keptHere(host);
  const reachable = (address) => {
    if (own(address)) return false;
    const kind = addressKind(address);
    return kind === "public" || (kind === "fake-ip" && (here || (web && !proxy)));
  };
  const literal = host.replace(/^\[|\]$/g, "");
  if (addressKind(literal) !== "none") {
    // An address written in it is reached where it is public alone (5a-Q2): a fake-ip one (198.18/15) is a name's answer, which
    // a proxy maps back to that name; written so it names no site, and in Clash's TUN mode 198.18.0.1 is this computer's own.
    if (addressKind(literal) === "public" && !own(literal)) return { address: literal };
    const why = whatHere(literal) === OWN ? OWN : addressKind(literal) === "fake-ip" ? "an address of the range a fake-ip proxy's DNS gives, written in the address (no name's answer: in a TUN's network, this computer's own)" : whatIs(literal);
    throw stop("private", { host, address: literal, why: `${literal} is ${why}` });
  }
  if (web && localName(host)) throw stop("private", { host, why: `${host} is a name only a local network answers` });
  let addresses;
  try {
    addresses = (await resolve(host)).map((found) => (typeof found === "string" ? found : found.address));
  } catch (error) {
    if (unanswered) return { address: null, resolved: null, said: `${host} did not resolve here` };
    throw stop("offline", { why: `${host} did not resolve (${error.code ?? error.message})` });
  }
  if (addresses.length === 0) {
    if (unanswered) return { address: null, resolved: null, said: `${host} did not resolve here` };
    throw stop("offline", { why: `${host} did not resolve` });
  }
  const wrongs = addresses.filter((address) => !reachable(address));
  if (wrongs.length === 0) {
    if (named) return { address: null, resolved: addresses[0], said: `${host} resolved to ${addresses[0]}`, direct: fourFirst(addresses.filter((address) => addressKind(address) === "public")) };
    if (!web) return { address: addresses[0] };
    const ordered = fourFirst(addresses);
    return { address: ordered[0], addresses: ordered };
  }
  // The address said: one of a private network where there is one (what keeps the name from the proxy),
  // an IPv4 one where there is one (127.129.1.73 says more than fd00:…).
  const foreign = wrongs.filter((address) => !mapsHere(address) && !own(address));
  const among = foreign.length ? foreign : wrongs;
  const wrong = among.find((address) => !address.includes(":")) ?? among[0];
  const said = `${host} resolved to ${wrong}, ${whatHere(wrong)}`;
  const why = keptHere(host) ? "and its name is one kept for this computer (localhost)"
    : !proxy ? "and no proxy of this computer goes between to reach it by its name"
    : !here ? "and the proxy it goes through is not on this computer"
    : url.protocol !== "https:" ? "and an http address is never handed to a proxy by its name (no TLS to check the site)"
    : foreign.length ? "and a private network's address is never handed to a proxy by its name (that network's own machines are there)"
    : null;
  if (why === null) return { address: null, resolved: wrong, said };
  // The proxy's address goes to the log alone: a block reads the why, and a company's proxy is none of its business.
  throw stop("private", { host, address: wrong, why: `${said}, ${why}` }, here || !proxy || keptHere(host) ? undefined : `${said}, and the proxy it goes through (${proxyName(proxy)}) is not on this computer`);
}

/**
 * One hop of a checked ask, as the server makes it: `url`'s host resolved and checked, the request made
 * to that address, through the system's proxy or direct (`proxyFor(url)`: its URL or null), or its name
 * handed to that proxy (machineOf); `connect`, `ca` and `proxyLookup` as fetchPinned's (a test's), `interfaces` this computer's network interfaces (a test's function; os.networkInterfaces) and `now` the clock they are kept by (a test's; Date.now). `web`: a web address's
 * hop (fetchWeb: machineOf's `web`; its name's answer given up as the fetch's time runs out; by a name, the certificates
 * NODE_EXTRA_CA_CERTS names trusted too, fetchPinned's `extraCa`).
 */
export const pinnedHop = ({ resolve = lookup, proxyFor: proxyOf = proxyFor, connect, ca, proxyLookup, interfaces, now, web = false } = {}) => async (url, { headers, signal }) => {
  const proxy = await proxyOf(url.href);
  const machine = await machineOf(url, { resolve: web ? bounded(resolve, signal) : resolve, proxy, web, interfaces, now });
  const { address } = machine;
  // A direct dial: the test's, else (a web address's) any of the addresses checked.
  const own = (addresses) => {
    const dial = connect ?? (addresses?.length > 1 ? dialAny(url.hostname, addresses) : null);
    return { ...(dial ? { connect: dial } : {}), ...(ca ? { ca } : {}), ...(proxyLookup ? { proxyLookup } : {}), ...(web ? { extraCa: true } : {}) };
  };
  try {
    return await fetchPinned(url, { address, proxy, headers, signal, ...own(proxy ? null : machine.addresses) });
  } catch (error) {
    // An http address's tunnel the proxy would not open (5a-Q2: it answered the CONNECT with another status, as Squid and Privoxy
    // do by default for any port but 443): the same checked address direct, a public one alone (no proxy maps a fake-ip one), as
    // for a proxy not running, where the proxy is this computer's own (a loopback address: the reader's proxy program, which a
    // direct ask goes around as it would were the program stopped). A proxy of another machine's (a company's) is its network's
    // way out, and what it refuses stays refused (5a-Q2's review: a direct ask went around it): the fetch fails with its answer.
    // Such a network's http sites are not reached so (its https ones are, by a CONNECT to 443).
    if (proxy && address !== null && url.protocol === "http:" && error.proxyAnswered && !signal?.aborted) {
      if (addressKind(address) !== "public" || !proxyHere(proxy)) throw error;
      return fetchPinned(url, { address, proxy: null, headers, signal, ...own(machine.addresses?.filter((each) => addressKind(each) === "public")) });
    }
    // By its name the proxy is not running only where nothing took the connection (one that hangs up as
    // it fails to reach the name is running, and is told as any failure is).
    if (!(proxy && error.proxyFailed && (address !== null || error.code === "ECONNREFUSED"))) {
      // By its name, what failed is the log's alone (a TLS error, the proxy's status, a reset): told the
      // block, it would say what answers at port 443 of a private address its author's DNS gave.
      if (address === null && !signal?.aborted) throw stop("offline", { why: `${machine.said}, and no site the proxy of this computer reached by its name proved to be it` }, `${machine.said}, handed by its name to the proxy (${proxyName(proxy)}): ${error.code ?? error.message}`);
      throw error;
    }
    // A web address's name handed to the proxy, which is not running: the public addresses this computer's answer gave, direct.
    if (address === null && machine.direct?.length) return fetchPinned(url, { address: machine.direct[0], proxy: null, headers, signal, ...own(machine.direct) });
    // The proxy is not running: the same address direct, checked again for it (no proxy maps a fake-ip
    // one, nor reaches a name the resolver here gave no public address for).
    const stopped = (named) => `and the proxy of this computer that would reach it${named ? ` (${proxyName(proxy)})` : ""} is not running`;
    const said = address === null ? machine.said : `${url.hostname.replace(/^\[|\]$/g, "") === address ? address : `${url.hostname} resolved to ${address}`}, ${whatIs(address)}`;
    if (address === null || addressKind(address) !== "public") throw stop("private", { host: url.hostname, address: address ?? machine.resolved, why: `${said}, ${stopped(false)}` }, `${said}, ${stopped(true)}`);
    return fetchPinned(url, { address, proxy: null, headers, signal, ...own(machine.addresses) });
  }
};

// ---------- a web address, as every reader of one asks for it ----------

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** How many redirects a web address's fetch follows. */
export const WEB_HOPS = 10;

// What fetchWeb resolves names with, finds the proxy by and dials: the system's, or a test's (webMachines).
let machines = null;

/**
 * A test's resolver, proxy and dialer for fetchWeb and reachOf ({ resolve(host), proxyFor(url), connect(host, port), ca,
 * proxyLookup, interfaces(), now() }: each optional, pinnedHop's; a hop of this computer or of a local network is dialed at the addresses `resolve`
 * gave by the real network, never by `connect`), until the function it answers is called (the ones before put back).
 */
export function webMachines(seams) {
  const before = machines;
  machines = seams;
  return () => {
    machines = before;
  };
}

/**
 * Where a hop to `url` (a URL, http or https) stands (5a-Q; docs/editor.md "Bookmarks"): { reach: "local", addresses } for the
 * reader's own machine or local network, `addresses` the ones it is to be reached at (each of this computer or of a private
 * network, checked: none where its name has none such): an IP address of one written in it (127/8, 10/8, 172.16/12, 192.168/16,
 * link-local, IPv6's alike, an IPv4 one held in IPv6; the fake-ip range 198.18/15 too, written so: 5a-Q2); localhost and the names under it, and a name only a local network answers
 * (localName: a NAS's nas.local), whatever this computer's resolver answers for it, reached only where every address it gives is
 * of this computer or of a private network; a name every address of whose answer is of this computer or of a private network,
 * one of them a private network's (a company's wiki), or all of them this computer's or unique-local ones while no proxy of this
 * computer stands between (the hosts file's name of a dev server; a proxy of this computer that maps names answers every name
 * so, and through one such a name is a site of the internet). { reach: "public" } for any other: a public address, a name one
 * of whose addresses is of the internet (a public one beside a private one: a name of the internet a page's author may make
 * answer so), one that does not resolve here (or `signal` gave its answer up), a fake-ip answer.
 */
async function startOf(url, { signal } = {}) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const kind = addressKind(host);
  // This computer's own interfaces' addresses the reader's own (5a-Q2's review: a global IPv6 one of its Wi-Fi), written or a
  // name's answer, as its loopback ones are.
  const mine = interfacesOf(machines?.interfaces, machines?.now);
  // An address written in it: the internet's where it is public; any other the reader's own, a fake-ip one too (5a-Q2: written so
  // it is no name's answer, and in Clash's TUN mode 198.18.0.1 is this computer's own interface).
  if (kind !== "none") return kind === "public" && !ownAddress(host, mine) ? { reach: "public" } : { reach: "local", addresses: [host] };
  let addresses = [];
  try {
    addresses = (await bounded(machines?.resolve ?? lookup, signal)(host)).map((found) => (typeof found === "string" ? found : found.address));
  } catch {
    // no answer: a site of the internet as far as is known here
  }
  const inside = addresses.length > 0 && addresses.every((address) => addressKind(address) === "private" || ownAddress(address, mine));
  if (keptHere(host) || localName(host)) return { reach: "local", addresses: inside ? addresses : [] };
  if (!inside) return { reach: "public" };
  if (addresses.some((address) => !mapsHere(address))) return { reach: "local", addresses };
  return proxyHere(await (machines?.proxyFor ?? proxyFor)(url.href)) ? { reach: "public" } : { reach: "local", addresses };
}

/**
 * Where a fetch that starts at `url` (a URL, http or https) stands (startOf, 5a-Q): "local" where it is the reader's own machine
 * or local network's, "public" for any other. `signal`: what gives the name's answer up (none: "public" then).
 */
export async function reachOf(url, { signal } = {}) {
  return (await startOf(url, { signal })).reach;
}

// A hop of the reader's own machine or local network (startOf "local"): made direct at the addresses checked (IPv4 first, the
// first to answer taken), never through a proxy, its name never resolved again: a proxy that resolves a name itself, or a name
// resolved anew, may reach another machine than the one checked (one of the internet's, which sends the fetch on to this
// computer). A name with no such address (localhost or nas.local answered otherwise, or not at all) is not reached.
function localHop(url, addresses, { headers, signal }) {
  if (!addresses.length) throw new Error(`${url.hostname}: no address of this computer or of a private network to reach it at`);
  const ordered = fourFirst(addresses);
  return fetchPinned(url, { address: ordered[0], proxy: null, headers, signal, ...(ordered.length > 1 ? { connect: dialAny(url.hostname, ordered) } : {}) });
}

// A web address's fetch, hop by hop (5a-Q): each hop's place told (startOf) until one is of the public internet, a hop of the
// reader's own machine or local network made direct (localHop), its redirect followed wherever it leads; from the first hop of the
// public internet on, or from the start where `reach` says "public" (the icon a public page names), every hop is held to it
// (pinnedHop, `web`: its machine checked, one of this computer, a private network or a link's address not reached). A redirect
// followed by hand to an http or https address alone, WEB_HOPS at most; the Response of the last hop (its url where the redirects
// ended), its `reach` that hop's ("public" once one was).
async function webFetch(start, { headers, signal }, reach) {
  const publicHop = pinnedHop({ ...(machines ?? {}), web: true });
  let held = reach === "public";
  let url = start;
  for (let hops = 0; ; hops++) {
    let response = null;
    if (!held) {
      const place = await startOf(url, { signal });
      if (place.reach === "public") held = true;
      else response = await localHop(url, place.addresses, { headers, signal });
    }
    if (held) response = await publicHop(url, { headers, signal });
    const location = response.headers.get("location");
    if (!REDIRECTS.has(response.status) || !location) return Object.assign(response, { reach: held ? "public" : "local" });
    response.body?.cancel().catch(() => {});
    if (hops >= WEB_HOPS) throw new Error(`more than ${WEB_HOPS} redirects`);
    const next = new URL(location, url);
    if (next.protocol !== "http:" && next.protocol !== "https:") throw new Error(`a redirect to ${next.protocol}`);
    url = next;
  }
}

/**
 * A web address fetched as a browser would (http or https only, or the `protocols` given, redirects followed, a browser's
 * user agent, `timeout` ms for all of it), by every reader of one: a page's bookmark and its pictures, whether a
 * page lets frames show it, a picture or file given by its link. Where it may go is where each hop stands (webFetch, within its
 * `timeout`; `reach` "public", that of the page whose address it came from: a bookmark's page's for its icon and cover, holds it
 * to the internet from its start): a hop of this computer or of a local network (startOf) is made direct at the addresses
 * checked, no proxy, its redirect followed; from the first hop of the public internet on, every hop's machine is of the public
 * internet (pinnedHop: its name resolved once here, the request made to the address checked; an https one through a proxy by
 * its name, TLS the guard), a hop to this computer, a private network or a link's address (IPv4, IPv6, an IPv4 held in IPv6) not
 * made: the fetch fails as one that reached nothing. Another of the `protocols` (a page's icon written in it as a data: address)
 * is read as it is. Its Response, whatever its status (the caller reads it, and `readLimited`/`readWhole` take its body), its
 * `reach` its last hop's ("local" or "public": what an address its page names is fetched by); throws with a
 * `reason`: "url" (not an http(s) address) or "download" (not reached, refused on the way, with `unreachable` as its message).
 */
export async function fetchWeb(target, { timeout = 10000, accept = "*/*", headers = {}, unreachable = "打不开这个网页", protocols = ["http:", "https:"], reach = null } = {}) {
  let url;
  try {
    url = new URL(target);
  } catch {
    throw Object.assign(new Error("不是网址"), { reason: "url" });
  }
  if (!protocols.includes(url.protocol)) throw Object.assign(new Error("只支持 http(s) 网址"), { reason: "url" });
  const signal = AbortSignal.timeout(timeout);
  const ask = { signal, headers: { "user-agent": UA, accept, ...headers } };
  try {
    if (url.protocol !== "http:" && url.protocol !== "https:") return Object.assign(await netFetch(url, { ...ask, redirect: "follow" }), { reach: "local" });
    return await webFetch(url, ask, reach);
  } catch {
    throw Object.assign(new Error(unreachable), { reason: "download" });
  }
}

/** At most `limit` bytes of a response's body (the rest is not read). */
export async function readLimited(response, limit) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    size += value.length;
    if (size >= limit) {
      reader.cancel().catch(() => {});
      break;
    }
  }
  return Buffer.concat(chunks);
}

/** A response's whole body, or null when it is more than `limit` bytes (read no further than that). */
export async function readWhole(response, limit) {
  const bytes = await readLimited(response, limit + 1);
  return bytes.length <= limit ? bytes : null;
}
