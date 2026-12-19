import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { newsName } from "../../src/server/asset-news.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { liveReloadScript } from "../../src/server/page-scripts.mjs";
import { stampOfStat } from "../../src/render/media-ref.mjs";

// 图片更新's news of a file of a document's folder written again (5a-Q; docs/render.md "Live preview"): "asset new
// <name>=<stamp>" and "asset now <name>=<stamp>,…" name a file whatever its name holds. A space ends a word of the line, a comma
// a pair, an "=" a name: the server writes each name as a part of an address writes it (src/server/asset-news.mjs newsName,
// its slashes as they are), the page's live script (src/server/routes.mjs liveReloadScript) reads it back, so that a picture
// named "截图 1,a=b.svg" swaps where the page shows it. Against a folder's runtime (the news it sends) and the live script in
// jsdom (what the page makes of it): either side taken back fails it.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-asset-news-names-")));
const TOKEN = "e".repeat(32);
const NATIVE = "c5250c06-1b2a-4c3d-8e4f-5a6b7c8d9e0f";
const NAME = "截图 1,a=b.svg";
const REFERENCE = `assets/${NAME}`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>';

// ---------- the name as the line writes it ----------
assert.equal(newsName(REFERENCE), "assets/%E6%88%AA%E5%9B%BE%201%2Ca%3Db.svg", "a space, a comma, an = and Chinese written as an address writes them, its slash as it is");
assert.equal(newsName("assets/image-aaaaaaaaaaaa.png"), "assets/image-aaaaaaaaaaaa.png", "a name of Gallery's own as it was");
assert.equal(decodeURIComponent(newsName("assets/100%.png")), "assets/100%.png", "a % read back as it was");

// ---------- the page: what its live script makes of a line ----------
// A page served with the stamps it names its files by (`files`), its events stream a stub this test speaks through.
function livePage(files) {
  const streams = [];
  const dom = new JSDOM(`<!doctype html><html><head>${liveReloadScript("k3m5n7p9q2r4s6t8v1w3x5y7za", "v1", "c1", files)}</head><body><main class="doc-page"></main></body></html>`, {
    url: "http://127.0.0.1:8080/~fp-ffffffffffffffffffffffffff/generated/k3m5n7p9q2r4s6t8v1w3x5y7za.html",
    runScripts: "dangerously",
    beforeParse(window) {
      window.EventSource = class {
        constructor(url) {
          this.url = url;
          streams.push(this);
        }
        close() {}
      };
    },
  });
  const written = [];
  dom.window.addEventListener("doc-files-written", (event) => written.push(JSON.parse(JSON.stringify(event.detail.files))));
  const say = (line) => streams.at(-1).onmessage({ data: line });
  return { dom, written, say, stamps: () => JSON.parse(JSON.stringify(dom.window.__galleryAssets.stamps)) };
}
{
  const page = livePage({ [REFERENCE]: "old0old0old0", "assets/other.png": "aaaaaaaaaaaa" });
  page.say(`asset new ${newsName(REFERENCE)}=new1new1new1`);
  assert.deepEqual(page.written, [{ [REFERENCE]: "new1new1new1" }], "the file it names by its own name told written");
  page.say(`asset now ${newsName(REFERENCE)}=new2new2new2,${newsName("assets/other.png")}=bbbbbbbbbbbb`);
  assert.deepEqual(page.written.at(-1), { [REFERENCE]: "new2new2new2", "assets/other.png": "bbbbbbbbbbbb" }, "each pair of a line read");
  assert.deepEqual(page.stamps(), { [REFERENCE]: "new2new2new2", "assets/other.png": "bbbbbbbbbbbb" }, "the stamps it names them by now, nothing else");
  page.say("asset new assets/%E0%A4=cccccccccccc");
  assert.deepEqual(page.stamps()["assets/%E0%A4"], "cccccccccccc", "a name that does not decode read as it is");
  page.dom.window.close();
}

// ---------- the folder's runtime: the line it sends ----------
const root = path.join(temporary, "project");
await fs.mkdir(path.join(root, "memos", "assets"), { recursive: true });
await fs.writeFile(path.join(root, "memos", "doc.html"), `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:id" content="${NATIVE}">
<meta name="gallery:format" content="1">
<title>带截图的文档</title>
</head>
<body>
<main class="doc-page" data-doc-id="${NATIVE}">
  <header class="doc-header"><h1 class="doc-title">带截图的文档</h1></header>
  <p data-block-id="para0001">第一段。</p>
</main>
</body>
</html>
`);
const data = path.join(temporary, "data");
const id = `fp-${"f".repeat(25)}a`;
const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const docId = runtime.store().list().find((doc) => doc.path === "memos/doc.html")?.id;
  assert.ok(docId);
  await (await fetch(`${origin}/generated/${docId}.html`)).text(); // opened: told a Gallery document
  const until = async (test, what, ms = 5000) => {
    const end = Date.now() + ms;
    while (!(await test())) {
      if (Date.now() > end) throw new assert.AssertionError({ message: `timed out: ${what}` });
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  const listen = () => {
    const said = [];
    const controller = new AbortController();
    fetch(`${origin}/__gallery/events?slug=${docId}`, { signal: controller.signal }).then(async (response) => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) said.push(...decoder.decode(chunk, { stream: true }).split("\n\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)));
    }).catch(() => {});
    return { said, assets: () => said.filter((line) => line.startsWith("asset ")), stop: () => controller.abort() };
  };
  const reader = listen();
  await until(() => reader.said.length > 0, "listening");
  const file = path.join(root, "memos", "assets", NAME);
  await fs.writeFile(file, SVG);
  await runtime.noticed([`memos/assets/${NAME}`]);
  const stamp = stampOfStat(await fs.stat(file));
  await until(() => reader.assets().length > 0, "told once whole and quiet", 4000);
  assert.deepEqual(reader.assets(), [`asset new ${newsName(REFERENCE)}=${stamp}`], "one line, its name written so that the line holds it whole");
  const later = listen();
  await until(() => later.assets().length > 0, "a page that connects told");
  assert.deepEqual(later.assets(), [`asset now ${newsName(REFERENCE)}=${stamp}`]);
  // What the page makes of the lines the runtime sent: the file it names by its own name.
  const page = livePage({ [REFERENCE]: "old0old0old0" });
  page.say(reader.assets()[0]);
  page.say(later.assets()[0]);
  assert.deepEqual(page.written, [{ [REFERENCE]: stamp }], "told once, by its own name (the second line the same stamp)");
  page.dom.window.close();
  for (const each of [reader, later]) each.stop();
} finally {
  server.close();
  await runtime.close();
}

// ---------- a custom page's: "asset <name>=<stamp>", its name encoded as well (5a-Q) ----------
// A file of a custom page's assets/ written again is told its pages so too, by the app host (src/server/app-routes.mjs): its
// name as newsName writes it, so that a line break in it (a Mac's or a Linux's file may hold one) could never end the line and
// make what follows a message of the stream's own. A custom page's folder takes only names of a-z, A-Z, digits, dots, dashes
// and underscores (the old assets rule, shared/media.mjs NAME_RULE), which newsName writes as they are, so no line of it shows
// the difference: the source is read for it (every line of news that names a file, `<name>=<stamp>`, names it through
// newsName; the app host taken back fails it), and the server is heard telling one.
assert.equal(newsName("assets/a\nb\r.png"), "assets/a%0Ab%0D.png", "a line break written as an address writes it");
{
  const told = [];
  for (const name of ["app-routes.mjs", "folder-runtime.mjs"]) {
    const lines = (await fs.readFile(path.join(import.meta.dirname, "..", "..", "src", "server", name), "utf8")).split("\n");
    for (const [index, line] of lines.entries()) {
      if (!/\basset\b/.test(line)) continue;
      for (const match of line.matchAll(/\$\{((?:(?!\$\{)[^}])*)\}=\$\{/g)) told.push(`${name}:${index + 1} ${match[1]}`);
    }
  }
  assert.ok(told.length >= 3, `the lines of news found: ${told.join("; ")}`);
  assert.deepEqual(told.filter((each) => !/ newsName\(\w+\)$/.test(each)), [], "every file a line of news names, through newsName");
}
{
  const { startProductionServer } = await import("../../src/server/production.mjs");
  const NAMES = ["GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_DEFAULT_WORKSPACE"];
  const kept = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
  const quiet = { log() {}, warn() {}, info() {}, error() {} };
  const PAGE_NAME = "shot_1.svg";
  try {
    const base = path.join(temporary, "pages");
    const mine = path.join(base, "mine");
    await fs.mkdir(mine, { recursive: true });
    process.env.GALLERY_DATA_DIR = path.join(base, "data");
    process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
    process.env.GALLERY_DEFAULT_WORKSPACE = mine;
    const host = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    const controller = new AbortController();
    try {
      const origin = `http://127.0.0.1:${host.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const made = await fetch(`${origin}/__gallery/workspace/new-page`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify({ title: "带截图的页" }) });
      assert.equal(made.status, 200, "the custom page made");
      const slug = (await made.json()).page.slug;
      const folder = path.join(base, "assets", "pages", slug);
      assert.ok((await fs.stat(folder)).isDirectory(), `its folder ${folder}`);
      const said = [];
      fetch(`${origin}/__gallery/events?page=${slug}`, { signal: controller.signal }).then(async (response) => {
        const decoder = new TextDecoder();
        for await (const chunk of response.body) said.push(...decoder.decode(chunk, { stream: true }).split("\n\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)));
      }).catch(() => {});
      const end = Date.now() + 5000;
      while (said.length === 0 && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 25));
      await fs.mkdir(path.join(folder, "assets"), { recursive: true });
      const file = path.join(folder, "assets", PAGE_NAME);
      await fs.writeFile(file, SVG);
      const lines = () => said.filter((line) => line.startsWith("asset "));
      const told = Date.now() + 8000;
      while (lines().length === 0 && Date.now() < told) await new Promise((resolve) => setTimeout(resolve, 25));
      const stamp = stampOfStat(await fs.stat(file));
      assert.deepEqual(lines(), [`asset ${newsName(`assets/${PAGE_NAME}`)}=${stamp}`], "the app host: one line naming the custom page's file");
    } finally {
      controller.abort();
      await host.close();
    }
  } finally {
    for (const [name, value] of Object.entries(kept)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
console.log("Checked 图片更新's news of a file whose name holds a space, a comma, an = and Chinese: the folder's runtime names it encoded in asset new and asset now (newsName), the page's live script reads it back and swaps the file it names by its own name; a name of Gallery's own as it was, one that does not decode read as it is.");
