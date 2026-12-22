import { TOKEN, galleryText, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// 0.5.2 双链's seam (docs/folders.md "Links, peeks and backlinks"): a local folder's runtime routes GET link-files, link-for,
// link-headings, link-place and peek (a page's: `from` a document of this folder, else 404 `missing`; they wait for the first full
// read) and backlinks (the workbench's and a page's: `doc` or `path`, one of them, else 400 `query`; answered before the first full
// read) to its three modules (src/server/folder-link-menu.mjs, folder-peek.mjs, folder-backlinks.mjs), each a stub until its lane
// fills it (404 `route`; the access rule asks each page route with a mark in its module's place, the menu's filled): another
// site's or another port's request (Sec-Fetch-Site, an Origin not this server's) 403 `origin`, any method but GET 405, a value
// past 4000 characters 400. A route of a module is asked with the query's first values (frozen), all its values and a signal; one
// that throws is 500 `read`. What the modules are made with (`deps`, frozen; `store` and `docNames` as they are now; the vault's app.json read again once it changed; `running()` the folders whose runtimes are open, by the library's
// `openOf`, none opened for it); a document changed and all of them told the search index and the backlinks alike (docChanged,
// docsChanged); the modules closed with the runtime; the backlinks' index a cache of its own (CACHE_NAMES `links`).

const quiet = { warn() {}, info() {}, error() {} };
const { newNativeId } = await import("../../src/core/ids.mjs");
const { createDocumentLibrary } = await import("../../src/server/document-library.mjs");
const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const { CACHE_NAMES } = await import("../../src/core/documents/state.mjs");

// A GET (or `method`) of `route` with `headers` as a browser would send them (Node's fetch sets no Sec-Fetch-*): { status, body }.
const ask = (origin, route, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const { port } = new URL(origin);
  const request = http.request({ host: "127.0.0.1", port, path: route, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (response) => {
    let text = "";
    response.setEncoding("utf8");
    response.on("data", (chunk) => { text += chunk; });
    response.on("end", () => {
      let body = null;
      try { body = JSON.parse(text); } catch {}
      resolve({ status: response.status ?? response.statusCode, body });
    });
  });
  request.on("error", reject);
  request.end();
});
const PAGE = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty" };
const PAGE_ROUTES = ["link-files", "link-for", "link-headings", "link-place", "peek"];

assert.ok(CACHE_NAMES.includes("links"), "the backlinks' index a cache of its own");

const PLAN = newNativeId();
const at = await openFolder({
  files: {
    "a.md": "# A\n\n## 小节\n\n[b](b.md)\n",
    "b.md": "# B\n",
    "p.html": await galleryText("计划", { nativeId: PLAN }),
    "assets/附件.md": "# 附件\n",
  },
});
const other = await openFolder({ files: { "c.md": "# C\n" } });
const vault = await openFolder({ files: { ".obsidian/app.json": '{"useMarkdownLinks":true}', "n.md": "# N\n" } });
try {
  const aId = at.idOf("a.md");
  const bId = at.idOf("b.md");
  const pId = at.idOf("p.html");
  const cId = other.idOf("c.md");
  assert.ok(aId && bId && pId && cId, "the documents listed");

  // ---------- the access rule ----------
  // Each page route's module answers with a mark while the rule is asked (052-link-menu-server: the menu's routes are filled, and
  // what they answer is folder-link-menu.mjs's; here only whether an ask reaches its module).
  const marked = at.runtime.linkModules();
  const ownerOf = (name) => (name === "peek" ? marked.peek : marked.menu);
  const filled = new Map(PAGE_ROUTES.map((name) => [name, ownerOf(name).routes[name]]));
  for (const name of PAGE_ROUTES) ownerOf(name).routes[name] = async () => [200, { ok: true, through: name }];
  for (const name of PAGE_ROUTES) {
    const route = `/__gallery/folder/${name}?from=${aId}`;
    // A page's ask (same-origin, with or without its Origin), the workbench's, a command's (no Sec-Fetch-*): through to its module.
    for (const headers of [PAGE, { ...PAGE, Origin: at.origin }, { "Sec-Fetch-Site": "none" }, {}]) {
      const answered = await ask(at.origin, route, { headers });
      assert.deepEqual([answered.status, answered.body?.through], [200, name], `${name} ${JSON.stringify(headers)}: its module's ${JSON.stringify(answered)}`);
    }
    // Another site's, another port's (same-site), an Origin not this server's: refused before anything.
    for (const headers of [{ ...PAGE, "Sec-Fetch-Site": "cross-site" }, { ...PAGE, "Sec-Fetch-Site": "same-site" }, { Origin: "http://127.0.0.1:1" }, { Origin: "null" }]) {
      const refused = await ask(at.origin, route, { headers });
      assert.equal(refused.status, 403, `${name} ${JSON.stringify(headers)}: ${JSON.stringify(refused)}`);
    }
    // No document of this folder: none, another folder's, nothing.
    for (const from of ["", "nothing", cId]) {
      const missing = await ask(at.origin, `/__gallery/folder/${name}${from ? `?from=${from}` : ""}`, { headers: PAGE });
      assert.deepEqual([missing.status, missing.body?.reason], [404, "missing"], `${name} from ${from || "none"}`);
    }
    assert.equal((await ask(at.origin, route, { method: "POST", headers: { ...PAGE, Origin: at.origin, "X-Gallery-Token": TOKEN } })).status, 405, `${name}: a GET alone`);
    assert.equal((await ask(at.origin, route, { method: "HEAD", headers: PAGE })).status, 405, `${name}: no HEAD`);
    assert.equal((await ask(at.origin, `${route}&q=${"x".repeat(4001)}`, { headers: PAGE })).status, 400, `${name}: a value past 4000 characters`);
  }
  for (const [name, route] of filled) {
    if (route === undefined) delete ownerOf(name).routes[name];
    else ownerOf(name).routes[name] = route;
  }
  // The backlinks: a document by its id, or a file of no record by its path; one of them, of their shape. (Through to the module:
  // 052-backlinks-index filled it, tests/unit/folder-backlinks.mjs; one of this folder answered, another folder's or none there 404.)
  for (const [query, through] of [[`doc=${aId}`, [200, undefined]], [`doc=${cId}`, [404, "missing"]], ["path=pic.png", [404, "missing"]], ["path=sub/a%20b.pdf", [404, "missing"]]]) {
    const answered = await ask(at.origin, `/__gallery/folder/backlinks?${query}`, { headers: PAGE });
    assert.deepEqual([answered.status, answered.body?.reason], through, `backlinks ${query}: the module's`);
  }
  // On Windows a path with a ":" is none from the root (the review of 2026-12-21: goodDir let a drive's C:/… through; a.md:x a stream).
  const drives = process.platform === "win32" ? ["path=C%3A%2FWindows%2Fwin.ini", "path=C%3Ax.md", "path=a.md%3Ax"] : [];
  for (const query of ["", `doc=${aId}&path=a.md`, "doc=nothing", "path=", "path=../x.md", "path=/a.md", "path=a/../b.md", "path=a%5Cb.md", "path=a//b.md", "path=a%00.md", ...drives]) {
    const refused = await ask(at.origin, `/__gallery/folder/backlinks?${query}`, { headers: PAGE });
    assert.deepEqual([refused.status, refused.body?.reason], [400, "query"], `backlinks ${query || "(nothing)"}: ${JSON.stringify(refused)}`);
  }
  assert.equal((await ask(at.origin, `/__gallery/folder/backlinks?doc=${aId}`, { headers: { ...PAGE, "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await ask(at.origin, `/__gallery/folder/backlinks?doc=${aId}`, { headers: { Origin: "http://127.0.0.1:1" } })).status, 403);

  // ---------- each route handed to its module ----------
  const modules = at.runtime.linkModules();
  assert.deepEqual(Object.keys(modules).sort(), ["backlinks", "deps", "menu", "peek"]);
  for (const part of [modules.menu, modules.peek, modules.backlinks]) assert.equal(typeof part.close, "function");
  for (const key of ["touch", "touchAll", "linksTo"]) assert.equal(typeof modules.backlinks[key], "function", `backlinks.${key}`);
  const owners = { "link-files": modules.menu, "link-for": modules.menu, "link-headings": modules.menu, "link-place": modules.menu, peek: modules.peek, backlinks: modules.backlinks };
  for (const [name, owner] of Object.entries(owners)) {
    const kept = owner.routes[name];
    owner.routes[name] = async (query, { params, signal }) => [200, { ok: true, name, query, frozen: Object.isFrozen(query), all: params.getAll("q"), signal: signal instanceof AbortSignal && !signal.aborted }];
    try {
      const asked = name === "backlinks" ? `doc=${aId}&q=x&q=y` : `from=${aId}&q=x&q=y`;
      const answered = await ask(at.origin, `/__gallery/folder/${name}?${asked}`, { headers: PAGE });
      assert.equal(answered.status, 200, `${name}: ${JSON.stringify(answered)}`);
      assert.deepEqual(answered.body, { ok: true, name, query: name === "backlinks" ? { doc: aId, q: "x" } : { from: aId, q: "x" }, frozen: true, all: ["x", "y"], signal: true });
      owner.routes[name] = () => { throw new Error("its own"); };
      const thrown = await ask(at.origin, `/__gallery/folder/${name}?${asked}`, { headers: PAGE });
      assert.deepEqual([thrown.status, thrown.body?.reason], [500, "read"], `${name}: one that throws`);
    } finally {
      if (kept) owner.routes[name] = kept;
      else delete owner.routes[name];
    }
  }

  // ---------- what the modules are made with ----------
  const deps = modules.deps;
  assert.ok(Object.isFrozen(deps), "deps frozen");
  assert.equal(deps.id, at.id);
  assert.equal(deps.root, at.root);
  assert.equal(deps.single, null);
  assert.equal(deps.loose, false);
  assert.equal(deps.closed(), false);
  assert.equal(deps.scanned(), true);
  assert.equal(deps.store, at.runtime.store(), "the store as it is now");
  assert.equal(deps.docNames.get(aId)?.path, "a.md", "the names table kept up as asked");
  assert.deepEqual(deps.docNames.named("b.md").map((row) => row.key), [bId]);
  assert.equal(deps.docNames.get(at.idOf("assets/附件.md")), undefined, "an assets/ folder's document none of it");
  assert.equal(typeof deps.dialect(), "object");
  assert.equal(deps.inner(), "");
  assert.equal(await deps.obsidianApp(), null, "no vault: no app.json");
  assert.ok(deps.known(aId) && !deps.known(cId), "this folder's documents alone");
  assert.equal(deps.factsOf(aId)?.path, "a.md");
  assert.equal(typeof (await deps.metaOf([aId])), "object");
  assert.equal((await deps.describe(aId))?.title, "a", "a Markdown document by its file's name");
  await at.page(pId); // an .html opened: a Gallery document for sure
  assert.equal(deps.isGallery(pId), true);
  assert.equal((await deps.headerOf(pId))?.title, "计划");
  assert.equal(deps.referableFormat(aId, "markdown"), "markdown");
  assert.equal(deps.shows(aId), true);
  assert.equal(deps.attachmentsOf("assets/附件.md"), true);
  assert.equal(deps.attachmentsOf("a.md"), false);
  assert.equal(deps.listedPath("a.md", "markdown"), "a.md");
  assert.match((await deps.textOf(aId))?.text ?? "", /^# A/);
  assert.ok(Array.isArray((await deps.viewOf(aId))?.headings), "its view's headings");
  assert.equal((await deps.nativeOfDoc(pId, path.join(at.root, "p.html")))?.toLowerCase(), PLAN.toLowerCase());
  const [status, led] = await deps.resolve(aId, { href: "b.md" });
  assert.deepEqual([status, led.kind, led.doc?.id], [200, "doc", bId], "a link's target, as GET folder/resolve answers it");
  const place = deps.resourcePlace(aId, path.join(at.root, "a.md"));
  assert.equal(deps.hrefFor(place, { file: path.join(at.root, "sub", "b#c.md") }), "sub/b%23c.md", "the reference a page block writes (referenceHref)");
  let named = null;
  for (let tries = 0; tries < 50; tries++) {
    named = await deps.names("b.md", {});
    if (!named.pending) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(named.results.some((result) => result.path === "b.md"), `quick open's names: ${JSON.stringify(named)}`);
  assert.equal(typeof deps.embeds.answer, "function");
  assert.deepEqual(await deps.missingOf(aId, { wiki: [], href: [] }), { wiki: [], href: [] });
  assert.equal(typeof deps.library().session, "function");
  assert.deepEqual(deps.running().map((each) => [each.project, each.runtime === at.runtime]), [[at.id, true]], "a runtime of its own library: itself, open");
  assert.equal(deps.cache("links"), path.join(process.env.GALLERY_DATA_DIR, "cache", "links"));
  assert.equal(typeof deps.logger.warn, "function");

  // The vault's app.json, read again once it changed.
  const vaultDeps = vault.runtime.linkModules().deps;
  assert.deepEqual(await vaultDeps.obsidianApp(), { useMarkdownLinks: true });
  await fs.writeFile(path.join(vault.root, ".obsidian", "app.json"), '{"useMarkdownLinks":false,"newLinkFormat":"relative"}');
  assert.deepEqual(await vaultDeps.obsidianApp(), { useMarkdownLinks: false, newLinkFormat: "relative" });

  // ---------- docChanged, docsChanged: the search index and the backlinks told alike ----------
  const index = at.runtime.index();
  const told = { index: [], backlinks: [], indexAll: 0, backlinksAll: 0 };
  const [indexTouch, indexAll] = [index.touch, index.touchAll];
  index.touch = (docId) => { told.index.push(docId); return indexTouch.call(index, docId); };
  index.touchAll = () => { told.indexAll++; return indexAll.call(index); };
  modules.backlinks.touch = (docId) => { told.backlinks.push(docId); };
  modules.backlinks.touchAll = () => { told.backlinksAll++; };
  await at.write("a.md", "# A\n\n## 小节\n\n[b](b.md) 和更多的字\n");
  assert.ok(told.index.includes(aId) && told.backlinks.includes(aId), `a document written told both: ${JSON.stringify(told)}`);
  assert.deepEqual(told.backlinks, told.index, "the same documents, in the same order");
  await at.runtime.refresh();
  assert.ok(told.indexAll >= 1 && told.backlinksAll === told.indexAll, `the folder read again whole told both: ${JSON.stringify(told)}`);
  // The backlinks' failure stops nothing (the review of 2026-12-21: a throw in its touch left the rest of a batch untold, the search
  // index among them): each document of a batch told the search index all the same, a promise of theirs that fails said and let go.
  told.index.length = 0;
  told.indexAll = 0;
  modules.backlinks.touch = (docId) => { throw new Error(`its own bug: ${docId}`); };
  modules.backlinks.touchAll = async () => { throw new Error("its own bug: all"); };
  await fs.writeFile(path.join(at.root, "a.md"), "# A\n\n又改过\n");
  await fs.writeFile(path.join(at.root, "b.md"), "# B\n\n改过\n");
  await at.runtime.noticed(["a.md", "b.md"]);
  assert.ok(told.index.includes(aId) && told.index.includes(bId), `a backlinks' throw: the batch's documents told the search index all the same: ${JSON.stringify(told)}`);
  await at.runtime.refresh();
  assert.ok(told.indexAll >= 1, "a backlinks' failed promise: the folder read again whole all the same");
  modules.backlinks.touch = () => {};
  modules.backlinks.touchAll = () => {};
  index.touch = indexTouch;
  index.touchAll = indexAll;
} finally {
  // The modules closed with the runtime.
  const closedParts = [];
  for (const [name, part] of Object.entries(at.runtime.linkModules())) {
    if (name === "deps") continue;
    const close = part.close;
    part.close = () => { closedParts.push(name); return close.call(part); };
  }
  const deps = at.runtime.linkModules().deps;
  await at.close();
  assert.deepEqual(closedParts.sort(), ["backlinks", "menu", "peek"], "each module closed");
  assert.equal(deps.closed(), true);
  await other.close();
  await vault.close();
}

// ---------- the library's running(): the folders open, none opened for it ----------
{
  let made = 0;
  const open = { root: path.join("D:", "x", "甲") };
  const library = createDocumentLibrary({ folderIds: () => ["fp-a", "fp-b"], runtimeOf: async () => { made++; return null; }, openOf: (project) => (project === "fp-a" ? open : null), rootOf: () => null, logger: quiet });
  assert.deepEqual(library.running(), [{ project: "fp-a", name: "甲", runtime: open }]);
  assert.equal(made, 0, "no runtime made for it");
  assert.deepEqual(createDocumentLibrary({ folderIds: () => ["fp-a"], runtimeOf: async () => open, rootOf: () => null, logger: quiet }).running(), [], "none said open: none");
}

// ---------- before the first full read: the backlinks answered at once, a page's asks wait ----------
{
  let release = null;
  const held = new Promise((resolve) => { release = resolve; });
  const root = path.join(process.env.GALLERY_DATA_DIR, "folders-of-tests", "held");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "a.md"), "# A\n");
  const { newFolderId } = await import("../../src/core/ids.mjs");
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(process.env.GALLERY_DATA_DIR, "folders", id.slice(3)), watch: false, token: TOKEN, logger: quiet, read: async (...args) => { await held; return readLevel(...args); } });
  const server = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 404; response.end(); }));
  try {
    await runtime.opened;
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    assert.equal(runtime.scanned, false, "its first read held");
    const docId = "a".repeat(26);
    runtime.linkModules().backlinks.routes.backlinks = () => [200, { ok: true, pending: true }];
    runtime.linkModules().menu.routes["link-files"] = () => [200, { ok: true }];
    const early = await Promise.race([ask(origin, `/__gallery/folder/backlinks?doc=${docId}`, { headers: PAGE }), new Promise((resolve) => setTimeout(() => resolve("no answer"), 3000))]);
    assert.deepEqual(early.body, { ok: true, pending: true }, "the backlinks answered before the first read");
    const waiting = ask(origin, `/__gallery/folder/link-files?from=${docId}`, { headers: PAGE });
    const before = await Promise.race([waiting, new Promise((resolve) => setTimeout(() => resolve("no answer"), 400))]);
    assert.equal(before, "no answer", "a page's ask waits for the first read");
    release();
    await runtime.ready;
    assert.equal((await waiting).status, 404, "answered once read (no document of that id: missing)");
  } finally {
    release();
    server.close();
    await runtime.close();
  }
}

console.log("folder-link-seam: the six routes' access rule and their modules, deps, docChanged and docsChanged, running(), the links cache: ok");
