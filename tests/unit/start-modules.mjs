import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import module from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startProductionServer } from "../../src/server/production.mjs";

// What the two processes load that every cold start waits for before the server's own is made (docs/internals.md "A cold start"):
// `gallery open` without a file (the desktop app runs it first) and the release's keeper (src/server/start.mjs without --worker). Each
// loaded nearly the whole server until 2026-12-25, about half a second each, one after the other, for next to nothing of it. Run
// here as they are run, each module they load written down (./fixtures/modules-loaded.mjs), so that a later import that brings the
// rest back fails here and not in a user's wait. The release's bundle is held to the same as it is built (src/cli/release-build.mjs).

const root = path.resolve(import.meta.dirname, "..", "..");
if (!module.registerHooks) console.log("What a cold start loads: not looked at, this Node has no module.registerHooks (22.15).");
else {
  const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-start-modules-")));
  // The modules of src/ that process loads: { status, out, files: Map(<path in the repository> → how many processes it had started) }.
  const loadedBy = async (args, env = {}) => {
    const list = path.join(temporary, "loaded.json");
    fs.rmSync(list, { force: true });
    const child = spawn(process.execPath, ["--import", pathToFileURL(path.join(import.meta.dirname, "fixtures", "modules-loaded.mjs")).href, ...args], {
      cwd: temporary, env: { ...process.env, NODE_OPTIONS: "", GALLERY_NO_BROWSER: "1", MODULES_LOADED: list, ...env }, windowsHide: true,
    });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => { out += text; });
    const status = await new Promise((resolve) => child.once("close", resolve));
    const files = new Map();
    for (const { url, started } of JSON.parse(fs.readFileSync(list, "utf8"))) {
      const file = url.startsWith("file:") ? path.relative(root, fileURLToPath(url)).split(path.sep).join("/") : url;
      if (file.startsWith("src/")) files.set(file, started);
    }
    return { status, out, files };
  };
  // Without the English words (src/shared/i18n/en.mjs, 476 KB, a table and little to run): each new thing of the interface adds to them.
  const kilobytes = (files) => Math.round([...files.keys()].filter((file) => file !== "src/shared/i18n/en.mjs").reduce((sum, file) => sum + fs.statSync(path.join(root, file)).size, 0) / 1024);

  // ---------- the keeper ----------
  // Its modules named one by one: it is there for as long as the server is, beside it. One that must be added is added here, once it
  // is known to be small and to import little.
  const keeper = await loadedBy([path.join(root, "src", "server", "start.mjs"), "--port", "1"], { MODULES_WORKER: "1" });
  assert.equal(keeper.status, 0, `the keeper ran its two servers and ended\n${keeper.out}`);
  assert.match(keeper.out, /the server ended \(exit 70\): starting it again in 1s/);
  assert.deepEqual([...keeper.files.keys()].sort(), [
    "src/server/file-threads.mjs", "src/server/start.mjs", "src/server/supervisor.mjs",
    ...["distribution", "files", "gallery-paths", "paths", "preview-server", "server-record", "service-location", "there", "user-directory", "versions"].map((name) => `src/shared/${name}.mjs`),
  ], "the keeper loads the supervisor and what that needs, none of the server's modules (src/server/start.mjs imports ./production.mjs in its --worker branch)");
  // It outlives its package (npm takes the old one away before the new one is there), so whatever it runs later is loaded by then.
  assert.deepEqual([...keeper.files].filter(([, started]) => started > 0), [], "nothing loaded once it has started a server");

  // ---------- gallery open ----------
  const bin = path.join(root, "src", "cli", "bin.mjs");
  // The modules only a file needs (./markdown-docs.mjs alone brings most of the server's).
  const FILES = ["src/cli/gallery-file.mjs", "src/cli/markdown-docs.mjs", "src/server/file-registry.mjs", "src/server/document-states.mjs", "src/server/folder-scan.mjs", "src/server/production.mjs"];
  const light = (files, what) => {
    assert.deepEqual(FILES.filter((file) => files.has(file)), [], `${what}: none of the modules a file needs (src/cli/open.mjs run())`);
    assert.ok(files.size <= 110 && kilobytes(files) <= 850, `${what} loads ${files.size} modules, ${kilobytes(files)} KB of source: what was added is loaded at every cold start and by every Agent's gallery open; import it where it is used\n${[...files.keys()].join("\n")}`);
  };
  // With no server there it stops where it would start one (GALLERY_NO_START), every module of the start loaded by then.
  const none = await loadedBy([bin, "open", "--no-browser", "--json"], { GALLERY_NO_START: "1" });
  assert.equal(JSON.parse(none.out.trim()).reason, "ports", none.out);
  light(none.files, "gallery open, no server there");
  const running = await startProductionServer({ port: 0, web: null, watch: false, signals: false, log: { log() {}, warn() {}, error: console.error } });
  try {
    const found = await loadedBy([bin, "open", "--no-browser", "--json"]);
    assert.equal(JSON.parse(found.out.trim()).port, running.port, found.out);
    light(found.files, "gallery open, the server there");
    // A file named: they are loaded (what is held above is seen by this way of looking).
    const file = path.join(temporary, "一篇.md");
    fs.writeFileSync(file, "# 一篇\n");
    const named = await loadedBy([bin, "open", file, "--no-browser", "--json"]);
    assert.equal(JSON.parse(named.out.trim()).ok, true, named.out);
    assert.ok(["src/cli/gallery-file.mjs", "src/cli/markdown-docs.mjs"].every((each) => named.files.has(each)), "a file named brings its modules");
    console.log(`Checked what a cold start loads before the server: the keeper ${keeper.files.size} modules (${kilobytes(keeper.files)} KB of source), nothing once it runs a server; gallery open without a file ${none.files.size} (${kilobytes(none.files)} KB), with one ${named.files.size}.`);
  } finally {
    await running.close();
  }
}
