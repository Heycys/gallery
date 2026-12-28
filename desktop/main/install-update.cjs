"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { releasesUrl, releaseOutcome, RELEASES_PAGE, compareVersions } = require("./updates.cjs");
const { download: fetchWhole, verified } = require("./update-download.cjs");
const { handOver } = require("./update-mac.cjs");

const limit = 1024 ** 3;
const fail = reason => { throw Object.assign(new Error(reason), { reason }); };
const valid = version => typeof version === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version);

// Only the official stable release. Neither a renderer-provided address nor a test feed can supply executable bytes.
async function releaseFor(latest, { version, platform, arch, fetchImpl }) {
  const reply = await fetchImpl(releasesUrl({}), {
    redirect: "error", signal: AbortSignal.timeout(12_000), cache: "no-store",
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Gallery" },
  });
  if (!reply.ok) fail([403, 429].includes(reply.status) ? "refused" : "network");
  const release = await reply.json();
  const found = releaseOutcome(release, { version, platform, arch, env: {} });
  if (found.state !== "newer" || found.latest !== latest || release.tag_name !== "v" + latest || release.draft || release.prerelease) fail("changed");
  const base = RELEASES_PAGE + "/download/v" + latest + "/";
  const asset = name => release.assets.find(item => item?.name === name && item.browser_download_url === base + name);
  // The Mac's updater takes the signed ZIP beside the disk image (a release without one is an unsigned preview).
  const file = asset(platform === "darwin" ? found.installer.replace(/\.dmg$/, ".zip") : found.installer);
  if (!file || !/^sha256:[a-f0-9]{64}$/.test(file.digest) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > limit) fail("manual");
  return { url: file.browser_download_url, name: file.name, digest: file.digest.slice(7), size: file.size };
}

/** The app's own files in `dir` that `keep(version, name)` does not want are taken away, and every part that names no digest (0.5.4's, which began anew each time). */
function sweep(dir, keep) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  for (const name of names) {
    const match = /^Gallery-(?:Setup-)?(\d+\.\d+\.\d+)-(?:x64|arm64)\.(?:exe|zip)(?:\.[0-9a-f]{16}\.part|(\.part))?$/.exec(name);
    if (match && (match[2] || !keep(match[1], name))) try { fs.unlinkSync(path.join(dir, name)); } catch {}
  }
}

function startInstaller(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

// One state per application, shared by all windows. A closed settings panel never cancels the download.
function createInstaller({ version, platform = process.platform, arch = process.arch, enabled, dir, fetchImpl, updater,
  quit, launch = startInstaller, log = () => {}, second }) {
  const options = { version, platform, arch, fetchImpl };
  // Only this app holds the single-instance lock. A newer version's file, whole or in part, is kept for a later try.
  if (enabled) sweep(dir, (each) => compareVersions(each, version) > 0);
  let state = { phase: enabled ? "idle" : "manual" };
  let ready = null;
  const failed = (latest, error) => {
    log("update: " + (error.reason || error.message));
    ready = null;
    state = { phase: error.reason === "manual" ? "manual" : "error", latest, reason: error.reason || "network" };
  };
  // The native updater can still emit an error after the download callback (e.g. during installation).
  if (enabled && platform === "darwin") updater.on("error", error => log("update: " + error.message));
  async function download(latest) {
    const asset = await releaseFor(latest, options);
    sweep(dir, (_version, name) => name.startsWith(asset.name));
    let file = await fetchWhole(asset, { dir, fetchImpl, log, second, progress: ({ bytes, slow }) => {
      state = { phase: "downloading", latest, percent: Math.floor(100 * bytes / asset.size), bytes, size: asset.size, slow };
    } });
    if (platform === "darwin") {
      state = { phase: "downloading", latest, checking: true };
      await handOver(file, { latest, updater, second });
      // Squirrel holds the unpacked application now.
      await fsp.rm(file, { force: true }).catch(() => {});
      file = null;
    }
    ready = { latest, asset, file };
    state = { phase: "ready", latest };
  }
  async function request(action, latest) {
    if (!enabled || action === "status") return state;
    if (!valid(latest)) return { phase: "error", reason: "invalid" };
    if (state.phase === "downloading" || state.phase === "restarting") return state;
    if (action === "download" && ready?.latest !== latest) {
      ready = null;
      state = { phase: "downloading", latest };
      download(latest).catch(error => failed(latest, error));
    } else if (action === "install" && ready?.latest === latest) {
      state = { phase: "restarting", latest };
      try {
        if (ready.file && !await verified(ready.file, ready.asset)) fail("integrity");
        quit(); // use Gallery's normal save and close path; will-quit is reached only if accepted
      } catch (error) { failed(latest, error); }
    }
    return state;
  }
  function cancel() {
    if (state.phase === "restarting") state = { phase: "ready", latest: ready.latest };
  }
  async function apply() {
    if (state.phase !== "restarting" || !ready) return false;
    try {
      if (platform === "darwin") updater.quitAndInstall();
      else {
        if (!await verified(ready.file, ready.asset)) fail("integrity");
        await launch(ready.file);
      }
      return true;
    } catch (error) { failed(ready.latest, error); return false; }
  }
  return { request, cancel, apply, restarting: () => state.phase === "restarting" };
}

module.exports = { createInstaller };
