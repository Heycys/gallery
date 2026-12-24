"use strict";
// Windows, the installed app: GalleryOpen.exe, the little program beside Gallery.exe that the system runs to open a file
// (desktop/launcher/; docs/desktop.md "The launcher"). It is a small program few computers have seen, so a security program may put it
// away, and a person may delete it: every file type registered to it would then open nothing, with Windows saying the program is gone.
// Once a start, the app looks whether it is there; when it is not and Gallery's registration still names it, the installer's own helper
// (resources/installer/gallery-installer.ps1 AssocCommands) sets the commands to Gallery.exe itself, which opens files as it did before
// there was a launcher: only slower. The app writes no registry value itself, and nothing at all when the launcher is there.
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");

/** The launcher's file name (desktop/scripts/build-launcher.mjs LAUNCHER, the helper's $OpenerName). */
const OPENER = "GalleryOpen.exe";
/** The launcher's place, beside the app's executable. */
const openerOf = (exe) => (exe ? path.win32.join(path.win32.dirname(exe), OPENER) : "");
/** How long after the window's start the app looks (nothing waits for it), and how long the two programs it may ask are waited for. */
const LOOK_AFTER = 5000;
const ASK_TIMEOUT = 5000;
const HELPER_TIMEOUT = 120_000;

/**
 * Looks, and mends when it must: resolves to "there" (the launcher is in its place: nothing else is looked at), "not registered" (it is
 * gone, and no command names it), "mended" or "failed" (the helper ran). `progId` is one identifier of Gallery's, the sign of the rest;
 * `root` HKCU's key they are under (Software, or a test's own).
 */
async function mendOpener({ exe, progId, root = "Software", execFile = childProcess.execFile, exists = fs.existsSync, systemRoot = process.env.SystemRoot || "C:\\Windows", env = process.env, log = () => {} }) {
  if (exists(openerOf(exe))) return "there";
  const run = (file, args, options) => new Promise((resolve) => {
    try {
      execFile(file, args, { windowsHide: true, encoding: "utf8", ...options }, (error, stdout) => resolve({ ok: !error, said: String(stdout ?? "").trim() }));
    } catch (error) {
      resolve({ ok: false, said: error.message });
    }
  });
  const asked = await run(path.win32.join(systemRoot, "System32", "reg.exe"), ["query", `HKCU\\${root}\\Classes\\${progId}\\shell\\open\\command`, "/ve"], { timeout: ASK_TIMEOUT });
  if (!asked.ok || !asked.said.toLowerCase().includes(`\\${OPENER.toLowerCase()}"`)) return "not registered";
  const helper = path.win32.join(path.win32.dirname(exe), "resources", "installer", "gallery-installer.ps1");
  const mended = await run(path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, "-Action", "AssocCommands"],
    { timeout: HELPER_TIMEOUT, env: { ...env, GALLERY_EXE: exe, ...(root === "Software" ? {} : { GALLERY_INSTALLER_CLASSES_KEY: root }) } });
  log(`opener: ${OPENER} is gone: files are ${mended.ok ? "opened by the app itself again" : "NOT opened from the system (the helper failed)"}: ${mended.said.split(/\r?\n/).at(-1)}`);
  return mended.ok ? "mended" : "failed";
}

/** Has the installed app on Windows look once, a little after it started. While testing only on a key of the test's own (never the person's). */
function watchOpener({ platform = process.platform, packaged, test = false, root = "Software", after = LOOK_AFTER, ...rest }) {
  if (platform !== "win32" || !packaged || !rest.exe || !rest.progId || (test && root === "Software")) return null;
  const timer = setTimeout(() => void mendOpener({ root, ...rest }), after);
  timer.unref?.();
  return timer;
}

module.exports = { OPENER, LOOK_AFTER, openerOf, mendOpener, watchOpener };
