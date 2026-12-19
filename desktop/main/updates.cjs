"use strict";
// 检查更新… in the desktop app's window (docs/desktop.md "Check for updates"):
// the main process asks GitHub for Gallery's latest release with Electron's net.fetch, which goes through the system's proxy (often
// needed for GitHub from China; Node's fetch in the server does not), compares it with the app's own version (app.getVersion(): the
// shell's, which the installer updates, not the server's, which may be npm's and newer) and looks for this platform's installer by
// name. The window's workbench asks through the preload (window.galleryDesktop.checkUpdates) and shows the answer; a workbench
// without that function asks the server (GET /__gallery/updates), which does the same with Node's fetch.
//
// The outcome is src/server/update-check.mjs releaseOutcome's, the same function kept apart because the main process is CommonJS in
// app.asar and the package is bundled (tests/unit/desktop-updates.mjs holds the two to each other, and installerName to
// src/cli/updates.mjs's). Nothing here touches a window: registerUpdates is what D1's index.cjs calls, the preload's function is
// one line (docs/desktop.md says both).
const fs = require("node:fs");
const path = require("node:path");

/** The IPC channel of window.galleryDesktop.checkUpdates (ipcRenderer.invoke(UPDATES_CHANNEL, { now })). */
const UPDATES_CHANNEL = "gallery:check-updates";
/** The answer's shape version (GET /__gallery/updates' too): a field is only ever added. */
const UPDATES_VERSION = 1;
const GITHUB_API = "https://api.github.com/";
const REPOSITORY = "Heycys/gallery";
const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases`;
/**
 * How long GitHub is waited for; how long an answer is kept for the background: a day, and an hour for what is not settled yet
 * (offline, refused, and noInstaller: a release is published before its installers are built and put on it, twenty to thirty
 * minutes later, or later still when a platform's build is run again).
 */
const GITHUB_TIMEOUT = 8000;
const FRESH = 24 * 60 * 60 * 1000;
const RETRY = 60 * 60 * 1000;
const SHORT_LIVED = new Set(["offline", "refused", "noInstaller"]);
/** How long an answer of this state is kept for the background (src/server/update-check.mjs keptFor). */
const keptFor = (state) => (SHORT_LIVED.has(state) ? RETRY : FRESH);
const RELEASED = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

/** -1, 0 or 1 as version `a` is older than, the same as or newer than `b` (src/shared/versions.mjs compareVersions). */
function compareVersions(a, b) {
  const parts = (version) => String(version ?? "0").split(/[.+-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index++) if ((x[index] ?? 0) !== (y[index] ?? 0)) return (x[index] ?? 0) < (y[index] ?? 0) ? -1 : 1;
  return 0;
}

/** The installer of Gallery `version` for `platform` and `arch` by the name the release carries it, or null (src/cli/updates.mjs installerName). */
function installerName(version, platform = process.platform, arch = process.arch) {
  if (platform === "win32" && arch === "x64") return `Gallery-Setup-${version}-x64.exe`;
  if (platform === "darwin" && (arch === "arm64" || arch === "x64")) return `Gallery-${version}-${arch}.dmg`;
  return null;
}

/** Where GitHub says the latest release: its API, or GALLERY_UPDATE_FEED's server (the tests' alone; src/cli/updates.mjs releasesUrl). */
function releasesUrl(env = process.env) {
  const feed = env.GALLERY_UPDATE_FEED;
  return `${feed ? (feed.endsWith("/") ? feed : `${feed}/`) : GITHUB_API}repos/${REPOSITORY}/releases/latest`;
}

function feedOrigin(env) {
  try {
    return env.GALLERY_UPDATE_FEED ? new URL(env.GALLERY_UPDATE_FEED).origin : null;
  } catch {
    return null;
  }
}

/** `value` when it is an address to open for a person: GitHub's (https://github.com/…) or the test feed's; else null. */
function trustedLink(value, env = process.env) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname === "github.com") return url.href;
    return feedOrigin(env) && url.origin === feedOrigin(env) ? url.href : null;
  } catch {
    return null;
  }
}

/** What GitHub's latest release says to `version` on `platform` and `arch` (src/server/update-check.mjs releaseOutcome, the same). */
function releaseOutcome(release, { version, platform, arch, env = process.env }) {
  const tag = typeof release?.tag_name === "string" ? release.tag_name.replace(/^v/, "") : "";
  if (!RELEASED.test(tag)) return { state: "offline", latest: null, page: null, installer: null, download: null, size: null };
  const page = trustedLink(release.html_url, env) ?? `${RELEASES_PAGE}/tag/v${tag}`;
  const installer = installerName(tag, platform, arch);
  if (compareVersions(tag, version) <= 0) return { state: "latest", latest: tag, page, installer: null, download: null, size: null };
  const asset = installer && Array.isArray(release.assets) ? release.assets.find((each) => each?.name === installer && trustedLink(each.browser_download_url, env)) : null;
  if (!asset) return { state: "noInstaller", latest: tag, page, installer, download: null, size: null };
  return { state: "newer", latest: tag, page, installer, download: trustedLink(asset.browser_download_url, env), size: Number.isFinite(asset.size) ? asset.size : null };
}

/**
 * GitHub asked once with `fetchImpl` (net.fetch in the app; GITHUB_TIMEOUT): "refused" on 403 or 429, "latest" when there is no
 * release (404), "offline" for no answer, another status or no JSON; else releaseOutcome (src/server/update-check.mjs askGitHub).
 */
async function askGitHub({ version, platform, arch, env = process.env, fetchImpl, timeout = GITHUB_TIMEOUT }) {
  const none = { latest: null, page: null, installer: null, download: null, size: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try {
    response = await fetchImpl(releasesUrl(env), { signal: controller.signal, headers: { Accept: "application/vnd.github+json", "User-Agent": "Gallery" } });
  } catch {
    clearTimeout(timer);
    return { state: "offline", ...none };
  }
  try {
    if (response.status === 403 || response.status === 429) return { state: "refused", ...none };
    if (response.status === 404) return { state: "latest", ...none };
    if (!response.ok) return { state: "offline", ...none };
    return releaseOutcome(await response.json(), { version, platform, arch, env });
  } catch {
    return { state: "offline", ...none };
  } finally {
    clearTimeout(timer);
  }
}

const offOf = (env) => ["GALLERY_NO_UPDATE_CHECK", "CI", "NO_UPDATE_NOTIFIER"].some((name) => !["", "0", "false", undefined].includes(env[name]));

/**
 * The app's checker: check({ now }) resolves to what GET /__gallery/updates answers, for the app itself ({ ok, updates, source
 * "github", distribution "desktop", version, platform, arch, state, latest, command (null), download, installer, size, page,
 * checked }). `now` (检查更新… clicked) asks GitHub at once; else (the background: 有新版本 beside 设置) the answer kept in `file`
 * (<userData>/update-check.json) while fresh (keptFor: a day; an hour after offline, refused or noInstaller), "off" under GALLERY_NO_UPDATE_CHECK, CI or
 * NO_UPDATE_NOTIFIER. Never rejects.
 */
function createUpdates({ version, platform = process.platform, arch = process.arch, env = process.env, fetchImpl, file = null, clock = Date.now } = {}) {
  const read = () => {
    try {
      return file ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
    } catch {
      return null;
    }
  };
  const write = (kept) => {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(kept)}\n`);
      fs.renameSync(`${file}.tmp`, file);
    } catch {}
  };
  const key = () => `${version} ${platform} ${arch} ${env.GALLERY_UPDATE_FEED ?? ""}`;
  // GitHub asked once at a time: a check that comes while one is asking takes its answer (a page asking again and again uses no
  // more of GitHub's hourly allowance than one that asks once).
  let asking = null;
  const ask = (at) => {
    asking ??= askGitHub({ version, platform, arch, env, fetchImpl }).then((outcome) => {
      write({ key: key(), checked: at, outcome });
      return { outcome, checked: at };
    }).finally(() => { asking = null; });
    return asking;
  };
  async function check({ now = false } = {}) {
    const at = clock();
    const base = { ok: true, updates: UPDATES_VERSION, source: "github", distribution: "desktop", version, platform, arch, latest: null, command: null, download: null, installer: null, size: null, page: null, checked: at };
    try {
      if (!now && offOf(env)) return { ...base, state: "off" };
      const kept = now ? null : read();
      if (kept && kept.key === key() && kept.outcome && at - kept.checked >= 0 && at - kept.checked < keptFor(kept.outcome.state)) {
        return { ...base, ...kept.outcome, checked: kept.checked };
      }
      const { outcome, checked } = await ask(at);
      return { ...base, ...outcome, checked };
    } catch {
      return { ...base, state: "offline" };
    }
  }
  return { check };
}

/**
 * Wires the checker to the window (what D1's main process calls once, after ready): ipcMain.handle(UPDATES_CHANNEL) answers
 * window.galleryDesktop.checkUpdates({ now }) for a frame `trusted` says is the workbench's (the server's origin, the top frame);
 * any other sender is answered { ok: false, reason: "sender" }. GitHub is asked with `net.fetch` (Electron's: the system's proxy),
 * the app's version is `app.getVersion()`, the kept answer is <userData>/update-check.json. Returns the checker (createUpdates).
 */
function registerUpdates({ ipcMain, app, net, trusted, env = process.env, prepare, platform, arch }) {
  const updates = createUpdates({ version: app.getVersion(), platform, arch, env, fetchImpl: (url, init) => net.fetch(url, init), file: path.join(app.getPath("userData"), "update-check.json") });
  // Only a trusted background check can start a silent download. A shared cached
  // answer (many windows, reloads) gets one attempt, even when verification fails.
  // The installer looks up the official asset again and accepts no URL from here.
  let attempted = null;
  ipcMain.handle(UPDATES_CHANNEL, async (event, options) => {
    if (!trusted(event)) return { ok: false, reason: "sender" };
    const now = Boolean(options?.now);
    const result = await updates.check({ now });
    if (!now && prepare && result.state === "newer" && result.latest &&
        (attempted?.latest !== result.latest || attempted.checked !== result.checked)) {
      attempted = { latest: result.latest, checked: result.checked };
      await prepare(result.latest);
    }
    return result;
  });
  return updates;
}

module.exports = { UPDATES_CHANNEL, UPDATES_VERSION, RELEASES_PAGE, GITHUB_TIMEOUT, keptFor, compareVersions, installerName, releasesUrl, trustedLink, releaseOutcome, askGitHub, createUpdates, registerUpdates };
