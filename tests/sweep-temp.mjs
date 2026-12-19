// The tests' use of the system's temporary folder, and what is left of it.
//
// A runner's own temporary folder. The unit runners (the release's runner, one for each unit file's process;
// tests/unit/run.mjs, npm run kit:check: one for the run) and the browser runner (tests/browser/run.mjs: one for the run,
// one inside it for each --shards run) give the processes they run a temporary folder of their own, gallery-run-<pid of the
// runner>-<random> in the system's, by TEMP, TMP and TMPDIR (os.tmpdir() reads them, on Windows TEMP and TMP, elsewhere
// TMPDIR): whatever a test, a server it starts, a browser's profile or a command makes with os.tmpdir() lands in it, and the
// runner takes the folder away when the process ends, passed or failed, stopped by a timeout, the memory watchdog or a
// hand. A unit file once left a folder for every failed run (its clean-up at its end, after the assertion that threw),
// and over a month the system's temporary folder gathered hundreds of them (2026-12-12: 714 folders, 0.84 GB).
//
// Node's compile cache. Vite (node_modules/vite/bin/vite.js) and TypeScript's tsc call module.enableCompileCache(), which,
// given no folder, keeps a cache of the code it compiles in os.tmpdir()/node-compile-cache and never takes any of it away.
// Vite bundles src/vite.config.ts, the whole Gallery server with it, into a file of a new name each start, so every Vite a
// test started added an entry of about 14 MB: 23.5 GB in a fortnight (2026-12-12). The runners' processes (runTempEnv),
// every unit file (tests/unit/workspace-env.mjs), the browser studio's (harness.mjs) and the release smoke test's set
// NODE_DISABLE_COMPILE_CACHE=1, which makes enableCompileCache() do nothing: a Vite of the studio started as fast with it as
// without (2.6 s either way, the medians of seven starts each, the cache kept warm between them, 2026-12-12).
//
// What earlier runs left. sweepStaleTemp() removes the folders of an earlier run and nothing else: a runner's own folder
// made over `runHours` ago (3) whose runner is gone (the pid in its name: a runner stopped before it tidied up), a unit
// file's data folder (tests/unit/workspace-env.mjs: gallery-unit-data/<pid>-…) on the same terms, and those named as
// puppeteer names a profile it makes (puppeteer_dev_chrome_profile-*) or as these tests and gallery's own checks name
// theirs (gallery-browser-*, gallery-smoke-*), last written over `hours` ago (6); in every case one no program uses: on
// Windows a folder a running program holds a file of cannot be renamed, so each is renamed first and one that cannot be is
// left. A headless browser's profile is 10 to 40 MB, and thousands of them once filled a disk (2026-11-21). It never
// throws, and returns how many it removed. The runners call it as they start (tests/browser/run.mjs, tests/unit/run.mjs,
// the release's unit runner, tests/release/smoke.mjs), and `node tests/sweep-temp.mjs [hours]` runs it by hand.
//
// Nothing here follows a link: fs.rm takes a symbolic link or a junction away as the link itself, never what it points to
// (a test's folder holding a junction to the repository's node_modules leaves node_modules as it was).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The system's temporary folder, as it is before a runner gives its processes one of their own (GALLERY_SYSTEM_TEMP, which runTempEnv passes on). */
export const SYSTEM_TEMP = process.env.GALLERY_SYSTEM_TEMP || os.tmpdir();
/** A runner's own temporary folder is named so: gallery-run-<pid of the runner that removes it>-<random>. */
export const RUN_PREFIX = "gallery-run-";
const STALE = /^(?:puppeteer_dev_chrome_profile-|gallery-browser-|gallery-smoke-)/;
const OWNED = /^gallery-run-(\d+)-/;
const UNIT_DATA = "gallery-unit-data";
const HOUR = 3_600_000;

const alive = (pid) => {
  if (!pid || pid === process.pid) return pid === process.pid;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM"; // there, another user's
  }
};
const madeAt = (stat) => (stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs);

/** `directory` and everything in it taken away, links as links; true when it is gone (a file a program holds keeps it). */
export function removeTree(directory) {
  try {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {} // a file in use: what is left stays
  return !fs.existsSync(directory);
}

/** A new temporary folder of a runner's, in the system's: gallery-run-<owner>-<random>. */
export function makeRunTemp(owner = process.pid) {
  return fs.mkdtempSync(path.join(SYSTEM_TEMP, `${RUN_PREFIX}${owner}-`));
}

/** The environment that gives a process `directory` as its temporary folder, and no compile cache. */
export function runTempEnv(directory) {
  return { TEMP: directory, TMP: directory, TMPDIR: directory, GALLERY_SYSTEM_TEMP: SYSTEM_TEMP, GALLERY_RUN_TEMP: directory, NODE_DISABLE_COMPILE_CACHE: "1" };
}

/** What a run left in its temporary folder: the names in it but empty folders (gallery-unit-data, its own folder inside taken away as the process ended). */
export function leftIn(directory) {
  let entries = [];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((entry) => {
    if (!entry.isDirectory()) return true;
    try {
      return fs.readdirSync(path.join(directory, entry.name)).length > 0;
    } catch {
      return true;
    }
  }).map((entry) => entry.name).sort();
}

/**
 * This process (a runner: tests/own-temp.mjs, imported first) and every process it starts given a temporary folder of
 * its own, taken away as it ends (process.exit, its end, an error thrown; not a kill, which the next run's sweep
 * makes up for). A process a runner started with one (GALLERY_RUN_TEMP its os.tmpdir()) keeps it: its runner removes it.
 * Returns the folder.
 */
export function useOwnTemp() {
  const given = process.env.GALLERY_RUN_TEMP;
  if (given && path.resolve(os.tmpdir()) === path.resolve(given) && fs.existsSync(given)) {
    process.env.NODE_DISABLE_COMPILE_CACHE = "1";
    return given;
  }
  const directory = makeRunTemp();
  Object.assign(process.env, runTempEnv(directory));
  return removedAtExit(directory);
}

// The folders to take away as the process ends (one listener for all: kit:check runs every unit file in one process).
const atExit = new Set();
/** `directory` (a test's temporary folder) taken away when the process ends however it ends but killed: a failed assertion, process.exit. Returns it. */
export function removedAtExit(directory) {
  if (atExit.size === 0) process.on("exit", () => { for (const each of atExit) removeTree(each); });
  atExit.add(directory);
  return directory;
}

// Renamed first (a folder a program holds a file of cannot be, on Windows), then removed.
function sweepOne(folder) {
  const aside = `${folder}.stale`;
  fs.renameSync(folder, aside);
  fs.rmSync(aside, { recursive: true, force: true });
}

export function sweepStaleTemp({ hours = 6, runHours = 3, directory = SYSTEM_TEMP, now = Date.now() } = {}) {
  let entries = [];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return 0;
  }
  let removed = 0;
  // A folder of a runner's, or of a unit file's data: made over runHours ago, its runner (the pid in its name) gone.
  const owned = (folder, pid) => {
    try {
      if (now - madeAt(fs.statSync(folder)) < runHours * HOUR || alive(pid)) return;
      sweepOne(folder);
      removed += 1;
    } catch {} // in use, or gone meanwhile
  };
  for (const entry of entries) {
    if (!entry.isDirectory()) continue; // a link is never gone through
    const folder = path.join(directory, entry.name);
    const run = OWNED.exec(entry.name);
    if (run) owned(folder, Number(run[1]));
    else if (entry.name === UNIT_DATA) {
      let inside = [];
      try {
        inside = fs.readdirSync(folder, { withFileTypes: true });
      } catch {}
      for (const each of inside) if (each.isDirectory()) owned(path.join(folder, each.name), Number(/^(\d+)-/.exec(each.name)?.[1]));
    } else if (STALE.test(entry.name)) {
      try {
        if (now - fs.statSync(folder).mtimeMs < hours * HOUR) continue;
        sweepOne(folder);
        removed += 1;
      } catch {} // in use, or gone meanwhile
    }
  }
  return removed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const hours = Number(process.argv[2] ?? 6);
  console.log(`Removed ${sweepStaleTemp({ hours: Number.isFinite(hours) ? hours : 6 })} stale folder(s) of earlier test runs from ${SYSTEM_TEMP}.`);
}
