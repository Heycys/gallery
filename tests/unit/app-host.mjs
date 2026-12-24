import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { internalWorkspace } from "../../src/shared/gallery-paths.mjs";
import { topOf } from "../../src/shared/outline-shape.mjs";
import { OLD_MARK, oldWorkspaceId, registerOldWorkspaces } from "../fixtures/migration/old-workspace.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";

// 5a-A (docs/folders.md "The app host"): the server's own runtime is the app host
// (src/server/app-routes.mjs), rooted at <data>/workspace, a path never made (G9). Here: a
// release server started on a new data folder, asked and written through, makes no <data>/workspace; every POST of the app host and
// of src/server/projects.mjs refuses another Host, another Origin, no token and a body not JSON before it does anything
// (src/server/request-check.mjs, the 3a security review's list), nothing written by those refused; the commands of a workspace's
// documents not offered; an old address the page that says so (410); the favorites under the one key, ~fp- entries alone; the
// outline written as groups, the old runtime's children and workspace groups of workbench.json kept as they are and none of them
// the app host's to name; the request checks' queue one POST after another, a failure not stopping it.

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-app-host-"));
const data = path.join(base, "data");
const mine = path.join(base, "我的文档");
process.env.GALLERY_DATA_DIR = data;
process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
process.env.GALLERY_DEFAULT_WORKSPACE = mine;
process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
const noWorkspace = (what) => assert.ok(!existsSync(internalWorkspace()), `${what}: no <data>/workspace made (G9)`);

// ---------- the request checks' queue (no server) ----------
{
  const check = createRequestCheck({ token: "t" });
  const order = [];
  let release;
  const first = check.serial(() => new Promise((resolve) => { release = resolve; }).then(() => order.push("first")));
  const failing = check.serial(() => { order.push("failing"); throw new Error("x"); });
  const third = check.serial(() => order.push("third"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(order, [], "nothing runs while the first is not done");
  release();
  await first;
  await assert.rejects(failing);
  await third;
  assert.deepEqual(order, ["first", "failing", "third"], "one after another, a failure not stopping the queue");
}

// Old content the app host must keep and never read: the old runtime's tree and a workspace's group in workbench.json. 我的文档 a
// plain folder of the reader's, a note in it.
await fs.mkdir(data, { recursive: true });
await fs.mkdir(mine, { recursive: true });
await fs.writeFile(path.join(mine, "笔记.md"), "# 笔记\n\n一段。\n");
await fs.writeFile(path.join(data, "workbench.json"), `${JSON.stringify({ version: 2, groups: [{ id: "docs" }, { id: "ws-abcdef", workspace: "ws-abcdef", hidden: true, children: { "": [] } }], children: { "": ["old-doc"], "old-doc": [] } }, null, 2)}\n`);

const { startProductionServer } = await import("../../src/server/production.mjs");
const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
try {
  const port = server.port;
  const origin = `http://127.0.0.1:${port}`;
  noWorkspace("the server started");
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  assert.equal(path.resolve(info.server.home), path.resolve(internalWorkspace()), "its home: the app root");
  const announced = JSON.parse(readFileSync(path.join(data, "server.json"), "utf8"));
  assert.equal(path.resolve(announced.home), path.resolve(internalWorkspace()), "server.json says the app root");
  for (const gone of ["move", "create", "duplicate", "copy-from", "look", "looks", "describe", "link", "link-set", "draft-add", "export"]) assert.ok(!info.commands.includes(gone), `${gone} not offered`);

  // A request with its headers as given (fetch cannot set Host).
  const ask = (pathname, { method = "POST", headers = {}, body = "{}" } = {}) => new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path: pathname, method, headers: { Host: `127.0.0.1:${port}`, Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token, ...headers } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, type: response.headers["content-type"] ?? "", text }));
    });
    request.on("error", reject);
    request.end(body);
  });

  // ---------- every POST: another Host, another Origin, no token, a body not JSON, each refused ----------
  const before = { settings: await fs.readFile(path.join(data, "settings.json"), "utf8").catch(() => null), pages: await fs.readdir(path.join(base, "assets", "pages")).catch(() => []) };
  const commands = [...info.commands, "stop", "pack-install", "todo", "folder-preview", "folder-pick-prepare", "folder-pick", "frameable", "reveal", "external-editor", "presence", "title"];
  const routes = [
    ...commands.map((name) => `/__gallery/workspace/${name}`),
    "/__gallery/workspace/folder-batch-across",
    "/__gallery/startup", "/__gallery/copies", "/__gallery/workspace/folder-move", "/__gallery/migrate", "/__gallery/workspace/pending", "/__gallery/workspace/collections",
    "/__gallery/workspace/loose", "/__gallery/workspace/open-file", "/__gallery/workspace/loose-forget", "/__gallery/workspace/recent-files", "/__gallery/workspace/migration",
    "/__gallery/reveal", "/__gallery/extensions", "/__gallery/extensions/settings", "/__gallery/extensions/workbench-error", "/__gallery/extensions/install", "/__gallery/extensions/remove",
    "/__gallery/edit/emoji-library", "/__gallery/pages/home/cards", "/__gallery/pages/home/hint",
    // 发送给 Agent (0.5.2, src/server/agents/service.mjs)
    ...["bind", "unbind", "send", "check", "retry"].map((name) => `/__gallery/agents/${name}`),
  ];
  const body = JSON.stringify({ title: "不该有", order: ["new"], op: "create", enabled: true, id: "x", slug: "home", add: ["~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb"] });
  for (const route of routes) {
    for (const [what, headers] of [["another Host", { Host: `attacker.example:${port}` }], ["another Origin", { Origin: "http://attacker.example" }], ["no token", { "X-Gallery-Token": "" }], ["a wrong token", { "X-Gallery-Token": "wrong" }]]) {
      const answer = await ask(route, { headers, body });
      assert.equal(answer.status, 403, `${route}, ${what}: ${answer.status} ${answer.text}`);
    }
    const plain = await ask(route, { headers: { "Content-Type": "text/plain" }, body });
    assert.equal(plain.status, 415, `${route}, a body not JSON: ${plain.status} ${plain.text}`);
  }
  // The net: Host and Origin checked, JSON (no token: a page's block asks through it as before).
  assert.equal((await ask("/__gallery/net", { headers: { Host: `attacker.example:${port}` } })).status, 403);
  assert.equal((await ask("/__gallery/net", { headers: { Origin: "http://attacker.example" } })).status, 403);
  assert.equal((await ask("/__gallery/net", { headers: { "Content-Type": "text/plain" } })).status, 415);
  // An upload: Host, Origin, token, its type (a file's bytes).
  for (const headers of [{ Host: `attacker.example:${port}` }, { Origin: "http://attacker.example" }, { "X-Gallery-Token": "wrong" }]) assert.equal((await ask("/__gallery/transfer/upload", { headers: { ...headers, "Content-Type": "application/octet-stream" }, body: "x" })).status, 403);
  assert.equal((await ask("/__gallery/transfer/upload", { headers: { "Content-Type": "application/json" }, body: "x" })).status, 415);
  // Another site's frame of it (Sec-Fetch-Site, Sec-Fetch-Dest), an opaque origin: refused before anything.
  const framedHead = await ask("/__gallery/workspace/head", { headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "iframe" } });
  assert.deepEqual([framedHead.status, framedHead.type, framedHead.text], [403, "application/json; charset=utf-8", JSON.stringify({ ok: false, reason: "site" })], "a frame's fetch: the line of JSON");
  // A frame's navigation another origin's page holds (a viewer that frames pages: VS Code's Simple Browser): the notice
  // (src/server/frame-notice.mjs), 403, words and the address to open in a browser; no script, no token, no path of a folder,
  // its policy sandboxed and no frame-ancestors (the viewer's frame shows it).
  const navigate = (pathname, headers = {}) => new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET", headers: { Host: `127.0.0.1:${port}`, "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "cross-site", ...headers } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    request.on("error", reject);
    request.end();
  });
  const noticeOf = (answer, what) => {
    assert.equal(answer.status, 403, `${what}: ${answer.status} ${answer.text.slice(0, 200)}`);
    assert.equal(answer.headers["content-type"], "text/html; charset=utf-8", what);
    assert.equal(answer.headers["cache-control"], "no-store", what);
    assert.equal(answer.headers["x-content-type-options"], "nosniff", what);
    const policy = answer.headers["content-security-policy"] ?? "";
    assert.match(policy, /^default-src 'none'; style-src 'nonce-[A-Za-z0-9+/=]+'; base-uri 'none'; form-action 'none'; sandbox allow-popups allow-popups-to-escape-sandbox$/, `${what}: ${policy}`);
    assert.ok(!/frame-ancestors|script-src/.test(policy), `${what}: no frame-ancestors, no script-src`);
    assert.equal(answer.headers["x-frame-options"], undefined, what);
    assert.ok(!/<script|<iframe|<form|<img|<link|<base|<meta http-equiv|\son[a-z]+\s*=/i.test(answer.text), `${what}: no script, frame, form, picture or handler`);
    assert.ok(!answer.text.includes(info.token), `${what}: no token`);
    for (const place of [base, data, base.split(path.sep).join("/")]) assert.ok(!answer.text.includes(place), `${what}: no path of this computer's`);
    return answer.text;
  };
  const zhNotice = noticeOf(await navigate("/", { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" }), "/ in Chinese");
  assert.match(zhNotice, /<html lang="zh-CN">/);
  assert.ok(zhNotice.includes("<h1>Gallery 不能在这个窗口里打开</h1>") && zhNotice.includes("在浏览器中打开"), zhNotice);
  // The viewer's own Open in browser (Simple Browser's frame opens no new window; its button opens the address its bar holds,
  // # and all), and the workbench's address to copy said as Gallery's alone (the # that names a document never reaches here).
  assert.ok(zhNotice.includes('<p class="viewer">在 VS Code、Cursor 的 Simple Browser 里，点它地址栏右边的「在浏览器中打开」（↗），它带着完整的地址。</p>'), zhNotice);
  assert.ok(zhNotice.includes('<p class="copy">或者把这个地址复制到浏览器（它只打开 Gallery，不带原地址 # 后面的文档）：<span class="address">'), zhNotice);
  assert.ok(zhNotice.includes(`<a class="open" href="${origin}/" target="_blank" rel="noopener noreferrer">`) && zhNotice.includes(`<span class="address">${origin}/</span>`), "its link and its address: this server's canonical one");
  const enNotice = noticeOf(await navigate("/pages/home?x=1", { "Accept-Language": "en-US,en;q=0.9" }), "a custom page in English");
  assert.match(enNotice, /<html lang="en">/);
  assert.ok(enNotice.includes("<h1>Gallery can’t open in this window</h1>") && enNotice.includes("Open in browser") && !/[一-鿿]/.test(enNotice), enNotice);
  assert.ok(enNotice.includes(`href="${origin}/pages/home?x=1"`), "the address the frame asked for");
  assert.ok(enNotice.includes('<p class="viewer">In VS Code’s or Cursor’s Simple Browser, use its own Open in browser button (↗) beside the address bar: it keeps the whole address.</p>'), enNotice);
  assert.ok(enNotice.includes('<p class="copy">Or copy this address into your browser:<span class="address">') && !enNotice.includes("opens Gallery alone"), "a path not the workbench's: its address to copy said plainly");
  // What Simple Browser asks for the address gallery open gives (http://127.0.0.1:<port>/#~fp-<id>/<link>): the workbench's
  // path, its own two parameters, no fragment; said as Gallery's alone (the parameters kept: harmless, the workbench reads none).
  const viewerNotice = noticeOf(await navigate("/?id=0d6c1f5e-webview&vscodeBrowserReqId=1765500000000", { "Accept-Language": "en" }), "Simple Browser's request");
  assert.ok(viewerNotice.includes("Or copy this address into your browser (it opens Gallery alone, without the document after the # of the original address):") && viewerNotice.includes("use its own Open in browser button"), viewerNotice);
  const marked = noticeOf(await navigate(`/"><img/src=x/onerror=alert(1)>?a="b'&c=<d>`, { "Accept-Language": "en" }), "markup in the path");
  assert.ok(!marked.includes('"><img') && !marked.includes("<d>") && !marked.includes("'") && marked.includes(`${origin}/%22%3E%3Cimg/src=x/onerror=alert(1)%3E?a=%22b%27&amp;c=%3Cd%3E`), marked);
  noticeOf(await navigate("/", { "Sec-Fetch-Site": "same-site", "Accept-Language": "zh" }), "another port of this computer");
  noticeOf(await navigate("/", { "Sec-Fetch-Dest": "frame" }), "a <frame>");
  noticeOf(await navigate("/__gallery/workspace/info"), "a route of the server's, navigated in a frame");
  const longOne = noticeOf(await navigate(`/${"a".repeat(2100)}`), "an address too long");
  assert.ok(longOne.includes(`href="${origin}/"`), "said as the workbench's");
  // Anything else of a frame another origin holds: the line of JSON, as before.
  for (const [what, headers] of [["a frame's fetch", { "Sec-Fetch-Mode": "cors" }], ["an <embed>", { "Sec-Fetch-Dest": "embed" }], ["an <object>", { "Sec-Fetch-Dest": "object" }], ["another port opening it at the top", { "Sec-Fetch-Site": "same-site", "Sec-Fetch-Dest": "document" }]]) {
    const refused = await navigate("/", headers);
    assert.deepEqual([refused.status, refused.headers["content-type"], refused.text], [403, "application/json; charset=utf-8", JSON.stringify({ ok: false, reason: "site" })], what);
  }
  // Gallery's own frame (same-origin), and a site's link at the top (cross-site document): not refused, answered as before (this
  // server has no workbench's page, web: null: its 404; the route's own answer, the workbench's in the scenario framedByGalleryAlone).
  for (const [what, headers] of [["its own frame", { "Sec-Fetch-Site": "same-origin" }], ["a site's link", { "Sec-Fetch-Dest": "document" }]]) {
    const shown = await navigate("/", headers);
    assert.notEqual(shown.status, 403, `${what}: ${shown.status} ${shown.text.slice(0, 200)}`);
    assert.ok(!shown.text.includes("Gallery 不能在这个窗口里打开") && !shown.text.includes('"reason":"site"'), what);
  }
  assert.equal((await ask("/__gallery/workspace/head", { headers: { Origin: "null" } })).status, 403);
  // A body that does not parse, one too large.
  assert.equal((await ask("/__gallery/workspace/head", { body: "{" })).status, 400);
  assert.equal((await ask("/__gallery/workspace/head", { body: JSON.stringify({ order: ["x".repeat(3 * 1024 * 1024)] }) })).status, 413);
  assert.equal(await fs.readFile(path.join(data, "settings.json"), "utf8").catch(() => null), before.settings, "nothing written by what was refused");
  assert.deepEqual(await fs.readdir(path.join(base, "assets", "pages")).catch(() => []), before.pages, "no page made by what was refused");
  noWorkspace("every POST refused");

  // ---------- what is not here: a workspace's commands, its document routes, other transfer routes ----------
  assert.equal((await ask("/__gallery/workspace/create")).status, 404, "a workspace's document not made");
  assert.equal((await ask("/__gallery/edit/save")).status, 404, "no document's edit route");
  assert.equal((await ask("/__gallery/transfer/import")).status, 404, "no workspace import");

  // ---------- whether a web page may be framed: this Gallery's own address never (src/shared/web-links.mjs ownAddress) ----------
  // Framed with the web sandbox's allow-same-origin and scripts, the workbench's own page could reach the workbench: the command
  // says it refuses ("own") before it asks anything of the address (its headers: tests/unit/frameable.mjs).
  for (const url of [`${origin}/`, `http://localhost:${port}/pages/home`, `http://[::1]:${port}/`]) {
    const answer = await ask("/__gallery/workspace/frameable", { body: JSON.stringify({ url }) });
    assert.equal(answer.status, 200, answer.text);
    assert.deepEqual(JSON.parse(answer.text), { ok: true, frameable: false, reason: "own" }, url);
  }
  const elsewhere = await ask("/__gallery/workspace/frameable", { body: JSON.stringify({ url: `http://127.0.0.1:${port === 65535 ? port - 1 : port + 1}/` }) });
  assert.notEqual(JSON.parse(elsewhere.text).reason, "own", "another port: another origin, not this Gallery's");
  assert.equal((await ask("/__gallery/workspace/frameable", { body: JSON.stringify({ url: "not a url" }) })).status, 400, "no address");

  // ---------- old addresses: the page that says so ----------
  for (const address of ["/generated/report.html", "/~ws-abcdef/generated/report.html", "/~ws-abcdef/__gallery/workspace/info"]) {
    const old = await fetch(`${origin}${address}`);
    assert.equal(old.status, 410, address);
    assert.match(old.headers.get("content-type") ?? "", /^text\/html/);
    assert.match(old.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.match(old.headers.get("content-security-policy") ?? "", /frame-ancestors 'self'/, "framed by this server's pages alone (the review's L2)");
    const text = await old.text();
    assert.ok(text.includes("这是旧版工作区的地址") && text.includes("This is an old workspace’s address") && text.includes('href="/"'), text);
  }
  const oldPost = await ask("/~ws-abcdef/__gallery/workspace/outline");
  assert.equal(oldPost.status, 410);
  assert.equal(JSON.parse(oldPost.text).reason, "old");

  // ---------- written through: the head, a custom page, the favorites, the outline ----------
  assert.equal((await ask("/__gallery/workspace/head", { body: JSON.stringify({ order: ["search", "new", "@home"] }) })).status, 200);
  const page = await ask("/__gallery/workspace/new-page", { body: JSON.stringify({ title: "一页" }) });
  assert.equal(page.status, 200, page.text);
  const slug = JSON.parse(page.text).page.slug;
  assert.equal((await fetch(`${origin}/pages/${slug}`)).status, 200, "the custom page served");
  assert.ok(existsSync(path.join(base, "assets", "pages", slug)), "in the asset folder");
  // A document of 我的文档 starred (its entry ~fp-<folder>/<file id>); an old workspace's entry refused (no tree here).
  const folder = JSON.parse(readFileSync(path.join(data, "settings.json"), "utf8")).defaultFolder.id;
  const located = await ask(`/~${folder}/__gallery/folder/locate`, { body: JSON.stringify({ path: "笔记.md" }) });
  assert.equal(located.status, 200, located.text);
  const entry = `~${folder}/${JSON.parse(located.text).doc.id}`;
  assert.equal((await ask("/__gallery/workspace/favorite", { body: JSON.stringify({ add: ["old-doc"] }) })).status, 404, "an old workspace's entry");
  // As gallery favorite sends it (src/cli/favorite.mjs through the server), the sidebar told.
  const starred = await ask("/__gallery/workspace/favorite", { body: JSON.stringify({ add: [entry] }) });
  assert.equal(starred.status, 200, starred.text);
  const favorites = JSON.parse(readFileSync(path.join(data, "favorites.json"), "utf8"));
  // (The key the list is kept under: ws- and six hex digits of the app root's path, src/shared/favorites.mjs listKey.)
  const listKey = oldWorkspaceId(internalWorkspace());
  assert.deepEqual(favorites.workspaces[listKey], [entry], "one key, ~fp- entries alone");
  // An extension's column (a sidebar.json in the asset folder's extensions/) that the file places not, as no folder's column is (5a-T):
  // the folders' first, as 文档's stood before the extensions' (an extension's came first while no folder's was written into the file).
  const extensionFolder = path.join(process.env.GALLERY_ASSETS_DIR, "extensions", "demo");
  await fs.mkdir(extensionFolder, { recursive: true });
  await fs.writeFile(path.join(extensionFolder, "sidebar.json"), JSON.stringify({ title: "演示扩展", entries: [{ id: "site", title: "站点", url: "https://example.com/" }] }));
  const outline = await (await fetch(`${origin}/__gallery/workspace/outline`)).json();
  const kinds = outline.outline.groups.map((group) => (group.folder ? "folder" : group.extension ? "extension" : group.id));
  assert.ok(kinds.includes("folder") && kinds.indexOf("folder") < kinds.indexOf("extension"), `a folder's column before an extension's, neither placed by the file: ${JSON.stringify(outline.outline.groups)}`);
  // The columns alone: none of a workspace's documents (the tree, drafts, web links, 写作偏好, entries' facts), none of an old
  // workspace's column the file keeps whose workspace is no old one registered (the outline answers an old one's alone: 5a-G) and
  // no `workspaces` saying it.
  for (const gone of ["instructions", "reports", "workspaces"]) assert.ok(!Object.hasOwn(outline, gone), `no ${gone}`);
  assert.deepEqual(Object.keys(outline.outline).sort(), ["groups", "version"], JSON.stringify(outline.outline));
  assert.ok(!outline.outline.groups.some((group) => group.workspace || group.id === "ws-abcdef"), JSON.stringify(outline.outline.groups));
  assert.equal(outline.folders.unified.internal, true);
  // As the workbench sends it back: its columns, its store's tree (no entry).
  const sent = (groups) => ({ groups, children: {} });
  const groups = [...outline.outline.groups, { id: "g-mine", title: "我的分组" }];
  const wrote = await ask("/__gallery/workspace/outline", { body: JSON.stringify({ outline: sent(groups), base: sent(outline.outline.groups) }) });
  assert.equal(wrote.status, 200, wrote.text);
  assert.deepEqual(JSON.parse(wrote.text).outline.groups.map(({ id }) => id), groups.map(({ id }) => id), "answered: the columns as written");
  const stored = JSON.parse(readFileSync(path.join(data, "workbench.json"), "utf8"));
  assert.deepEqual([stored.groups.at(-1).id, stored.groups[stored.groups.findIndex(({ id }) => id === "docs") + 1]?.id], ["g-mine", "ws-abcdef"], "the reader's group written last, the old workspace's kept right after the column it followed (文档's: 5a-G)");
  assert.deepEqual(stored.groups.find((group) => group.workspace), { id: "ws-abcdef", workspace: "ws-abcdef", hidden: true, children: { "": [] } }, "the old workspace's column kept as it was for the migration (hidden, its tree)");
  assert.deepEqual(stored.children[""], ["old-doc"], "the old runtime's tree kept as it was");
  const stale = await ask("/__gallery/workspace/outline", { body: JSON.stringify({ outline: sent(outline.outline.groups), base: sent(outline.outline.groups) }) });
  assert.equal(stale.status, 409, "written from an outline read before: stale");
  const now = (await (await fetch(`${origin}/__gallery/workspace/outline`)).json()).outline.groups;
  assert.equal((await ask("/__gallery/workspace/outline", { body: JSON.stringify({ outline: { groups: now, children: { "": ["old-doc"] } } }) })).status, 400, "an entry under a column: none is the app host's");
  // An old workspace's column the file keeps (the review's L3): its id taken by a column of the reader's, a column that says it
  // belongs to a workspace (that one's or another's), refused; the column kept as it was.
  const outlineOf = (groups) => ask("/__gallery/workspace/outline", { body: JSON.stringify({ outline: sent(groups) }) });
  assert.equal((await outlineOf([...now, { id: "ws-abcdef", title: "抢走的列" }])).status, 400, "its id taken by a column of the reader's");
  assert.equal((await outlineOf([...now, { id: "ws-abcdef", workspace: "ws-abcdef" }])).status, 400, "its column named again");
  assert.equal((await outlineOf([...now, { id: "ws-fedcba", workspace: "ws-fedcba" }])).status, 400, "a column of another workspace");
  assert.ok(!JSON.parse(readFileSync(path.join(data, "workbench.json"), "utf8")).groups.some((group) => group.workspace === "ws-fedcba"), "not written");
  assert.deepEqual(JSON.parse(readFileSync(path.join(data, "workbench.json"), "utf8")).groups.find((group) => group.id === "ws-abcdef"), { id: "ws-abcdef", workspace: "ws-abcdef", hidden: true, children: { "": [] } }, "kept as it was");
  // An old workspace registered beside: its column in the outline ({ id, workspace } alone: the sidebar draws its migration section
  // there, by the migration's facts, GET workspace/migration; 5a-G, the design of 4a-2), nothing of it read as a runtime, nothing
  // written in it, its documents' address the page that says it is an old one's.
  const oldWs = path.join(base, "旧报告");
  await fs.mkdir(path.join(oldWs, "alpha"), { recursive: true });
  await fs.writeFile(path.join(oldWs, "gallery.json"), `${JSON.stringify(OLD_MARK)}\n`);
  await fs.writeFile(path.join(oldWs, "alpha", "doc.html"), `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>甲</title></head><body><main class="doc-page" data-doc-id="alpha"><header class="doc-header"><h1 class="doc-title">甲</h1></header><p>甲的正文</p></main></body></html>\n`);
  await fs.writeFile(path.join(oldWs, "alpha", "doc.json"), `${JSON.stringify({ title: "甲" })}\n`);
  await registerOldWorkspaces(data, [oldWs]);
  const oldId = oldWorkspaceId(oldWs);
  const withOld = await (await fetch(`${origin}/__gallery/workspace/outline`)).json();
  assert.deepEqual(withOld.outline.groups.filter((group) => group.workspace === oldId), [{ id: oldId, workspace: oldId }], "an old workspace registered: its column, its place alone");
  assert.ok(!Object.hasOwn(withOld, "workspaces"), "and no `workspaces`");
  assert.ok(!Object.hasOwn(withOld, "reports") && Object.keys(withOld.outline).sort().join() === "groups,version", "none of its documents");
  // Written back as the workbench writes it (workspace/meta.ts outlineOf: a top for every column it draws, the old workspace's too)
  // through POST: a column moved before the old one's, another renamed, written (the review of 8a33d0056: refused 400 while the old
  // column's top was left in `children`); the old column where it was put, its tree the file's.
  const clientOf = (groups) => ({ groups, children: Object.fromEntries(groups.map(({ id }) => [topOf(id), []])) });
  const columnsRead = withOld.outline.groups;
  const oldColumn = columnsRead.find((group) => group.workspace === oldId);
  const mine = columnsRead.find((group) => group.id === "g-mine");
  const reordered = [columnsRead[0], mine && { ...mine, title: "改过的名字" }, oldColumn, ...columnsRead.slice(1).filter((group) => group !== oldColumn && group !== mine)].filter(Boolean);
  assert.ok(mine && reordered.length === columnsRead.length && clientOf(columnsRead).children[topOf(oldId)], `the outline as the test means it: ${JSON.stringify(columnsRead)}`);
  const dragged = await ask("/__gallery/workspace/outline", { body: JSON.stringify({ outline: clientOf(reordered), base: clientOf(columnsRead) }) });
  assert.equal(dragged.status, 200, `the workbench's own outline with an old workspace's column written: ${dragged.text}`);
  assert.deepEqual(JSON.parse(dragged.text).outline.groups.map((group) => group.workspace ? `old:${group.workspace}` : `${group.id}${group.title ? `=${group.title}` : ""}`).slice(0, 3), ["docs", "g-mine=改过的名字", `old:${oldId}`], "answered: the columns as moved and renamed");
  assert.ok(!Object.hasOwn(JSON.parse(readFileSync(path.join(data, "workbench.json"), "utf8")).children, topOf(oldId)), "no top of the old column written to the file's tree");
  assert.equal((await ask("/__gallery/workspace/outline", { body: JSON.stringify({ outline: { ...clientOf(reordered), children: { ...clientOf(reordered).children, [topOf(oldId)]: ["old-doc"] } } }) })).status, 400, "an entry under the old column's top: refused as any entry (withoutOldColumns takes out an empty top alone)");
  const facts = await (await fetch(`${origin}/__gallery/workspace/migration`)).json();
  assert.ok(facts.found.workspaces.some((each) => path.resolve(each.root) === path.resolve(oldWs)), JSON.stringify(facts.found));
  assert.ok(!existsSync(path.join(oldWs, ".gallery")), "nothing written in the old workspace");
  assert.equal((await fetch(`${origin}/~${oldId}/generated/alpha.html`)).status, 410, "its documents' address: the old address page");
  // A file opened by itself (新建 at a path outside the folders) where a link that leads nowhere is: 409 taken, never written
  // through it (5a-C's finding: existsSync missed it, the write answered 500); opened, nothing to open (404).
  const away = path.join(base, "away");
  await fs.mkdir(away, { recursive: true });
  const broken = path.join(away, "断了.html");
  await fs.symlink(path.join(away, "不在"), broken, "junction");
  const made = await ask("/__gallery/workspace/loose", { body: JSON.stringify({ path: broken, create: true, title: "不该有" }) });
  assert.equal(made.status, 409, made.text);
  assert.equal(JSON.parse(made.text).reason, "taken");
  assert.equal((await ask("/__gallery/workspace/loose", { body: JSON.stringify({ path: broken }) })).status, 404);
  assert.ok(!existsSync(path.join(away, "不在")), "nothing made through the link");
  const unstarred = await ask("/__gallery/workspace/favorite", { body: JSON.stringify({ remove: [entry] }) });
  assert.equal(unstarred.status, 200, unstarred.text);
  assert.deepEqual(JSON.parse(readFileSync(path.join(data, "favorites.json"), "utf8")).workspaces[listKey], [], "taken out through the server");
  noWorkspace("written through");
} finally {
  await server.close();
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
console.log("Checked the app host (stage 5a-A): no <data>/workspace made, started, refused or written through (G9); every POST of it and of the projects' routes refusing another Host, another Origin, no token or a wrong one and a body not JSON, and nothing written by them; the net's and an upload's own checks; another site's page and an opaque origin (a frame's navigation another origin holds answered with the notice to open Gallery in a browser, the viewer's own Open in browser named and the workbench's address said as Gallery's alone: no script, no token, no path, sandboxed, no frame-ancestors; anything else of it the line of JSON); a body that does not parse, one too large; a workspace's commands and document routes not offered; its own address never framed (frameable: own); old addresses the page that says so (410, framed by this server alone); the head, a custom page, the favorites (one key, ~fp- entries) and the outline (groups, the old tree kept, stale) written; a folder's column and an extension's the file places not, the folder's first; the outline its columns alone (none of a workspace's documents, none of an old workspace's column; an entry, a column of a workspace, an old workspace's column's id taken by another refused; the old workspace's column kept after the others as it was), an old workspace registered its column alone ({ id, workspace }), the outline as the workbench posts it with that column's top written, and the migration's facts (nothing written in it, its address the old one's page); a file made where a link leads nowhere refused (409); the request checks' queue one after another.");
