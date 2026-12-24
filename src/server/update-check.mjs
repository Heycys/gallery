import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { CACHE_FILE, FRESH, RELEASES_PAGE, REPOSITORY, RETRY, TIMEOUT, cacheDirectory, checkOff, installerName, npmSettings, claimCheck, stale, readCache, refreshEnv, refreshWaited, registryOf, releasesUrl, upgradeRun } from "../cli/updates.mjs";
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
//   browser, and a window whose shell has no checkUpdates. GitHub's API allows an address sixty requests an hour without a sign-in:
//   past that (403, 429) the releases' page is asked instead, which answers without the installer's digest (askPage).
// - npx, dev: nothing is asked (npx takes the newest itself; a source checkout is no release).
// GALLERY_UPDATE_FEED (the tests' alone) stands in for npm's registry, GitHub's API and its releases' page; GALLERY_TEST_DISTRIBUTION
// (the tests' alone) makes the server of a checkout answer about and updates as one of another distribution.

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

/** The releases' pages for a person: GitHub's (RELEASES_PAGE), or the test feed's in their place (<feed>Heycys/gallery/releases), never the two mixed. */
export function releasesPage(env = process.env) {
  const feed = env.GALLERY_UPDATE_FEED;
  return feed ? `${feed.endsWith("/") ? feed : `${feed}/`}${REPOSITORY}/releases` : RELEASES_PAGE;
}

/** The version whose release page `location` (a redirect of <pages>/latest) is: exactly <pages>/tag/v<version> (RELEASED), nothing before or after; else null. */
function taggedVersion(location, pages) {
  try {
    const address = new URL(location, `${pages}/latest`).href;
    const tag = new URL(`${pages}/tag/v`).href;
    const version = address.startsWith(tag) ? address.slice(tag.length) : "";
    return RELEASED.test(version) ? version : null;
  } catch {
    return null;
  }
}

/** One HEAD whose redirect is read, not followed, with `fetchImpl` (Node's fetch; Electron's cannot: desktop/main/updates.cjs netHop): { status, location }. */
const hopOf = (fetchImpl) => async (url, init) => {
  const response = await fetchImpl(url, { ...init, method: "HEAD", redirect: "manual" });
  return { status: response.status, location: response.headers.get("location") };
};

/**
 * The second way, after the API's 403 or 429 (desktop/main/updates.cjs askPage, the same): <pages>/latest redirects to the latest
 * release's page, whose address names its version, and GitHub counts neither against the API's limit. When that version is newer, a
 * HEAD of this platform's installer (its redirect to GitHub's file host followed) says whether it is there (404: "noInstaller") and
 * its size. releaseOutcome's shape and `via: "page"`; null when this way does not answer either. No digest comes this way: the app's
 * installer (desktop/main/install-update.cjs) asks the API for it, as before, so a page offers the manual download.
 */
async function askPage({ version, platform, arch, env, fetchImpl, hop, signal }) {
  const pages = releasesPage(env);
  const headers = { "User-Agent": "Gallery" };
  const { status, location } = await hop(`${pages}/latest`, { signal, headers });
  const latest = status >= 300 && status < 400 && location ? taggedVersion(location, pages) : null;
  if (!latest) return null;
  const found = { state: "latest", latest, page: `${pages}/tag/v${latest}`, installer: null, download: null, size: null, via: "page" };
  if (compareVersions(latest, version) <= 0) return found;
  const installer = installerName(latest, platform, arch);
  if (!installer) return { ...found, state: "noInstaller" };
  const download = `${pages}/download/v${latest}/${installer}`;
  const response = await fetchImpl(download, { method: "HEAD", signal, headers });
  if (response.status === 404) return { ...found, state: "noInstaller", installer };
  if (!response.ok) return null;
  const size = Number(response.headers.get("content-length"));
  return { ...found, state: "newer", installer, download, size: Number.isSafeInteger(size) && size > 0 ? size : null };
}

/**
 * GitHub asked once (`fetchImpl`, `GITHUB_TIMEOUT`): releaseOutcome of its API's answer; "latest" when there is no release (404),
 * "offline" for no answer, another status or no JSON. On 403 or 429 alone (the API's limit of sixty an hour for an address, which
 * those behind one proxy share) the releases' page is asked instead (askPage; `hop`: one request whose redirect is read), and it is
 * "refused" only when that does not answer either. `timeout` and a half bounds both ways together: 12 seconds for who clicked.
 */
export async function askGitHub({ version, platform, arch, env = process.env, fetchImpl = fetch, hop = hopOf(fetchImpl), timeout = GITHUB_TIMEOUT }) {
  const none = { latest: null, page: null, installer: null, download: null, size: null };
  const whole = AbortSignal.timeout(Math.round(timeout * 1.5));
  let response;
  try {
    response = await fetchImpl(releasesUrl(env), { signal: AbortSignal.timeout(timeout), headers: { Accept: "application/vnd.github+json", "User-Agent": "Gallery" } });
  } catch {
    return { state: "offline", ...none };
  }
  if (response.status === 403 || response.status === 429) {
    const found = await askPage({ version, platform, arch, env, fetchImpl, hop, signal: whole }).catch(() => null);
    return found ?? { state: "refused", ...none };
  }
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
// later) and for what came by the releases' page (via: the API is asked again an hour later, for the in-app update's turn), and
// only for the version, platform and architecture it was for.
const githubChecks = new Map();
const SHORT_LIVED = new Set(["offline", "refused", "noInstaller"]);
/** How long an answer of this state, come this way (`via`), is kept for the background (desktop/main/updates.cjs keptFor, held equal by a test). */
export const keptFor = (state, via) => (via || SHORT_LIVED.has(state) ? RETRY : FRESH);
const keptFresh = (kept, at) => at - kept.checked >= 0 && at - kept.checked < keptFor(kept.outcome.state, kept.outcome.via);
/** Forget both completed and pending checks (the tests'). */
export const forgetGitHub = () => githubChecks.clear();

/**
 * What GET /__gallery/updates answers: { ok, updates (UPDATES_VERSION), source, distribution, version, platform, arch, state, latest,
 * command, download, installer, size, page, checked }, and `via: "page"` when GitHub's answer came by its releases' page (askPage).
 * `now`: 检查更新… asked (the registry or GitHub asked at once, whatever GALLERY_NO_UPDATE_CHECK says: the user asked); else the
 * background's (有新版本 beside 设置): "off" under GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER, "unknown" while npm's answer is not in. `state` beside the sources' own: "npx" and "dev" (nothing asked).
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
