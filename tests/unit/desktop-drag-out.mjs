import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { secretName } from "../../src/server/folder-names.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// Files dragged out of a desktop window (0.5.2; docs/desktop.md "Dragging files out"), the parts that need no Electron:
// desktop/main/drag-out.cjs's checks of the paths a page gives (in a registered folder by their text before the disk is asked,
// links followed one at a time and held to the registry, no hidden part, no secret's name, a regular file or a folder, at most 500),
// its copy of the server's SECRET_NAME, the registry it reads (folders.json, version 2 alone), the left button it follows, and the two
// calls (who may ask, a start only with the button held and only one at a time, nothing started while testing). The window itself:
// desktop/tests/drag-out.mjs.

const require = createRequire(import.meta.url);
const drag = require("../../desktop/main/drag-out.cjs");
const temporary = removedAtExit(await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-desktop-drag-out-"))));
const windows = process.platform === "win32";

// ---------- the secrets' names: the server's, written again here ----------
assert.equal(drag.SECRET_NAME.source, /^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|p12|pfx|jks|keystore))$/i.source, "the copy's pattern");
const names = [".env", ".env.local", ".ENV", ".npmrc", ".netrc", ".pypirc", "id_rsa", "id_ed25519", "ID_DSA", "server.pem", "a.key", "x.p12", "y.PFX", "z.jks", "w.keystore", "notes.md", "env", "id_rsa.pub", "pem", "计划.md", "a.pem.md", ".gitignore", "key", ".envrc"];
for (const name of names) assert.equal(drag.SECRET_NAME.test(name), secretName(name), `${name}: the shell and the server agree`);
assert.ok(drag.SECRET_NAME.test("id_rsa") && !drag.SECRET_NAME.test("id_rsa.pub"), "a private key is, its public half is not");

// ---------- the registry ----------
assert.deepEqual(drag.rootsOf(JSON.stringify({ version: 2, folders: [{ id: "a", root: "C:\\Users\\me\\Documents\\Gallery" }, { id: "b", root: "D:\\notes" }] }), "win32"), ["C:\\Users\\me\\Documents\\Gallery", "D:\\notes"]);
assert.deepEqual(drag.rootsOf(`\uFEFF${JSON.stringify({ version: 2, folders: [{ id: "a", root: "/Users/me/notes" }] })}`, "darwin"), ["/Users/me/notes"], "a byte order mark first");
assert.deepEqual(drag.rootsOf(JSON.stringify({ version: 2, folders: [{ root: "D:\\no-id" }, { id: "x", root: "relative" }, { id: "y", root: 3 }, { id: "z", root: "E:\\kept" }] }), "win32"), ["E:\\kept"], "entries with no id or no whole path left out");
assert.equal(drag.rootsOf(JSON.stringify({ version: 1, folders: [{ id: "a", root: "D:\\notes" }] }), "win32"), null, "another version: none");
assert.equal(drag.rootsOf(JSON.stringify({ folders: [{ id: "a", root: "D:\\notes" }] }), "win32"), null, "no version: none");
assert.equal(drag.rootsOf("{not json", "win32"), null, "not JSON: none");
assert.equal(drag.rootsOf("", "win32"), null);
assert.equal(drag.readRoots(path.join(temporary, "no-data")), null, "no folders.json: none");
await fs.mkdir(path.join(temporary, "data"), { recursive: true });
await fs.writeFile(path.join(temporary, "data", "folders.json"), JSON.stringify({ version: 2, folders: [{ id: "f1", root: path.join(temporary, "root") }] }));
assert.deepEqual(drag.readRoots(path.join(temporary, "data")), [path.join(temporary, "root")], "read from the data folder");

// ---------- the paths, on a disk of the test's (no disk asked outside the registered folders) ----------
// The fake disk: `entries` maps a path (lower case) to "file", "dir" or { link: target }; anything asked outside `allowed` throws.
const fakeDisk = (entries, allowed) => {
  const asked = [];
  const inside = (file) => allowed.some((root) => file.toLowerCase() === root.toLowerCase() || file.toLowerCase().startsWith(`${root.toLowerCase()}\\`));
  return {
    asked,
    lstat: (file) => {
      asked.push(file);
      if (!inside(file)) throw new Error(`the disk was asked of ${file}`);
      const entry = entries[file.toLowerCase()];
      if (!entry) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return { isSymbolicLink: () => typeof entry === "object", isDirectory: () => entry === "dir", isFile: () => entry === "file" };
    },
    readlink: (file) => entries[file.toLowerCase()].link,
    realpath: (file) => {
      asked.push(file);
      if (!inside(file)) throw new Error(`the disk was asked of ${file}`);
      if (!entries[file.toLowerCase()]) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return file;
    },
  };
};
const ROOT = "D:\\Notes\\项目";
const OTHER = "E:\\共享笔记";
const NAS = "\\\\nas\\share\\团队";
const disk = fakeDisk({
  "d:\\notes\\项目\\计划 草稿.md": "file",
  "d:\\notes\\项目\\资料": "dir",
  "d:\\notes\\项目\\资料\\图.png": "file",
  "d:\\notes\\项目\\捷径": { link: "D:\\Notes\\项目\\资料" },
  "d:\\notes\\项目\\外链": { link: "C:\\Users\\me\\AppData" },
  "d:\\notes\\项目\\网链": { link: "\\\\attacker\\share" },
  "d:\\notes\\项目\\别栏": { link: "E:\\共享笔记" },
  "d:\\notes\\项目\\藏": { link: "D:\\Notes\\项目\\.git" },
  "d:\\notes\\项目\\.git": "dir",
  "d:\\notes\\项目\\.git\\config": "file",
  "d:\\notes\\项目\\管道": "pipe",
  "e:\\共享笔记\\周报.md": "file",
  "\\\\nas\\share\\团队\\纪要.md": "file",
}, [ROOT, OTHER, NAS]);
const roots = [ROOT, OTHER, NAS];
const win = (files) => drag.checkDragOut(files, { platform: "win32", roots, lstat: disk.lstat, readlink: disk.readlink, realpath: disk.realpath });
assert.deepEqual(win(["D:\\Notes\\项目\\计划 草稿.md"]), { files: ["D:\\Notes\\项目\\计划 草稿.md"] }, "a file of a registered folder, a Chinese name with a space");
assert.deepEqual(win(["D:\\Notes\\项目\\资料"]), { files: ["D:\\Notes\\项目\\资料"] }, "a folder of it");
assert.deepEqual(win(["d:/notes/项目/计划 草稿.md"]), { files: ["D:\\Notes\\项目\\计划 草稿.md"] }, "another case and forward slashes: the same folder (Windows takes either), its root as registered");
assert.deepEqual(win(["D:\\Notes\\项目\\捷径\\图.png"]), { files: ["D:\\Notes\\项目\\资料\\图.png"] }, "through a link in the folder to the folder: the real path");
assert.deepEqual(win(["D:\\Notes\\项目\\别栏\\周报.md"]), { files: ["E:\\共享笔记\\周报.md"] }, "a link into another registered folder");
assert.deepEqual(win(["\\\\nas\\share\\团队\\纪要.md"]), { files: ["\\\\nas\\share\\团队\\纪要.md"] }, "a folder registered on a NAS drags as Explorer's");
assert.deepEqual(win(["D:\\Notes\\项目\\计划 草稿.md", "D:\\Notes\\项目\\资料", "E:\\共享笔记\\周报.md"]), { files: ["D:\\Notes\\项目\\计划 草稿.md", "D:\\Notes\\项目\\资料", "E:\\共享笔记\\周报.md"] }, "two files and a folder at once");
assert.deepEqual(win(["D:\\Notes\\项目\\资料", "D:\\Notes\\项目\\资料\\图.png", "D:\\Notes\\项目\\资料"]), { files: ["D:\\Notes\\项目\\资料"] }, "each once, a file in a folder of them going with the folder");
const before = disk.asked.length;
assert.deepEqual(win(["C:\\Users\\me\\AppData\\Roaming\\x.json"]), { refused: "outside", name: "x.json" }, "in no registered folder");
assert.deepEqual(win(["\\\\别人\\共享\\x.md"]), { refused: "outside", name: "x.md" }, "another machine's share");
assert.deepEqual(win(["D:\\Notes\\项目\\..\\..\\Windows\\win.ini"]), { refused: "outside", name: "win.ini" }, "up and out by ..");
assert.deepEqual(win(["D:\\Notes\\项目"]), { refused: "outside", name: "项目" }, "the registered folder itself (its column's head is not dragged out)");
assert.deepEqual(win(["D:\\Notes\\项目2\\a.md"]), { refused: "outside", name: "a.md" }, "a folder whose name only starts the same");
assert.equal(disk.asked.length, before, "none of them asked of the disk");
assert.deepEqual(win(["D:\\Notes\\项目\\外链\\x.json"]), { refused: "outside", name: "x.json" }, "a link in the folder leading out of every registered folder");
assert.deepEqual(win(["D:\\Notes\\项目\\网链\\x.md"]), { refused: "outside", name: "x.md" }, "a link to another machine's share");
assert.ok(!disk.asked.some((file) => /appdata|attacker/i.test(file)), "their targets never asked of the disk");
assert.deepEqual(win(["\\\\?\\D:\\Notes\\项目\\a.md"]), { refused: "device", name: "a.md" }, "a device's path");
assert.deepEqual(win(["D:\\Notes\\项目\\a.md:secret"]), { refused: "device", name: "a.md:secret" }, "an alternate data stream");
assert.deepEqual(win(["D:\\Notes\\项目\\NUL"]), { refused: "device", name: "NUL" }, "a reserved name");
assert.deepEqual(win(["\\\\nas\\share\\团队\\a.md:x"]), { refused: "device", name: "a.md:x" }, "a stream on a share too");
assert.deepEqual(win(["D:\\Notes\\项目\\没有.md"]), { refused: "missing", name: "没有.md" }, "gone");
assert.deepEqual(win(["D:\\Notes\\项目\\计划 草稿.md\\x"]), { refused: "missing", name: "x" }, "a file taken for a folder");
assert.deepEqual(win(["D:\\Notes\\项目\\管道"]), { refused: "kind", name: "管道" }, "neither a file nor a folder");
for (const name of ["id_rsa", "a.pem", ".env", "server.KEY"]) assert.equal(win([`D:\\Notes\\项目\\${name}`]).refused, "secret", `${name}: a secret's name (.env too: said as a secret, not only hidden)`);
assert.deepEqual(win(["D:\\Notes\\项目\\.obsidian\\app.json"]), { refused: "hidden", name: "app.json" }, "in a hidden folder");
assert.deepEqual(win(["D:\\Notes\\项目\\.git\\config"]), { refused: "hidden", name: "config" });
assert.deepEqual(win(["D:\\Notes\\项目\\藏\\config"]), { refused: "hidden", name: "config" }, "through a link into a hidden folder: by its real path");
assert.deepEqual(win(["D:\\Notes\\项目\\计划 草稿.md", "D:\\Notes\\项目\\id_rsa"]), { refused: "secret", name: "id_rsa" }, "one refused: all of them, and which");
assert.deepEqual(win(Array.from({ length: 501 }, (_, at) => `D:\\Notes\\项目\\${at}.md`)), { refused: "many" }, "more than 500");
assert.equal(win(Array.from({ length: 500 }, () => "D:\\Notes\\项目\\计划 草稿.md")).files?.length, 1, "500: checked (the same one once)");
assert.deepEqual(win([]), { refused: "none" });
assert.deepEqual(win("D:\\Notes\\项目\\计划 草稿.md"), { refused: "none" }, "not a list");
assert.deepEqual(win([42]), { refused: "path", name: "" });
assert.deepEqual(win([`D:\\Notes\\项目\\${"长".repeat(4100)}`]).refused, "path", "longer than 4096");
assert.deepEqual(drag.checkDragOut(["D:\\Notes\\项目\\计划 草稿.md"], { platform: "win32", roots: null, lstat: disk.lstat, readlink: disk.readlink, realpath: disk.realpath }), { refused: "registry" }, "no registry this app reads: nothing");
assert.equal(drag.dragOutRefusal("D:\\Notes\\项目\\id_rsa", { platform: "win32", roots, lstat: disk.lstat, readlink: disk.readlink, realpath: disk.realpath }), "secret");
assert.equal(drag.dragOutRefusal("D:\\Notes\\项目\\计划 草稿.md", { platform: "win32", roots, lstat: disk.lstat, readlink: disk.readlink, realpath: disk.realpath }), null);
// macOS: any case and NFC (the disk takes either); Linux: as written.
const macDisk = { lstat: (file) => ({ isSymbolicLink: () => false, isDirectory: () => !file.endsWith(".md"), isFile: () => file.endsWith(".md") }), readlink: () => "", realpath: (file) => file };
assert.deepEqual(drag.checkDragOut(["/users/me/NOTES/cafe\u0301.md"], { platform: "darwin", roots: ["/Users/me/notes"], ...macDisk }).files, ["/Users/me/notes/cafe\u0301.md"], "macOS: another case, decomposed: in the folder");
assert.equal(drag.checkDragOut(["/users/me/NOTES/a.md"], { platform: "linux", roots: ["/Users/me/notes"], ...macDisk }).refused, "outside", "Linux: as written");

// ---------- the same on this machine's disk: a junction (Windows, no privilege needed) or a symbolic link ----------
const root = path.join(temporary, "root");
const outside = path.join(temporary, "outside");
await fs.mkdir(path.join(root, "资料"), { recursive: true });
await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
await fs.mkdir(outside, { recursive: true });
await fs.writeFile(path.join(root, "计划 草稿.md"), "# 计划\n");
await fs.writeFile(path.join(root, "资料", "表.csv"), "a,b\n");
await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
await fs.writeFile(path.join(root, "server.pem"), "x");
await fs.writeFile(path.join(outside, "x.md"), "# x\n");
await fs.symlink(path.join(root, "资料"), path.join(root, "捷径"), "junction");
await fs.symlink(outside, path.join(root, "出口"), "junction");
const real = (files) => drag.checkDragOut(files, { roots: drag.readRoots(path.join(temporary, "data")) });
assert.deepEqual(real([path.join(root, "计划 草稿.md"), path.join(root, "资料")]), { files: [path.join(root, "计划 草稿.md"), path.join(root, "资料")] }, "this disk: a file and a folder");
assert.deepEqual(real([path.join(root, "捷径", "表.csv")]), { files: [path.join(root, "资料", "表.csv")] }, "this disk: through a junction in the folder, the real path");
assert.equal(real([path.join(root, "出口", "x.md")]).refused, "outside", "this disk: a junction leading out");
assert.equal(real([path.join(root, ".obsidian", "app.json")]).refused, "hidden");
assert.equal(real([path.join(root, "server.pem")]).refused, "secret");
assert.equal(real([path.join(outside, "x.md")]).refused, "outside");
assert.equal(real([path.join(root, "没有.md")]).refused, "missing");
if (windows) assert.deepEqual(real([path.join(root, "计划 草稿.md").toUpperCase()]).files, [path.join(root, "计划 草稿.md")], "this disk: the path in another case (Windows), handed out as the disk spells it");
// Windows' short names (8.3, on a volume that makes them: C: by default): GIT~1 for .git, ENV~1 for .env, ID_ED2~1 for id_ed25519
// are the same files; the page's text hides the long name, so the long one the disk gives (realpath.native) is checked too
// (2026-12-21 review: the three were handed out before).
if (windows) {
  await fs.mkdir(path.join(root, ".git"), { recursive: true });
  await fs.writeFile(path.join(root, ".git", "config"), "[core]\n");
  await fs.writeFile(path.join(root, ".env"), "KEY=x\n");
  await fs.writeFile(path.join(root, "id_ed25519"), "x\n");
  const { execFileSync } = await import("node:child_process");
  const listing = execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/d", "/c", "dir", "/x", "/a", root], { encoding: "utf8" });
  const shortOf = (long) => listing.split(/\r?\n/).map((line) => new RegExp(`\\s(\\S*~\\d+\\S*)\\s+${long.replace(/[.]/g, "\\.")}$`).exec(line.trimEnd())?.[1]).find(Boolean) ?? null;
  const shorts = { ".git": shortOf(".git"), ".env": shortOf(".env"), id_ed25519: shortOf("id_ed25519") };
  if (shorts[".git"]) assert.deepEqual(real([path.join(root, shorts[".git"], "config")]), { refused: "hidden", name: "config" }, `this disk: ${shorts[".git"]}\\config, .git's short name: hidden by its long one`);
  if (shorts[".env"]) assert.equal(real([path.join(root, shorts[".env"])]).refused, "secret", `this disk: ${shorts[".env"]}, .env's short name: a secret by its long one`);
  if (shorts.id_ed25519) assert.equal(real([path.join(root, shorts.id_ed25519)]).refused, "secret", `this disk: ${shorts.id_ed25519}, id_ed25519's short name`);
  if (!shorts[".git"]) console.log(`desktop-drag-out: no short names on the volume of ${root} (8.3 off): the short-name checks skipped`);
}

// ---------- the left button ----------
let held = false;
const after = (mouse) => (held = drag.leftHeldAfter(mouse, held));
assert.equal(after({ type: "mouseMove", modifiers: [] }), false, "a move with nothing held");
assert.equal(after({ type: "mouseDown", button: "left", modifiers: ["leftbuttondown"] }), true, "pressed");
assert.equal(after({ type: "mouseMove", modifiers: ["leftButtonDown"] }), true, "moved, held (any case)");
assert.equal(after({ type: "mouseLeave", modifiers: ["leftbuttondown", "shift"] }), true, "out of the window, held");
assert.equal(after({ type: "mouseDown", button: "right", modifiers: ["leftbuttondown", "rightbuttondown"] }), true, "a right press while held");
assert.equal(after({ type: "mouseUp", button: "right", modifiers: ["leftbuttondown"] }), true, "the right let go: the left still held");
assert.equal(after({ type: "mouseUp", button: "left", modifiers: ["leftbuttondown"] }), false, "the left let go");
assert.equal(after({ type: "mouseMove", modifiers: [] }), false);
assert.equal(after({ type: "mouseDown", button: "left", modifiers: [] }), true);
assert.equal(after({ type: "mouseMove", modifiers: [] }), false, "a move saying nothing is held: let go out of the window");
assert.equal(drag.leftHeldAfter(null, true), true, "no event: as it was");
assert.equal(drag.leftHeldAfter({ type: "mouseWheel" }, true), true, "an event with no modifiers: as it was");

// ---------- the two calls ----------
function shell({ test = false, platform = "win32", trusted = () => true, clock = { now: 0 }, roots: given = [ROOT], on = disk } = {}) {
  const handlers = new Map();
  const lines = [];
  const app = Object.assign(new EventEmitter(), { getFileIcon: async (file) => ({ isEmpty: () => file.endsWith("计划 草稿.md") === false && file.endsWith(".md"), file }) });
  const started = [];
  const contents = Object.assign(new EventEmitter(), {
    id: 7,
    startDrag(item) {
      started.push(item);
      if (contents.during) contents.during();
    },
  });
  drag.registerDragOut({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, app, webContents: { getAllWebContents: () => [contents] },
    nativeImage: { createFromDataURL: (url) => ({ isEmpty: () => false, url }) }, trusted, data: "unused", log: (line) => lines.push(line), test, platform,
    readFile: () => JSON.stringify({ version: 2, folders: given.map((each, at) => ({ id: `f${at}`, root: each })) }),
    lstat: on.lstat, readlink: on.readlink, realpath: on.realpath, now: () => clock.now,
  });
  const event = { sender: contents };
  return {
    handlers, lines, started, contents, clock, event,
    prepare: (paths) => handlers.get("desktop:prepare-file-drag")(event, paths),
    start: (id) => handlers.get("desktop:start-file-drag")(event, id),
    press: () => contents.emit("before-mouse-event", {}, { type: "mouseDown", button: "left", modifiers: ["leftbuttondown"] }),
    release: () => contents.emit("before-mouse-event", {}, { type: "mouseUp", button: "left", modifiers: [] }),
  };
}
{
  const one = shell();
  assert.deepEqual([...one.handlers.keys()].sort(), ["desktop:prepare-file-drag", "desktop:start-file-drag"]);
  const ready = await one.prepare(["D:\\Notes\\项目\\计划 草稿.md", "D:\\Notes\\项目\\资料"]);
  assert.ok(typeof ready.id === "string" && ready.id.length >= 16, "prepared: an id");
  assert.deepEqual(ready.paths, ["D:\\Notes\\项目\\计划 草稿.md", "D:\\Notes\\项目\\资料"], "…and the real paths");
  assert.deepEqual(await one.start(ready.id), { refused: "button" }, "the button not held: no start");
  one.press();
  assert.deepEqual(await one.start("another"), { refused: "stale" }, "another id: no start");
  assert.deepEqual(await one.start(ready.id), { ended: true }, "held: started, over (Windows answers once the drag is over)");
  assert.equal(one.started.length, 1);
  assert.deepEqual(one.started[0].files, ready.paths, "the system's drag carries the real paths");
  assert.equal(one.started[0].file, ready.paths[0], "…its first as `file` too");
  assert.ok(one.started[0].icon && !one.started[0].icon.isEmpty(), "…and an icon (the file's)");
  assert.deepEqual(await one.start(ready.id), { refused: "stale" }, "one start a prepare");
  assert.ok(one.lines.some((line) => line === "drag-out: 2 item(s) handed to the system's drag"), "logged, no path in it");
  // A start asked again while the system's drag runs (Windows: startDrag returns at its end, IPC answered in its loop): its prepare
  // was taken by the first, so nothing starts twice.
  // The window never sees the button let go after a system's drag (the system had the mouse): taken as let go, a new press needed.
  const again = await one.prepare(["D:\\Notes\\项目\\资料"]);
  assert.deepEqual(await one.start(again.id), { refused: "button" }, "after a system's drag, no start until the button is pressed again");
  one.press();
  let nested = null;
  one.contents.during = () => { nested = one.start(again.id); };
  assert.deepEqual(await one.start(again.id), { ended: true });
  assert.deepEqual(await nested, { refused: "stale" }, "the same start again, inside the drag: refused");
  one.contents.during = null;
}
{
  // The other window's start, made while the first's drag still ran: refused busy (a start of its own, watched as it was made).
  const handlers = new Map();
  const app = Object.assign(new EventEmitter(), { getFileIcon: async () => ({ isEmpty: () => false }) });
  const first = Object.assign(new EventEmitter(), { id: 1, startDrag() { first.during?.(); } });
  const second = Object.assign(new EventEmitter(), { id: 2, startDrag() {} });
  drag.registerDragOut({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, app, webContents: { getAllWebContents: () => [first] },
    nativeImage: { createFromDataURL: () => ({ isEmpty: () => false }) }, trusted: () => true, data: "unused", log: () => {}, platform: "win32",
    readFile: () => JSON.stringify({ version: 2, folders: [{ id: "f", root: ROOT }] }), lstat: disk.lstat, readlink: disk.readlink, realpath: disk.realpath,
  });
  app.emit("web-contents-created", {}, second);
  const prepare = (sender, paths) => handlers.get("desktop:prepare-file-drag")({ sender }, paths);
  const start = (sender, id) => handlers.get("desktop:start-file-drag")({ sender }, id);
  const press = (sender) => sender.emit("before-mouse-event", {}, { type: "mouseDown", button: "left", modifiers: ["leftbuttondown"] });
  const mine = await prepare(first, ["D:\\Notes\\项目\\计划 草稿.md"]);
  const theirs = await prepare(second, ["D:\\Notes\\项目\\资料"]);
  press(first);
  press(second);
  let during = null;
  first.during = () => { during = start(second, theirs.id); };
  assert.deepEqual(await start(first, mine.id), { ended: true });
  assert.deepEqual(await during, { refused: "busy" }, "a start while another drag of the system's is on: refused");
  first.during = null;
  assert.deepEqual(await start(second, mine.id), { refused: "stale" }, "a window's prepare is its own");
}
{
  // Who may ask; what is refused; macOS; the 60 s; testing.
  const untrusted = shell({ trusted: () => false });
  assert.deepEqual(await untrusted.prepare(["D:\\Notes\\项目\\计划 草稿.md"]), { refused: "sender" }, "a document's frame, or the file at the top: refused");
  assert.deepEqual(await untrusted.start("x"), { refused: "sender" });
  const refusing = shell();
  assert.deepEqual(await refusing.prepare(["D:\\Notes\\项目\\计划 草稿.md", "C:\\Users\\me\\AppData\\x.json"]), { refused: "outside", name: "x.json" });
  assert.ok(refusing.lines.some((line) => line === "drag-out: refused (outside), 2 item(s)") && !refusing.lines.some((line) => /AppData|计划/.test(line)), "the refusal logged without the paths", JSON.stringify(refusing.lines));
  assert.deepEqual(await refusing.prepare(Array.from({ length: 600 }, () => "D:\\Notes\\项目\\计划 草稿.md")), { refused: "many" }, "more than 500");
  assert.deepEqual(await shell({ roots: [] }).prepare(["D:\\Notes\\项目\\计划 草稿.md"]), { refused: "outside", name: "计划 草稿.md" }, "a registry with no folder");
  const mac = shell({ platform: "darwin", roots: ["/Users/me/notes"], on: macDisk });
  const macReady = await mac.prepare(["/Users/me/notes/a.md"]);
  mac.press();
  assert.deepEqual(await mac.start(macReady.id), { started: true }, "macOS: answered as it starts");
  const late = shell();
  const lateReady = await late.prepare(["D:\\Notes\\项目\\计划 草稿.md"]);
  late.press();
  late.clock.now = 60_001;
  assert.deepEqual(await late.start(lateReady.id), { refused: "stale" }, "prepared more than 60 s ago");
  const released = shell();
  const releasedReady = await released.prepare(["D:\\Notes\\项目\\计划 草稿.md"]);
  released.press();
  released.release();
  assert.deepEqual(await released.start(releasedReady.id), { refused: "button" }, "let go before the start");
  const testing = shell({ test: true });
  const testReady = await testing.prepare(["D:\\Notes\\项目\\计划 草稿.md", "D:\\Notes\\项目\\捷径"]);
  testing.press();
  assert.deepEqual(await testing.start(testReady.id), { refused: "testing" }, "testing: no system drag");
  assert.equal(testing.started.length, 0, "…startDrag never called");
  assert.ok(testing.lines.includes("drag-out: testing, the system's drag not started: 2 item(s): D:\\Notes\\项目\\计划 草稿.md | D:\\Notes\\项目\\资料"), "…the log says what it would have carried", JSON.stringify(testing.lines));
  // The icon: the file's; none (empty, or the system has none): the app's, then the one written here.
  const icons = shell();
  const iconReady = await icons.prepare(["E:\\共享笔记\\周报.md"]);
  void iconReady;
  const noIcon = new Map();
  const bareApp = Object.assign(new EventEmitter(), { getFileIcon: async () => { throw new Error("no icon"); } });
  const bare = Object.assign(new EventEmitter(), { id: 3, startDrag(item) { bare.item = item; } });
  drag.registerDragOut({
    ipcMain: { handle: (name, handler) => noIcon.set(name, handler) }, app: bareApp, webContents: { getAllWebContents: () => [bare] },
    nativeImage: { createFromDataURL: (url) => ({ isEmpty: () => false, url }) }, trusted: () => true, data: "unused", log: () => {}, platform: "win32",
    readFile: () => JSON.stringify({ version: 2, folders: [{ id: "f", root: ROOT }] }), lstat: disk.lstat, readlink: disk.readlink, realpath: disk.realpath,
  });
  const bareReady = await noIcon.get("desktop:prepare-file-drag")({ sender: bare }, ["D:\\Notes\\项目\\计划 草稿.md"]);
  bare.emit("before-mouse-event", {}, { type: "mouseDown", button: "left", modifiers: [] });
  await noIcon.get("desktop:start-file-drag")({ sender: bare }, bareReady.id);
  assert.ok(/^data:image\/png;base64,iVBOR/.test(bare.item?.icon?.url ?? ""), "no icon from the system: the drag's own (a PNG)");
  // A registry that does not read: nothing.
  const broken = new Map();
  drag.registerDragOut({
    ipcMain: { handle: (name, handler) => broken.set(name, handler) }, app: Object.assign(new EventEmitter(), { getFileIcon: async () => ({ isEmpty: () => false }) }),
    nativeImage: { createFromDataURL: () => ({ isEmpty: () => false }) }, trusted: () => true, data: "unused", log: () => {}, platform: "win32",
    readFile: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); }, lstat: disk.lstat, readlink: disk.readlink, realpath: disk.realpath,
  });
  assert.deepEqual(await broken.get("desktop:prepare-file-drag")({ sender: { id: 9 } }, ["D:\\Notes\\项目\\计划 草稿.md"]), { refused: "registry" }, "no folders.json: nothing dragged out");
}

console.log("desktop-drag-out: ok");
