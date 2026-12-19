import "./workspace-env.mjs";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

// Exercise the real file/cache path with a stand-in compiler and dialog, never launch a window or PowerShell.
// A fresh instance keeps the fake executable out of later units running in this same process.
const { pickFolder, prepareFolderPicker } = await import("../../src/server/folder-picker.mjs?dialog-test");
const windows = { platform: "win32", env: {} };
const chosen = "D:\\项目 & $mine\\一 [2]";
const start = process.cwd();
const title = '选择 & "$path"';
const original = childProcess.execFile;
const stat = fs.stat;
const calls = [];
let compiled;
let reply = "cancel";
try {
  childProcess.execFile = (file, args, options, done) => {
    const name = path.basename(file);
    calls.push({ name, args, options });
    assert.equal(options.windowsHide, true);
    assert.ok(!options.shell);
    assert.ok(!args.join(" ").includes(title) && !args.join(" ").includes(start));
    if (name === "csc.exe") {
      compiled = path.join(options.cwd, "GalleryPick.exe");
      fs.writeFile(compiled, "the compiled helper").then(() => done(null, "", ""), done);
      return;
    }
    assert.ok(file === compiled || name === "powershell.exe");
    if (name === "GalleryPick.exe" && reply === "blocked") throw Object.assign(new Error("not launched"), { syscall: "spawn GalleryPick.exe", code: "EPERM" });
    done(null, reply === "blocked" ? "cancel" : reply, "");
  };
  syncBuiltinESMExports();
  await prepareFolderPicker({ ...windows, env: { GALLERY_FOLDER_PICKER: "cancel" } });
  await prepareFolderPicker({ platform: "darwin", env: {} });
  assert.equal(calls.length, 0);

  await Promise.all([prepareFolderPicker(windows), prepareFolderPicker(windows)]);
  assert.deepEqual(calls.map(({ name }) => name), ["csc.exe"], "opening the card prepares at most once and never opens a dialog");
  const first = pickFolder({ ...windows, title, start });
  assert.deepEqual(await pickFolder(windows), { ok: false, reason: "busy" });
  assert.deepEqual(await first, { ok: false, reason: "cancel" });
  assert.equal(calls.at(-1).options.env.GALLERY_PICK_TITLE, title);
  assert.equal(calls.at(-1).options.env.GALLERY_PICK_START, start);

  reply = "ok|" + chosen;
  assert.deepEqual(await pickFolder(windows), { ok: true, path: chosen });
  assert.equal(calls.at(-1).options.env.GALLERY_PICK_START, "");
  reply = "error|80004005";
  assert.equal((await pickFolder(windows)).reason, "failed");
  assert.deepEqual(calls.map(({ name }) => name), ["csc.exe", "GalleryPick.exe", "GalleryPick.exe", "GalleryPick.exe"], "no recompile, no second dialog on cancel or error");

  // A disconnected drive must not hold up showing a dialog in which another drive can be selected.
  fs.stat = (file, ...args) => file === start ? new Promise(() => {}) : stat(file, ...args);
  reply = "cancel";
  assert.equal((await pickFolder({ ...windows, start })).reason, "cancel");
  assert.equal(calls.at(-1).options.env.GALLERY_PICK_START, "");
  fs.stat = stat;
  await fs.writeFile(compiled, "changed since the build");
  reply = "ok|" + chosen + "\r\n";
  assert.deepEqual(await pickFolder({ ...windows, title, start }), { ok: true, path: chosen });
  assert.equal(calls.at(-1).name, "powershell.exe", "a replaced program is not run");
  assert.ok(calls.at(-1).options.env.GALLERY_PICK_SOURCE.includes("FOS_PICKFOLDERS"));
  reply = "ok|relative";
  assert.equal((await pickFolder(windows)).reason, "failed");

  const restricted = await import("../../src/server/folder-picker.mjs?blocked-dialog-test");
  reply = "blocked";
  const preparation = restricted.prepareFolderPicker(windows);
  assert.equal((await restricted.pickFolder(windows)).reason, "cancel");
  await preparation;
  assert.deepEqual(calls.slice(-3).map(({ name }) => name), ["csc.exe", "GalleryPick.exe", "powershell.exe"], "an immediate click joins the build and can fall back on a launch refusal");
} finally {
  fs.stat = stat;
  childProcess.execFile = original;
  syncBuiltinESMExports();
}
console.log("Checked Windows folder picker preparation, reuse, busy, cancel, default folder, paths and fallback.");
