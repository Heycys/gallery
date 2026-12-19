import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// 5a-F1 (old-files, the second leg): a Gallery document of a folder hears the component catalog as a page of the old runtime did.
// The catalog is the app host's (src/server/app-routes.mjs createCatalogWatch, the asset folder's components/ and the data folder's
// settings.json); a folder's page listens on its folder runtime's events (/~fp-<id>/__gallery/events, the live script projected
// there), so the app host hands each runtime what it tells its own pages (projects.mjs onCatalog → folder-runtime tellCatalog):
// "components <stamp> <ids>" and the settings line, and a page connecting is told the stamp and the settings in use (as
// routes.mjs tells its pages), for a page served a moment before a change. A Markdown document's page, which holds no instance and
// offers no block, hears none of it. Without them a document open in the workbench never followed a package added, changed or
// deleted, nor a switch of 设置 › 组件列表 (catalogHeard, packageGone, settingsShown…), and a page waiting for the change hung.
// The default look of every document (the data folder's appearance.json, 设置为全局默认) likewise: projects.mjs watches it and told
// the workspaces' runtimes alone, so a folder's open document kept its old look until read again (documentLookAll); each folder
// runtime now tells its open documents' pages their look ("look <word>", folder-runtime appearanceChanged).

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-catalog-"));
const data = path.join(base, "data");
const mine = path.join(base, "我的文档");
process.env.GALLERY_DATA_DIR = data;
process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
process.env.GALLERY_DEFAULT_WORKSPACE = mine;
process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
const quiet = { log() {}, warn() {}, info() {}, error: console.error };

await fs.mkdir(mine, { recursive: true });
await fs.writeFile(path.join(mine, "周报.html"), `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="6c1b8d2f-4e3a-4b7c-8d9e-2f3a4b5c6d7e">
<title>周报</title>
</head>
<body>
<main class="doc-page" data-doc-id="6c1b8d2f-4e3a-4b7c-8d9e-2f3a4b5c6d7e">
  <header class="doc-header"><h1 class="doc-title">周报</h1></header>
  <p>一段。</p>
</main>
</body>
</html>
`);
await fs.writeFile(path.join(mine, "笔记.md"), "# 笔记\n\n一段。\n");

const { startProductionServer } = await import("../../src/server/production.mjs");
const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
const streams = [];
try {
  const port = server.port;
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const folder = JSON.parse(readFileSync(path.join(data, "settings.json"), "utf8")).defaultFolder.id;
  const post = (pathname, body) => fetch(`${origin}${pathname}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
  const idOf = async (file) => {
    const answer = await post(`/~${folder}/__gallery/folder/locate`, { path: file });
    assert.equal(answer.status, 200, `${file} located`);
    return (await answer.json()).doc.id;
  };
  const [gallery, markdown] = [await idOf("周报.html"), await idOf("笔记.md")];

  // A page's event stream, its `data:` lines kept as they come.
  const listen = (docId) => new Promise((resolve, reject) => {
    const lines = [];
    const request = http.get({ host: "127.0.0.1", port, path: `/~${folder}/__gallery/events?slug=${encodeURIComponent(docId)}` }, (response) => {
      let rest = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        rest += chunk;
        const parts = rest.split("\n");
        rest = parts.pop();
        for (const line of parts) if (line.startsWith("data: ")) lines.push(line.slice(6));
      });
      resolve({ lines, close: () => request.destroy() });
    });
    request.on("error", (error) => (error.code === "ECONNRESET" ? null : reject(error)));
    streams.push(request);
  });
  const waitFor = async (check, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) if (check()) return true;
    return check();
  };
  const said = (stream, prefix) => stream.lines.filter((line) => line.startsWith(prefix));

  const page = await listen(gallery);
  const note = await listen(markdown);
  // Connected: the stamp and the settings in use.
  assert.ok(await waitFor(() => said(page, "components ").length === 1 && said(page, "settings ").length === 1), `a Gallery document's page told the catalog in use as it connects: ${JSON.stringify(page.lines)}`);
  const [stamp] = said(page, "components ")[0].slice("components ".length).split(" ");
  assert.ok(stamp, "a stamp");

  // A switch of 设置 › 组件列表 (the catalog taken at once, components/settings.json written): told with its new stamp and settings.
  const switched = await post("/__gallery/workspace/components", { id: "local/heard", hidden: true });
  assert.equal(switched.status, 200, await switched.text());
  assert.ok(await waitFor(() => said(page, "settings ").some((line) => line.split(" ")[1].split(",").includes("local/heard"))), `the settings line with the block hidden: ${JSON.stringify(page.lines)}`);
  assert.ok(await waitFor(() => said(page, "components ").some((line) => line.split(" ")[1] !== stamp)), `and the catalog's new stamp: ${JSON.stringify(page.lines)}`);

  // A package written to the asset folder's components/: the catalog's watcher takes it, its id told with the stamp.
  const heard = path.join(base, "assets", "components", "local", "heard");
  await fs.mkdir(heard, { recursive: true });
  await fs.writeFile(path.join(heard, "component.json"), JSON.stringify({ id: "local/heard", apiVersion: 1, version: "1.0.0", name: { zh: "听见", en: "Heard" }, description: { zh: "听见的", en: "What is heard" }, places: ["document"] }));
  assert.ok(await waitFor(() => said(page, "components ").some((line) => (line.split(" ")[2] ?? "").split(",").includes("local/heard")), 20000), `a package added: its id told: ${JSON.stringify(page.lines)}`);

  // The default look of every document written (设置为全局默认: writeGlobalLook's file): each open document's page told its look now.
  await fs.writeFile(path.join(data, "appearance.json"), `${JSON.stringify({ look: { width: "wide" } }, null, 2)}\n`);
  for (const [name, stream] of [["Gallery", page], ["Markdown", note]]) assert.ok(await waitFor(() => said(stream, "look ").some((line) => line.split(" ")[1].split("&").includes("width=wide"))), `a ${name} document's page told the new default look: ${JSON.stringify(stream.lines)}`);

  // A Markdown document's page: none of the catalog.
  assert.deepEqual([...said(note, "components "), ...said(note, "settings ")], [], `a Markdown page hears no catalog: ${JSON.stringify(note.lines)}`);
} finally {
  for (const request of streams) request.destroy();
  await server.close();
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a folder's Gallery documents hear the component catalog (5a-F1): told the stamp and the settings as a page connects, a switch of 设置 › 组件列表 and a package added told with the new stamp and the package's id (the app host's catalog handed each folder runtime); a Markdown page none of it; the default look of every document written, each open document's page told its look.");
