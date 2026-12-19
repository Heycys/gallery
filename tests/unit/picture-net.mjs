import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// 5a-M (docs/render.md "Elsewhere", docs/editor.md "A block's picture", docs/folders.md "The runtime"):
//   1. 下载为图片's page from the server (src/server/picture-pages.mjs): a key opens the page it was issued for once, by a GET of a
//      navigation at the top, at that Host and port and path, in its time, with the policy, no-store and nosniff; anything else
//      403 (a method but GET 405), the key spent all the same;
//   2. the server's browser (src/transfer/browser.mjs blockPicture, where there is a Chrome or Edge) asks the server for the
//      page with the key on its one navigation (never answering it by its request interception), so that the page is this
//      computer's and its frame of 127.0.0.1 at another port loads (Chrome's Local Network Access checks refused it from a page
//      the interception answered: the chart sandbox's frames, blockImageChart);
//   3. the server (a folder registered): a request with a picture's key answered by the store before any route
//      (src/server/projects.mjs), the folder's 下载为图片 taking a block's picture by it; a custom block's context.fetch on a
//      folder's page (/~fp-<id>/__gallery/net) answered by the server's net route, its checks as at the root (a 405 before:
//      netExport); a folder's page that does not edit (one not UTF-8: its live script) answers doc-net-fetch too.

const { PICTURE_HEADER, pictureKeys, picturePages } = await import("../../src/server/picture-pages.mjs");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-picture-net-"));
const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve(server));
});
const closeServer = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
// A request with its headers as given (fetch cannot set Host or the Sec-Fetch-* ones).
const ask = (port, pathname, { method = "GET", headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: "127.0.0.1", port, path: pathname, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (response) => {
    let text = "";
    response.setEncoding("utf8");
    response.on("data", (chunk) => { text += chunk; });
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text }));
  });
  request.on("error", reject);
  request.end(body ?? undefined);
});
const NAVIGATION = { "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none" };
const POLICY = "default-src 'none'; style-src 'unsafe-inline'";

// ---------- 1. the store ----------
{
  let clock = 1000;
  const store = pictureKeys({ now: () => clock, ms: 5000, held: 3 });
  const server = await listen((request, response) => store.answer(request, response));
  const port = server.address().port;
  const host = `127.0.0.1:${port}`;
  const page = "/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/bbbbbbbbbbbbbbbbbbbbbbbbbb.html";
  const issue = (more = {}) => store.issue({ host, path: page, body: "<p>图</p>", policy: POLICY, ...more });
  try {
    assert.throws(() => store.issue({ host, path: page, body: "<p>图</p>" }), /policy/, "no policy: none issued");
    assert.throws(() => store.issue({ host: "attacker.example:80", path: page, body: "", policy: POLICY }), /host/, "another host: none issued");
    // The page, once.
    const key = issue();
    const opened = await ask(port, page, { headers: { ...NAVIGATION, [PICTURE_HEADER]: key } });
    assert.equal(opened.status, 200, opened.text);
    assert.equal(opened.text, "<p>图</p>");
    assert.equal(opened.headers["content-security-policy"], POLICY, "the trusted page's policy in its header");
    assert.equal(opened.headers["cache-control"], "no-store");
    assert.equal(opened.headers["x-content-type-options"], "nosniff");
    assert.match(opened.headers["content-type"], /^text\/html/);
    assert.equal((await ask(port, page, { headers: { ...NAVIGATION, [PICTURE_HEADER]: key } })).status, 403, "the same key again: spent");
    assert.equal(store.size, 0, "nothing held after");
    // A browser that says nothing of the request (no Sec-Fetch-*): the key alone.
    assert.equal((await ask(port, page, { headers: { [PICTURE_HEADER]: issue() } })).status, 200);
    // Each refusal of a request that carried the key spends it; one that did not (none, another) spends none.
    const refusals = [
      ["no key", {}, 403],
      ["another key", { headers: { [PICTURE_HEADER]: "x".repeat(32) } }, 403],
      ["a POST", { method: "POST" }, 405],
      ["a frame of a page", { headers: { "Sec-Fetch-Dest": "iframe" } }, 403],
      ["a fetch of a page", { headers: { "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin" } }, 403],
      ["a page that sends it there", { headers: { "Sec-Fetch-Site": "same-origin" } }, 403],
      ["another site's page", { headers: { "Sec-Fetch-Site": "cross-site" } }, 403],
      ["another path", { path: page.replace("bbbb", "cccc") }, 403],
      ["a query", { path: `${page}?present` }, 403],
      ["another Host", { headers: { Host: `localhost:${port}` } }, 403],
      ["another port's Host", { headers: { Host: `127.0.0.1:${port + 1}` } }, 403],
    ];
    for (const [what, { method = "GET", headers = {}, path: at = page }, status] of refusals) {
      const given = issue();
      const carried = what !== "no key" && what !== "another key";
      const answer = await ask(port, at, { method, headers: { ...NAVIGATION, ...(carried ? { [PICTURE_HEADER]: given } : {}), ...headers } });
      assert.equal(answer.status, status, `${what}: ${answer.status} ${answer.text}`);
      assert.ok(!answer.text.includes("图"), `${what}: nothing of the page`);
      const again = await ask(port, page, { headers: { ...NAVIGATION, [PICTURE_HEADER]: given } });
      assert.equal(again.status, carried ? 403 : 200, carried ? `${what}: the key spent` : `${what}: the key it did not carry still opens the page`);
    }
    // Issued for localhost: that Host alone.
    const local = store.issue({ host: `localhost:${port}`, path: page, body: "<p>本机</p>", policy: POLICY });
    assert.equal((await ask(port, page, { headers: { ...NAVIGATION, Host: `localhost:${port}`, [PICTURE_HEADER]: local } })).status, 200);
    // Its time: KEY_MS (here 5 s) from its issue.
    const late = issue();
    clock += 5001;
    assert.equal((await ask(port, page, { headers: { ...NAVIGATION, [PICTURE_HEADER]: late } })).status, 403, "past its time");
    // At most `held` at once: the oldest go first; the expired ones as one is issued.
    const [first, second, third, fourth] = [issue(), issue(), issue(), issue()];
    assert.equal(store.size, 3);
    assert.equal((await ask(port, page, { headers: { ...NAVIGATION, [PICTURE_HEADER]: first } })).status, 403, "the oldest let go");
    for (const key of [second, third, fourth]) assert.equal((await ask(port, page, { headers: { ...NAVIGATION, [PICTURE_HEADER]: key } })).status, 200);
    issue();
    clock += 5001;
    issue();
    assert.equal(store.size, 1, "the expired one dropped as another is issued");
  } finally {
    await closeServer(server);
  }
}

// ---------- 2. the server's browser goes to the page with the key, from 127.0.0.1 ----------
const { blockPicture, closeSharedBrowser, findBrowser } = await import("../../src/transfer/browser.mjs");
if (findBrowser()) {
  const store = pictureKeys();
  const seen = [];
  const framed = [];
  const frame = await listen((request, response) => {
    framed.push(request.url);
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end("<!doctype html><p>框</p>");
  });
  const framePort = frame.address().port;
  const server = await listen((request, response) => {
    seen.push({ url: request.url, key: request.headers[PICTURE_HEADER] !== undefined, dest: request.headers["sec-fetch-dest"], site: request.headers["sec-fetch-site"], mode: request.headers["sec-fetch-mode"] });
    if (request.headers[PICTURE_HEADER] !== undefined) return store.answer(request, response);
    response.writeHead(404).end();
  });
  const port = server.address().port;
  const pathname = "/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/bbbbbbbbbbbbbbbbbbbbbbbbbb.html";
  const page = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">
<div id="block" style="width:240px;height:120px;background:#2f6fe4"></div>
<iframe src="http://127.0.0.1:${framePort}/frame.html" width="200" height="80"></iframe>
</body></html>`;
  let issued = 0;
  try {
    const picture = await blockPicture({
      address: `http://127.0.0.1:${port}${pathname}`,
      pageKey: () => {
        issued += 1;
        return store.issue({ host: `127.0.0.1:${port}`, path: pathname, body: page, policy: `${POLICY}; frame-src http://127.0.0.1:${framePort}` });
      },
      selector: "#block", width: 800, height: 600, density: 1,
    });
    assert.equal(picture.subarray(1, 4).toString("latin1"), "PNG", "a PNG");
    assert.equal(issued, 1, "one key, as it went there");
    const asked = seen.filter((entry) => entry.url === pathname);
    assert.equal(asked.length, 1, `the page asked of the server once: ${JSON.stringify(seen)}`);
    assert.equal(asked[0].key, true, "with the key");
    assert.ok([undefined, "document"].includes(asked[0].dest) && [undefined, "none"].includes(asked[0].site), `a navigation at the top: ${JSON.stringify(asked[0])}`);
    assert.ok(seen.every((entry) => entry.url === pathname), `nothing else of it sent the key, nor asked this server: ${JSON.stringify(seen)}`);
    assert.deepEqual(framed, ["/frame.html"], "its frame of 127.0.0.1 at another port loaded (no Local Network Access refusal)");
    assert.equal(store.size, 0, "the key spent");
    // A key that is not given (the server has none for it): no picture, and nothing else of the page asked.
    seen.length = 0;
    await assert.rejects(blockPicture({ address: `http://127.0.0.1:${port}${pathname}`, pageKey: () => { throw new Error("none"); }, selector: "#block" }));
    assert.deepEqual(seen, [], "no key: the browser asks nothing");
  } finally {
    await closeSharedBrowser();
    await closeServer(server);
    await closeServer(frame);
  }
} else console.log("picture-net: no Chrome or Edge here, the browser's part not run");

// ---------- 3. the server: a picture's key before any route, a folder's 下载为图片, a folder's page's net ----------
{
  const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
  process.env.GALLERY_DATA_DIR = path.join(temporary, "data");
  process.env.GALLERY_ASSETS_DIR = path.join(temporary, "assets");
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "我的文档");
  process.env.GALLERY_SYSTEM_TRASH = path.join(temporary, "trash");
  const { addFolder } = await import("../../src/shared/folders.mjs");
  const { projectBase } = await import("../../src/shared/workspace-address.mjs");
  const folder = path.join(temporary, "文件夹");
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(process.env.GALLERY_DEFAULT_WORKSPACE, { recursive: true });
  const NATIVE = "5a5a5a5a-0000-4000-8000-00000000000d";
  await fs.writeFile(path.join(folder, "图.html"), `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${NATIVE}">
<title>图</title>
</head>
<body>
<main class="doc-page" data-doc-id="${NATIVE}">
  <header class="doc-header"><h1 class="doc-title">图</h1></header>
  <p>一段</p>
  <figure class="doc-figure"><h3>方块</h3><svg viewBox="0 0 120 40" width="120" height="40"><rect width="120" height="40" fill="#2f6fe4"/></svg></figure>
</main>
</body>
</html>
`);
  // A Markdown file not UTF-8: its raw text (A6), no page of blocks.
  await fs.writeFile(path.join(folder, "坏.md"), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));
  const added = await addFolder(folder);
  assert.ok(added.added, JSON.stringify(added));
  const base = projectBase(added.id);
  const { startProductionServer } = await import("../../src/server/production.mjs");
  const service = await startProductionServer({ port: 0, web: null, signals: false, log: { log() {}, warn() {}, info() {}, error: console.error } });
  try {
    const port = service.port;
    const origin = `http://127.0.0.1:${port}`;
    const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const post = (route, body, headers = {}) => ask(port, `${base}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token, ...headers }, body: JSON.stringify(body) });
    const locate = async (name) => JSON.parse((await post("/__gallery/folder/locate", { path: name })).text).doc?.id;
    const docId = await locate("图.html");
    const badId = await locate("坏.md");
    assert.ok(/^[a-z2-7]{26}$/.test(docId ?? "") && /^[a-z2-7]{26}$/.test(badId ?? ""), `its file ids: ${docId} ${badId}`);
    const pagePath = `${base}/generated/${docId}.html`;

    // A request with a picture's key: the store's, whatever route its path names; with none, the page as ever.
    const key = picturePages.issue({ host: `127.0.0.1:${port}`, path: pagePath, body: "<p>拍图的页面</p>", policy: POLICY });
    const pictured = await ask(port, pagePath, { headers: { ...NAVIGATION, [PICTURE_HEADER]: key } });
    assert.deepEqual([pictured.status, pictured.text, pictured.headers["content-security-policy"]], [200, "<p>拍图的页面</p>", POLICY], "the page the key was issued for, from the server");
    assert.equal((await ask(port, pagePath, { headers: { ...NAVIGATION, [PICTURE_HEADER]: key } })).status, 403, "once");
    const other = picturePages.issue({ host: `127.0.0.1:${port}`, path: pagePath, body: "<p>拍图的页面</p>", policy: POLICY });
    assert.equal((await ask(port, `${base}/__gallery/workspace/info`, { headers: { ...NAVIGATION, [PICTURE_HEADER]: other } })).status, 403, "another path: refused, never its route");
    assert.equal((await ask(port, pagePath, { headers: { ...NAVIGATION, [PICTURE_HEADER]: "" } })).status, 403, "an empty key: refused, never the page");
    const page = await ask(port, pagePath, { headers: NAVIGATION });
    assert.equal(page.status, 200);
    assert.ok(page.text.includes(`"${base}/__gallery/net"`), "the edited page answers doc-net-fetch at the folder's base");

    // The folder's 下载为图片: its page from the server by a key, the key spent.
    if (findBrowser()) {
      const version = /next === "([0-9a-f]+)"\) return;/.exec(page.text)?.[1];
      assert.ok(version, "the page's version");
      const taken = await post("/__gallery/transfer/picture", { slug: docId, version, kind: "figure", index: 0, hash: null, label: "方块", theme: "light", width: 800, height: 600, state: [] });
      assert.equal(taken.status, 200, taken.text.slice(0, 300));
      assert.match(taken.headers["content-type"], /^image\/png/);
      assert.equal(decodeURIComponent(taken.headers["x-file-name"]), "图-方块.png");
      assert.equal(picturePages.size, 0, "its key spent");
      await closeSharedBrowser();
    }

    // A custom block's net on the folder's page: the server's net route (no block of that id here: "missing"), its checks.
    const net = (headers = {}, body = { block: "local/none", url: "https://api.example.com/x", as: "json", doc: docId }) => ask(port, `${base}/__gallery/net`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    const answered = await net();
    assert.equal(answered.status, 200, answered.text);
    assert.equal(JSON.parse(answered.text).code, "missing", answered.text);
    assert.equal((await net({ Origin: "http://attacker.example" })).status, 403, "another Origin");
    assert.equal((await net({ Host: `attacker.example:${port}` })).status, 403, "another Host");
    assert.equal((await net({ "Content-Type": "text/plain" })).status, 415, "not JSON");
    assert.equal((await ask(port, `${base}/__gallery/net`)).status, 405, "a GET");
    assert.equal((await ask(port, `/~fp-${"a".repeat(26)}/__gallery/net`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" })).status, 404, "a folder not registered: 404, as its every route");
    // A Markdown file not UTF-8 is its raw text since A6 (the source view's page, the reason on its top): no blocks, no net.
    const bad = await ask(port, `${base}/generated/${badId}.html`, { headers: NAVIGATION });
    assert.equal(bad.status, 200);
    assert.ok(bad.text.includes('"fallback":"encoding"'), "the raw text, saying why");
    // A page of the folder that does not edit (a document view a handover holds read only, B2): its live script answers
    // doc-net-fetch too, at the folder's base.
    const held = await ask(port, `${pagePath}?hold=source&why=stored`, { headers: NAVIGATION });
    assert.equal(held.status, 200);
    assert.ok(held.text.includes('data-folder-banner="held"'), "the page read only, saying why");
    assert.ok(held.text.includes(`"${base}/__gallery/net"`) && held.text.includes("doc-net-fetch"), "its live script answers doc-net-fetch at the folder's base");
  } finally {
    await service.close();
    for (const [name, value] of Object.entries(kept)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
console.log("picture-net: ok");
