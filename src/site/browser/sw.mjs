// The site's service worker: it answers what Gallery's pages ask as the local server would. It holds nothing of a visitor's (a browser
// ends it whenever it likes): the package's own files are the site's (g/<id>/app/), kept in the browser under that build's name, where the
// page puts most of them itself (a pack of them unpacked: ./unpack.mjs), and everything else is asked of the server in the visitor's own
// tab (./server.mjs), by a port that tab gives (./gallery.mjs), asked for again when it is not here.
/* global BASE */
import { sitePath } from "./site-path.mjs";
const LIVE = `${BASE}live/`; // BASE + live/<sid>/ + the address Gallery knows
// g/<id>/ the window's files, p/<id>/ the page's: an id is their content's, so an address here never says two things. (A pack is not kept: what is in it is.)
const BUILT = new RegExp(`^${BASE}([gp])/([^/]+)/(?!.*\\.zst$)`);
const ports = new Map(); // sid -> { port, root, waiting: Map(id -> resolve) }
const wanted = new Map(); // sid -> [resolve]
const pages = new Map(); // client id -> sid
const coming = new Map(); // address of a file a page is unpacking -> { by (its client id), there (a promise), come() }
let serial = 0;

self.addEventListener("install", (event) => {
  // (No skipWaiting: a newer one than the site's pages have waits until none of them is open. Taking over at once it came in the middle of a window that was opening files, a second or so after
  // the page had come: the document on its way just then asked nobody but the network for itself or its scripts, and stood there without them.)
  // The site's own pages are the network's: asked for while this worker is started, not after it (Chrome 123).
  event.waitUntil(event.addRoutes?.([BASE, `${BASE}zh/`, `${BASE}manual/`].map((pathname) => ({ condition: { urlPattern: { pathname }, requestMode: "navigate" }, source: "race-network-and-fetch-handler" }))).catch(() => {}));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The cache the files of a build are in (./gallery.mjs STORE). */
const storeOf = (address) => { const [, kind, id] = BUILT.exec(address); return kind === "g" ? `gallery-${id}` : `gallery-page-${id}`; };
/** An answer without the address it was found at: a module's own address, and what it finds by it, is the one Gallery's page asked for, wherever the file lies on the site. */
const bare = ({ body, status, headers }) => new Response(body, { status, headers });
self.addEventListener("message", (event) => {
  const { data, ports: [port] } = event;
  if (data?.type === "gallery-visited") return event.waitUntil(keep(data)); // (an earlier worker of the site's, which may still be asked, had another word for it, and took away what other tabs need)
  if (data?.type === "gallery-coming") { for (const file of data.files) { let come; const there = new Promise((resolve) => { come = resolve; }); coming.set(file, { by: event.source.id, there, come }); } return; }
  if (data?.type === "gallery-come") { for (const file of data.files) { coming.get(file)?.come(); coming.delete(file); } return; }
  if (data?.type !== "gallery-port") return;
  const held = { port, root: data.root, waiting: new Map() };
  port.onmessage = ({ data: said }) => {
    held.waiting.get(said.id)?.(said);
    held.waiting.delete(said.id);
  };
  ports.set(data.sid, held);
  for (const sid of [data.sid, "any"]) { for (const resolve of wanted.get(sid) ?? []) resolve(held); wanted.delete(sid); }
});

const USED = `${BASE}used`; // in the cache of each build: when a page of it last came up
const LONG = 30 * 24 * 60 * 60 * 1000; // ms
/** A visit is up: what it fetched kept for the next one. What another build of the site left goes only when no page of it has come up for a month (some 14 MB each): one that was opened before the
 * site was published anew, in another tab or shown again by Back, asks for its files as its acts are shown, and nobody has them but this. */
async function keep({ files }) {
  const mine = new Set(files.map(storeOf));
  for (const name of await caches.keys()) {
    if (!name.startsWith("gallery-")) continue;
    const cache = await caches.open(name);
    const used = mine.has(name) ? null : await cache.match(USED);
    if (!used) await cache.put(USED, new Response(String(Date.now()))).catch(() => {}); // (of a build from before this was noted: seen today)
    else if (Date.now() - Number(await used.text()) > LONG) await caches.delete(name);
  }
  for (const file of files) await (await built(file).catch(() => null))?.body?.cancel();
}
/** A file of a build: as it was kept (one that a page is unpacking just now is waited for), else as the site gives it (kept then). */
async function built(address) {
  for (let each; (each = coming.get(address)); ) if ((await Promise.race([each.there, wait(3000)]), coming.get(address) === each) && !(await self.clients.get(each.by))) coming.delete(address); // (that page is gone)
  const cache = await caches.open(storeOf(address)).catch(() => null);
  const kept = await cache?.match(address);
  if (kept) return kept;
  const answer = bare(await fetch(address));
  if (answer.ok) cache?.put(address, answer.clone()).catch(() => {});
  return answer;
}

async function portOf(sid) {
  if (ports.has(sid)) return ports.get(sid);
  const coming = new Promise((resolve, reject) => {
    wanted.set(sid, [...(wanted.get(sid) ?? []), resolve]);
    setTimeout(() => reject(new Error("the page of this Gallery is gone")), 20000);
  });
  for (const client of await self.clients.matchAll({ includeUncontrolled: true, type: "window" })) client.postMessage({ type: "gallery-port-please", sid });
  return coming;
}

async function asked(request, sid, url) {
  const { port, waiting } = await portOf(sid);
  const headers = Object.fromEntries(request.headers);
  headers["sec-fetch-site"] = "same-origin";
  if (request.destination) headers["sec-fetch-dest"] = request.destination;
  headers["sec-fetch-mode"] = request.mode;
  const body = request.method === "GET" || request.method === "HEAD" ? null : new Uint8Array(await request.arrayBuffer());
  const id = `sw${++serial}`;
  const said = await new Promise((resolve) => {
    waiting.set(id, resolve);
    port.postMessage({ id, method: request.method, url, headers, body });
  });
  if (said.failed) return new Response(said.failed, { status: 502 });
  const { status, headers: list } = said.head;
  return new Response([204, 205, 304].includes(status) ? null : said.body, { status, headers: list });
}

// The addresses of the package's own files, and where the build has them.
const STATIC = [
  [/^\/assets\/(.+)$/, "web/assets/"],
  [/^\/(kit\/.+)$/, ""],
  [/^\/(vendor\/.+)$/, ""],
  [/^\/__gallery\/edit\/(?:v\/[a-f0-9]{16}\/)?src\/(editor\/page\/editor\.mjs)$/, "browser-pages/"],
  [/^\/__gallery\/edit\/(?:v\/[a-f0-9]{16}\/)?src\/(.+)$/, "browser/"],
];
async function fileOf(pathname, sid) {
  for (const [route, folder] of STATIC) {
    const found = route.exec(pathname);
    if (!found) continue;
    const answer = await built(`${(await portOf(sid)).root}app/${folder}${found[1]}`);
    return answer.ok ? answer : null;
  }
  return null;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  let sid = null;
  let address = null;
  if (url.pathname.startsWith(LIVE)) {
    [, sid, address] = /^([^/]+)(\/.*)?$/.exec(url.pathname.slice(LIVE.length)) ?? [];
    address ??= "/";
    if (request.mode === "navigate" && event.resultingClientId) pages.set(event.resultingClientId, sid);
  } else if (BUILT.test(url.pathname) && request.method === "GET") return event.respondWith(built(url.pathname)); // (what stands behind a "?" is for the file's own script)
  else if (sitePath(url.pathname, BASE) || request.destination === "document") return; // the site's own
  event.respondWith((async () => {
    if (!sid) {
      sid = pages.get(event.clientId) ?? null;
      if (!sid) {
        const client = event.clientId ? await self.clients.get(event.clientId) : null;
        sid = client ? /\/live\/([^/]+)/.exec(new URL(client.url).pathname)?.[1] ?? null : null;
        // A page whose address was made Gallery's own before this worker was started again: the one Gallery open here.
        if (!sid && client && client.frameType === "nested") sid = ports.size === 1 ? [...ports.keys()][0] : "any";
      }
      address = url.pathname;
    }
    if (!sid) return fetch(request);
    return (request.method === "GET" ? await fileOf(address, sid) : null) ?? asked(request, sid, address + url.search);
  })().catch((error) => new Response(String(error?.message ?? error), { status: 502 })));
});
