"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { releasesUrl, releaseOutcome, RELEASES_PAGE, compareVersions } = require("./updates.cjs");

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
  if (platform === "darwin") {
    const zip = found.installer.replace(/\.dmg$/, ".zip");
    const feed = asset(zip.replace(/\.zip$/, ".json"));
    if (!feed || !asset(zip)) fail("manual");
    return { url: feed.browser_download_url };
  }
  const exe = asset(found.installer);
  if (!exe || !/^sha256:[a-f0-9]{64}$/.test(exe.digest) || !Number.isSafeInteger(exe.size) || exe.size < 1 || exe.size > limit) fail("manual");
  return { url: exe.browser_download_url, name: exe.name, digest: exe.digest.slice(7), size: exe.size };
}

async function verified(file, asset) {
  try {
    const stat = await fsp.lstat(file);
    if (!stat.isFile() || stat.size !== asset.size) return false;
    const hash = createHash("sha256");
    for await (const part of fs.createReadStream(file)) hash.update(part);
    return hash.digest("hex") === asset.digest;
  } catch { return false; }
}

async function stageWindows(asset, { dir, fetchImpl }, progress) {
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, asset.name);
  if (await verified(file, asset)) return file;
  const tmp = file + ".part";
  await fsp.rm(tmp, { force: true });
  const signal = AbortSignal.timeout(15 * 60_000);
  try {
    const response = await fetchImpl(asset.url, { signal, credentials: "omit" });
    if (!response.ok || !response.body) fail("network");
    let bytes = 0;
    await pipeline(response.body, async function* (body) {
      for await (const part of body) {
        bytes += part.length;
        if (bytes > asset.size) fail("integrity");
        progress(Math.floor(100 * bytes / asset.size));
        yield part;
      }
    }, fs.createWriteStream(tmp, { flags: "wx", mode: 0o600 }), { signal });
    if (!await verified(tmp, asset)) fail("integrity");
    await fsp.rename(tmp, file);
    return file;
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => {});
  }
}

// Squirrel.Mac checks the signed application against the installed application's identity.
function stageMac(url, updater) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(Object.assign(new Error("timeout"), { reason: "manual" })), 15 * 60_000);
    function done(error) {
      clearTimeout(timer);
      updater.removeListener("error", done);
      updater.removeListener("update-not-available", missing);
      updater.removeListener("update-downloaded", ready);
      if (error) reject(error);
      else resolve();
    }
    const missing = () => done(new Error("no update"));
    const ready = () => done();
    updater.once("error", done);
    updater.once("update-not-available", missing);
    updater.once("update-downloaded", ready);
    try {
      updater.setFeedURL({ url });
      updater.checkForUpdates();
    } catch (error) { done(error); }
  });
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
  quit, launch = startInstaller, log = () => {} }) {
  const options = { version, platform, arch, dir, fetchImpl };
  if (enabled && platform === "win32") {
    // Only this app holds the single-instance lock. Keep a verified candidate for a later retry.
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const match = /^Gallery-Setup-(\d+\.\d+\.\d+)-x64\.exe(\.part)?$/.exec(entry.name);
        if (entry.isFile() && match && (match[2] || compareVersions(match[1], version) <= 0)) {
          try { fs.unlinkSync(path.join(dir, entry.name)); } catch {}
        }
      }
    } catch {}
  }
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
    let file = null;
    if (platform === "win32") {
      file = await stageWindows(asset, options, percent => { state = { ...state, percent }; });
    } else {
      await stageMac(asset.url, updater);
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
