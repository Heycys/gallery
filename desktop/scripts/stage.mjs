#!/usr/bin/env node
// Usage: node desktop/scripts/stage.mjs [--platform win32|darwin] [--arch x64|arm64] [--refresh]
//        (npm run desktop:build runs it before electron-builder)
//
// Makes desktop/stage/, what electron-builder puts into the installer's resources/ (docs/desktop.md):
//   stage/gallery/   release/npm/ as built by `npm run release:build`, copied whole, its release.json given one more line,
//                    "distribution": "desktop" (what the command and the server read to know the desktop app carries them)
//   stage/node/      the official Node of desktop/package.json's galleryDesktop.node for the platform building: node.exe (or
//                    bin/node) and its LICENSE only, downloaded from nodejs.org and checked twice: against the SHA-256 that
//                    desktop/package.json pins for the archive (galleryDesktop.nodeSha256, taken from the SHASUMS256.txt whose
//                    signature by a Node releaser was verified when the version was chosen) and against the SHASUMS256.txt
//                    nodejs.org publishes now. The commands and the server run on it, never on Electron's own executable (as
//                    Node it takes about a second more to start every process, and its RunAsNode fuse is turned off)
//   stage/bin/       desktop/bin/ (the commands gallery, gallery.cmd, gallery.ps1), `gallery` made executable (0755) whatever
//                    the checkout gave it: a Windows disk or a copy that lost the mode must not make a Mac app whose command
//                    cannot run
//   stage/launcher/  a Windows build only: GalleryOpen.exe, what the system runs to open a file with Gallery, compiled from
//                    desktop/launcher/ (build-launcher.mjs) and run once to see that it does; electron-builder.yml puts it beside Gallery.exe
//   stage/stage.json what was staged (versions, the archive's SHA-256, the time); stays out of the installer
//   stage/.cache/    the downloads (kept, checked again before each use)
// It stops, saying what to run, when release/npm is not built or is of another version than the root package.json and
// desktop/package.json: the installer must carry the version it is named after.
//
// Downloads go through curl, which takes https_proxy from the environment (the machine's proxy; `npm run` here sets none).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildLauncher, LAUNCHER, launcherRuns } from "./build-launcher.mjs";

export const DESKTOP_DIRECTORY = path.resolve(import.meta.dirname, "..");
export const ROOT_DIRECTORY = path.resolve(DESKTOP_DIRECTORY, "..");
export const NODE_DISTRIBUTION = "https://nodejs.org/dist";

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const fail = (text) => { throw new Error(text); };

/**
 * Whether release/npm is what this desktop build may carry: built (release.json, package.json, the CLI and the server are
 * there) and of the very version the root package.json and desktop/package.json name. Returns the version; throws, in a
 * sentence that says what to run, when not.
 */
export function checkRelease({ release, bundle, root, desktop, files = [] }) {
  if (!release || !bundle) fail("release/npm is not built: run `npm run release:build` first.");
  for (const needed of ["bin/gallery.mjs", "dist/cli.mjs", "dist/server.mjs", "web/index.html"]) {
    if (!files.includes(needed)) fail(`release/npm has no ${needed}: it is not a finished build; run \`npm run release:build\` again.`);
  }
  const versions = { "release/npm/release.json": release.version, "release/npm/package.json": bundle.version, "package.json": root.version, "desktop/package.json": desktop.version };
  const wanted = root.version;
  const stale = Object.entries(versions).filter(([, version]) => version !== wanted);
  if (stale.length) {
    fail(`The versions differ: ${Object.entries(versions).map(([place, version]) => `${place} ${version}`).join(", ")}. The installer must carry the version it is named after: bump desktop/package.json with the root package.json and run \`npm run release:build\` again.`);
  }
  if (release.distribution && release.distribution !== "desktop") fail(`release/npm/release.json already says "distribution": "${release.distribution}": it is not a fresh build.`);
  return wanted;
}

/** release.json's text with `"distribution": "desktop"` put in beside the version; the rest as it was. */
export function markDesktop(text) {
  const release = JSON.parse(text);
  const marked = {};
  for (const [key, value] of Object.entries(release)) {
    if (key === "distribution") continue;
    marked[key] = value;
    if (key === "version") marked.distribution = "desktop";
  }
  if (!("distribution" in marked)) marked.distribution = "desktop";
  return `${JSON.stringify(marked, null, 2)}\n`;
}

/**
 * What to download and what to keep of it for a platform building the desktop app. Only the two Gallery builds. `pins` is
 * desktop/package.json's galleryDesktop.nodeSha256 (archive name → SHA-256): `sha256` is the one for this archive, or null.
 */
export function nodeTarget(platform, arch, version, pins = {}) {
  const suffix = { win32: "win", darwin: "darwin" }[platform];
  if (!suffix) fail(`The desktop app is built for Windows and macOS; this is ${platform}.`);
  if (!["x64", "arm64"].includes(arch)) fail(`The desktop app is built for x64 and arm64; this is ${arch}.`);
  const folder = `node-v${version}-${suffix}-${arch}`;
  const archive = platform === "win32" ? `${folder}.zip` : `${folder}.tar.gz`;
  const executable = platform === "win32" ? "node.exe" : "bin/node";
  const pinned = pins?.[archive];
  return { version, folder, archive, executable, keep: [executable, "LICENSE"], url: `${NODE_DISTRIBUTION}/v${version}/${archive}`, sums: `${NODE_DISTRIBUTION}/v${version}/SHASUMS256.txt`, sha256: typeof pinned === "string" ? pinned.toLowerCase() : null };
}

/** nodejs.org's SHASUMS256.txt ("<sha256>  <file name>" a line) as a map of file name to hash. */
export function parseShasums(text) {
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(line.trim());
    if (match) sums.set(match[2], match[1].toLowerCase());
  }
  return sums;
}

export function sha256Of(file) {
  const hash = crypto.createHash("sha256");
  const handle = fs.openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(1 << 20);
    for (let read = fs.readSync(handle, buffer, 0, buffer.length, null); read > 0; read = fs.readSync(handle, buffer, 0, buffer.length, null)) hash.update(buffer.subarray(0, read));
  } finally {
    fs.closeSync(handle);
  }
  return hash.digest("hex");
}

/** The archive's hash against the one SHASUMS256.txt gives for its name: returns it, or throws (and the caller drops the file). */
export function verifyArchive(file, name, sums) {
  const expected = sums.get(name);
  if (!expected) fail(`SHASUMS256.txt has no line for ${name}.`);
  const actual = sha256Of(file);
  if (actual !== expected) fail(`${name} does not match SHASUMS256.txt: expected ${expected}, got ${actual}. The download was deleted; run the build again.`);
  return actual;
}

const curl = (url, to, { quiet = false } = {}) => {
  const part = `${to}.part`;
  try {
    execFileSync("curl", ["-fL", "--retry", "3", "--connect-timeout", "30", "--max-time", "600", ...(quiet || !process.stderr.isTTY ? ["-sS"] : ["-#"]), "-o", part, url], { stdio: ["ignore", "inherit", "inherit"] });
  } catch (error) {
    fs.rmSync(part, { force: true });
    fail(`Could not download ${url}: ${error.message.split("\n")[0]}. A machine behind a proxy: set https_proxy (for example http://127.0.0.1:7897) and run the build again.`);
  }
  fs.renameSync(part, to);
};

// Windows's own tar.exe (bsdtar) reads a zip as well; Git's GNU tar, first on PATH in Git Bash, does not.
const tarFor = () => (process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar");

/**
 * Downloads what is not in the cache (or fails its check), verifies it, extracts it and returns the staged files' place. The
 * archive must have the SHA-256 desktop/package.json pins (target.sha256) and the one nodejs.org's SHASUMS256.txt gives: the
 * two agree first (a list that names another hash is refused before anything is downloaded), then the archive is checked.
 */
export function stageNode({ target, stage, refresh = false, download = curl, extract = (archive, into) => execFileSync(tarFor(), ["-xf", archive, "-C", into], { stdio: "inherit" }) }) {
  if (!/^[0-9a-f]{64}$/.test(target.sha256 ?? "")) fail(`desktop/package.json pins no SHA-256 for ${target.archive} (galleryDesktop.nodeSha256): take it from nodejs.org's SHASUMS256.txt of Node ${target.version}, after checking that file's signature (docs/desktop.md).`);
  const cache = path.join(stage, ".cache");
  fs.mkdirSync(cache, { recursive: true });
  const sumsFile = path.join(cache, `SHASUMS256-${target.version}.txt`);
  const archiveFile = path.join(cache, target.archive);
  if (refresh || !fs.existsSync(sumsFile)) download(target.sums, sumsFile, { quiet: true });
  const sums = parseShasums(fs.readFileSync(sumsFile, "utf8"));
  if (!sums.has(target.archive)) {
    fs.rmSync(sumsFile, { force: true });
    fail(`SHASUMS256.txt of Node ${target.version} does not list ${target.archive} (the version or the platform is not one nodejs.org publishes).`);
  }
  if (sums.get(target.archive) !== target.sha256) {
    fs.rmSync(sumsFile, { force: true });
    fail(`SHASUMS256.txt of Node ${target.version} gives ${sums.get(target.archive)} for ${target.archive}, but desktop/package.json pins ${target.sha256}: nothing was downloaded. The list nodejs.org serves is not the one pinned; find out why before changing the pin.`);
  }
  let archiveHash = null;
  if (fs.existsSync(archiveFile) && !refresh) {
    try { archiveHash = verifyArchive(archiveFile, target.archive, sums); } catch { fs.rmSync(archiveFile, { force: true }); }
  }
  if (!archiveHash) {
    download(target.url, archiveFile);
    try {
      archiveHash = verifyArchive(archiveFile, target.archive, sums);
    } catch (error) {
      fs.rmSync(archiveFile, { force: true });
      throw error;
    }
  }
  const out = path.join(stage, "node");
  const scratch = path.join(cache, `extract-${process.pid}`);
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(scratch, { recursive: true });
  try {
    extract(archiveFile, scratch);
    const from = path.join(scratch, target.folder);
    fs.rmSync(out, { recursive: true, force: true });
    for (const name of target.keep) {
      const source = path.join(from, name);
      if (!fs.existsSync(source)) fail(`${target.archive} has no ${name}.`);
      fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
      fs.copyFileSync(source, path.join(out, name));
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return { directory: out, archive: target.archive, sha256: archiveHash };
}

/** The commands of desktop/bin/ copied into stage/bin/, `gallery` (the one a Mac runs) given mode 0755 and the others 0644. */
export function stageBin({ desktopDirectory = DESKTOP_DIRECTORY, stageDirectory }) {
  const from = path.join(desktopDirectory, "bin");
  const out = path.join(stageDirectory, "bin");
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const names = fs.readdirSync(from, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
  if (!names.includes("gallery")) fail("desktop/bin has no gallery (the command the macOS app carries).");
  for (const name of names) {
    fs.copyFileSync(path.join(from, name), path.join(out, name));
    fs.chmodSync(path.join(out, name), name === "gallery" ? 0o755 : 0o644);
  }
  return { directory: out, names };
}

/**
 * GalleryOpen.exe compiled into stage/launcher/ for a Windows build, and seen to run; nothing there for another platform's (one left by a
 * Windows build goes). `compile` and `runs` are the unit's stand-ins.
 */
export function stageLauncher({ platform, stageDirectory, desktopDirectory = DESKTOP_DIRECTORY, version, company, compile = buildLauncher, runs = launcherRuns }) {
  const directory = path.join(stageDirectory, "launcher");
  fs.rmSync(directory, { recursive: true, force: true });
  if (platform !== "win32") return null;
  const out = path.join(directory, LAUNCHER);
  const { bytes } = compile({ out, version, company, desktopDirectory });
  if (!runs(out)) fail(`${LAUNCHER} was compiled but does not run on this machine (a security program may have stopped it): the installer cannot carry one that was never seen to run.`);
  return { out, bytes };
}

const filesIn = (directory) => fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"));

const newestIn = (directory) => {
  let newest = 0;
  for (const entry of fs.readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) newest = Math.max(newest, fs.statSync(path.join(entry.parentPath, entry.name)).mtimeMs);
  }
  return newest;
};

export function stage({ platform = process.platform, arch = process.arch, refresh = false, root = ROOT_DIRECTORY, desktopDirectory = DESKTOP_DIRECTORY, log = console.log, download, extract, launcher = {} } = {}) {
  const started = Date.now();
  const source = path.join(root, "release", "npm");
  const stageDirectory = path.join(desktopDirectory, "stage");
  const readIf = (file) => (fs.existsSync(file) ? readJson(file) : null);
  const bundle = readIf(path.join(source, "package.json"));
  const desktop = readJson(path.join(desktopDirectory, "package.json"));
  const version = checkRelease({
    release: readIf(path.join(source, "release.json")), bundle, root: readJson(path.join(root, "package.json")), desktop,
    files: fs.existsSync(source) ? filesIn(source) : [],
  });
  const built = Date.parse(readJson(path.join(source, "release.json")).built);
  const sourceTree = path.join(root, "src");
  if (fs.existsSync(sourceTree) && newestIn(sourceTree) > built + 1000) log("warning: src/ has files newer than release/npm (built " + new Date(built).toISOString() + "): the installer carries what was built; run `npm run release:build` to carry the latest.");

  const nodeVersion = desktop.galleryDesktop?.node;
  if (!nodeVersion) fail("desktop/package.json has no galleryDesktop.node (the Node version the installer carries).");
  const target = nodeTarget(platform, arch, nodeVersion, desktop.galleryDesktop?.nodeSha256);

  fs.mkdirSync(stageDirectory, { recursive: true });
  const gallery = path.join(stageDirectory, "gallery");
  fs.rmSync(gallery, { recursive: true, force: true });
  fs.cpSync(source, gallery, { recursive: true });
  fs.writeFileSync(path.join(gallery, "release.json"), markDesktop(fs.readFileSync(path.join(gallery, "release.json"), "utf8")));
  const copied = filesIn(gallery).length;
  log(`gallery: release/npm ${version} copied to desktop/stage/gallery (${copied} files), release.json marked "distribution": "desktop"`);

  const bin = stageBin({ desktopDirectory, stageDirectory });
  log(`bin: ${bin.names.join(", ")} copied to desktop/stage/bin, gallery executable`);

  const opener = stageLauncher({ platform, stageDirectory, desktopDirectory, version, company: desktop.author, ...launcher });
  if (opener) log(`launcher: ${LAUNCHER} compiled and run once, staged in desktop/stage/launcher (${opener.bytes} bytes)`);

  const node = stageNode({ target, stage: stageDirectory, refresh, ...(download && { download }), ...(extract && { extract }) });
  log(`node: ${target.archive} checked against the pinned SHA-256 and SHASUMS256.txt (${node.sha256}), ${target.keep.join(" and ")} staged in desktop/stage/node`);
  fs.writeFileSync(path.join(stageDirectory, "stage.json"), `${JSON.stringify({ version, distribution: "desktop", platform, arch, node: { version: nodeVersion, archive: node.archive, sha256: node.sha256 }, staged: new Date().toISOString() }, null, 2)}\n`);
  log(`staged ${version} for ${platform}-${arch} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  return { version, platform, arch, node };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const flag = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
  };
  try {
    stage({ platform: flag("platform", process.platform), arch: flag("arch", process.arch), refresh: process.argv.includes("--refresh") });
  } catch (error) {
    console.error(`stage: ${error.message}`);
    process.exit(1);
  }
}
