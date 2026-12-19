import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createUpdates } from "../../src/server/updates.mjs";

// Pages someone else wrote (src/server/updates.mjs; docs/workbench.md "Updated elsewhere"): what the record
// tells, by the text it last heard of each page and whose the write was; then the app host's stream told it of a custom page
// (src/server/app-routes.mjs). A folder's document is its runtime's (tests/unit/folder-review.mjs and the folder-data units).

{
  const told = [];
  const updates = createUpdates((key) => told.push(key));
  updates.know(["a", "b", "c", "@home"]);
  updates.seed("a", "v1");
  updates.seed("@home", "p1");
  assert.equal(updates.heard("a", "v1", false), false, "the text it took at the start: no update");
  assert.equal(updates.heard("a", "v2", false), true, "another text by someone else: told");
  assert.equal(updates.heard("a", "v2", false), false, "the same again: no update");
  assert.equal(updates.heard("a", "v3", true), false, "the reader's own write: never told");
  assert.equal(updates.heard("a", "v4", false), true, "and the next one by someone else is compared with the reader's");
  assert.equal(updates.heard("b", "x", false), true, "there at the start, not seeded yet (its take under way): heard as an update");
  assert.equal(updates.heard("c", "y", true), false, "the same, written by the reader: not told");
  assert.equal(updates.heard("new", "n1", false), false, "a page made since the start: none, whoever made it");
  assert.equal(updates.heard("new", "n2", false), true, "its next write by someone else: told");
  assert.equal(updates.heard("@home", "p2", false), true, "a custom page, by its key");
  assert.equal(updates.heard("a", null, false), false, "gone: forgotten");
  assert.equal(updates.heard("a", "v9", false), false, "back (restored, made again): new, no update");
  updates.seed("new", "zz");
  assert.equal(updates.heard("new", "n2", false), false, "a seed never overrides what was heard");
  assert.deepEqual(told, ["a", "a", "b", "new", "@home"]);
}

// The app host's routes (src/server/app-routes.mjs): its workbench stream told "updated @<slug>" of a custom page (the asset
// folder's pages/<slug>/) whose page.html someone else wrote, as its watcher of the asset folder tells it (watchGlobalPlaces; told
// here too, the two heard as one: the same text). Not for the same text again, page.json alone, a page made since the start on its
// first write; and no page's stream hearing it (a custom page's hears "page <version>"). A folder's document is its runtime's
// ("updated ~<folder id>/<doc id>": src/server/folder-runtime.mjs onUpdated, tests/unit/folder-review.mjs and the folder-data
// units). Its data and asset folders the test's own, put back after it.
{
  const kept = Object.fromEntries(["GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR"].map((name) => [name, process.env[name]]));
  const studio = mkdtempSync(path.join(tmpdir(), "updated-app-"));
  process.env.GALLERY_DATA_DIR = path.join(studio, "data");
  process.env.GALLERY_ASSETS_DIR = path.join(studio, "assets");
  let routes = null;
  try {
    const { createAppRoutes } = await import("../../src/server/app-routes.mjs");
    const { createPage, pageFiles } = await import("../../src/shared/pages.mjs");
    const { internalWorkspace } = await import("../../src/shared/gallery-paths.mjs");
    const appRoot = internalWorkspace();
    await createPage("board", "看板", { root: appRoot });
    const board = pageFiles("board", appRoot);
    assert.equal(path.dirname(board.folder), path.join(studio, "assets", "pages"), "a custom page of the asset folder's");
    routes = createAppRoutes({ token: "e".repeat(32), logger: { warn() {}, error() {}, info() {} }, announceServer: false });
    const PORT = 4997;
    const listen = (query, heard) => routes.handle({ url: `/__gallery/events?${query}`, method: "GET", headers: { host: `127.0.0.1:${PORT}` }, socket: { localPort: PORT }, on() {} }, { writeHead() {}, write: (text) => heard.push(text), end() {} }, () => {});
    const heard = [];
    const pageHeard = [];
    listen("workspace", heard);
    listen("page=board", pageHeard);
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const updated = () => heard.filter((text) => text.startsWith("data: updated ")).map((text) => text.slice("data: updated ".length).trim());
    // What the stream says within `ms` of `act` (the routes take a page's write after 120 ms of quiet).
    const after = async (act, ms = 800) => {
      heard.length = 0;
      await act();
      await sleep(ms);
      return updated();
    };
    await sleep(600); // the start's take of each custom page
    // Someone else's write of page.html: told once, by @<slug>; the page's own stream told its version, never updated.
    const page = (words) => readFileSync(board.html, "utf8").replace("</main>", `<p>${words}</p>\n</main>`);
    const written = page("Agent 加的。");
    assert.deepEqual(await after(() => {
      writeFileSync(board.html, written);
      routes.changed("change", board.html);
    }), ["@board"], "a custom page written by someone else");
    assert.ok(pageHeard.some((text) => text.startsWith("data: page ")) && !pageHeard.some((text) => text.startsWith("data: updated ")), "the page's stream hears its version, never updated");
    // The same text again (a watcher's second event, a write of the same bytes): no update.
    assert.deepEqual(await after(() => {
      writeFileSync(board.html, written);
      routes.changed("change", board.html);
    }), [], "the same text again");
    // Its page.json alone (a rename in the sidebar): no update.
    assert.deepEqual(await after(() => {
      writeFileSync(board.json, `${JSON.stringify({ ...JSON.parse(readFileSync(board.json, "utf8")), title: "看板二" }, null, 2)}\n`);
      routes.changed("change", board.json);
    }), [], "its page.json alone");
    // A page made after the start (gallery page new, the sidebar's 新建页面): no update; its next write by someone else is one.
    let shelf = null;
    assert.deepEqual(await after(async () => {
      shelf = await createPage("shelf", "书架", { root: appRoot });
      routes.changed("addDir", shelf.folder);
      routes.changed("add", shelf.html);
    }), [], "a page made");
    assert.deepEqual(await after(() => {
      writeFileSync(shelf.html, readFileSync(shelf.html, "utf8").replace("</main>", "<p>Agent 写好了。</p>\n</main>"));
      routes.changed("change", shelf.html);
    }), ["@shelf"], "and then written by someone else");
  } finally {
    await routes?.close();
    for (const [name, value] of Object.entries(kept)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(studio, { recursive: true, force: true, maxRetries: 5 });
  }
}

console.log("Checked the pages someone else wrote: a write that changed a page's text and was not the reader's told once by its key (@<slug> for a custom page), the reader's own write never, a page made since the start not on its first write, one gone forgotten; the app host's workbench stream told it of a custom page of the asset folder (an Agent's write of page.html), not for the same text again, page.json alone or a page's first write, the page's own stream hearing its version and never updated.");
