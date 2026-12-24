import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The file id a document was given is on the disk before anything is answered with it (docs/folders.md "The registry's store"): a process
// ended by force the moment POST /__gallery/folder/locate has answered (a crash, a task killed) loses no id, and the
// next one answers the same. Until 0.5.4 the records were written to files.json a moment later, and the file came back with a new id, its
// history, its notes and its favorites those of a document that was no more. Each way a file is located by: taken in by itself while
// the folder is still read, known to the folder's news, opened by its path (a log).
//
// This file is both: the test, and with GALLERY_LOCATE_CHILD the process that answers and is ended.

const child = process.env.GALLERY_LOCATE_CHILD;
if (child) {
  const { root, id, file, held, end } = JSON.parse(child);
  const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
  const { readLevel } = await import("../../src/server/folder-scan.mjs");
  const runtime = createFolderRuntime({
    id, root, data: process.env.GALLERY_DATA_DIR, watch: false, logger: { warn() {}, info() {}, error() {} },
    read: held ? () => new Promise(() => {}) : readLevel,
  });
  await (held ? runtime.opened : runtime.ready);
  if (!held) fs.writeFileSync(path.join(root, ...file.split("/")), "# written a moment ago\n", { flag: "a" });
  const [status, body] = await runtime.answer("/__gallery/folder/locate", { path: file });
  fs.writeSync(1, `${JSON.stringify({ status, id: body.doc?.id ?? null, reason: body.reason })}\n`);
  if (end === "kill") process.kill(process.pid, "SIGKILL"); // nothing of its own runs any more: no close, no exit handler
  await runtime.close();
  process.exit(0);
}

const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-locate-killed-")));
const { newFolderId } = await import("../../src/core/ids.mjs");
const run = (asked, data) => new Promise((resolve, reject) => {
  const started = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    env: { ...process.env, GALLERY_LOCATE_CHILD: JSON.stringify(asked), GALLERY_DATA_DIR: data }, stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
  });
  let said = "";
  started.stdout.on("data", (chunk) => { said += chunk; });
  started.on("error", reject);
  started.on("close", (code, signal) => {
    try { resolve({ ...JSON.parse(said), code, signal }); } catch { reject(new Error(`no answer (code ${code}, ${signal}): ${said}`)); }
  });
});

for (const [name, file, held] of [["still being read", "a/new.md", true], ["read, a file just written", "a/later.md", false], ["opened by its path", "a/run.log", false]]) {
  const root = path.join(temporary, name.replace(/\W+/g, "-"), "folder");
  const data = path.join(path.dirname(root), "data");
  fs.mkdirSync(path.join(root, "a"), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(root, "a", "new.md"), "# new\n");
  const id = `fp-${newFolderId()}`;
  const first = await run({ root, id, file, held, end: "kill" }, data);
  assert.equal(first.status, 200, `${name}: ${JSON.stringify(first)}`);
  assert.match(first.id, /^[a-z2-7]{26}$/);
  assert.notEqual(first.code, 0, "ended by force, no moment to write anything after its answer");
  const second = await run({ root, id, file, held: false, end: "close" }, data);
  assert.equal(second.id, first.id, `${name}: the id answered is the file's still`);
}
console.log("locate-killed: a process ended the moment it answered a file's id has it kept: ok");
