import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ABOUT_VERSION, aboutOf, commandOf, shellQuoted } from "../../src/server/about.mjs";
import { CACHE_FILE, distributionHere, installerName, newerLine, registryOf, releasesUrl, versionNotes } from "../../src/cli/updates.mjs";
import { DISTRIBUTIONS, desktopInstalled, desktopLayout, distributionOf } from "../../src/shared/distribution.mjs";
import { WIRE_VERSIONS } from "../../src/shared/embed-wire.mjs";
import { distribution, projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree } from "../../src/shared/preview-server.mjs";

// Gallery knows the desktop app (docs/internals.md "Distributions"): how a package
// came to the machine (../shared/distribution.mjs: release.json's "distribution": "desktop", npm's npx cache, a global npm install,
// a source checkout), the command that runs it here and GET /__gallery/about that says it (src/server/about.mjs), the desktop app's
// gallery --version line having the user update the app rather than npm (src/cli/updates.mjs newerLine), GALLERY_UPDATE_FEED
// standing in for npm's registry and GitHub's API, and gallery open --json (src/cli/open.mjs, ./gallery-file.mjs) as the desktop
// app's main process reads it: a real server of this checkout's, started and stopped here, its four roots and its ports the test's.

const run = promisify(execFile);
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-about-")));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const started = new Set();

try {
  // ---------- distributions ----------
  assert.deepEqual(DISTRIBUTIONS, ["desktop", "npm", "npx", "dev"]);
  assert.equal(distribution, "dev", "this checkout is a source checkout");
  assert.equal(distributionHere(), "dev");
  const pack = async (folder, release) => {
    await write(path.join(folder, "package.json"), JSON.stringify({ name: "@heycys/gallery", version: "0.5.0" }));
    if (release) await write(path.join(folder, "release.json"), JSON.stringify(release));
    await write(path.join(folder, "dist", "cli.mjs"), "");
    return folder;
  };
  const desktopRoot = await pack(path.join(root, "Gallery 桌面", "resources", "gallery"), { version: "0.5.0", distribution: "desktop" });
  const npmRoot = await pack(path.join(root, "prefix", "node_modules", "@heycys", "gallery"), { version: "0.5.0" });
  const npxRoot = await pack(path.join(root, "npm-cache", "_npx", "ab12", "node_modules", "@heycys", "gallery"), { version: "0.5.0" });
  const devRoot = await pack(path.join(root, "checkout"), null);
  const odd = await pack(path.join(root, "odd"), null);
  await write(path.join(odd, "release.json"), "not json");
  assert.deepEqual([desktopRoot, npmRoot, npxRoot, devRoot, odd].map((folder) => distributionOf(folder)), ["desktop", "npm", "npx", "dev", "npm"], "release.json's marker, npm's npx cache, a global install, a checkout; a release.json that does not read is npm's");
  assert.deepEqual([desktopRoot, npmRoot, npxRoot, devRoot].map((folder) => distributionHere(path.join(folder, "dist", "cli.mjs"))), ["desktop", "npm", "npx", "dev"], "the gallery command knows its own");
  // The desktop app's layout beside its release: its Node and its command for Agents.
  const resources = path.dirname(desktopRoot);
  assert.deepEqual(desktopLayout(desktopRoot, "win32"), { resources, node: path.join(resources, "node", "node.exe"), bin: path.join(resources, "bin"), command: path.join(resources, "bin", "gallery.cmd"), launcher: path.join(desktopRoot, "bin", "gallery.mjs") });
  assert.deepEqual([desktopLayout(desktopRoot, "darwin").node, desktopLayout(desktopRoot, "darwin").command], [path.join(resources, "node", "bin", "node"), path.join(resources, "bin", "gallery")]);
  const layout = desktopLayout(desktopRoot, "win32");
  assert.equal(desktopInstalled({ node: layout.node, cli: layout.launcher }), false, "no Node and launcher there yet");
  await write(layout.node, "");
  await write(layout.launcher, "");
  assert.equal(desktopInstalled({ node: layout.node, cli: layout.launcher }), true);
  assert.equal(desktopInstalled({ node: layout.node, cli: path.join(npmRoot, "bin", "gallery.mjs") }), false, "npm's launcher is no desktop app's");
  assert.equal(desktopInstalled({ node: null, cli: layout.launcher }), false);

  // ---------- the command that runs it here, and GET /__gallery/about's answer ----------
  assert.deepEqual([shellQuoted("C:\\Users\\me\\gallery.cmd"), shellQuoted("/Applications/Gallery.app/Contents/Resources/bin/gallery"), shellQuoted("C:\\Users\\me B\\gallery.cmd"), shellQuoted("C:\\用户\\gallery.cmd")],
    ["C:\\Users\\me\\gallery.cmd", "/Applications/Gallery.app/Contents/Resources/bin/gallery", '"C:\\Users\\me B\\gallery.cmd"', '"C:\\用户\\gallery.cmd"']);
  const there = (...files) => (file) => files.includes(file);
  assert.deepEqual(commandOf({ distribution: "desktop", root: desktopRoot, platform: "win32", exists: there(layout.command) }), { command: shellQuoted(layout.command), path: layout.command }, "the desktop app's command, by its absolute path (PATH may not have it yet), quoted");
  assert.deepEqual(commandOf({ distribution: "desktop", root: desktopRoot, platform: "win32", launcher: layout.launcher, exists: there(layout.node) }), { command: `${shellQuoted(layout.node)} ${shellQuoted(layout.launcher)}`, path: layout.launcher }, "no command file: its Node and launcher");
  const mac = desktopLayout("/Applications/Gallery.app/Contents/Resources/gallery", "darwin");
  assert.equal(commandOf({ distribution: "desktop", root: "/Applications/Gallery.app/Contents/Resources/gallery", platform: "darwin", exists: there(mac.command) }).command, mac.command);
  assert.deepEqual(commandOf({ distribution: "npm" }), { command: "gallery", path: null });
  assert.deepEqual(commandOf({ distribution: "npx", version: "0.5.0" }), { command: "npx -y @heycys/gallery@^0.5.0", path: null });
  assert.deepEqual(commandOf({ distribution: "dev", launcher: path.join(devRoot, "src", "cli", "bin.mjs") }), { command: `node ${shellQuoted(path.join(devRoot, "src", "cli", "bin.mjs"))}`, path: path.join(devRoot, "src", "cli", "bin.mjs") });
  const fields = ["ok", "about", "name", "version", "distribution", "release", "platform", "arch", "node", "command", "commandPath", "package", "data", "port", "pid", "updates", "host"];
  const desktopAbout = aboutOf({ port: 8080, distribution: "desktop", root: desktopRoot, platform: "win32", arch: "x64", version: "0.5.0", data: path.join(root, "data"), env: {}, exists: there(layout.command) });
  assert.deepEqual(Object.keys(desktopAbout), fields, "the fields, in order (a field is only ever added)");
  assert.deepEqual(desktopAbout, {
    ok: true, about: ABOUT_VERSION, name: "Gallery", version: "0.5.0", distribution: "desktop", release: true, platform: "win32", arch: "x64", node: process.versions.node,
    command: shellQuoted(layout.command), commandPath: layout.command, package: desktopRoot, data: path.join(root, "data"), port: 8080, pid: process.pid, updates: { source: "github", off: false },
    host: { protocols: [1, 2] },
  });
  // (The embed's protocols a host's SDK looks for: embed/host.mjs findGallery wants 2 among them.)
  assert.deepEqual(aboutOf({ distribution: "npm", env: {} }).host.protocols, [...WIRE_VERSIONS]);
  assert.deepEqual(["npm", "npx", "dev"].map((each) => aboutOf({ distribution: each, env: {} }).updates.source), ["npm", "none", "none"], "where 检查更新 asks: GitHub for the desktop app, npm for npm's, nothing for npx and a checkout");
  assert.deepEqual([aboutOf({ distribution: "npm", env: { CI: "true" } }).updates.off, aboutOf({ distribution: "npm", env: { GALLERY_NO_UPDATE_CHECK: "1" } }).updates.off, aboutOf({ distribution: "dev", env: {} }).release], [true, true, false]);

  // ---------- updates: the desktop app's 新版本 line, GALLERY_UPDATE_FEED, the installers' names ----------
  const feed = "http://127.0.0.1:9/";
  assert.equal(registryOf({ GALLERY_UPDATE_FEED: feed, GALLERY_REGISTRY: "https://mirror.example/" }, () => undefined), feed, "the tests' feed before any registry");
  assert.equal(registryOf({ GALLERY_UPDATE_FEED: "http://127.0.0.1:9" }, () => undefined), feed, "ending in /");
  assert.deepEqual([releasesUrl({}), releasesUrl({ GALLERY_UPDATE_FEED: "http://127.0.0.1:9" })], ["https://api.github.com/repos/Heycys/gallery/releases/latest", "http://127.0.0.1:9/repos/Heycys/gallery/releases/latest"]);
  assert.deepEqual([installerName("0.5.1", "win32", "x64"), installerName("0.5.1", "darwin", "arm64"), installerName("0.5.1", "darwin", "x64"), installerName("0.5.1", "win32", "arm64"), installerName("0.5.1", "linux", "x64")],
    ["Gallery-Setup-0.5.1-x64.exe", "Gallery-0.5.1-arm64.dmg", "Gallery-0.5.1-x64.dmg", null, null]);
  const desktopLine = newerLine("0.5.1", "0.5.0", { desktop: true });
  assert.ok(desktopLine.includes("gallery update") && !desktopLine.includes("npm i -g"));
  const home = path.join(root, "version-home");
  const env = { GALLERY_UPDATE_FEED: feed, GALLERY_CACHE_DIR: path.join(home, "cache"), GALLERY_DATA_DIR: path.join(home, "data"), CLAUDE_CONFIG_DIR: path.join(home, "claude"), CODEX_HOME: path.join(home, "codex") };
  await write(path.join(env.GALLERY_CACHE_DIR, CACHE_FILE), JSON.stringify({ checked: Date.now(), registry: feed, latest: "0.5.1" }));
  await write(path.join(env.CLAUDE_CONFIG_DIR, "skills", "gallery", "SKILL.md"), "---\nname: gallery\n---\n\nThis skill is Gallery 0.5.0's.\n");
  const lines = await versionNotes("0.5.0", { env, cwd: home, desktop: true, npx: false, source: null });
  assert.ok(!lines.some(line => line.startsWith("新版本：")), "a newer npm package is not a desktop release");
  await write(path.join(env.GALLERY_DATA_DIR, "desktop", CACHE_FILE), JSON.stringify({
    key: ["0.5.0", process.platform, process.arch, feed].join(" "), checked: Date.now(), outcome: { state: "newer", latest: "0.5.1" }
  }));
  assert.deepEqual(await versionNotes("0.5.0", { env, cwd: home, desktop: true, npx: false, source: null }), [desktopLine]);

  // ---------- gallery open --json and GET /__gallery/about of a real server ----------
  const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 12540, 12579]).slice(1).map(Number);
  let port = null;
  for (let at = low; at <= high && port === null; at++) if (await portIsFree(at)) port = at;
  assert.ok(port, `a free port in ${low}-${high}`);
  const mine = path.join(root, "我的文档"), data = path.join(root, "data folder");
  const childEnv = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: path.join(root, "assets"), GALLERY_SYSTEM_TRASH: path.join(root, "trash"), GALLERY_CACHE_DIR: path.join(root, "cache"),
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PREVIEW: "", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_PORT: String(port) };
  const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
  const gallery = async (...args) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: root, env: childEnv, timeout: 180_000 });
      return { code: 0, stdout, stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  const opened = await gallery("open", "--no-browser", "--json");
  assert.equal(opened.code, 0, opened.stdout + opened.stderr);
  assert.equal(opened.stdout.trim().split("\n").length, 1, `one line and nothing else: ${opened.stdout}`);
  const json = JSON.parse(opened.stdout);
  started.add(json.pid);
  const version = JSON.parse(await fs.readFile(path.join(projectRoot, "package.json"), "utf8")).version;
  assert.deepEqual(Object.keys(json), ["ok", "address", "port", "pid", "keeper", "version", "distribution", "kind", "started", "replaced", "movedFrom", "data", "browser"]);
  assert.deepEqual({ ...json, pid: typeof json.pid }, { ok: true, address: `http://127.0.0.1:${port}/`, port, pid: "number", keeper: null, version, distribution: "dev", kind: "cli", started: true, replaced: null, movedFrom: null, data, browser: { opened: false, why: "--no-browser" } });
  const again = JSON.parse((await gallery("open", "--no-browser", "--json")).stdout);
  assert.deepEqual([again.started, again.pid, again.port], [false, json.pid, port], "the server running, used");
  // GET /__gallery/about of it: the same server, its distribution and the command that runs it here.
  const about = await (await fetch(`http://127.0.0.1:${port}/__gallery/about`)).json();
  assert.deepEqual(Object.keys(about), fields);
  assert.deepEqual([about.version, about.distribution, about.release, about.data, about.port, about.pid, about.command, about.updates], [version, "dev", false, data, port, json.pid, `node ${shellQuoted(bin)}`, { source: "none", off: true }]);
  assert.deepEqual(about.host, { protocols: [1, 2] }, "the embed's protocols its panels speak");
  assert.equal((await fetch(`http://127.0.0.1:${port}/__gallery/about`, { method: "POST" })).status, 405);
  assert.equal((await fetch(`http://127.0.0.1:${port}/__gallery/about`, { headers: { Origin: "null" } })).status, 403, "a sandboxed frame's request is refused, as every route's");
  // A file: its address, what it is, the workbench's, the Agent's page; a missing one fails in one line of JSON, exit 1.
  const note = path.join(mine, "笔记.md");
  await write(note, "# 笔记\n\n一段。\n");
  const file = await gallery("open", note, "--no-browser", "--json");
  assert.equal(file.code, 0, file.stdout + file.stderr);
  const filed = JSON.parse(file.stdout);
  assert.match(filed.address, new RegExp(`^http://127\\.0\\.0\\.1:${port}/#~fp-[a-z2-7]{26}/`), filed.address);
  assert.match(filed.agentAddress, new RegExp(`^http://127\\.0\\.0\\.1:${port}/~fp-[a-z2-7]{26}/generated/[a-z2-7]{26}\\.html\\?agent$`), filed.agentAddress);
  assert.deepEqual([filed.ok, filed.workbench, filed.file, filed.folder, filed.loose, filed.format, filed.notes, filed.started, filed.pid, filed.browser.opened], [true, `http://127.0.0.1:${port}/`, note, mine, false, "markdown", [], false, json.pid, false]);
  const missing = await gallery("open", path.join(mine, "没有.md"), "--no-browser", "--json");
  assert.equal(missing.code, 1);
  const failed = JSON.parse(missing.stdout);
  assert.deepEqual([failed.ok, typeof failed.reason, typeof failed.message, missing.stderr], [false, "string", "string", ""], missing.stdout);
  // Without --json, gallery open says what it always said.
  const said = await gallery("open", "--no-browser");
  assert.deepEqual(said.stdout.trimEnd().split(/\r?\n/), [`我的文档：${mine}`, `交给用户（现在就把这个地址给用户；用 Chrome、Edge 或桌面版 Safari 打开）：http://127.0.0.1:${port}/`, "Not opened in a browser (--no-browser)."], said.stdout);
  const stopped = await gallery("stop");
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
} finally {
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log("Checked Gallery's knowledge of the desktop app: the distributions (release.json's desktop marker, npm's npx cache, a global install, a checkout), the desktop app's layout and the command that runs each here, GET /__gallery/about's fields (and of a real server: its version, distribution, data folder, port and process; a POST and a sandboxed frame's request refused), the desktop app's 新版本 line (the app's 检查更新…, no npm), GALLERY_UPDATE_FEED for npm's registry and GitHub's API, the installers' names, and gallery open --json (one line: the server as it says itself, started or used; a file's addresses; a failure as JSON, exit 1; without --json the lines as before).");
