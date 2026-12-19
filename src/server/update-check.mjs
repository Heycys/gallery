import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { CACHE_FILE, FRESH, RELEASES_PAGE, RETRY, TIMEOUT, cacheDirectory, checkOff, installerName, npmSettings, claimCheck, stale, readCache, refreshEnv, refreshWaited, registryOf, releasesUrl, upgradeRun } from "../cli/updates.mjs";
import { DISTRIBUTIONS } from "../shared/distribution.mjs";
import { distribution as here } from "../shared/paths.mjs";
import { galleryVersion } from "../shared/preview-server.mjs";
import { compareVersions, RELEASED } from "../shared/versions.mjs";

// GET /__gallery/updates (src/server/projects.mjs): what 设置 › 检查更新… says, and whether 设置 shows 有新版本
// (the desktop plan's 1.4 and D4; docs/workbench.md "Install Skill and Check for updates", docs/internals.md "GET /__gallery/updates").
// One answer for every way Gallery came to the machine (its distribution, ../shared/distribution.mjs):
// - npm: npm's latest @heycys/gallery, by the cache gallery --version keeps (../cli/updates.mjs claimCheck): in the background the
//   cache refreshed when stale, with a bounded wait for an in-flight check. Asked (`now`), the registry is checked at once by
//   the same ../cli/update-fetch.mjs --version starts (refreshWaited: through npm's proxy and registry), then the cache read.
// - desktop: GitHub's latest release (`releasesUrl`), its installer for this platform looked for by name (`installerName`). The
//   desktop app's window asks GitHub itself, through the system's proxy (desktop/main/updates.cjs, the same outcome: releaseOutcome
//   here and there, held to each other by tests/unit/desktop-updates.mjs); this route answers a page of the app's server opened in a
//   browser, and a window whose shell has no checkUpdates.
// - npx, dev: nothing is asked (npx takes the newest itself; a source checkout is no release).
// GALLERY_UPDATE_FEED (the tests' alone) stands in for npm's registry and GitHub's API; GALLERY_TEST_DISTRIBUTION (the tests' alone)
// makes the server of a checkout answer about and updates as one of another distribution.

/** The answer's shape version: a field is only ever added. */
export const UPDATES_VERSION = 1;
/** How long GitHub is waited for (the plan's 8 seconds). */
export const GITHUB_TIMEOUT = 8000;

/** The distribution this server answers as: its own, or GALLERY_TEST_DISTRIBUTION's (the tests' alone) when that names one. */
export const servedDistribution = (env = process.env) => (DISTRIBUTIONS.includes(env.GALLERY_TEST_DISTRIBUTION) ? env.GALLERY_TEST_DISTRIBUTION : here);

/** Where 检查更新… asks for `distribution`: "github" (the desktop app), "npm", or "none" (npx, a checkout). The same as GET /__gallery/about's updates.source. */
export const sourceOf = (distribution) => (distribution === "desktop" ? "github" : distribution === "npm" ? "npm" : "none");

/** The feed a test named (GALLERY_UPDATE_FEED), as an origin, or null. */
function feedOrigin(env) {
  try {
    return env.GALLERY_UPDATE_FEED ? new URL(env.GALLERY_UPDATE_FEED).origin : null;
  } catch {
    return null;
  }
}

/** `value` when it is an address to open for a person: GitHub's (https://github.com/…), or the test feed's; else null. */
export function trustedLink(value, env = process.env) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname === "github.com") return url.href;
    return feedOrigin(env) && url.origin === feedOrigin(env) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * What GitHub's latest release (`release`, its API's JSON) says to Gallery `version` on `platform` and `arch`: { state, latest, page,
 * installer, download, size }. `state`: "latest" (the release is no newer), "newer" (newer, with this platform's installer: `download`
 * its address, `size` its bytes), "noInstaller" (newer, without one: `installer` the name looked for, null where Gallery has none),
 * or "offline" (the answer says no version). `page`: the release's page (its html_url, else the releases' tag page). Links are
 * GitHub's alone (trustedLink). desktop/main/updates.cjs releaseOutcome is the same function for the window.
 */
export function releaseOutcome(release, { version, platform, arch, env = process.env }) {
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
 * GitHub asked once (`fetchImpl`, `GITHUB_TIMEOUT`): releaseOutcome of its answer; "refused" when it says 403 or 429 (its limit of
 * sixty an hour for an address), "latest" when there is no release (404), "offline" for no answer, another status or no JSON.
 */
export async function askGitHub({ version, platform, arch, env = process.env, fetchImpl = fetch, timeout = GITHUB_TIMEOUT }) {
  const none = { latest: null, page: null, installer: null, download: null, size: null };
  let response;
  try {
    response = await fetchImpl(releasesUrl(env), { signal: AbortSignal.timeout(timeout), headers: { Accept: "application/vnd.github+json", "User-Agent": "Gallery" } });
  } catch {
    return { state: "offline", ...none };
  }
  if (response.status === 403 || response.status === 429) return { state: "refused", ...none };
  if (response.status === 404) return { state: "latest", ...none };
  if (!response.ok) return { state: "offline", ...none };
  try {
    return releaseOutcome(await response.json(), { version, platform, arch, env });
  } catch {
    return { state: "offline", ...none };
  }
}

/** What the update cache file says of npm's latest for `registry` after a check: { latest, failed }. */
function cacheSays(file, registry) {
  const cache = readCache(file);
  if (!cache || cache.registry !== registry) return { latest: null, failed: true };
  const latest = typeof cache.latest === "string" && RELEASED.test(cache.latest) ? cache.latest : null;
  return { latest, failed: Boolean(cache.failed) };
}

/** A tab or the CLI may already have started the same check. Wait only for a recent claim.
 * A failed fetch clears checking. A crashed worker must not stall every visit for the retry hour. */
async function waitForClaim(file, registry, started) {
  const maxWait = TIMEOUT + 3000;
  const age = Date.now() - started;
  if (!(age >= 0 && age < maxWait)) return;
  let left = maxWait - age;
  for (const delay of [100, 200, 400, 800, 1500, 2000, 3000]) {
    await wait(Math.min(delay, left));
    left -= delay;
    const cache = readCache(file);
    if (left <= 0 || !cache?.checking || cache.checked !== started || cache.registry !== registry) break;
  }
}

/** Unlike the CLI's immediate reply, this background request can await a cold cache without delaying
 * startup. Share gallery --version's claim so another page doesn't repeat the network request. */
export async function askNpm({ version, env = process.env, now = false, refresh = refreshWaited }) {
  if (!now && checkOff(env)) return { state: "off", latest: null };
  const npm = npmSettings({ env });
  const registry = registryOf(env, npm);
  const file = path.join(cacheDirectory({ env }), CACHE_FILE);
  const cache = readCache(file);
  if (now || (stale(cache, registry) && claimCheck(file, registry, cache))) {
    const ok = await refresh(file, registry, { env: refreshEnv(env, npm) });
    if (now && ok === false) return { state: "offline", latest: null };
  } else if (cache?.registry === registry && cache.checking) {
    await waitForClaim(file, registry, cache.checked);
  }
  const { latest, failed } = cacheSays(file, registry);
  if (now && (failed || !latest)) return { state: "offline", latest: null };
  if (!latest) return { state: "unknown", latest: null };
  return compareVersions(latest, version) > 0 ? { state: "newer", latest } : { state: "latest", latest };
}

// GitHub's answer kept for the background (this server's own memory): a day, an hour for what is not settled yet (offline,
// refused, and noInstaller: a release is published before its installers are built and put on it, twenty to thirty minutes
// later), and only for the version, platform and architecture it was for.
const githubChecks = new Map();
const SHORT_LIVED = new Set(["offline", "refused", "noInstaller"]);
/** How long an answer of this state is kept for the background (desktop/main/updates.cjs keptFor, held equal by a test). */
export const keptFor = (state) => (SHORT_LIVED.has(state) ? RETRY : FRESH);
const keptFresh = (kept, at) => at - kept.checked >= 0 && at - kept.checked < keptFor(kept.outcome.state);
/** Forget both completed and pending checks (the tests'). */
export const forgetGitHub = () => githubChecks.clear();

/**
 * What GET /__gallery/updates answers: { ok, updates (UPDATES_VERSION), source, distribution, version, platform, arch, state, latest,
 * command, download, installer, size, page, checked }. `now`: 检查更新… asked (the registry or GitHub asked at once, whatever
 * GALLERY_NO_UPDATE_CHECK says: the user asked); else the background's (有新版本 beside 设置): "off" under GALLERY_NO_UPDATE_CHECK, CI or
 * NO_UPDATE_NOTIFIER, "unknown" while npm's answer is not in. `state` beside the sources' own: "npx" and "dev" (nothing asked).
 * `command` (npm, newer): what updates it, `gallery update` (upgradeRun). Never throws.
 */
export async function updatesOf({ now = false, distribution = servedDistribution(), version = galleryVersion, platform = process.platform, arch = process.arch, env = process.env, at = Date.now(), fetchImpl = fetch, refresh = refreshWaited } = {}) {
  const source = sourceOf(distribution);
  const base = { ok: true, updates: UPDATES_VERSION, source, distribution, version, platform, arch, latest: null, command: null, download: null, installer: null, size: null, page: null, checked: at };
  try {
    if (distribution === "npx" || distribution === "dev") return { ...base, state: distribution };
    if (!now && checkOff(env)) return { ...base, state: "off" };
    if (source === "npm") {
      const npm = await askNpm({ version, env, now, refresh });
      return { ...base, ...npm, command: npm.state === "newer" ? upgradeRun(npm.latest) : null, page: npm.state === "newer" ? RELEASES_PAGE : null };
    }
    const key = `${version} ${platform} ${arch} ${env.GALLERY_UPDATE_FEED ?? ""}`;
    // Tabs share the pending check. A manual refresh replaces its entry immediately.
    // A late reply only updates its own entry, even after a refresh or a reset.
    let check = githubChecks.get(key);
    if (now || !check || (check.outcome && !keptFresh(check, at))) {
      check = { checked: at, pending: askGitHub({ version, platform, arch, env, fetchImpl }).catch(() => ({ state: "offline" })) };
      githubChecks.set(key, check);
    }
    check.outcome ??= await check.pending;
    return { ...base, ...check.outcome, checked: check.checked };
  } catch {
    return { ...base, state: "offline" };
  }
}
