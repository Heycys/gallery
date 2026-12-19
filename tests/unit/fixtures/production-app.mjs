import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ASSETS, publicFileOf } from "../../../src/render/assets.mjs";
import { writeSharedAssets } from "../../../src/render/pipeline.mjs";
import { galleryStarter } from "../../../src/server/gallery-starter.mjs";
import { startProductionServer } from "../../../src/server/production.mjs";
import { watchAssetFolder, watchGlobalPlaces } from "../../../src/server/watch.mjs";
import { globalPlaces, internalWorkspace } from "../../../src/shared/gallery-paths.mjs";
import { HOME_CARDS } from "../../../src/shared/pages.mjs";

// Run by tests/unit/production-server.mjs, its data folder, asset folder and 我的文档 its own (GALLERY_DATA_DIR,
// GALLERY_ASSETS_DIR, GALLERY_DEFAULT_WORKSPACE), on the port it names (PORT): the release's server (src/server/production.mjs) as
// the app host (src/server/app-routes.mjs, the folders' runtimes: src/server/projects.mjs) started from the source checkout, with
// a workbench of two files standing in for the built one. Its start makes no workspace (G9) and registers 我的文档, a Gallery
// document (one .html) in it; it makes the default home page in the asset folder, its mark in the data folder's settings.json.
// What it serves and how it keeps it (the workbench, the kit's files, the editor's modules, mhchem and the emoji data, a custom
// page, a folder's document and its picture under the folder's base), what it refuses (another host, a path out of its folder or
// of src/, the server's own writers; an old address the page that says so), the
// document's page told of its change through the folder's watcher and of a package written in the asset folder, its announcement
// while it runs, and POST stop ending it with a page's event stream open (its uploads' folder removed, an upload never imported in
// it). Then the global places watched one folder at a time (Linux's way), on any system: the asset folder's folders, a new page's
// and a package's as they come, settings.json and workbench.json of the data folder polled.

const port = Number(process.env.PORT);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await test()) return;
  assert.fail(`not in ${ms} ms: ${what}`);
};
const places = globalPlaces();
const data = places.data;
const mine = process.env.GALLERY_DEFAULT_WORKSPACE;

// The kit's public files, as npm run dev:local has them (its predev builds them).
if (!ASSETS.every((asset) => fs.existsSync(publicFileOf(asset)))) await writeSharedAssets();

// 我的文档 with a Gallery document and its picture beside it in assets/.
fs.mkdirSync(path.join(mine, "assets"), { recursive: true });
fs.writeFileSync(path.join(mine, "assets", "a.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const starter = await galleryStarter({ title: "Demo", lang: "zh-CN", language: "zh" });
const file = path.join(mine, "Demo.html");
const page = (words) => starter.replace(/(<\/header>)([\s\S]*?)(\s*<\/main>)/, `$1\n    <p>${words}</p>\n    <figure class="doc-image"><img src="assets/a.png" alt=""></figure>$3`);
assert.notEqual(page("x"), starter, "the starter's body replaced");
fs.writeFileSync(file, page("一段话。"));
const web = mkdtempSync(path.join(tmpdir(), "production-web-"));
fs.mkdirSync(path.join(web, "assets"));
fs.writeFileSync(path.join(web, "index.html"), "<!doctype html><title>Gallery</title><script type=module src=/assets/app-1.js></script>");
fs.writeFileSync(path.join(web, "assets", "app-1.js"), "console.log('workbench');");

let exited = 0;
const started = await startProductionServer({ port, web, kind: "cli", exit: () => (exited += 1), signals: false, log: { log() {}, warn() {}, error() {} } });
assert.equal(started.port, port);
// Nothing made in <data>/workspace (G9: the app root, a path never made; tests/unit/production-server.mjs put an old registry's
// gallery.json there, which the start takes out of the registry and leaves as it is).
assert.deepEqual(fs.readdirSync(internalWorkspace()), ["gallery.json"], "its start made nothing in <data>/workspace (G9)");

// Its start made the default home page (src/editor/home-page.mjs; GALLERY_NO_DEFAULT_HOME unset for it by
// tests/unit/production-server.mjs): the asset folder's pages/home with today and note, the data folder's settings.json saying so.
const homeFile = path.join(places.assets, "pages", "home", "page.html");
assert.ok(fs.existsSync(homeFile), "the default home page made as the server started, in the asset folder");
const homeText = fs.readFileSync(homeFile, "utf8");
assert.ok(homeText.includes('data-doc-component="gallery/today"') && homeText.includes('data-doc-component="gallery/note"'), "its cards: today and note");
const settings = JSON.parse(fs.readFileSync(places.settings, "utf8"));
assert.equal(settings.pages?.homeMade, true, "settings.json says it was made");
const folder = settings.defaultFolder?.id;
assert.match(folder ?? "", /^fp-[a-z2-7]{26}$/, `我的文档 registered as the server started: ${JSON.stringify(settings.defaultFolder)}`);

// A request as a browser sends it (fetch would make the path canonical first: a raw path is sent as it is).
const ask = (pathname, { method = "GET", host = `127.0.0.1:${port}`, headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: "127.0.0.1", port, path: pathname, method, headers: { host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end(body);
});
const info = JSON.parse((await ask("/__gallery/workspace/info")).body);
const post = (pathname, payload, token = info.token) => ask(pathname, { method: "POST", headers: { origin: `http://127.0.0.1:${port}`, "x-gallery-token": token, "content-type": "application/json" }, body: JSON.stringify(payload) });

// The workbench: its page never kept, its assets for good.
const workbench = await ask("/");
assert.deepEqual([workbench.status, workbench.headers["content-type"], workbench.headers["cache-control"]], [200, "text/html; charset=utf-8", "no-store"]);
assert.ok(workbench.body.includes("/assets/app-1.js"));
const asset = await ask("/assets/app-1.js");
assert.deepEqual([asset.status, asset.headers["content-type"], asset.headers["cache-control"]], [200, "text/javascript; charset=utf-8", "max-age=31536000, immutable"]);
// The kit's files: by their path asked again each time, by their stamp kept for good; KaTeX's fonts by the path its stylesheet names.
const kitByPath = await ask("/kit/runtime.js");
assert.deepEqual([kitByPath.status, kitByPath.headers["content-type"], kitByPath.headers["cache-control"]], [200, "text/javascript; charset=utf-8", "no-cache"]);
// The home page served, its page map saying its first-open note is shown (none closed yet).
const home = await ask("/pages/home");
const homeMap = JSON.parse(/<script type="application\/json" data-ge-page data-doc-dev nonce="[^"]+">([^<]*)<\/script>/.exec(home.body)?.[1] ?? "null");
assert.ok(home.status === 200 && homeMap?.slug === "home" && homeMap.hint === true, `the home page served with its note: ${JSON.stringify(homeMap)}`);
// The editor's browser modules (src/server/app-routes.mjs browserModule), KaTeX's mhchem and the emoji data: their type and caching.
// A module by its path alone is asked again each time; under the stamp of them all, which a page imports them by (read off the
// custom page's own script tag, never written here), kept for good. Only what a browser module is: the server's own writers
// (files.mjs, a component's file.mjs) are never served, a stamp is 16 hex digits, and no path leaves src/.
{
  const JS = "text/javascript; charset=utf-8";
  const FOR_GOOD = "max-age=31536000, immutable";
  const stamp = /<script\b[^>]*\ssrc="\/__gallery\/edit\/v\/([a-f0-9]{16})\/src\/editor\/page\/custom-page\.mjs"/.exec(home.body)?.[1];
  assert.ok(stamp, "the custom page imports the workbench's session under the editor modules' stamp");
  const byPath = await ask("/__gallery/edit/src/editor/page/editor.mjs");
  assert.deepEqual([byPath.status, byPath.headers["content-type"], byPath.headers["cache-control"]], [200, JS, "no-store"], "a module by its path alone: asked again each time");
  assert.ok(/\bexport\b/.test(byPath.body), "the editor's own module");
  const byStamp = await ask(`/__gallery/edit/v/${stamp}/src/editor/page/editor.mjs`);
  assert.deepEqual([byStamp.status, byStamp.headers["content-type"], byStamp.headers["cache-control"]], [200, JS, FOR_GOOD], "the same module under the page's stamp: kept for good");
  assert.equal(byStamp.body, byPath.body);
  const shared = await ask("/__gallery/edit/src/shared/components/index.mjs");
  assert.deepEqual([shared.status, shared.headers["content-type"]], [200, JS], "a shared module");
  assert.ok(shared.body.includes("COMPONENTS"));
  const mhchem = await ask("/__gallery/edit/mhchem.js");
  assert.deepEqual([mhchem.status, mhchem.headers["content-type"], mhchem.headers["cache-control"]], [200, JS, "no-store"], "mhchem");
  assert.ok(mhchem.body.length > 1000);
  const emoji = await ask("/__gallery/edit/src/shared/emoji/data/categories.json");
  assert.deepEqual([emoji.status, emoji.headers["content-type"], emoji.headers["cache-control"]], [200, "application/json; charset=utf-8", "max-age=86400"], "the emoji data");
  JSON.parse(emoji.body);
  assert.equal((await ask(`/__gallery/edit/v/${stamp}/src/shared/emoji/data/categories.json`)).status, 200, "the emoji data under a stamp too (fetched beside the module that asks)");
  // Not served: the server's own writers, a stamp that is no 16 hex digits, a module that is not there, and a way out of src/ (dotted,
  // encoded, a backslash): nothing of package.json.
  for (const pathname of [
    "/__gallery/edit/src/editor/components/files.mjs", `/__gallery/edit/v/${stamp}/src/editor/components/files.mjs`, "/__gallery/edit/src/editor/components/code/file.mjs",
    "/__gallery/edit/v/nothex/src/shared/components/index.mjs", "/__gallery/edit/src/shared/none.mjs", "/__gallery/edit/src/shared/emoji/data/none.json",
    "/__gallery/edit/src/../package.json", "/__gallery/edit/src/%2e%2e/package.json", "/__gallery/edit/src/shared/..%2f..%2fpackage.json",
    "/__gallery/edit/src/shared/..%5c..%5cpackage.json", "/__gallery/edit/src/shared/%2e%2e/%2e%2e/package.json", "/__gallery/edit/mhchem.js/../../package.json",
  ]) {
    const refused = await ask(pathname);
    assert.notEqual(refused.status, 200, `${pathname}: not served`);
    assert.ok(!refused.body.includes("@heycys/gallery"), `${pathname}: nothing of package.json`);
  }
}
// The folder's document: its id as its folder's runtime knows it, its page under the folder's base, with its event stream there.
const located = await post(`/~${folder}/__gallery/folder/locate`, { path: "Demo.html" });
assert.equal(located.status, 200, located.body);
const docId = JSON.parse(located.body).doc.id;
const base = `/~${folder}`;
const document = await ask(`${base}/generated/${docId}.html`);
assert.equal(document.status, 200, document.body.slice(0, 300));
assert.ok(document.body.includes("一段话。") && document.body.includes(`${base}/__gallery/events?slug=${docId}`), "the document's page, with its event stream under its folder's base");
const stamped = document.body.match(/\/kit\/report\.css\?v=[a-f0-9]{16}/)?.[0];
assert.ok(stamped, "the kit's tags name their files by their stamps");
const kitByStamp = await ask(stamped);
assert.deepEqual([kitByStamp.status, kitByStamp.headers["content-type"], kitByStamp.headers["cache-control"]], [200, "text/css; charset=utf-8", "max-age=31536000, immutable"]);
// Its pages framed by Gallery's own alone (shared/http.mjs FRAMED_BY: no site elsewhere lays one under a decoy); its files say nothing of it.
// A custom page's and a document's: the trusted page's policy (src/server/trusted-page.mjs, stage 1e), its scripts by the
// answer's nonce, its chart frames the release's own chart sandbox.
assert.match(workbench.headers["content-security-policy"], /^frame-ancestors 'self'; frame-src 'self' http:\/\/127\.0\.0\.1:\d+$/, "the workbench: framed by Gallery's pages alone, framing Gallery's origin and the chart sandbox's alone");
for (const [name, answer] of [["a custom page", home], ["a document", document]]) {
  const policy = answer.headers["content-security-policy"] ?? "";
  assert.ok(/(?:^|; )frame-ancestors 'self'(?:;|$)/.test(policy) && /script-src 'nonce-[\w+/=]+';/.test(policy) && /frame-src [^;]*http:\/\/127\.0\.0\.1:\d+/.test(policy), `${name}: framed by Gallery's pages alone, its scripts by a nonce, its chart sandbox: ${policy}`);
}
assert.equal(kitByStamp.headers["content-security-policy"], undefined, "a kit file: no frame rule");
const font = await ask("/vendor/katex/fonts/KaTeX_Main-Regular.woff2");
assert.deepEqual([font.status, font.headers["content-type"]], [200, "font/woff2"]);
// Its picture, where its page names it (under the folder's base).
const pictureAt = /<img\b[^>]*\ssrc="([^"]+)"[^>]*\sdata-ge-src="assets\/a\.png"/.exec(document.body)?.[1] ?? /<img\b[^>]*\ssrc="([^"]*a\.png[^"]*)"/.exec(document.body)?.[1];
assert.ok(pictureAt?.startsWith(`${base}/`), `the picture under the folder's base: ${pictureAt}`);
const picture = await ask(pictureAt.replace(/&amp;/g, "&"));
assert.deepEqual([picture.status, picture.headers["content-type"]], [200, "image/png"]);
// Nothing else: 404; a path out of its folder refused, never resolved (encoded, dotted, a backslash, a drive, a NUL). An old
// workspace's document address (/generated/<slug>.html) the page that says so (410: src/server/app-routes.mjs oldAddressPage).
for (const pathname of ["/nope", "/kit/none.js", "/assets/", "/kit/..%2fpackage.json", "/kit/%2e%2e/%2e%2e/package.json", "/vendor/..%5c..%5cpackage.json", "/kit/C:%2fWindows%2fwin.ini", "/kit/runtime.js%00.css", `${base}/generated/abcdefghijklmnopqrstuvwxyz.html`]) {
  assert.equal((await ask(pathname)).status, 404, pathname);
}
assert.equal((await ask("/generated/none.html")).status, 410, "an old address: the page that says so");
// A backslash is a "/" to the URL (it is made canonical before the route reads it): never out of the folders.
assert.equal((await ask("/assets/..\\..\\..\\package.json")).status, 404);
// Another host (a page elsewhere whose name resolves to this machine): 403, before anything.
for (const pathname of ["/", `${base}/generated/${docId}.html`, pictureAt, "/kit/runtime.js", "/__gallery/workspace/info", "/pages/home"]) {
  assert.equal((await ask(pathname, { host: `evil.example:${port}` })).status, 403, pathname);
}
assert.equal((await ask(`${base}/generated/${docId}.html`, { host: `localhost:${port}` })).status, 200, "localhost:<port> is this server too");
// The workbench by that name is sent to 127.0.0.1, the origin Gallery's servers vouch for to show their drafts (app-routes.mjs toLoopback).
const byName = await ask("/?a=1", { host: `localhost:${port}` });
assert.deepEqual([byName.status, byName.headers.location, byName.headers["cache-control"]], [302, `http://127.0.0.1:${port}/?a=1`, "no-store"], "the workbench at localhost: sent to 127.0.0.1");

// Its announcement while it runs: this process, kind cli, its home the app root (a path never made).
const announcement = JSON.parse(fs.readFileSync(path.join(data, "server.json"), "utf8"));
assert.deepEqual([announcement.port, announcement.pid, announcement.kind, path.resolve(announcement.home)], [port, process.pid, "cli", path.resolve(internalWorkspace())]);

// The document's event stream: told of its change through the folder's watcher, once the file has settled.
const heard = [];
const events = http.get({ host: "127.0.0.1", port, path: `${base}/__gallery/events?slug=${docId}`, headers: { host: `127.0.0.1:${port}` } }, (response) => {
  assert.equal(response.headers["content-type"], "text/event-stream");
  response.setEncoding("utf8");
  response.on("data", (text) => heard.push(text));
});
events.on("error", () => {});
await until(() => heard.join("").includes("retry: 3000"), "the stream opened");
const reports = () => heard.join("").match(/data: report [a-f0-9]+/g)?.length ?? 0;
const reportsBefore = reports();
fs.writeFileSync(file, page("另一段话。"));
await until(() => reports() > reportsBefore, "the page told of its change");
assert.ok((await ask(`${base}/generated/${docId}.html`)).body.includes("另一段话。"));

// A package written in the asset folder is heard through the app host's watcher once it stands still: told to the document's page
// (its folder's stream: the runtimes' tellCatalog), its page made again. The same bytes again tell nothing.
{
  const stamps = () => [...heard.join("").matchAll(/data: components ([a-f0-9]{16})/g)].map((found) => found[1]);
  const said = stamps().length;
  assert.ok(said >= 1, "said as the stream opened");
  const pack = path.join(places.assets, "components", "local", "watched");
  const text = JSON.stringify({ id: "local/watched", apiVersion: 1, version: "1.0.0", name: { zh: "件", en: "Piece" }, description: { zh: "件", en: "Piece" }, parts: {} });
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, "component.json"), text);
  await until(() => stamps().length === said + 1, "the page told of the package");
  assert.notEqual(stamps().at(-1), stamps()[said - 1]);
  assert.ok((await ask(`${base}/generated/${docId}.html`)).body.includes('DocKit.describe({"id":"local/watched"'), "its page made again");
  fs.writeFileSync(path.join(pack, "component.json"), text);
  fs.rmSync(path.join(places.assets, "components", "local"), { recursive: true }); // the home page's blocks of Gallery's own stay
  await until(() => stamps().length === said + 2, "and of it gone");
  assert.equal(stamps().at(-1), stamps()[said - 1], "the catalog as it was");
}

// POST stop: checked as any change (the token), then answered; the server closes with the page's stream open, its announcement gone.
// A file uploaded and never imported: kept in the server's own folder of the system's temporary one
// (the test gives this process a temporary folder of its own), which goes when the server stops.
const uploadFolders = () => fs.readdirSync(tmpdir()).filter((name) => name.startsWith("gallery-uploads-"));
const uploaded = await ask("/__gallery/transfer/upload?name=notes.md", { method: "POST", headers: { origin: `http://127.0.0.1:${port}`, "x-gallery-token": info.token, "content-type": "application/octet-stream" }, body: "# 笔记\n" });
assert.equal(uploaded.status, 200, uploaded.body);
assert.equal(uploadFolders().length, 1, "the upload kept in the server's own folder");
assert.equal((await post("/__gallery/workspace/stop", {}, "wrong")).status, 403);
const stopping = Date.now();
assert.equal((await post("/__gallery/workspace/stop", {})).status, 200);
await until(() => exited === 1, "the process ended", 4000);
assert.ok(Date.now() - stopping < 2000, `stopped in ${Date.now() - stopping} ms with an event stream open`);
assert.equal(fs.existsSync(path.join(data, "server.json")), false, "its announcement taken away");
assert.deepEqual(uploadFolders(), [], "its uploads' folder removed, with the upload never imported");
assert.equal(fs.readFileSync(path.join(data, "last-port"), "utf8").trim(), String(port), "its port kept as the last");
events.destroy();

// The global places watched one folder at a time (Linux's way: src/server/watch.mjs watchGlobalPlaces): the asset folder's root,
// its pages/ and each page's folder, components/ all the way down, extensions/ and each extension's folder, as they come and go;
// settings.json and workbench.json of the data folder polled, each write told.
{
  const told = [];
  const polled = { settings: 0, workbench: 0 };
  const watcher = watchGlobalPlaces(places, { assets: (event, changed) => told.push([event, path.relative(places.assets, changed)]), settings: () => (polled.settings += 1), workbench: () => (polled.workbench += 1) }, { folders: true });
  // watchGlobalPlaces hands back its close alone: the folders it watches read of a watch of the asset folder made as it makes its
  // own (watchAssetFolder, one folder at a time), what it tells of them heard of its own.
  const same = watchAssetFolder(places.assets, () => {}, { folders: true });
  const folders = () => same.folders.map((name) => path.relative(places.assets, name)).sort();
  const blocks = HOME_CARDS.map((id) => path.join("components", ...id.split("/")));
  for (const wanted of ["", "pages", path.join("pages", "home"), "components", path.join("components", "gallery"), ...blocks]) assert.ok(folders().includes(wanted), `${wanted || "the root"} watched: ${folders().join(", ")}`);
  // A page's file written: told.
  fs.writeFileSync(homeFile, fs.readFileSync(homeFile, "utf8").replace("</main>", "<p>改了。</p>\n</main>"));
  await until(() => told.some(([event, name]) => event !== "unlink" && name === path.join("pages", "home", "page.html")), "a page's file written");
  // A new page's folder watched once it is there, its file told; taken away, no longer watched.
  fs.mkdirSync(path.join(places.assets, "pages", "shelf"), { recursive: true });
  await until(() => folders().includes(path.join("pages", "shelf")), "a new page's folder watched");
  fs.writeFileSync(path.join(places.assets, "pages", "shelf", "page.html"), "<!doctype html><main></main>");
  await until(() => told.some(([, name]) => name === path.join("pages", "shelf", "page.html")), "the new page's file written");
  fs.rmSync(path.join(places.assets, "pages", "shelf"), { recursive: true, force: true });
  await until(() => !folders().includes(path.join("pages", "shelf")), "a page's folder removed: no longer watched");
  // An extension's folder, where its sidebar.json is.
  fs.mkdirSync(path.join(places.assets, "extensions", "demo-ext"), { recursive: true });
  await until(() => folders().includes(path.join("extensions", "demo-ext")), "an extension's folder watched");
  fs.writeFileSync(path.join(places.assets, "extensions", "demo-ext", "sidebar.json"), "{}");
  await until(() => told.some(([, name]) => name === path.join("extensions", "demo-ext", "sidebar.json")), "an extension's file written");
  // components/ all the way down, a folder at a time, whatever each is yet.
  const packed = path.join("components", "local", "new-one");
  fs.mkdirSync(path.join(places.assets, packed, "images"), { recursive: true });
  await until(() => folders().includes(path.join(packed, "images")), "a package's folders watched as they come");
  fs.writeFileSync(path.join(places.assets, packed, "component.json"), "{}");
  await until(() => told.some(([, name]) => name === path.join(packed, "component.json")), "a package's file written");
  fs.rmSync(path.join(places.assets, "components", "local"), { recursive: true, force: true });
  await until(() => !folders().includes(path.join("components", "local")), "gone: no longer watched");
  // The data folder's two files, polled.
  fs.writeFileSync(places.settings, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(places.settings, "utf8")), touched: 1 }, null, 2)}\n`);
  await until(() => polled.settings > 0, "settings.json written: told");
  fs.writeFileSync(places.workbench, `${JSON.stringify({ version: 2, groups: [] })}\n`);
  await until(() => polled.workbench > 0, "workbench.json written: told");
  same.close();
  watcher.close();
}

fs.rmSync(web, { recursive: true, force: true });
console.log("production server (the app host) checked");
