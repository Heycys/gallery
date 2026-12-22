"use strict";
// Files dragged out of a Gallery window into another program (0.5.2; docs/desktop.md "Dragging files out"). The sidebar's drag stays
// the page's own (pointer events, its ghost) inside the window; once the pointer leaves the window with the button held, the page hands
// it to the system: the files themselves, as Explorer and Finder drag them (a Gallery document its .html, a Markdown note its .md, a
// folder whole). Two calls of the page's (preload.cjs prepareFileDrag, startFileDrag), each answered only to the top page of a Gallery
// window (index.cjs askedBy):
//   prepare(paths)  as the drag starts: each path checked here (checkDragOut) and the icon of the system's drag made ready; answers
//                   { id, paths: the real paths } (kept 60 s for this window alone) or { refused, name? };
//   start(id)       as the pointer leaves the window: the system's drag of those files begins (webContents.startDrag), only while
//                   the left button is held in that window (before-mouse-event; a drag begun on Windows with the button already up
//                   drops at once on whatever is under the pointer, a chat's window among them), one at a time. Windows answers
//                   { ended: true } once the drag is over (startDrag returns then: DoDragDrop's own loop); macOS { started: true } at once
//                   (the system never says when it ends); { refused } when nothing began.
// What a path must be (checkDragOut; pure but for the disk it reads, tests/unit/desktop-drag-out.mjs holds it):
//   - in a folder of the registry (<data folder>/folders.json, version 2: the server's src/shared/folders.mjs), compared by its text
//     first (Windows: any case; macOS: any case, NFC), before anything is asked of the disk: a page's script can hand out the files of
//     the person's folders alone, never C:\Users\me\AppData's; a registry that does not read (missing, another version) hands out
//     nothing. A network path is no reason by itself (a folder the person registered on a NAS drags as Explorer's), a device's path and
//     an alternate data stream are (open.cjs pathRefusal, its "format" not asked);
//   - links (symbolic links, junctions) followed one part at a time, each target held to the registry by its text before the disk is
//     asked anything of it; what is handed out is the real path as the disk spells it (realpath.native: a short name such as GIT~1
//     read as its long one, .git, and checked again): a regular file or a folder, there now;
//   - no part of it under its folder hidden (a dot first: .git/config, .obsidian/…) and its name no secret's (SECRET_NAME: .env, a
//     private key), by its path and by its real path: what the server never gives a page the words of (a peek, a search, 「[[」:
//     src/server/folder-peek.mjs refusedPath), the system's drag does not hand out either; Explorer does, from 在文件夹中显示;
//   - at most 500 of them, each at most 4096 characters; one refused refuses them all, and says which.
// While testing (GALLERY_DESKTOP_TEST=1) no system drag ever starts (it would drop the files on whatever window of the person's is under
// the pointer): the log says what would have been dragged.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathRefusal } = require("./open.cjs");
const { quiet } = require("./log.cjs");

/** Items a drag hands out at most. */
const MOST_FILES = 500;
const LONGEST_PATH = 4096;
/** How long a prepared drag is kept for start (ms). */
const KEPT_FOR = 60_000;
const LINKS = 32;
/** The registry's version this app reads (src/shared/folders.mjs FOLDERS_VERSION). */
const FOLDERS_VERSION = 2;
/**
 * Files that hold a secret by their name: src/server/folder-names.mjs SECRET_NAME, written here (this module is CommonJS and ships in
 * app.asar) and held equal to it by tests/unit/desktop-drag-out.mjs.
 */
const SECRET_NAME = /^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|p12|pfx|jks|keystore))$/i;
const secretName = (name) => SECRET_NAME.test(String(name));
const hiddenPart = (part) => part.startsWith(".") && part !== "." && part !== "..";
// A 16×16 grey page, the drag's icon when the system gives none (startDrag takes no empty one).
const FALLBACK_ICON = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIklEQVR4nGNgoCZoaGj4TwzGawAhMGrAqAEjxQCKMhM5AAAoiuxkDLQyHQAAAABJRU5ErkJggg==";

const pathsFor = (platform) => (platform === "win32" ? path.win32 : path.posix);

/** A whole path as two of them are compared: resolved, NFC, backslashes on Windows; lower case on Windows and macOS (src/shared/folders.mjs folderKey). */
function keyOf(file, platform) {
  const resolved = pathsFor(platform).resolve(file).normalize("NFC");
  const key = platform === "win32" ? resolved.replaceAll("/", "\\") : resolved;
  return platform === "win32" || platform === "darwin" ? key.toLowerCase() : key;
}

/** The names of `file` under `root` (both whole paths, compared as keys: lower case where the disk takes either), or null when it is not in it (the root itself is not). */
function partsUnder(root, file, platform) {
  const sep = platform === "win32" ? "\\" : "/";
  const top = keyOf(root, platform);
  const key = keyOf(file, platform);
  const prefix = top.endsWith(sep) ? top : top + sep;
  if (!key.startsWith(prefix) || key.length === prefix.length) return null;
  return key.slice(prefix.length).split(sep).filter(Boolean);
}

/** The registered folder `file` is in, by its text: { root, parts } (parts: its names under it, as keys), or null. */
function folderOf(file, roots, platform) {
  for (const root of roots) {
    const parts = partsUnder(root, file, platform);
    if (parts) return { root, parts };
  }
  return null;
}

/** The roots the registry `text` (<data folder>/folders.json) lists, or null when it reads as no registry this app knows (not JSON, another version). */
function rootsOf(text, platform = process.platform) {
  let stored = null;
  try {
    stored = JSON.parse(String(text ?? "").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!stored || typeof stored !== "object" || stored.version !== FOLDERS_VERSION || !Array.isArray(stored.folders)) return null;
  const paths = pathsFor(platform);
  return stored.folders.filter((entry) => typeof entry?.id === "string" && typeof entry.root === "string" && entry.root.length <= LONGEST_PATH && paths.isAbsolute(entry.root)).map((entry) => entry.root);
}

/** The registry's roots read from the data folder `data`, or null (missing, unreadable, another version). */
function readRoots(data, { platform = process.platform, readFile = fs.readFileSync } = {}) {
  try {
    return rootsOf(readFile(path.join(data, "folders.json"), "utf8"), platform);
  } catch {
    return null;
  }
}

/**
 * Why `file`'s text alone makes it no path to hand out, or null: "path" (not a whole path of this machine), "device" (a device's path,
 * a reserved name, an alternate data stream). A network path (\\server\share\…) is held to the rest of the rules, not refused: the
 * registry decides (open.cjs pathRefusal, whose "network" and "format" this does not take).
 */
function shapeRefusal(file, platform) {
  if (typeof file !== "string" || !file || file.length > LONGEST_PATH || /[\0\r\n]/.test(file)) return "path";
  const said = pathRefusal(file, platform);
  if (said === null || said === "format") return null;
  if (said !== "network" || platform !== "win32") return said;
  const share = /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.exec(file);
  if (!share) return "path";
  const again = pathRefusal(`C:\\${file.slice(share[0].length)}`, platform);
  return again === null || again === "format" ? null : again;
}

/** Why the names under a folder `parts` (keys) are none to hand out: "secret" (the last one a secret's name: .env says so, not only hidden),
 * "hidden" (a part with a dot first), or null. */
const partsRefusal = (parts) => (secretName(parts.at(-1) ?? "") ? "secret" : parts.some(hiddenPart) ? "hidden" : null);

/**
 * One path checked (the module's head): { file: its real path } or { refused: "path" | "device" | "outside" (in no registered folder,
 * or a link leading out of them) | "hidden" | "secret" | "missing" | "kind" (neither a regular file nor a folder) | "links" }.
 * `roots`: the registry's; `lstat`, `readlink`, `realpath`: the disk's (a test's).
 */
function checkOne(file, { platform = process.platform, roots, lstat = fs.lstatSync, readlink = fs.readlinkSync, realpath = fs.realpathSync.native }) {
  const shape = shapeRefusal(file, platform);
  if (shape) return { refused: shape };
  const paths = pathsFor(platform);
  let at = folderOf(file, roots, platform);
  if (!at) return { refused: "outside" };
  const named = partsRefusal(at.parts);
  if (named) return { refused: named };
  // Walked from its folder's root (a real path: the registry keeps them so), one name at a time, each link's target held to the
  // registry by its text before the disk is asked anything of it.
  // (by the count of names: a case or a normalization the page wrote otherwise than the registry is the same folder)
  const namesOf = (whole) => paths.resolve(whole).split(/[\\/]+/).filter(Boolean);
  const restOf = (whole, under) => namesOf(whole).slice(namesOf(under).length);
  let current = at.root;
  let parts = restOf(file, at.root);
  let links = 0;
  let stat = null;
  while (parts.length) {
    const next = paths.join(current, parts.shift());
    try {
      stat = lstat(next);
    } catch (error) {
      return { refused: error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : "path" };
    }
    if (!stat.isSymbolicLink()) {
      if (parts.length && !stat.isDirectory()) return { refused: "missing" };
      current = next;
      continue;
    }
    if (++links > LINKS) return { refused: "links" };
    let target;
    try {
      target = String(readlink(next)).replace(/^\\\\\?\\(?=[a-z]:)/i, "");
    } catch {
      return { refused: "path" };
    }
    const whole = paths.resolve(paths.dirname(next), target);
    if (shapeRefusal(whole, platform)) return { refused: "outside" };
    const into = folderOf(whole, roots, platform);
    const rootItself = !into && roots.find((root) => keyOf(root, platform) === keyOf(whole, platform));
    if (!into && !rootItself) return { refused: "outside" };
    at = into ?? { root: rootItself, parts: [] };
    current = at.root;
    parts = [...restOf(whole, at.root), ...parts];
    stat = null;
  }
  if (!stat) return { refused: "path" };
  if (!stat.isFile() && !stat.isDirectory()) return { refused: "kind" };
  // Its real path as the disk spells it (realpath.native, as src/shared/folders.mjs keeps a folder's root): Windows takes a short name
  // for a long one (GIT~1 for .git, ENV~1 for .env, ID_ED2~1 for id_ed25519, on a volume that makes them), which the page's text
  // hides; the names are checked again on it, and it is what is handed out (2026-12-21 review).
  let canonical;
  try {
    canonical = String(realpath(current));
  } catch (error) {
    return { refused: error?.code === "ENOENT" || error?.code === "ENOTDIR" ? "missing" : "path" };
  }
  if (shapeRefusal(canonical, platform)) return { refused: "outside" };
  const real = folderOf(canonical, roots, platform);
  if (!real) return { refused: "outside" };
  const realNamed = partsRefusal(real.parts);
  return realNamed ? { refused: realNamed } : { file: canonical };
}

/** The last name of a path a page gave, for the words that say which one was refused (at most 255 characters). */
const nameOf = (file) => (typeof file === "string" ? file.split(/[\\/]/).filter(Boolean).pop() ?? "" : "").slice(0, 255);

/**
 * The paths a page gave for a drag out, checked (the module's head): { files: their real paths, each once, one in a folder among them
 * left out (it goes with the folder) } or { refused: "none" | "many" | "registry" (no registry this app reads) | one path's reason,
 * name?: that path's last name }.
 */
function checkDragOut(files, { platform = process.platform, roots, lstat = fs.lstatSync, readlink = fs.readlinkSync, realpath = fs.realpathSync.native } = {}) {
  if (!Array.isArray(files) || !files.length) return { refused: "none" };
  if (files.length > MOST_FILES) return { refused: "many" };
  if (!Array.isArray(roots)) return { refused: "registry" };
  const real = [];
  for (const file of files) {
    const one = checkOne(file, { platform, roots, lstat, readlink, realpath });
    if (one.refused) return { refused: one.refused, name: nameOf(file) };
    real.push(one.file);
  }
  const keys = real.map((file) => keyOf(file, platform));
  const kept = real.filter((file, at) => keys.indexOf(keys[at]) === at && !real.some((other, there) => there !== at && partsUnder(other, file, platform)));
  return { files: kept };
}

/** Why `file` is not one to drag out (checkDragOut's reason for it alone), or null. */
const dragOutRefusal = (file, options) => checkOne(file, options).refused ?? null;

/**
 * Whether the left button is held after the mouse event `mouse` (before-mouse-event's: type, button, modifiers), given whether it was
 * held before: a left press holds it, a left release lets it go, any other event says it by its modifiers ("leftbuttondown").
 */
function leftHeldAfter(mouse, before = false) {
  if (!mouse || typeof mouse !== "object") return before;
  if (mouse.type === "mouseDown" && mouse.button === "left") return true;
  if (mouse.type === "mouseUp" && mouse.button === "left") return false;
  if (Array.isArray(mouse.modifiers)) return mouse.modifiers.some((modifier) => String(modifier).toLowerCase() === "leftbuttondown");
  return before;
}

/**
 * The two calls, answered for `trusted(event)` alone (index.cjs askedBy): `data` the data folder, `log` the app's log; `test`: no system
 * drag ever starts. Watches every web contents' mouse (each window's left button).
 */
function registerDragOut({ ipcMain, app, webContents = null, nativeImage, trusted, data, log, test = false, platform = process.platform, readFile = fs.readFileSync, lstat = fs.lstatSync, readlink = fs.readlinkSync, realpath = fs.realpathSync.native, now = Date.now }) {
  const refused = quiet(log);
  const held = new Map(); // web contents id → the left button held
  const prepared = new Map(); // web contents id → { id, files, icon, at }
  const watched = new Set();
  let dragging = false;
  const watch = (contents) => {
    if (!contents || watched.has(contents.id)) return;
    const id = contents.id;
    watched.add(id);
    contents.on("before-mouse-event", (_event, mouse) => held.set(id, leftHeldAfter(mouse, held.get(id) === true)));
    contents.once("destroyed", () => {
      watched.delete(id);
      held.delete(id);
      prepared.delete(id);
    });
  };
  app.on("web-contents-created", (_event, contents) => watch(contents));
  for (const contents of webContents?.getAllWebContents?.() ?? []) watch(contents);

  const iconFor = async (file) => {
    for (const each of [file, process.execPath]) {
      try {
        const image = await app.getFileIcon(each, { size: "normal" });
        if (image && !image.isEmpty()) return image;
      } catch {}
    }
    return nativeImage.createFromDataURL(FALLBACK_ICON);
  };

  ipcMain.handle("desktop:prepare-file-drag", async (event, asked) => {
    if (!trusted(event)) return { refused: "sender" };
    const files = Array.isArray(asked) ? asked.slice(0, MOST_FILES + 1).map((each) => (typeof each === "string" ? each.slice(0, LONGEST_PATH + 1) : "")) : null;
    const checked = checkDragOut(files, { platform, roots: readRoots(data, { platform, readFile }), lstat, readlink, realpath });
    if (checked.refused) {
      refused(`drag-out: refused (${checked.refused}), ${files?.length ?? 0} item(s)`);
      return { refused: checked.refused, ...(checked.name ? { name: checked.name } : {}) };
    }
    const icon = await iconFor(checked.files[0]);
    const id = crypto.randomBytes(12).toString("hex");
    prepared.set(event.sender.id, { id, files: checked.files, icon, at: now() });
    return { id, paths: checked.files };
  });

  ipcMain.handle("desktop:start-file-drag", (event, id) => {
    if (!trusted(event)) return { refused: "sender" };
    const record = prepared.get(event.sender.id);
    if (!record || typeof id !== "string" || record.id !== id || now() - record.at > KEPT_FOR) {
      refused("drag-out: start refused (nothing prepared, or prepared more than 60 s ago)");
      return { refused: "stale" };
    }
    if (held.get(event.sender.id) !== true) {
      refused("drag-out: start refused (the left button is not held)");
      return { refused: "button" };
    }
    if (dragging) {
      refused("drag-out: start refused (another drag of the system's is on)");
      return { refused: "busy" };
    }
    prepared.delete(event.sender.id);
    if (test) {
      log(`drag-out: testing, the system's drag not started: ${record.files.length} item(s): ${record.files.join(" | ")}`);
      return { refused: "testing" };
    }
    // The button this drag holds is the system's from here: the window never sees it let go (Windows' DoDragDrop, macOS's dragging
    // session take the mouse), so it is taken as let go, and the next drag needs a press of the person's again.
    held.set(event.sender.id, false);
    dragging = true;
    try {
      // Windows: returns once the drag is over (DoDragDrop's loop, in which IPC still runs: `dragging` refuses a second start).
      event.sender.startDrag({ file: record.files[0], files: record.files, icon: record.icon });
    } catch (error) {
      log(`drag-out: the system's drag did not start: ${error.message}`);
      return { refused: "failed" };
    } finally {
      dragging = false;
    }
    log(`drag-out: ${record.files.length} item(s) handed to the system's drag`);
    return platform === "darwin" ? { started: true } : { ended: true };
  });
}

module.exports = { checkDragOut, dragOutRefusal, leftHeldAfter, readRoots, registerDragOut, rootsOf, SECRET_NAME, MOST_FILES, KEPT_FOR };
