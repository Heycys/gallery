import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { INTERFACES_KEPT, dialAny, fetchWeb, reachOf, webMachines } from "../../src/editor/net-fetch.mjs";
import { unfurl } from "../../src/editor/unfurl.mjs";
import { localName, pageAway } from "../../src/shared/net-policy.mjs";

// A web address the server fetches (5a-Q; src/editor/net-fetch.mjs fetchWeb, docs/editor.md "Bookmarks"): the start decides
// where it may go. The reader's own address of this computer or of a local network is fetched as before, wherever it leads; a
// public one is followed hop by hop, each hop's machine checked as a custom block's are (pinnedHop): a redirect, or a page's
// icon or cover, to this computer, a private network, a link's address (IPv4, IPv6, an IPv4 one in IPv6), or a name only a
// local network answers, is not fetched, and the fetch fails as one that reached nothing. Against servers of this computer and a
// resolver of the test's, never the real network: a name's public address (the documents', 93.184.216.34) is dialed to the
// site here by the test's connect, or named to the test's proxy, which (as a real one on this computer would) reaches whatever
// it is asked for, this computer's servers too, so that what the server used to follow would reach the secret server: with the
// fix taken away, the assertions on `secrets` fail. A proxy of another machine (a company's: the test's proxy under a name the
// test's proxyLookup answers) is handed an https name this computer does not answer, TLS held to the public CAs alone: with that
// taken away, its fetch fails.

const PUBLIC = "93.184.216.34";
const OTHER = "93.184.216.35";
// This computer's own interfaces' addresses as the test's list names them (5a-Q2's review): a global IPv6 one of its Wi-Fi, a
// public IPv4 one a server holds; never this computer's real ones.
const OWN6 = "2408:8207:1234:5678::5";
const OWN4 = "93.184.216.40";
const INTERFACES = () => ({ WLAN: [{ address: OWN6, family: "IPv6" }, { address: "192.168.1.8", family: "IPv4" }], Clash: [{ address: "198.18.0.1", family: "IPv4" }], Server: [{ address: OWN4, family: "IPv4" }] });
const tlsDirectory = path.join(import.meta.dirname, "fixtures", "net-tls");
const cert = fs.readFileSync(path.join(tlsDirectory, "cert.pem"));
const key = fs.readFileSync(path.join(tlsDirectory, "key.pem"));
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

const sockets = new WeakMap();
const listen = (server) => {
  sockets.set(server, new Set());
  server.on("connection", (socket) => sockets.get(server).add(socket));
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
};
const close = (server) => new Promise((resolve) => {
  server.close(() => resolve());
  for (const socket of sockets.get(server) ?? []) socket.destroy();
});

// The secret server: what a private network's machine (a router, a NAS, the cloud's metadata) would answer; each request kept.
const secrets = [];
const secret = http.createServer((request, response) => {
  secrets.push(request.url);
  const picture = /\.png$/.test(request.url);
  response.writeHead(200, { "content-type": picture ? "image/png" : "text/html; charset=utf-8" });
  response.end(picture ? PNG : "<title>路由器的管理页</title>");
});
const secretPort = await listen(secret);
const inside = `http://127.0.0.1:${secretPort}`;

// The site: a page of the internet, by its path.
const seen = [];
const pageOf = (title, head = "") => `<!doctype html><html><head><title>${title}</title>${head}</head><body></body></html>`;
const ROUTES = {
  "/page": () => [200, { "content-type": "text/html" }, pageOf("公开的页", `<meta property="og:image" content="${inside}/cover.png"><link rel="icon" href="${inside}/icon.png">`)],
  "/public-page": () => [200, { "content-type": "text/html" }, pageOf("另一页", '<meta property="og:image" content="http://far.example/cover.png"><link rel="icon" href="/icon.png">')],
  "/cover.png": () => [200, { "content-type": "image/png" }, PNG],
  "/icon.png": () => [200, { "content-type": "image/png" }, PNG],
  "/landing": () => [200, { "content-type": "text/html" }, pageOf("到了")],
  "/to-tun-gateway": () => [302, { location: `http://198.18.0.1:${secretPort}/s` }, ""],
  "/to-own6": () => [302, { location: `http://[${OWN6}]:${secretPort}/s` }, ""],
  "/to-own-mapped": () => [302, { location: `http://[::ffff:${OWN4}]:${secretPort}/s` }, ""],
  "/to-own-name": () => [302, { location: `http://tunself.example:${secretPort}/s` }, ""],
  "/to-own-name6": () => [302, { location: `http://own6.example:${secretPort}/s` }, ""],
  "/to-secret": () => [302, { location: `${inside}/s` }, ""],
  "/to-loopback-name": () => [302, { location: `http://localhost:${secretPort}/s` }, ""],
  "/to-mapped": () => [302, { location: `http://[::ffff:127.0.0.1]:${secretPort}/s` }, ""],
  "/to-metadata": () => [302, { location: "http://169.254.169.254/latest/meta-data/" }, ""],
  "/to-link-local6": () => [302, { location: `http://[fe80::1]:${secretPort}/s` }, ""],
  "/to-inside": () => [302, { location: `http://inside.example:${secretPort}/s` }, ""],
  "/to-local-name": () => [302, { location: `http://nas.local:${secretPort}/s` }, ""],
  "/to-public": () => [301, { location: "http://far.example/landing" }, ""],
  "/to-secure-inside": () => [302, { location: "https://intranet.example/landing" }, ""],
  "/to-file": () => [302, { location: "file:///C:/Windows/win.ini" }, ""],
  "/to-far-secret": () => [302, { location: "http://far.example/to-secret" }, ""],
  "/to-far-landing": () => [302, { location: "http://far.example/landing" }, ""],
  "/to-far-page": () => [302, { location: "http://far.example/page" }, ""],
  "/loop": () => [302, { location: "/loop" }, ""],
};
// A site of a CDN (5a-Q2): /named answers by the name in its Host alone, as a CDN's server tells its sites; an address there is no
// site of its own.
const NAMED = new Set(["far.example", "two.example", "api.example.com", "tun.example"]);
const site = http.createServer((request, response) => {
  seen.push({ path: request.url, host: request.headers.host });
  if (request.url === "/named") {
    const named = NAMED.has(String(request.headers.host).replace(/:\d+$/, ""));
    response.writeHead(named ? 200 : 404, { "content-type": "text/html" });
    return void response.end(named ? pageOf("名字对了") : "no site of that name");
  }
  const [status, headers, body] = (ROUTES[request.url] ?? (() => [404, {}, ""]))();
  response.writeHead(status, headers);
  response.end(body);
});
const sitePort = await listen(site);
const secureSite = https.createServer({ key, cert }, (request, response) => site.emit("request", request, response));
const securePort = await listen(secureSite);

// The proxy (Clash's system proxy, a program of this computer): a request kept ({ kind, target }), then answered as a real one
// would: this computer's servers, a private name and a link's address reached where the test has one there (the secret
// server), anything else the site (its TLS one at 443). A request sent whole goes where its request line says, the Host sent on
// that line's (RFC 7230 §5.4: Squid rewrites it so, and Go's proxies read it from the line): an address there reaches the site
// by no name (5a-Q2).
const proxied = [];
const localTarget = (host) => /^(?:127\.0\.0\.1|\[::ffff:127\.0\.0\.1\]|localhost|inside\.example|nas\.local|\[fe80::1\])$/i.test(host);
const proxy = http.createServer((request, response) => {
  proxied.push({ kind: "get", target: request.url });
  const url = new URL(request.url);
  const port = localTarget(url.hostname) ? Number(url.port) : sitePort;
  const upstream = http.request({ host: "127.0.0.1", port, path: url.pathname + url.search, headers: { ...request.headers, host: url.host }, method: request.method }, (answer) => {
    response.writeHead(answer.statusCode, answer.headers);
    answer.pipe(response);
  });
  upstream.on("error", () => response.destroy());
  request.pipe(upstream);
});
proxy.on("connect", (request, socket) => {
  proxied.push({ kind: "connect", target: request.url });
  const [host, port] = [request.url.replace(/:\d+$/, ""), Number(/:(\d+)$/.exec(request.url)?.[1])];
  const upstream = net.connect(localTarget(host) ? port : port === 443 ? securePort : sitePort, "127.0.0.1", () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});
const proxyPort = await listen(proxy);
const PROXY = `http://127.0.0.1:${proxyPort}`;
// A proxy that opens tunnels to 443 alone (Squid's default, http_access deny CONNECT !SSL_ports; Privoxy's limit-connect): a
// CONNECT to any other port answered 403, each kept; a request sent whole forwarded as the one above does.
const strictly = [];
const strict = http.createServer((request, response) => {
  strictly.push({ kind: "get", target: request.url });
  proxy.emit("request", request, response);
});
strict.on("connect", (request, socket, head) => {
  strictly.push({ kind: "connect", target: request.url });
  if (/:443$/.test(request.url)) return void proxy.emit("connect", request, socket, head);
  socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
});
const strictPort = await listen(strict);
const STRICT = `http://127.0.0.1:${strictPort}`;

// The resolver: names to addresses as the test says (a function: asked again, another answer), each ask kept.
let names = {};
const asked = [];
const resolve = async (host) => {
  asked.push(host);
  const answer = typeof names[host] === "function" ? names[host]() : names[host];
  if (!answer) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
  return answer.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
};
// The dialer: a public address of the test's (or a fake-ip one) to the site, each dial kept; anything else refused.
const dialed = [];
const connect = (host, port) => {
  dialed.push(`${host}:${port}`);
  // This computer's own (the test's list): the system loops it back, to a server of this computer listening on every address.
  if ([OWN6, OWN4, "198.18.0.1"].includes(host)) return net.connect(port, "127.0.0.1");
  const known = [PUBLIC, OTHER].includes(host) || host.startsWith("198.18.");
  return net.connect(known ? (port === 443 ? securePort : sitePort) : 9, "127.0.0.1");
};
const reset = () => {
  for (const list of [secrets, seen, proxied, asked, dialed, strictly]) list.length = 0;
};
const fails = async (address, what) => {
  const error = await fetchWeb(address, { timeout: 4000 }).then(() => null, (thrown) => thrown);
  assert.equal(error?.reason, "download", `${what}: the fetch fails as one that reached nothing (${error?.message ?? "it answered"})`);
};

// Saved: the environment's proxies (this computer's shells set one), the test's own put in its place where it needs one.
const PROXY_NAMES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"];
const saved = Object.fromEntries(PROXY_NAMES.map((name) => [name, process.env[name]]));
for (const name of PROXY_NAMES) delete process.env[name];
let restore = () => {};

try {
  const kept = [];
  const keep = async (bytes, stem) => {
    kept.push(stem);
    return `assets/${stem}.png`;
  };

  // ---------- the system's proxy (as this computer's Clash): the fetch before 5a-Q followed every redirect through it ----------
  process.env.HTTP_PROXY = PROXY;
  process.env.HTTPS_PROXY = PROXY;
  {
    const undo = webMachines({ resolve });
    names = { "far.example": [PUBLIC], "inside.example": ["10.0.0.5"] };
    try {
      for (const route of ["/to-secret", "/to-inside"]) {
        reset();
        await fails(`http://far.example${route}`, `the system's proxy, ${route}`);
        assert.deepEqual(secrets, [], `the system's proxy, ${route}: the secret server reached by no one`);
      }
      reset();
      assert.deepEqual([(await unfurl("http://far.example/page", keep)).cover, secrets], [null, []], "the system's proxy: a public page's cover of this computer not fetched");
      // A name whose answer holds a private network's address beside a public one (a page's author's own name, made to answer so):
      // a site of the internet, its answer refused, never handed to the proxy by its name (which reaches the site, whose redirect
      // leads to this computer). Before, one private address among its answers made it the reader's own, fetched through the proxy
      // wherever it led.
      names["mixed.example"] = [PUBLIC, "10.0.0.1"];
      reset();
      await fails("http://mixed.example/to-secret", "the system's proxy, a name answered with a public address and a private one");
      assert.deepEqual([secrets, proxied], [[], []], "nothing handed to the proxy, nothing reached there");
      // A name this computer answers with this computer's and a private network's addresses alone (the reader's own): reached
      // direct at those, its name never handed to the proxy (which resolves it itself and may reach another machine) nor resolved
      // again.
      names["corp.example"] = ["127.0.0.1", "10.0.0.1"];
      reset();
      const corp = await fetchWeb(`http://corp.example:${sitePort}/landing`, { timeout: 4000 });
      assert.deepEqual([corp.status, corp.reach, proxied, asked], [200, "local", [], ["corp.example"]], "a name of the reader's own network: direct at the address checked, no proxy, resolved once");
      // A name only a local network answers, answered otherwise here (a public address): no address of the reader's own network to
      // reach it at, so none reached, the proxy never asked (which would reach the name its own way: the secret server here).
      names["nas.local"] = [PUBLIC];
      reset();
      await fails(`http://nas.local:${secretPort}/s`, "a name only a local network answers, answered here with a public address");
      assert.deepEqual([secrets, proxied], [[], []], "nothing handed to the proxy, nothing reached there");
    } finally {
      undo();
      delete process.env.HTTP_PROXY;
      delete process.env.HTTPS_PROXY;
    }
  }


  // ---------- the pure parts: a name only a local network answers; where a fetch may go, by its start ----------
  assert.deepEqual(["nas", "nas.local", "router.lan", "a.internal", "wiki.intranet", "box.home.arpa", "pc.localdomain", "NAS.LOCAL.", "example.com", "local.example.com"].map(localName), [true, true, true, true, true, true, true, true, false, false]);
  assert.deepEqual([pageAway("https://nas.local/"), pageAway("https://example.com/")], [null, "https://example.com/"], "pageAway reads localName as before");
  restore = webMachines({ resolve, proxyFor: async () => null });
  names = { "far.example": [PUBLIC], "inside.example": ["10.0.0.5"], "mixed.example": [PUBLIC, "192.168.1.20"], "dev.example": ["127.0.0.1"], "mapped.example": ["127.129.1.73", "fd00::29"], "tun.example": ["198.18.0.9"] };
  const reach = async (address, proxyNow = null) => {
    restore();
    restore = webMachines({ resolve, proxyFor: async () => proxyNow });
    return reachOf(new URL(address));
  };
  for (const [address, expected, why] of [
    ["http://127.0.0.1:3000/", "local", "this computer, written in it"],
    ["http://192.168.1.10/", "local", "a private network's address"],
    ["http://[::1]:3000/", "local", "IPv6's loopback"],
    ["http://[::ffff:10.0.0.1]/", "local", "an IPv4 one held in IPv6"],
    ["http://169.254.169.254/", "local", "a link's (the reader's own, written so)"],
    ["http://localhost:5173/", "local", "localhost"],
    ["http://app.localhost/", "local", "a name under it"],
    ["http://nas:5000/", "local", "a name of one word"],
    ["https://nas.local/", "local", "a name only a local network answers"],
    ["http://inside.example/", "local", "a name this computer's resolver answers with a private network's address (a company's wiki)"],
    ["http://mixed.example/", "public", "a public address among its answers, a private network's beside it: a site of the internet"],
    ["http://dev.example:3000/", "local", "a name the hosts file gives this computer's address, no proxy between"],
    ["https://far.example/", "public", "a site of the internet"],
    ["https://8.8.8.8/", "public", "a public address written in it"],
    ["http://198.18.0.1:9090/", "local", "the fake-ip range written in it (5a-Q2): no name's answer; in Clash's TUN mode this computer's own"],
    ["http://[::ffff:198.18.0.1]/", "local", "the same held in IPv6"],
    ["https://tun.example/", "public", "a fake-ip answer: a site the proxy reaches"],
    ["https://nowhere.example/", "public", "no answer: a site of the internet, as far as is known"],
  ]) assert.equal(await reach(address), expected, `${address}: ${why}`);
  assert.equal(await reach("https://mapped.example/", PROXY), "public", "this computer's and unique-local answers through a proxy of this computer, which maps names so: a site of the internet");
  assert.equal(await reach("https://mapped.example/", "http://10.0.0.2:8080"), "local", "through a proxy of another machine, none of this computer's maps it: this computer's");

  // ---------- direct (no proxy): each hop's name resolved once, the address checked dialed ----------
  restore();
  restore = webMachines({ resolve, proxyFor: async () => null, connect });
  names = { "far.example": [PUBLIC], "inside.example": ["10.0.0.5"], "nas.local": ["192.168.1.5"], "tun.example": ["198.18.0.9"], "two.example": ["2606:4700::6810:84e5", PUBLIC] };
  reset();
  const landed = await fetchWeb("http://far.example/to-public");
  assert.deepEqual([landed.status, landed.url, (await landed.text()).includes("<title>到了</title>")], [200, "http://far.example/landing", true], "a public start's redirect to a public site: followed, its url where it ended");
  assert.deepEqual(dialed, [`${PUBLIC}:80`, `${PUBLIC}:80`], "each hop's checked address dialed, never the name again");
  assert.deepEqual(seen.map(({ path: at, host }) => [at, host]), [["/to-public", "far.example"], ["/landing", "far.example"]], "the name its Host");
  for (const [route, what] of [
    ["/to-secret", "a redirect to this computer"],
    ["/to-loopback-name", "to localhost"],
    ["/to-mapped", "to an IPv4 one held in IPv6 (::ffff:127.0.0.1)"],
    ["/to-metadata", "to a link's address (a cloud's metadata)"],
    ["/to-link-local6", "to IPv6's link-local"],
    ["/to-inside", "to a name answered with a private network's address"],
    ["/to-local-name", "to a name only a local network answers"],
    ["/to-file", "to a file: address"],
    ["/loop", "more than WEB_HOPS redirects"],
  ]) {
    reset();
    await fails(`http://far.example${route}`, what);
    assert.deepEqual(secrets, [], `${what}: nothing reached there`);
  }
  // A DNS rebinding: the name's second answer is this computer's. reachOf took the first; the hop asks once, and is held to it.
  let turn = 0;
  names["rebind.example"] = () => (turn++ === 0 ? [PUBLIC] : ["127.0.0.1"]);
  reset();
  await fails("http://rebind.example/landing", "a name whose next answer is this computer");
  assert.deepEqual([dialed, asked], [[], ["rebind.example", "rebind.example"]], "refused as its hop's answer is checked, nothing dialed");
  turn = 0;
  names["rebind.example"] = () => (turn++ < 2 ? [PUBLIC] : ["127.0.0.1"]);
  reset();
  assert.equal((await fetchWeb("http://rebind.example/landing")).status, 200);
  assert.deepEqual([dialed, asked.length], [[`${PUBLIC}:80`], 2], "the address checked dialed: no third answer asked for");
  reset();
  await fails("http://far.example/to-tun-gateway", "a redirect to 198.18.0.1 written as an address");
  assert.deepEqual(dialed, [`${PUBLIC}:80`], "the public hop dialed, 198.18.0.1 never (a fake-ip address is a name's answer alone, 5a-Q2)");
  // A fake-ip answer with no proxy (a TUN maps it): reached.
  reset();
  assert.equal((await fetchWeb("http://tun.example/landing")).status, 200, "a fake-ip address with no proxy: a TUN's, taken");
  assert.deepEqual(dialed, ["198.18.0.9:80"]);
  // IPv4 first among the addresses checked.
  reset();
  assert.equal((await fetchWeb("http://two.example/landing")).status, 200);
  assert.deepEqual(dialed, [`${PUBLIC}:80`], "the IPv4 address dialed first");
  // The reader's own start: fetched as before, its redirect to this computer followed.
  reset();
  const own = await fetchWeb(`http://127.0.0.1:${sitePort}/to-secret`);
  assert.deepEqual([own.status, await own.text(), secrets], [200, "<title>路由器的管理页</title>", ["/s"]], "a start of this computer: the reader's own, followed wherever it leads");
  assert.equal(own.reach, "local", "its reach the last hop's: this computer's");
  // localhost by name: dialed at what this computer's resolver gives it, its own addresses.
  names.localhost = ["127.0.0.1"];
  reset();
  assert.equal((await fetchWeb(`http://localhost:${sitePort}/landing`)).status, 200, "localhost: reached at its own address");
  assert.deepEqual(dialed, [], "by the real network, never the test's dialer of the internet");
  // Once a hop is of the public internet, every later one is held to it: the reader's own start sends the fetch to a site of the
  // internet, whose redirect to this computer is not made.
  reset();
  await fails(`http://127.0.0.1:${sitePort}/to-far-secret`, "the reader's own start, then a public site that sends the fetch to this computer");
  assert.deepEqual([dialed, secrets], [[`${PUBLIC}:80`], []], "the public hop made, the one after it to this computer not");
  // The Response's reach is its last hop's: a page of the reader's own that sends the fetch to a public page is a public page,
  // whose icon and cover of this computer are not fetched.
  reset();
  const onward = await fetchWeb(`http://127.0.0.1:${sitePort}/to-far-landing`);
  assert.deepEqual([onward.status, onward.url, onward.reach], [200, "http://far.example/landing", "public"], "its reach the public hop's");
  reset();
  const onwardCard = await unfurl(`http://127.0.0.1:${sitePort}/to-far-page`, keep);
  assert.deepEqual([onwardCard.title, onwardCard.icon, onwardCard.cover, secrets], ["公开的页", null, null, []], "a page reached by the internet: its pictures of this computer not fetched");

  // A bookmark of a public page: its icon and cover, which its head names at this computer, not fetched; a public page's are.
  reset();
  const card = await unfurl("http://far.example/page", keep);
  assert.deepEqual([card.title, card.icon, card.cover, secrets], ["公开的页", null, null, []], "an icon and a cover of this computer's: neither fetched");
  reset();
  const other = await unfurl("http://far.example/public-page", keep);
  assert.deepEqual([other.title, other.icon, other.cover], ["另一页", "assets/bookmark-icon.png", "assets/bookmark-cover.png"], "a public page's own: kept");
  reset();
  const ownCard = await unfurl(`http://127.0.0.1:${sitePort}/page`, keep);
  assert.deepEqual([ownCard.cover, secrets.sort()], ["assets/bookmark-cover.png", ["/cover.png", "/icon.png"]], "a page of this computer the reader gave: its own pictures of this computer, fetched");

  // ---------- this computer's own interfaces' addresses (5a-Q2's review) ----------
  // addressKind calls a global IPv6 address of its Wi-Fi, a public IPv4 one a server holds public, and a TUN's 198.18.0.1 fake-ip
  // (with no proxy, a TUN's: taken); a server of this computer on [::] answers at each (the test's dialer loops them back to the
  // secret server, as the system does). A public page's redirect to one, written or a name's answer: not made.
  restore();
  restore = webMachines({ resolve, proxyFor: async () => null, connect, interfaces: INTERFACES });
  names = { "far.example": [PUBLIC], "tunself.example": ["198.18.0.1"], "own6.example": [OWN6, PUBLIC], "tun.example": ["198.18.0.9"] };
  reset();
  await fails("http://far.example/to-own6", "a public page's redirect to this computer's global IPv6 address");
  await fails("http://far.example/to-own-mapped", "a public page's redirect to this computer's public IPv4 address held in IPv6");
  await fails("http://far.example/to-own-name", "a public page's redirect to a name whose answer is 198.18.0.1, this computer's TUN's, no proxy");
  await fails("http://far.example/to-own-name6", "a public page's redirect to a name one of whose answers is this computer's IPv6 address");
  assert.deepEqual([dialed, secrets], [Array(4).fill(`${PUBLIC}:80`), []], "the public hops made, none to this computer");
  reset();
  assert.equal((await fetchWeb("http://tun.example/landing")).status, 200, "another fake-ip answer with no proxy: a TUN's mapping, taken as before");
  // As a start, one of them is the reader's own, as this computer's loopback addresses are (not dialed here: reachOf alone).
  assert.deepEqual(await Promise.all([`http://[${OWN6}]:8080/`, `http://${OWN4}/`, "http://tunself.example/", `http://${PUBLIC}/`].map((address) => reachOf(new URL(address)))), ["local", "local", "local", "public"], "a start at this computer's own address: the reader's own");
  // The interfaces kept a moment (5a-Q2's re-review: os.networkInterfaces() takes some 5 ms and blocks, asked at every hop): asked
  // once within INTERFACES_KEPT by the clock (the test's), again after it, or when the clock went back; a VPN turned on (an
  // address of its own added) seen once that time is past.
  restore();
  let askedInterfaces = 0;
  let clock = 1_000_000;
  let vpn = false;
  const counted = () => {
    askedInterfaces++;
    const list = INTERFACES();
    if (vpn) list.VPN = [{ address: "93.184.216.77", family: "IPv4" }];
    return list;
  };
  restore = webMachines({ resolve, proxyFor: async () => null, connect, interfaces: counted, now: () => clock });
  const reachVpn = () => reachOf(new URL("http://93.184.216.77/"));
  assert.deepEqual([await reachOf(new URL(`http://[${OWN6}]/`)), await reachOf(new URL(`http://[${OWN6}]/`)), await reachVpn(), askedInterfaces], ["local", "local", "public", 1], "asked once for three starts within the moment");
  vpn = true;
  clock += INTERFACES_KEPT - 1;
  assert.deepEqual([await reachVpn(), askedInterfaces], ["public", 1], "a VPN turned on within the moment: the list kept (not asked again)");
  clock += 2;
  assert.deepEqual([await reachVpn(), askedInterfaces], ["local", 2], "past it: asked again, the VPN's address this computer's");
  clock -= 60_000;
  assert.deepEqual([await reachVpn(), askedInterfaces], ["local", 3], "the clock gone back: asked again");

  // ---------- through a proxy of this computer ----------
  restore();
  restore = webMachines({ resolve, proxyFor: async (address) => (/^https?:\/\/(?:127\.|localhost|\[)/.test(address) ? null : PROXY), connect, ca: cert });
  names = { "far.example": [PUBLIC], "api.example.com": [OTHER], "inside.example": ["10.0.0.5"], "two.example": ["2606:4700::6810:84e5", PUBLIC], "blocked.example.com": [] };
  // http (5a-Q2): a CONNECT to the checked address at its port, the request sent in the tunnel with the name its Host, so that a
  // site told by its name (a CDN's) is reached through a proxy that goes by the request line; its redirect to this computer refused.
  reset();
  const named = await fetchWeb("http://two.example/named");
  assert.deepEqual([named.status, (await named.text()).includes("名字对了")], [200, true], "an http site told by its name, through the proxy: its own page");
  assert.deepEqual(proxied, [{ kind: "connect", target: `${PUBLIC}:80` }], "an http address: a CONNECT to its IPv4 address checked, at its port");
  assert.deepEqual(seen, [{ path: "/named", host: "two.example" }], "the request in the tunnel: its path, the name its Host");
  reset();
  assert.equal((await fetchWeb("http://two.example/landing")).status, 200);
  assert.deepEqual(dialed, [], "nothing dialed direct");
  for (const [route, what] of [["/to-secret", "to this computer"], ["/to-inside", "to a name answered with a private network's address"], ["/to-mapped", "to an IPv4 one held in IPv6"]]) {
    reset();
    await fails(`http://far.example${route}`, `through the proxy, a redirect ${what}`);
    assert.deepEqual(secrets, [], `through the proxy, a redirect ${what}: nothing reached there`);
  }
  // A fake-ip answer (Clash's DNS) through it: a CONNECT to that address, which the proxy maps back to the name.
  names["tun.example"] = ["198.18.0.9"];
  reset();
  assert.equal((await fetchWeb("http://tun.example/named")).status, 200, "a fake-ip answer through the proxy: the site of that name");
  assert.deepEqual([proxied, seen], [[{ kind: "connect", target: "198.18.0.9:80" }], [{ path: "/named", host: "tun.example" }]], "a fake-ip answer through the proxy: a CONNECT to it, the name its Host");
  // https: by its name (a resolver here may answer a blocked site with another site's address), TLS the guard.
  reset();
  const secure = await fetchWeb("https://api.example.com/landing");
  assert.equal(secure.status, 200, "https through a proxy of this computer: reached");
  assert.deepEqual(proxied, [{ kind: "connect", target: "api.example.com:443" }], "by its name, whatever address this computer's resolver gave (93.184.216.35 here)");
  reset();
  names["api.example.com"] = [];
  assert.equal((await fetchWeb("https://api.example.com/landing")).status, 200, "a name this computer's resolver does not answer: by its name too");
  reset();
  names["intranet.example"] = ["10.0.0.7"];
  await fails("http://far.example/to-secure-inside", "a redirect to https whose answer here is a private network's");
  assert.deepEqual(proxied, [{ kind: "connect", target: `${PUBLIC}:80` }], "the first hop's tunnel alone: the https one never handed on by its name");
  // A name whose certificate is not the site's: not reached by its name either.
  reset();
  names["far.example"] = [PUBLIC];
  await fails("https://far.example/landing", "a site whose certificate is not its name's");

  // ---------- through a proxy that opens tunnels to 443 alone (Squid's default, Privoxy's): an http address direct (5a-Q2) ----------
  restore();
  restore = webMachines({ resolve, proxyFor: async (address) => (/^https?:\/\/(?:127\.|localhost|\[)/.test(address) ? null : STRICT), connect, ca: cert });
  names = { "far.example": [PUBLIC], "api.example.com": [OTHER], "tun.example": ["198.18.0.9"] };
  reset();
  const refusedTunnel = await fetchWeb("http://far.example/named");
  assert.deepEqual([refusedTunnel.status, (await refusedTunnel.text()).includes("名字对了")], [200, true], "an http site through a proxy that will not open a tunnel to 80: reached");
  assert.deepEqual([strictly, dialed, seen], [[{ kind: "connect", target: `${PUBLIC}:80` }], [`${PUBLIC}:80`], [{ path: "/named", host: "far.example" }]], "the CONNECT answered 403, then the same checked address dialed direct, the name its Host");
  reset();
  await fails("http://far.example/to-secret", "through that proxy, a redirect to this computer");
  assert.deepEqual(secrets, [], "the redirect not made, direct or through it");
  reset();
  await fails("http://tun.example/landing", "a fake-ip answer through a proxy that will not open the tunnel");
  assert.deepEqual([strictly, dialed], [[{ kind: "connect", target: "198.18.0.9:80" }], []], "never dialed direct (no proxy maps it then)");
  reset();
  assert.equal((await fetchWeb("https://api.example.com/landing")).status, 200, "https through it: a CONNECT to 443, as before");
  assert.deepEqual([strictly, dialed], [[{ kind: "connect", target: "api.example.com:443" }], []], "by its name, nothing direct");

  // ---------- through a proxy of another machine (a company's network: this computer resolves no name of the internet) ----------
  // The proxy's own name looked up by the test (as the company's resolver would answer it), the test's proxy there.
  const PROXY_AWAY = `http://proxy.corp.example:${proxyPort}`;
  const proxyLookup = (name, options, callback) => {
    if (name !== "proxy.corp.example") return callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: "ENOTFOUND" }));
    if (options?.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
    else callback(null, "127.0.0.1", 4);
  };
  const away = { resolve, proxyFor: async (address) => (/^https?:\/\/(?:127\.|localhost|\[)/.test(address) ? null : PROXY_AWAY), connect, proxyLookup };
  restore();
  restore = webMachines({ ...away, ca: cert });
  names = { "far.example": [PUBLIC] }; // api.example.com and gone.example: not answered here
  // https, its name not answered here: by its name to that proxy, which resolves it; TLS the guard.
  reset();
  const unanswered = await fetchWeb("https://api.example.com/landing");
  assert.equal(unanswered.status, 200, "https whose name this computer does not answer, through a proxy of another machine: reached");
  assert.deepEqual(proxied, [{ kind: "connect", target: "api.example.com:443" }], "handed to that proxy by its name");
  assert.deepEqual(seen, [{ path: "/landing", host: "api.example.com" }], "the site reached, by its name");
  // A name answered here: its address checked and handed on (as before), not its name.
  reset();
  names["api.example.com"] = [OTHER];
  assert.equal((await fetchWeb("https://api.example.com/landing")).status, 200, "https whose name is answered, through a proxy of another machine: reached");
  assert.deepEqual(proxied, [{ kind: "connect", target: `${OTHER}:443` }], "the checked address handed to that proxy, not the name");
  reset();
  names["api.example.com"] = ["10.0.0.9"];
  await fails("https://api.example.com/landing", "https whose name is answered with a private network's address, through a proxy of another machine");
  assert.deepEqual(proxied, [], "nothing handed to the proxy");
  // http: a name not answered here is not handed on (nothing proves the machine reached); one answered, its checked address.
  reset();
  await fails("http://gone.example/landing", "http whose name this computer does not answer");
  assert.deepEqual(proxied, [], "an http address's name never handed to the proxy");
  reset();
  assert.equal((await fetchWeb("http://far.example/landing")).status, 200);
  assert.deepEqual(proxied, [{ kind: "connect", target: `${PUBLIC}:80` }], "an http address through a proxy of another machine: a CONNECT to its checked address");
  // A proxy of another machine that opens tunnels to 443 alone (a company's Squid): its network's way out, what it refuses stays
  // refused, never asked direct around it (5a-Q2's review); its https sites by a CONNECT to 443 as ever.
  restore();
  restore = webMachines({ ...away, proxyFor: async (address) => ((await away.proxyFor(address)) ? `http://proxy.corp.example:${strictPort}` : null), ca: cert });
  names = { "far.example": [PUBLIC], "api.example.com": [OTHER] };
  reset();
  await fails("http://far.example/named", "an http site through a company's proxy that will not open a tunnel to 80");
  assert.deepEqual([strictly, dialed, seen], [[{ kind: "connect", target: `${PUBLIC}:80` }], [], []], "the CONNECT answered 403, nothing dialed direct, the site never asked");
  reset();
  assert.equal((await fetchWeb("https://api.example.com/landing")).status, 200, "https through it: a CONNECT to 443");
  assert.deepEqual([strictly, dialed], [[{ kind: "connect", target: `${OTHER}:443` }], []], "its checked address, nothing direct");
  // A certificate no public CA signed (the test's own, not trusted here): refused, whatever NODE_TLS_REJECT_UNAUTHORIZED says,
  // and nothing of the request sent.
  restore();
  restore = webMachines(away);
  names = {};
  reset();
  const lenient = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  try {
    await fails("https://api.example.com/landing", "by its name, a certificate no public CA signed");
  } finally {
    if (lenient === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = lenient;
  }
  assert.deepEqual(proxied, [{ kind: "connect", target: "api.example.com:443" }], "the tunnel asked for by its name");
  assert.deepEqual(seen, [], "no request sent over a certificate that failed");
  // The certificates NODE_EXTRA_CA_CERTS names (a company's own CA, the one its TLS-inspecting proxy signs with: a trust the user
  // or an administrator set, as Node and npm read it) are trusted besides the public CAs, on both paths by a name; the name still
  // held to the certificate. With none named, the same certificate refused again.
  const extraBefore = process.env.NODE_EXTRA_CA_CERTS;
  process.env.NODE_EXTRA_CA_CERTS = path.join(tlsDirectory, "cert.pem");
  try {
    reset();
    const trusted = await fetchWeb("https://api.example.com/landing");
    assert.equal(trusted.status, 200, "by its name through a proxy of another machine, a certificate of a CA NODE_EXTRA_CA_CERTS names: reached");
    assert.deepEqual([proxied, seen], [[{ kind: "connect", target: "api.example.com:443" }], [{ path: "/landing", host: "api.example.com" }]], "by its name, the request sent once TLS held");
    restore();
    restore = webMachines({ resolve, proxyFor: async (address) => (/^https?:\/\/(?:127\.|localhost|\[)/.test(address) ? null : PROXY), connect });
    names = { "api.example.com": [OTHER], "far.example": [PUBLIC] };
    reset();
    assert.equal((await fetchWeb("https://api.example.com/landing")).status, 200, "by its name through a proxy of this computer, a certificate of a CA NODE_EXTRA_CA_CERTS names: reached");
    assert.deepEqual(proxied, [{ kind: "connect", target: "api.example.com:443" }], "handed to it by its name");
    reset();
    await fails("https://far.example/landing", "by its name, NODE_EXTRA_CA_CERTS naming the CA of a certificate of another name");
  } finally {
    if (extraBefore === undefined) delete process.env.NODE_EXTRA_CA_CERTS;
    else process.env.NODE_EXTRA_CA_CERTS = extraBefore;
  }
  reset();
  await fails("https://api.example.com/landing", "by its name through a proxy of this computer, NODE_EXTRA_CA_CERTS naming none: that certificate refused");
  assert.deepEqual(seen, [], "no request sent");
  // NODE_TLS_REJECT_UNAUTHORIZED=0 (every check off, as a shell may be set for a company's TLS inspection) trusts nothing more.
  const lenientToo = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  try {
    reset();
    await fails("https://api.example.com/landing", "by its name through a proxy of this computer, NODE_TLS_REJECT_UNAUTHORIZED=0, NODE_EXTRA_CA_CERTS naming none");
    assert.deepEqual(seen, [], "no request sent");
  } finally {
    if (lenientToo === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = lenientToo;
  }

  // The dial of a direct hop to a name of several addresses (each checked): the first that answers, IPv6's and IPv4's.
  for (const addresses of [["::1", "127.0.0.1"], ["127.0.0.1"]]) {
    const answered = await new Promise((done) => {
      const socket = dialAny("two.example", addresses)(null, sitePort);
      socket.on("connect", () => {
        done(socket.remoteAddress);
        socket.destroy();
      });
      socket.on("error", (error) => done(error.code));
    });
    assert.equal(answered, "127.0.0.1", `${addresses.join(", ")}: the one that answers`);
  }
} finally {
  restore();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await Promise.all([secret, site, secureSite, proxy, strict].map(close));
}
console.log("Checked a web address the server fetches (fetchWeb): each hop by where it stands; a name with a public address among its answers a site of the internet (a private one beside it refused, never handed to the proxy); a hop of the reader's own network dialed direct at its checked addresses, no proxy, resolved once (a name only a local network answers, answered otherwise, not reached); a public start's every hop held to the public internet (a redirect to this computer, a private network, a link's address, IPv6's and an IPv4 one held in IPv6, a name only a local network answers, a file: address, a loop: none reached), and every hop after the first public one, the reach the last hop's; each name resolved once and its address dialed (a rebinding refused), a fake-ip answer with no proxy taken, an address of the fake-ip range written in it the reader's own and never a public start's redirect, IPv4 first; an address of this computer's own interfaces (a Wi-Fi's global IPv6 one, a TUN's 198.18.0.1, written or a name's answer) never a public page's redirect, a start at one the reader's own; a bookmark's and a site icon's pictures of this computer not fetched for a public page, fetched for the reader's own; through a proxy of this computer an http address by a CONNECT to its checked address (the name its Host in the tunnel: a site told by its name reached; a fake-ip answer so too), through one that opens tunnels to 443 alone the same address direct (a fake-ip one not), an https one by its name (TLS the guard), a private network's answer never handed on; through a proxy of another machine an https name this computer does not answer by its name, a certificate no public CA signed refused, an http one not handed on, one that opens tunnels to 443 alone refusing an http site (never asked direct around it); NODE_EXTRA_CA_CERTS's CA trusted by a name on both paths, NODE_TLS_REJECT_UNAUTHORIZED never; the reader's own start of this computer followed as before.");
