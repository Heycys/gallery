import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { globalLookFile } from "../../src/shared/workspace-look.mjs";

// The default look of every document changed (appearance.json, 设置为全局默认) while a folder's runtime is still opening
// (main-fixes; docs/folders.md "Scanning"): projects.mjs's watch of the file (fs.watchFile, a StatWatcher) tells every runtime
// it holds, and holds one from the moment it is made, before its store is open (createFolderRuntime returns at once, `opened`
// after). A page's stream is a listener of the runtime from its first byte (the events route adds it before it waits for
// `opened`: a page that reconnects as the runtime is made again), so the runtime looked its document up in a store that was not
// there yet (known → factsOf → store.recordOf of null), and the TypeError thrown out of the StatWatcher's listener ended the whole
// server ("Preview server exited (1)" in a scenario). Now: nothing thrown, its pages told the look once it is open (the change
// never dropped: one telling for every change meanwhile, of what appearance.json says then); a closed runtime tells nothing.
// The window is made by hand here: the events request handed to the runtime in the same turn it is made, the change told in
// that turn too, before its store opens.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-opening-look-")));
const TOKEN = "f".repeat(32);
const root = path.join(temporary, "project");
await fs.mkdir(root, { recursive: true });
await fs.writeFile(path.join(root, "笔记.md"), "# 笔记\n\n一段。\n");
await fs.mkdir(path.dirname(globalLookFile()), { recursive: true });
// (appearance.json of the process's data folder: put back as it was at the end, for the files tests/unit/run.mjs runs after this one.)
const lookBefore = await fs.readFile(globalLookFile(), "utf8").catch(() => null);
const data = path.join(temporary, "data");
const id = `fp-${"g".repeat(25)}a`;
const state = path.join(data, "folders", id.slice(3));
const quiet = { warn() {}, info() {}, log() {} };
const make = () => createFolderRuntime({ id, root, state, data, watch: false, token: TOKEN, logger: quiet });

// The document's id, as the folder's registry keeps it (a first runtime read the folder whole, its registry written as it closed).
let docId = null;
{
  const first = make();
  try {
    await first.ready;
    docId = first.store().list().find((doc) => doc.path === "笔记.md")?.id ?? null;
  } finally {
    await first.close();
  }
}
assert.ok(docId, "the Markdown file known");

// A page's stream as the runtime's events route takes it: a request and a response of its own, its `data:` lines kept.
const stream = (slug) => {
  const lines = [];
  const closers = [];
  const request = { method: "GET", url: `/__gallery/events?slug=${slug}`, headers: { host: "127.0.0.1:9" }, socket: { localPort: 9 }, on: (name, fn) => (name === "close" ? closers.push(fn) : null) };
  const response = {
    destroyed: false,
    writeHead() {},
    write(chunk) { for (const part of String(chunk).split("\n\n")) if (part.startsWith("data: ")) lines.push(part.slice(6)); return true; },
    end() { this.destroyed = true; },
  };
  return { request, response, lines, looks: () => lines.filter((line) => line.startsWith("look ")), close: () => { response.destroyed = true; for (const fn of closers) fn(); } };
};
const waitFor = async (check, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (check()) return true;
  return check();
};
const failed = [];
const next = (error) => failed.push(error);

// ---------- told while opening: nothing thrown, its page told once it is open ----------
{
  const runtime = make();
  const page = stream(docId);
  try {
    void runtime.handle(page.request, page.response, next); // (synchronous up to its wait for `opened`: a listener already)
    assert.equal(runtime.store(), null, "the store not open yet: the window this test is about");
    writeFileSync(globalLookFile(), `${JSON.stringify({ look: { width: "wide" } }, null, 2)}\n`);
    assert.doesNotThrow(() => runtime.appearanceChanged(), "a change told while the runtime opens: nothing thrown (it ended the server)");
    writeFileSync(globalLookFile(), `${JSON.stringify({ look: { width: "narrow" } }, null, 2)}\n`);
    assert.doesNotThrow(() => runtime.appearanceChanged(), "and a second one");
    await runtime.opened;
    assert.ok(await waitFor(() => page.looks().length > 0), `its page told the look once the runtime is open: ${JSON.stringify(page.lines)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(page.looks().length, 1, `one telling for the changes meanwhile: ${JSON.stringify(page.lines)}`);
    assert.ok(page.looks()[0].split(" ")[1].split("&").includes("width=narrow"), `the look appearance.json says once it is open: ${page.looks()[0]}`);
    // Open: told at once, as before.
    writeFileSync(globalLookFile(), `${JSON.stringify({ look: { width: "wide" } }, null, 2)}\n`);
    runtime.appearanceChanged();
    assert.ok(await waitFor(() => page.looks().length === 2 && page.looks()[1].split(" ")[1].split("&").includes("width=wide")), `an open runtime's page told at once: ${JSON.stringify(page.lines)}`);
    assert.deepEqual(failed, [], "the events route answered");
  } finally {
    page.close();
    await runtime.close();
  }
  // Closed: nothing told, nothing thrown.
  const before = page.lines.length;
  assert.doesNotThrow(() => runtime.appearanceChanged(), "a closed runtime told: nothing thrown");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(page.lines.length, before, "and nothing told");
}

// ---------- closed while opening: the telling put off never comes ----------
{
  const runtime = make();
  const page = stream(docId);
  void runtime.handle(page.request, page.response, next);
  assert.equal(runtime.store(), null, "the store not open yet");
  assert.doesNotThrow(() => runtime.appearanceChanged());
  await runtime.close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(page.looks(), [], `closed before it opened: no look told: ${JSON.stringify(page.lines)}`);
}

if (lookBefore === null) await fs.rm(globalLookFile(), { force: true });
else await fs.writeFile(globalLookFile(), lookBefore);

console.log("Checked a folder runtime told the default look changed while it is still opening (main-fixes): nothing thrown out to the server's watch of appearance.json (a page's stream a listener before the store is open: known() read a store of null, the TypeError ended the server), its page told once it is open, one telling for the changes meanwhile, of the look appearance.json says then; an open runtime's pages told at once; a closed one, and one closed before it opened, tells nothing.");
