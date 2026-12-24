// Usage: node tests/probes/registry-store-older.mjs <the unpacked package of a published older version> [--port 5350]
//
// What an older Gallery (0.5.3 or before, its records in files.json) does on a data folder whose records were moved into files.db
// (src/server/registry-store.mjs), and the store on a data folder an older Gallery's server is using. The real published package,
// run by hand before a release that changes either side:
//  1. the older one makes a data folder (a folder added, notes asked for, a file opened by itself); the store moves it in;
//  2. the older one's commands, then its server, on that folder: what each says and its exit code. Held: files.db and the
//     renamed files byte for byte as they were, the folder in each files.json's place, no second registry begun anywhere;
//  3. the older one's server running on a data folder not moved yet: the store reads it (`only` "older"), moves nothing; with the
//     server stopped, it moves it.
// Everything is in a temporary folder with all of Gallery's roots; the processes it starts are ended by their own numbers.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openRegistryStore, openRegistryStoreSync } from "../../src/server/registry-store.mjs";

const [given] = process.argv.slice(2);
if (!given || given.startsWith("--")) throw new Error("the unpacked package's folder, please (see the top of this file)");
const port = Number(process.argv[process.argv.indexOf("--port") + 1] || 0) || 5350;
const unpacked = path.resolve(given);
const { version } = JSON.parse(fs.readFileSync(path.join(unpacked, "package.json"), "utf8"));
const bin = path.join(unpacked, "bin", "gallery.mjs");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-store-older-"));
const at = (...names) => path.join(base, ...names);
const data = at("data");
const env = {
  ...process.env, GALLERY_DATA_DIR: data, GALLERY_ASSETS_DIR: at("assets"), GALLERY_DEFAULT_WORKSPACE: at("home"), GALLERY_CACHE_DIR: at("cache"), CLAUDE_CONFIG_DIR: at("claude"), CODEX_HOME: at("codex"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "en",
};
for (const name of ["home", "project"]) fs.mkdirSync(at(name));
fs.writeFileSync(at("project", "a.md"), "# A\n\nWords and [[b]].\n");
fs.writeFileSync(at("project", "b.md"), "# B\n\nMore.\n");
fs.writeFileSync(at("alone.md"), "# Alone\n\nBy itself.\n");

const lines = (text) => text.trim().split(/\r?\n/).slice(0, 5).map((line) => `     ${line.slice(0, 200)}`).join("\n");
const command = (...args) => {
  const done = spawnSync(process.execPath, [bin, ...args], { cwd: base, env: { ...env, GALLERY_NO_START: "1" }, encoding: "utf8", timeout: 60_000, windowsHide: true });
  console.log(`  $ gallery ${args.map((each) => path.basename(each)).join(" ")}  -> ${done.status ?? done.signal}\n${lines(done.stdout + done.stderr)}`);
  return done;
};
// The older one's server: { said(), ended(), stop() }, once it answers or has ended.
async function serve() {
  let said = "";
  let code = null;
  const child = spawn(process.execPath, [bin, "serve", "--port", String(port)], { cwd: base, env, windowsHide: true });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  child.on("exit", (status, signal) => (code = status ?? signal));
  let up = false;
  for (const until = Date.now() + 60_000; Date.now() < until && code === null && !up;) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    up = await fetch(`http://127.0.0.1:${port}/__gallery/workspace/info`).then((answer) => answer.ok, () => false);
  }
  return {
    said: () => said, ended: () => code, up,
    async stop() {
      let record = null;
      try {
        record = JSON.parse(fs.readFileSync(path.join(data, "server.json"), "utf8"));
      } catch {}
      for (const pid of new Set([record?.pid, record?.keeper?.pid ?? record?.keeper, child.pid])) {
        if (Number.isInteger(pid) && pid !== process.pid) try { process.kill(pid); } catch {}
      }
      for (let tries = 0; tries < 50 && await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false); tries++) await new Promise((resolve) => setTimeout(resolve, 100));
    },
  };
}
// files.db and all that has files.json in its name, each with its bytes.
const kept = () => {
  const found = {};
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (/^files\./.test(entry.name)) found[path.relative(data, full)] = entry.isDirectory() ? `a folder: ${fs.readdirSync(full)}` : fs.readFileSync(full).toString("base64");
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(data);
  return found;
};
const quiet = { warn: (line) => console.log(`  ${line}`) };
const all = (store) => store.shards().flatMap((shard) => [...store.read(shard)].map(([id, record]) => `${id} ${record.relativePath}`)).sort();

let server = null;
try {
  console.log(`\n== a data folder ${version} made`);
  command("folder", "add", at("project"));
  command("notes", at("project", "a.md"));
  command("notes", at("alone.md"));

  console.log(`\n== ${version}'s server runs on it, and the store is opened`);
  server = await serve();
  assert.ok(server.up, `its server started: ${server.said()}`);
  const before = kept();
  let store = await openRegistryStore({ data, logger: quiet });
  console.log(`  only: ${store.only}; ${all(store).length} records read`);
  assert.equal(store.only, "older");
  const records = all(store);
  assert.ok(records.length >= 2);
  await assert.rejects(store.write({ remove: ["x"] }), (error) => {
    console.log(lines(error.message));
    return error.code === "OLDER";
  });
  await store.close();
  assert.deepEqual(Object.keys(kept()).sort(), Object.keys(before).sort(), "nothing moved, nothing made");
  await server.stop();

  console.log("\n== its server stopped: moved");
  store = openRegistryStoreSync({ data, logger: quiet });
  assert.equal(store.only, null);
  for (const record of records) assert.ok(all(store).includes(record), record);
  await store.close();
  const moved = kept();
  console.log(Object.keys(moved).map((name) => `     ${name}`).join("\n"));

  console.log(`\n== ${version}'s commands on the moved folder`);
  for (const args of [["folder", "list"], ["status"], ["notes", at("project", "a.md")], ["read", at("project", "a.md")], ["history", at("project", "b.md")], ["notes", at("alone.md")], ["folder", "add", at("home")]]) command(...args);
  assert.deepEqual(kept(), moved, "files.db, the renamed files and the folders in their places as they were");

  console.log(`\n== ${version}'s server on the moved folder`);
  server = await serve();
  await new Promise((resolve) => setTimeout(resolve, 2000));
  console.log(`  ${server.up ? "answers" : "does not answer"}, exit ${server.ended()}\n${lines(server.said())}`);
  await server.stop();
  const after = kept();
  assert.deepEqual(Object.fromEntries(Object.keys(moved).map((name) => [name, after[name]])), moved, "as they were");
  assert.deepEqual(Object.keys(after).filter((name) => !(name in moved)), [], "no second registry");
  store = openRegistryStoreSync({ data, logger: { warn: (line) => assert.fail(line) } });
  for (const record of records) assert.ok(all(store).includes(record), record);
  await store.close();
  console.log(`\n${version}: ok`);
} finally {
  await server?.stop();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
