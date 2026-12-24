import "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";

// One runtime a folder (docs/folders.md "Before it is opened"; src/server/projects.mjs resolveFolder, resolveLoose): several requests for a
// folder just added, or for a file opened by itself, whose look at the disk takes them different times. One that looked longer than the
// first took to make the runtime made a second one (until 0.5.4): the first was closed by nothing and went on watching the folder.
// Counted by the watches of the disk still held, and that each request is answered of the one.

const home = process.env.GALLERY_DEFAULT_WORKSPACE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-one-runtime-")); // (none of the data folder: it cannot be added)
for (const [file, text] of [[path.join(home, "周报.md"), "# 周报\n"], [path.join(root, "a.md"), "# a\n"]]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const live = new Map(); // a folder -> its watches held
const held = (at, by) => live.set(at, (live.get(at) ?? 0) + by);
// (On Windows they are made in a thread of their own: src/server/watch-thread.mjs, told each to begin and to let go.)
const { postMessage } = Worker.prototype;
const roots = new Map();
Worker.prototype.postMessage = function told(message, ...rest) {
  if (message?.watch !== undefined && message.root) {
    roots.set(message.watch, path.resolve(message.root));
    held(roots.get(message.watch), 1);
  } else if (roots.has(message?.close)) held(roots.get(message.close), -1);
  return postMessage.call(this, message, ...rest);
};
const { watch } = fs;
fs.watch = (target, ...rest) => {
  const watcher = watch(target, ...rest);
  const at = path.resolve(String(target));
  held(at, 1);
  watcher.on("close", () => held(at, -1));
  return watcher;
};
// Each look at the folder's root takes longer than the one before.
const { stat } = fs.promises;
let looks = 0;
let slow = false;
fs.promises.stat = async (target, ...rest) => {
  if (slow && path.resolve(String(target)) === root) await sleep(150 * looks++);
  return stat(target, ...rest);
};
const { startProductionServer } = await import("../../src/server/production.mjs");
const server = await startProductionServer({ port: 0, web: null, signals: false, log: { log() {}, warn() {}, info() {}, error() {} } });
try {
  const origin = `http://127.0.0.1:${server.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  slow = true;
  const added = await (await fetch(`${origin}/__gallery/workspace/folder-add`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify({ path: root }) })).json();
  assert.ok(added.id, JSON.stringify(added));
  const answers = await Promise.all(Array.from({ length: 5 }, () => fetch(`${origin}/~${added.id}/__gallery/folder/level?view=documents&dir=`).then((response) => response.status)));
  assert.deepEqual(answers, [200, 200, 200, 200, 200]);
  assert.ok(looks > 2, `several looked at once (${looks})`);
  await sleep(300);
  assert.equal(live.get(root), 1, "one watch of the folder: one runtime");
} finally {
  Object.assign(fs, { watch });
  Worker.prototype.postMessage = postMessage;
  fs.promises.stat = stat;
  await server.close?.();
  await server.stop?.();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log("folder-one-runtime.mjs passed");
