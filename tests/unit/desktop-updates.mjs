import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import * as cli from "../../src/cli/updates.mjs";
import * as server from "../../src/server/update-check.mjs";
import { aboutOf } from "../../src/server/about.mjs";
import { compareVersions } from "../../src/shared/versions.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// 设置 › 检查更新… (docs/internals.md "GET /__gallery/updates", docs/desktop.md
// "Check for updates"). Two answers of one shape: the server's (src/server/update-check.mjs updatesOf: npm's registry by the cache
// gallery --version keeps, GitHub's latest release for the desktop app's server in a browser, nothing for npx and a checkout) and the
// desktop app's main process (desktop/main/updates.cjs: GitHub through Electron's net.fetch, the shell's version, a kept answer in
// <userData>/update-check.json, the IPC handler the preload's checkUpdates invokes). The two copies of releaseOutcome, installerName,
// releasesUrl and compareVersions are held to each other here (the main process is CommonJS in app.asar, the package is bundled).
// No test asks npm or GitHub: a server of the test's own stands in for both (GALLERY_UPDATE_FEED).

const require = createRequire(import.meta.url);
const desktop = require("../../desktop/main/updates.cjs");
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-desktop-updates-")));

// ---------- the two copies agree ----------

for (const version of ["0.5.0", "0.5.1", "1.0.0"]) {
  for (const [platform, arch] of [["win32", "x64"], ["win32", "arm64"], ["darwin", "arm64"], ["darwin", "x64"], ["linux", "x64"], ["freebsd", "x64"]]) {
    assert.equal(desktop.installerName(version, platform, arch), cli.installerName(version, platform, arch), `installerName ${version} ${platform} ${arch}`);
  }
}
for (const [a, b] of [["0.5.0", "0.5.1"], ["0.5.10", "0.5.9"], ["1.0.0", "1.0.0"], ["0.6.0", "0.5.99"], ["v0.5.1", "0.5.0"], ["0.5.0-beta", "0.5.0"]]) {
  assert.equal(desktop.compareVersions(a, b), compareVersions(a, b), `compareVersions ${a} ${b}`);
}
for (const env of [{}, { GALLERY_UPDATE_FEED: "http://127.0.0.1:9/" }, { GALLERY_UPDATE_FEED: "http://127.0.0.1:9" }]) {
  assert.equal(desktop.releasesUrl(env), cli.releasesUrl(env), `releasesUrl ${JSON.stringify(env)}`);
}
assert.equal(desktop.RELEASES_PAGE, cli.RELEASES_PAGE);
assert.equal(desktop.UPDATES_VERSION, server.UPDATES_VERSION);
assert.equal(desktop.GITHUB_TIMEOUT, server.GITHUB_TIMEOUT);
// How long the background keeps an answer: a day, an hour for what is not settled yet, noInstaller among them (a release is published
// before its installers are built and put on it: a day's wait would hide them).
for (const state of ["newer", "latest", "noInstaller", "offline", "refused", "off"]) {
  assert.equal(desktop.keptFor(state), server.keptFor(state), `keptFor ${state}: the two copies agree`);
  assert.equal(server.keptFor(state), ["noInstaller", "offline", "refused"].includes(state) ? cli.RETRY : cli.FRESH, `keptFor ${state}`);
}
assert.equal(cli.RETRY, 60 * 60 * 1000, "an hour");

const gh = (name) => `https://github.com/Heycys/gallery/releases/download/v0.5.1/${name}`;
const releaseOf = (tag, names, more = {}) => ({ tag_name: tag, html_url: `https://github.com/Heycys/gallery/releases/tag/${tag}`, assets: names.map((name) => ({ name, size: 150_000_000, browser_download_url: gh(name) })), ...more });
const cases = [
  ["newer, this platform's installer", releaseOf("v0.5.1", ["Gallery-Setup-0.5.1-x64.exe", "Gallery-0.5.1-arm64.dmg"]), { version: "0.5.0", platform: "win32", arch: "x64" }, { state: "newer", latest: "0.5.1", installer: "Gallery-Setup-0.5.1-x64.exe", download: gh("Gallery-Setup-0.5.1-x64.exe"), size: 150_000_000 }],
  ["newer, the Apple silicon DMG", releaseOf("v0.5.1", ["Gallery-0.5.1-x64.dmg", "Gallery-0.5.1-arm64.dmg"]), { version: "0.5.0", platform: "darwin", arch: "arm64" }, { state: "newer", installer: "Gallery-0.5.1-arm64.dmg", download: gh("Gallery-0.5.1-arm64.dmg") }],
  ["newer, no installer for this platform", releaseOf("v0.5.1", ["Gallery-0.5.1-arm64.dmg"]), { version: "0.5.0", platform: "win32", arch: "x64" }, { state: "noInstaller", latest: "0.5.1", installer: "Gallery-Setup-0.5.1-x64.exe", download: null }],
  ["newer, a platform Gallery has none for", releaseOf("v0.5.1", ["Gallery-Setup-0.5.1-x64.exe"]), { version: "0.5.0", platform: "linux", arch: "x64" }, { state: "noInstaller", installer: null }],
  ["the installer's address not GitHub's: none", releaseOf("v0.5.1", [], { assets: [{ name: "Gallery-Setup-0.5.1-x64.exe", browser_download_url: "http://example.com/Gallery-Setup-0.5.1-x64.exe" }] }), { version: "0.5.0", platform: "win32", arch: "x64" }, { state: "noInstaller", download: null }],
  ["the same version: latest", releaseOf("v0.5.0", ["Gallery-Setup-0.5.0-x64.exe"]), { version: "0.5.0", platform: "win32", arch: "x64" }, { state: "latest", latest: "0.5.0", download: null }],
  ["an older release: latest", releaseOf("v0.4.3", []), { version: "0.5.0", platform: "win32", arch: "x64" }, { state: "latest", latest: "0.4.3" }],
  ["no version in the answer: offline", { tag_name: "nightly" }, { version: "0.5.0", platform: "win32", arch: "x64" }, { state: "offline", latest: null }],
  ["a page not GitHub's: the releases' tag page", releaseOf("v0.5.1", [], { html_url: "javascript:alert(1)" }), { version: "0.5.0", platform: "win32", arch: "x64" }, { page: "https://github.com/Heycys/gallery/releases/tag/v0.5.1" }],
];
for (const [label, release, facts, expected] of cases) {
  const ours = server.releaseOutcome(release, { ...facts, env: {} });
  assert.deepEqual(desktop.releaseOutcome(release, { ...facts, env: {} }), ours, `the two releaseOutcome agree: ${label}`);
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(ours[key], value, `${label}: ${key}`);
}
// The test feed's addresses are believed only under GALLERY_UPDATE_FEED, and only its own.
const feedRelease = { tag_name: "v9.0.0", html_url: "http://127.0.0.1:9/notes", assets: [{ name: "Gallery-Setup-9.0.0-x64.exe", browser_download_url: "http://127.0.0.1:9/dl" }] };
for (const outcome of [server.releaseOutcome, desktop.releaseOutcome]) {
  assert.equal(outcome(feedRelease, { version: "0.5.0", platform: "win32", arch: "x64", env: { GALLERY_UPDATE_FEED: "http://127.0.0.1:9/" } }).download, "http://127.0.0.1:9/dl");
  assert.equal(outcome(feedRelease, { version: "0.5.0", platform: "win32", arch: "x64", env: {} }).state, "noInstaller");
  assert.equal(outcome(feedRelease, { version: "0.5.0", platform: "win32", arch: "x64", env: { GALLERY_UPDATE_FEED: "http://127.0.0.1:8/" } }).state, "noInstaller");
}

// ---------- GitHub asked: each answer ----------

const feed = { status: 200, body: releaseOf("v0.5.1", ["Gallery-Setup-0.5.1-x64.exe"]), hang: false, asked: 0 };
const stand = http.createServer((request, response) => {
  feed.asked++;
  if (feed.hang) return; // never answers: the timeout's
  response.writeHead(feed.status, { "Content-Type": "application/json" });
  response.end(typeof feed.body === "string" ? feed.body : JSON.stringify(feed.body));
});
await new Promise((resolve) => stand.listen(0, "127.0.0.1", resolve));
const env = { GALLERY_UPDATE_FEED: `http://127.0.0.1:${stand.address().port}/` };
const facts = { version: "0.5.0", platform: "win32", arch: "x64", env, fetchImpl: fetch };
const both = async (label, expected, more = {}) => {
  const ours = await server.askGitHub({ ...facts, ...more });
  const theirs = await desktop.askGitHub({ ...facts, ...more });
  assert.deepEqual(theirs, ours, `the two askGitHub agree: ${label}`);
  assert.equal(ours.state, expected, label);
  return ours;
};
try {
  assert.equal((await both("a newer release", "newer")).download, gh("Gallery-Setup-0.5.1-x64.exe"));
  for (const status of [403, 429]) {
    feed.status = status;
    await both(`GitHub's ${status}`, "refused");
  }
  feed.status = 404;
  await both("no release yet (404)", "latest");
  for (const status of [500, 502]) {
    feed.status = status;
    await both(`${status}`, "offline");
  }
  feed.status = 200;
  feed.body = "<html>not json";
  await both("not JSON", "offline");
  feed.hang = true;
  await both("no answer in time", "offline", { timeout: 300 });
  feed.hang = false;
  await both("no server there", "offline", { env: { GALLERY_UPDATE_FEED: "http://127.0.0.1:9/" } });

  // ---------- the desktop app's checker: the kept answer, now, off ----------
  feed.status = 200;
  feed.body = releaseOf("v0.5.1", ["Gallery-Setup-0.5.1-x64.exe"]);
  let now = 1_000_000;
  const file = path.join(temporary, "userData", "update-check.json");
  const checker = desktop.createUpdates({ version: "0.5.0", platform: "win32", arch: "x64", env, fetchImpl: fetch, file, clock: () => now });
  feed.asked = 0;
  let answer = await checker.check();
  assert.deepEqual({ ok: answer.ok, updates: answer.updates, source: answer.source, distribution: answer.distribution, version: answer.version, state: answer.state, latest: answer.latest, command: answer.command, checked: answer.checked },
    { ok: true, updates: 1, source: "github", distribution: "desktop", version: "0.5.0", state: "newer", latest: "0.5.1", command: null, checked: now }, "the background's first answer: GitHub asked");
  assert.deepEqual(Object.keys(answer), Object.keys(await server.updatesOf({ distribution: "desktop", version: "0.5.0", platform: "win32", arch: "x64", env, now: true })), "the window's answer has the server's fields, in its order");
  feed.asked = 0;
  now += 60 * 60 * 1000;
  answer = await checker.check();
  assert.equal(feed.asked, 0, "an hour later the background's answer is the kept one");
  assert.equal(answer.state, "newer");
  assert.equal(answer.checked, 1_000_000, "and says when it was asked");
  answer = await checker.check({ now: true });
  assert.equal(feed.asked, 1, "检查更新… asks at once");
  now += 24 * 60 * 60 * 1000;
  await checker.check();
  assert.equal(feed.asked, 2, "a day later the background asks again");
  const together = await Promise.all(Array.from({ length: 5 }, () => checker.check({ now: true })));
  assert.equal(feed.asked, 3, "检查更新… asked five times at once (a page asking again and again): GitHub asked once");
  assert.ok(together.every((each) => each.state === "newer" && each.checked === now), "…and each has its answer");
  feed.status = 502;
  await checker.check({ now: true });
  feed.status = 200;
  now += 30 * 60 * 1000;
  assert.equal((await checker.check()).state, "offline", "half an hour after a failure the background keeps it");
  now += 31 * 60 * 1000;
  assert.equal((await checker.check()).state, "newer", "an hour after, it asks again");
  // A release without this platform's installer yet: asked again an hour later, not a day later.
  feed.body = releaseOf("v0.5.1", ["Gallery-0.5.1-arm64.dmg"]);
  assert.equal((await checker.check({ now: true })).state, "noInstaller", "the release is out, its Windows installer not yet");
  feed.body = releaseOf("v0.5.1", ["Gallery-Setup-0.5.1-x64.exe"]);
  now += 30 * 60 * 1000;
  assert.equal((await checker.check()).state, "noInstaller", "half an hour later the background keeps it");
  now += 31 * 60 * 1000;
  assert.equal((await checker.check()).state, "newer", "an hour after, it asks again and finds the installer");
  const other = desktop.createUpdates({ version: "0.5.1", platform: "win32", arch: "x64", env, fetchImpl: fetch, file, clock: () => now });
  feed.asked = 0;
  assert.equal((await other.check()).state, "latest", "another version of the app does not take the kept answer");
  assert.equal(feed.asked, 1);
  const off = desktop.createUpdates({ version: "0.5.0", platform: "win32", arch: "x64", env: { ...env, GALLERY_NO_UPDATE_CHECK: "1" }, fetchImpl: fetch, file: null, clock: () => now });
  feed.asked = 0;
  assert.equal((await off.check()).state, "off", "GALLERY_NO_UPDATE_CHECK: no background check");
  assert.equal(feed.asked, 0);
  assert.equal((await off.check({ now: true })).state, "newer", "but 检查更新… still asks (the user asked)");
  await fs.writeFile(file, "not json");
  assert.equal((await checker.check()).state, "newer", "a kept file that does not read: asked again");

  // ---------- the IPC handler D1's main process wires ----------
  const handlers = new Map();
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
  const app = { getVersion: () => "0.5.0", getPath: (name) => { assert.equal(name, "userData"); return path.join(temporary, "ipc-userData"); } };
  const netAsked = [];
  const net = { fetch: (url, init) => { netAsked.push(url); return fetch(url, init); } };
  const workbench = "http://127.0.0.1:8080";
  const prepared = [];
  desktop.registerUpdates({ ipcMain, app, net, env, platform: "win32", arch: "x64",
    prepare: latest => prepared.push(latest), trusted: (event) => event.senderFrame?.url.startsWith(`${workbench}/`) && event.senderFrame === event.sender.mainFrame });
  const handler = handlers.get(desktop.UPDATES_CHANNEL);
  assert.equal(desktop.UPDATES_CHANNEL, "gallery:check-updates");
  assert.ok(handler, "registerUpdates handles gallery:check-updates");
  const frame = { url: `${workbench}/` };
  answer = await handler({ senderFrame: frame, sender: { mainFrame: frame } }, { now: true });
  assert.equal(answer.state, "newer");
  assert.equal(answer.version, "0.5.0", "the app's own version (app.getVersion())");
  assert.deepEqual(netAsked, [desktop.releasesUrl(env)], "asked with Electron's net.fetch");
  assert.deepEqual(prepared, [], "an explicit check still offers the manual action");
  const away = { url: "http://127.0.0.1:9999/" };
  assert.deepEqual(await handler({ senderFrame: away, sender: { mainFrame: away } }, { now: true }), { ok: false, reason: "sender" }, "another origin's frame is refused");
  const inner = { url: `${workbench}/` };
  assert.deepEqual(await handler({ senderFrame: inner, sender: { mainFrame: frame } }, {}), { ok: false, reason: "sender" }, "a frame inside the workbench is refused");
  assert.deepEqual(prepared, [], "a document frame cannot start a download");
  const trusted = { senderFrame: frame, sender: { mainFrame: frame } };
  await Promise.all([handler(trusted, {}), handler(trusted, {})]);
  await handler(trusted, {});
  assert.deepEqual(prepared, ["0.5.1"], "one preparation for a cached background result across windows");
  assert.equal(netAsked.length, 1, "the checker still uses its cached answer");
  await fs.access(path.join(temporary, "ipc-userData", "update-check.json"));
  await fs.rm(path.join(temporary, "ipc-userData", "update-check.json"));
  feed.body = releaseOf("v0.5.0", []);
  assert.equal((await handler(trusted, {})).state, "latest");
  assert.deepEqual(prepared, ["0.5.1"], "no preparation when current");
  feed.body = releaseOf("v0.5.1", ["Gallery-Setup-0.5.1-x64.exe"]);

  // ---------- the server's answer (GET /__gallery/updates) ----------
  const cache = path.join(temporary, "cache");
  // Supply both proxy settings so the loopback test never reads the user's npmrc.
  const npmEnv = { ...env, GALLERY_CACHE_DIR: cache, npm_config_https_proxy: "http://127.0.0.1:9", npm_config_noproxy: "127.0.0.1" };
  const base = { version: "0.5.0", platform: "win32", arch: "x64", fetchImpl: fetch };
  assert.equal((await server.updatesOf({ ...base, distribution: "dev", env: npmEnv, now: true })).state, "dev", "a checkout: nothing asked");
  assert.equal((await server.updatesOf({ ...base, distribution: "npx", env: npmEnv, now: true })).state, "npx", "npx: nothing asked");
  assert.equal((await server.updatesOf({ ...base, distribution: "npm", env: { ...npmEnv, CI: "1" } })).state, "off", "the background under CI: off");
  // npm asked now: what update-fetch writes (here a stand-in that writes the cache as it would), then the cache read.
  const writes = (record) => async (file, registry) => {
    assert.equal(registry, env.GALLERY_UPDATE_FEED, "the registry asked is the feed (GALLERY_UPDATE_FEED before GALLERY_REGISTRY)");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ checked: Date.now(), registry, ...record }));
  };
  let npm = await server.updatesOf({ ...base, distribution: "npm", env: npmEnv, now: true, refresh: writes({ latest: "0.5.1" }) });
  assert.deepEqual([npm.source, npm.state, npm.latest, npm.command], ["npm", "newer", "0.5.1", "gallery update"], "npm newer: the command");
  npm = await server.updatesOf({ ...base, distribution: "npm", env: npmEnv, now: true, refresh: writes({ latest: "0.5.0" }) });
  assert.deepEqual([npm.state, npm.command], ["latest", null], "npm latest");
  npm = await server.updatesOf({ ...base, distribution: "npm", env: npmEnv, now: true, refresh: writes({ latest: "0.5.0", failed: true }) });
  assert.equal(npm.state, "offline", "the registry not answering: offline, whatever was known before");
  npm = await server.updatesOf({ ...base, distribution: "npm", env: npmEnv, now: true, refresh: async () => {} });
  assert.equal(npm.state, "offline", "no cache written at all: offline");
  npm = await server.updatesOf({ ...base, distribution: "npm", env: { ...npmEnv, GALLERY_NO_UPDATE_CHECK: "1" }, now: true, refresh: writes({ latest: "0.5.1" }) });
  assert.equal(npm.state, "newer", "检查更新… asks whatever GALLERY_NO_UPDATE_CHECK says");
  // The background: the cache gallery --version keeps, as it is.
  await fs.writeFile(path.join(cache, cli.CACHE_FILE), JSON.stringify({ checked: Date.now(), registry: env.GALLERY_UPDATE_FEED, latest: "0.6.0" }));
  npm = await server.updatesOf({ ...base, distribution: "npm", env: npmEnv });
  assert.deepEqual([npm.state, npm.latest], ["newer", "0.6.0"], "the background: the cache's answer");
  // Two workbench tabs sharing a cold cache see the first answer. Manual checks still bypass it.
  let registryRequests = 0;
  const npmFeed = http.createServer((request, response) => {
    registryRequests++;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ name: "@heycys/gallery", version: decodeURIComponent(request.url).includes("@heycys/gallery/latest") ? "0.7.0" : "0.0.0" }));
  });
  await new Promise((resolve) => npmFeed.listen(0, "127.0.0.1", resolve));
  try {
    const installed = { ...base, distribution: "npm", env: { ...npmEnv, GALLERY_UPDATE_FEED: `http://127.0.0.1:${npmFeed.address().port}/`, GALLERY_CACHE_DIR: path.join(temporary, "cache-real") } };
    const tabs = await Promise.all([server.updatesOf(installed), server.updatesOf(installed)]);
    for (const tab of tabs) assert.deepEqual([tab.state, tab.latest, tab.command], ["newer", "0.7.0", "gallery update"], "each tab can show the update without a reload");
    assert.equal((await server.updatesOf(installed)).state, "newer");
    assert.equal(registryRequests, 1, "a single background registry request");
    npm = await server.updatesOf({ ...installed, now: true });
    assert.equal(registryRequests, 2, "manual check refreshes a warm cache");
    assert.deepEqual([npm.state, npm.latest], ["newer", "0.7.0"], "update-fetch run and waited for: the registry's answer");
  } finally {
    await new Promise((resolve) => npmFeed.close(resolve));
  }
  // The desktop app's server in a browser: GitHub, the answer kept for the background a day.
  server.forgetGitHub();
  feed.asked = 0;
  let desk = await server.updatesOf({ ...base, distribution: "desktop", env, at: 5_000_000 });
  assert.deepEqual([desk.source, desk.state, desk.download], ["github", "newer", gh("Gallery-Setup-0.5.1-x64.exe")], "the desktop app's server: GitHub's release");
  desk = await server.updatesOf({ ...base, distribution: "desktop", env, at: 5_000_000 + 60_000 });
  assert.equal(feed.asked, 1, "the background's second look takes the kept answer");
  assert.equal(desk.checked, 5_000_000);
  await server.updatesOf({ ...base, distribution: "desktop", env, now: true, at: 5_000_000 + 120_000 });
  assert.equal(feed.asked, 2, "检查更新… asks at once");
  // Control the order of the replies. A manual check supersedes an older background check,
  // even if the old one finishes last. Forgetting the cache also detaches pending checks.
  server.forgetGitHub();
  const replies = [];
  const check = (at, options = {}) => server.updatesOf({ ...base, distribution: "desktop", env, at,
    fetchImpl: () => new Promise(resolve => replies.push(release => resolve(Response.json(release)))), ...options });
  const first = check(1);
  const second = check(2);
  assert.equal(replies.length, 1, "two cold browser tabs share the GitHub request");
  const manual = check(3, { now: true });
  const third = check(4);
  assert.equal(replies.length, 2, "manual check asks immediately and a new tab joins it");
  replies[1](feed.body);
  assert.equal((await manual).state, "newer");
  assert.deepEqual(await third, await manual);
  replies[0](releaseOf("v0.5.0", []));
  assert.equal((await first).checked, 1);
  assert.deepEqual(await second, await first);
  const cached = check(5);
  assert.equal(replies.length, 2, "the manual result stays cached");
  assert.deepEqual(await cached, await manual, "the late reply cannot replace the newer result");
  const another = check(6, { arch: "arm64" });
  assert.equal(replies.length, 3, "another architecture needs its own check");
  server.forgetGitHub();
  replies[2](feed.body);
  assert.equal((await another).state, "noInstaller");
  const afterReset = check(7, { arch: "arm64" });
  assert.equal(replies.length, 4, "the late reply cannot refill a cleared cache");
  replies[3](releaseOf("v0.5.0", []));
  assert.equal((await afterReset).state, "latest");
  // The server keeps noInstaller an hour too.
  server.forgetGitHub();
  feed.body = releaseOf("v0.5.1", ["Gallery-0.5.1-arm64.dmg"]);
  assert.equal((await server.updatesOf({ ...base, distribution: "desktop", env, at: 6_000_000 })).state, "noInstaller");
  feed.body = releaseOf("v0.5.1", ["Gallery-Setup-0.5.1-x64.exe"]);
  assert.equal((await server.updatesOf({ ...base, distribution: "desktop", env, at: 6_000_000 + 30 * 60 * 1000 })).state, "noInstaller", "the server's background keeps noInstaller half an hour");
  assert.equal((await server.updatesOf({ ...base, distribution: "desktop", env, at: 6_000_000 + 61 * 60 * 1000 })).state, "newer", "and asks again after an hour");
  // The distribution answered as: the server's own, or GALLERY_TEST_DISTRIBUTION's (the tests').
  assert.equal(server.servedDistribution({ GALLERY_TEST_DISTRIBUTION: "npm" }), "npm");
  assert.equal(server.servedDistribution({ GALLERY_TEST_DISTRIBUTION: "nonsense" }), server.servedDistribution({}));
  for (const distribution of ["desktop", "npm", "npx", "dev"]) assert.equal(server.sourceOf(distribution), aboutOf({ distribution }).updates.source, `the source of ${distribution} is about's`);
} finally {
  await new Promise((resolve) => stand.close(resolve));
}

console.log("desktop updates: the server's and the desktop app's check agree; every answer of GitHub and npm; the kept answer; the IPC handler");
