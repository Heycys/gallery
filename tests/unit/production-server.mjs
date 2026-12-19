import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

// The release's own server (src/server/production.mjs: node:http, the built workbench and the kit's files, no Vite), started
// from source in a process of its own, on a free port of GALLERY_TEST_PORTS ("4200-4260" when set; else 4240-4260), as the app
// host (its data folder, asset folder and 我的文档 its own; tests/unit/fixtures/production-app.mjs says what it checks).

const free = (port) => new Promise((resolve) => {
  const server = net.createServer();
  server.once("error", () => resolve(false));
  server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
});
const [, low, high] = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [null, "4240", "4260"];
let port = null;
for (let candidate = Number(high); candidate >= Number(low) && port === null; candidate--) if (await free(candidate)) port = candidate;
assert.ok(port, `no free port in ${low}-${high}`);

// An old user's data folder: a registry of before 2026-12-08 (workspaces.json, the migration's alone to read:
// src/migrations/legacy-registry.mjs) holding Gallery's own workspace in the data folder (<data>/workspace). The server's start
// leaves the registry as it is and makes nothing in <data>/workspace (G9: the fixture checks).
const oldRegistry = (data) => {
  mkdirSync(path.join(data, "workspace"), { recursive: true });
  writeFileSync(path.join(data, "workspace", "gallery.json"), `${JSON.stringify({ gallery: "workspace", version: 1 })}\n`);
  writeFileSync(path.join(data, "workspaces.json"), `${JSON.stringify({ version: 1, workspaces: [{ root: path.join(data, "workspace"), seen: "2026-12-01T00:00:00.000Z" }] })}\n`);
  return readFileSync(path.join(data, "workspaces.json"), "utf8");
};
// Each run in a process of its own, a temporary folder of its own (what the server leaves in the system's is seen there), its
// start making the default home page (GALLERY_NO_DEFAULT_HOME, which the unit tests run with, unset for it), the machine's
// registry and its data folder a folder of its own.
// A variable given as undefined is taken away.
const runFixture = (fixture, given, temporary) => {
  const env = { ...process.env, PORT: String(port), GALLERY_NO_DEFAULT_HOME: "", ...given, ...Object.fromEntries(["TMPDIR", "TEMP", "TMP"].map((name) => [name, temporary])) };
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete env[name];
  const run = spawnSync(process.execPath, [path.join(import.meta.dirname, "fixtures", fixture)], { encoding: "utf8", env, timeout: 120_000 });
  assert.equal(run.status, 0, `${fixture}: ${run.stdout}${run.stderr}`);
};

// The app host (5a-F3): its data folder, asset folder, 我的文档 and recycle bin the test's own
// (tests/unit/fixtures/production-app.mjs says what it checks).
{
  const studio = mkdtempSync(path.join(tmpdir(), "production-app-"));
  const temporary = path.join(studio, "temp");
  mkdirSync(temporary);
  const data = path.join(studio, "data");
  const registry = oldRegistry(data);
  try {
    runFixture("production-app.mjs", { GALLERY_DATA_DIR: data, GALLERY_ASSETS_DIR: path.join(studio, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(studio, "我的文档"), GALLERY_SYSTEM_TRASH: path.join(studio, "trash") }, temporary);
    assert.equal(readFileSync(path.join(data, "workspaces.json"), "utf8"), registry, "the old registry left as it was: the server's start registered no workspace");
  } finally {
    rmSync(studio, { recursive: true, force: true, maxRetries: 5 });
  }
}

console.log("Checked the release's server (src/server/production.mjs) as the app host: no <data>/workspace made, 我的文档 registered and no workspace, the default home page made in the asset folder as it starts (its two cards, its mark in settings.json, served with its first-open note), the workbench's page never kept and its assets kept for good, the kit's files by their path and by their stamp, KaTeX's fonts, a folder's Gallery document's page and its picture under the folder's base; 404 for anything else, an old address the page that says so (410), a path leaving its folder refused, another host refused (403); its announcement while it runs, its home the app root; the document's page told of its change through the folder's watcher and of a package written in the asset folder; POST stop checked by the token, then ending it within 2 s with an event stream open, its announcement and its uploads' folder gone and its port kept; and the global places watched one folder at a time (Linux's way): the asset folder's pages, extensions and components as they come and go, settings.json and workbench.json polled.");
