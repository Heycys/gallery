"use strict";
// macOS: Gallery › 安装 gallery 命令… (docs/desktop.md "The gallery
// command on macOS"). As VS Code's "Install 'code' command in PATH": a symbolic link /usr/local/bin/gallery to the command the app
// carries (Gallery.app/Contents/Resources/bin/gallery, a sh script that follows the link back to the app), made with the
// administrator's password (osascript's `with administrator privileges`). Never over another gallery (npm's is a link there on an
// Intel Mac): `ln -s` without -f, and nothing run when one is there. /usr/local/bin may not exist on a new Mac: made first. The
// password dialog cancelled (-128): nothing said. Only the installed app (a checkout carries no Node beside its bin/).
// Windows needs none of this: the installer puts the command on the user's PATH (D6).
const fs = require("node:fs");
const path = require("node:path");

const LINK = "/usr/local/bin/gallery";

/** The text as one word of a sh command line: in single quotes, a quote in it closed, escaped, reopened. */
const shellWord = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;
/** The text as an AppleScript string. */
const appleScriptString = (text) => `"${String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Where the command stands now: "ours" (the link names this app's command), "other" (anything else is there), "none". */
function commandState({ bin, link = LINK, readlink = fs.readlinkSync, exists = fs.existsSync }) {
  try {
    const target = readlink(link);
    return path.posix.resolve(path.posix.dirname(link), target) === bin ? "ours" : "other";
  } catch {
    return exists(link) ? "other" : "none";
  }
}

/** The arguments of osascript that make the link as the administrator. */
function installArguments({ bin, link = LINK }) {
  const script = `mkdir -p ${shellWord(path.posix.dirname(link))} && ln -s ${shellWord(bin)} ${shellWord(link)}`;
  return ["-e", `do shell script ${appleScriptString(script)} with administrator privileges`];
}

/** What osascript's end says: { ok }, { canceled } (the password dialog dismissed: -128), or { failed: its message }. */
function installOutcome(error, stderr) {
  if (!error) return { ok: true };
  const text = String(stderr ?? "").trim();
  if (/-128\b/.test(text)) return { canceled: true };
  return { failed: (text.split(/\r?\n/).at(-1) || error.message || "osascript failed").slice(0, 300) };
}

/**
 * Installs the command: `bin` the command the app carries, `packaged` whether this is the installed app, `tell(text)` says a result
 * to the person, `run(program, args, done)` child_process.execFile's shape (a test's), `log`; `testing` (GALLERY_DESKTOP_TEST): the
 * password dialog never opened, osascript not run. Resolves to what was done.
 */
function installCommand({ bin, packaged, words, tell, log, testing = false, run = require("node:child_process").execFile, exists = fs.existsSync, readlink = fs.readlinkSync }) {
  if (!packaged) {
    log("command: not the installed app: nothing done");
    tell(words.commandOnlyInstalled);
    return Promise.resolve("not-installed-app");
  }
  if (!exists(bin)) {
    log(`command: ${bin} is not there`);
    tell(words.commandMissing.replace("{file}", () => bin));
    return Promise.resolve("missing");
  }
  const state = commandState({ bin, exists, readlink });
  if (state === "ours") {
    tell(words.commandOurs);
    return Promise.resolve("ours");
  }
  if (state === "other") {
    log(`command: ${LINK} is another's: left as it is`);
    tell(words.commandOther.replace("{file}", () => LINK));
    return Promise.resolve("other");
  }
  if (testing) {
    log(`command: testing: ${LINK} → ${bin} not made (osascript not run)`);
    return Promise.resolve("testing");
  }
  return new Promise((resolve) => {
    run("/usr/bin/osascript", installArguments({ bin }), (error, _stdout, stderr) => {
      const outcome = installOutcome(error, stderr);
      if (outcome.ok) {
        log(`command: ${LINK} → ${bin} made`);
        tell(words.commandInstalled);
        resolve("installed");
      } else if (outcome.canceled) {
        log("command: the administrator's password was not given: nothing done");
        resolve("canceled");
      } else {
        log(`command: not made: ${outcome.failed}`);
        tell(words.commandFailed.replace("{message}", () => outcome.failed));
        resolve("failed");
      }
    });
  });
}

module.exports = { LINK, shellWord, appleScriptString, commandState, installArguments, installOutcome, installCommand };
