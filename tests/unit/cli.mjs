import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { recordsOnDisk } from "../registry-records.mjs";
import http from "node:http";
import net from "node:net";
import { promisify } from "node:util";
import { keepDropped } from "../../src/editor/dropped-annotations.mjs";
import { keepRewrite } from "../../src/editor/rewrites.mjs";
import { openAsked, UsageError } from "../../src/cli/arguments.mjs";
import { browserCommand } from "../../src/cli/browser-open.mjs";
import { versionOf } from "../../src/cli/gallery.mjs";
import { buildSkill } from "../../src/cli/package-skill.mjs";
import { recordOf } from "../../src/cli/skill-record.mjs";
import { CACHE_FILE, cacheDirectory, checkOff, FRESH, latestUrl, newerLine, npmSettings, packagedSkill, parseNpmrc, refreshEnv, registryOf, RETRY, skillFolders, skillLine, stale, versionNotes, viaNpx } from "../../src/cli/updates.mjs";
import { browserLine, firstPort, FIRST_PORT, USER_LINE } from "../../src/cli/server-process.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { serviceLocation } from "../../src/shared/service-location.mjs";
import { SERVER_KNOWS, LEASE_WRITING, announcePreviewServer, compareVersions, findPreviewServer, sameDirectory } from "../../src/shared/preview-server.mjs";

// The sections: the command line read in a child process (./fixtures/cli-command-line.mjs), what --version says after the
// version, a server's announcement (src/shared/preview-server.mjs), and the
// commands with the unified folders (the help, the mistakes, check and export of a file); each run as it is.
// The gallery command (src/cli/bin.mjs, src/cli/gallery.mjs), each command run as a user runs it, in 我的文档
// (GALLERY_DEFAULT_WORKSPACE) or a folder of its own.
// The command line, read before anything is: --help and -h print the command's usage (src/cli/usage.mjs)
// and exit 0, as does gallery help <command>; an unknown command or option, a wrong number of
// arguments, or a path that is not a document's print why, then the
// usage's first line and where the rest is (gallery <command> --help), and exit 2, none of them
// reading or writing a document. --version prints the version alone, fast (nothing but the
// dispatcher, the usage, package.json and its notes' module loaded), and so does the dispatcher run by itself;
// after it, a 技能 line for each Gallery skill where gallery skill install writes one (the agents' homes,
// the current folder's) older than this gallery or saying no version, with the command (--project for a
// project's), and a 新版本 line when the cache of the registry's answer knows a newer Gallery (none with
// GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER, which start no check either); a stale cache starts a
// detached check (a registry of the test's own on 127.0.0.1) that --version never waits for, claimed
// in the cache first so that no run meanwhile starts another, and none where the cache cannot be
// written; a registry that fails or answers no version leaves no line and no error; the registry and
// the proxy npm's own (a mirror and a proxy in the user's .npmrc); run by npx, both lines' npx form.
// check reads a natural document as its preview shows it and leaves its file byte for byte (what the
// export will write said by line, the blocks it will give an id at their lines when they are few);
// export hands it in (the kit's markup and an id for every block, said by line; no line asking to re-read
// the file), and last the deliverable's absolute path; a document its quick checks fail is not written.
// Both say first, once, what the preview wrote when the reader edited and the 批注 it deleted. A server keeps
// its announcement while it listens; gallery open finds that server by its announcement and, once it
// answers there as announced, gives the page's address, marked as the Agent's, and last the one to
// hand the user; an announcement left behind is passed over, one whose port takes the request and gives
// no answer has no server started beside it, a port another folder's server holds is never taken; an
// older Gallery's server (a command's) is replaced, a newer one or npm run dev's used. No command here
// started a server (tests/unit/cli-server.mjs starts real ones).

const run = promisify(execFile);
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-cli-"));
// `aside`: a folder of its own, for the sections below that do not use `root` (the server announcement's, the unified folders' commands').
const aside = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-cli-aside-"));
const reports = path.join(root, "reports");
const previousHome = process.env.GALLERY_DEFAULT_WORKSPACE;
process.env.GALLERY_DEFAULT_WORKSPACE = reports; // 我的文档, for the gallery() helper's default
// A process that runs while the test does, standing for another server's (a server's process).
const sleeper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
// The gallery command, GALLERY_DEFAULT_WORKSPACE set to `workspace` (null: the environment's, `reports`).
// Every command leaves the server and the browser alone (GALLERY_NO_PREVIEW, GALLERY_NO_BROWSER), but where `env` asks otherwise.
// None reads this user's skills or cache, or asks a registry (what --version says after the version): the
// agents' homes and the cache are the test's, the registry's check off but where the test turns it on.
const quiet = { GALLERY_INSTALLS_HOME: path.join(root, "agents"), CLAUDE_CONFIG_DIR: path.join(root, "agents", "claude"), CODEX_HOME: path.join(root, "agents", "codex"), GALLERY_CACHE_DIR: path.join(root, "cache"), GALLERY_NO_UPDATE_CHECK: "1" };
const gallery = async (args, workspace = reports, env = {}) => {
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: root, timeout: 120000, env: { ...process.env, ...quiet, GALLERY_DEFAULT_WORKSPACE: workspace ?? reports, GALLERY_NO_PREVIEW: "1", GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", ...env } });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const linesOf = (text) => text.trimEnd().split(/\r?\n/);
const shownPath = (file) => path.resolve(file); // as the system writes it

try {
  // ---------- the command line, read in a process of its own ----------
  // The dispatcher, the usage of each command, each mistake with the usage it is said with (tests/unit/fixtures/cli-command-line.mjs):
  // run in a child (in npm run kit:check's one process, the module that reads the usage at import stays loaded for the rest of it), and
  // gives the help it read back, for what the commands below print.
  const commandLine = () => {
    const ran = spawnSync(process.execPath, [path.join(import.meta.dirname, "fixtures", "cli-command-line.mjs")], { cwd: root, env: process.env, encoding: "utf8", timeout: 120_000 });
    assert.equal(ran.status, 0, `the command line read:\n${ran.stdout}${ran.stderr}`);
    return JSON.parse(ran.stdout.trim().split("\n").at(-1));
  };
  const { COMMANDS, OVERVIEW, USAGE } = commandLine();

  // The default candidate range starts at GALLERY_PORT or 8080; a saved port keeps priority.
  assert.equal(firstPort({}), FIRST_PORT);
  assert.equal(FIRST_PORT, 8080);
  assert.equal(firstPort({ GALLERY_PORT: "4240" }), 4240);
  assert.equal(firstPort({ GALLERY_PORT: "x" }), FIRST_PORT);
  assert.deepEqual([compareVersions("0.1.0", "0.1.10"), compareVersions("0.2.0", "0.1.9"), compareVersions("0.1.0", "0.1.0")], [-1, 1, 0]);
  // The default browser, by system: never waited for; skipped where nothing can open one.
  const url = "http://127.0.0.1:4317/#a-b";
  assert.deepEqual(browserCommand(url, { platform: "win32", env: { SystemRoot: "C:\\Windows" }, wsl: false }), { command: path.join("C:\\Windows", "System32", "rundll32.exe"), args: ["url.dll,FileProtocolHandler", url] });
  assert.deepEqual(browserCommand(url, { platform: "darwin", env: {}, wsl: false }), { command: "open", args: [url] });
  assert.deepEqual(browserCommand(url, { platform: "linux", env: {}, wsl: true }).command, "cmd.exe");
  assert.match(browserCommand(url, { platform: "linux", env: {}, wsl: false }).skip, /no display/);
  assert.match(browserCommand(url, { platform: "linux", env: { DISPLAY: ":0", PATH: "" }, wsl: false }).skip, /xdg-open/);
  assert.match(browserCommand(url, { platform: "darwin", env: { GALLERY_NO_BROWSER: "1" }, wsl: false }).skip, /GALLERY_NO_BROWSER/);
  // GALLERY_NO_SYSTEM_OPEN (the tests': no program of the system at all) opens none either; "" and "0" are not set.
  for (const platform of ["win32", "darwin"]) assert.match(browserCommand(url, { platform, env: { GALLERY_NO_SYSTEM_OPEN: "1" }, wsl: false }).skip, /GALLERY_NO_SYSTEM_OPEN/, platform);
  assert.ok(browserCommand(url, { platform: "darwin", env: { GALLERY_NO_SYSTEM_OPEN: "0" }, wsl: false }).command, '"0" is not set');
  assert.deepEqual(browserCommand("http://127.0.0.1:4317/#项目周报-k3xv9q2a", { platform: "darwin", env: {}, wsl: false }).args, ["http://127.0.0.1:4317/#%E9%A1%B9%E7%9B%AE%E5%91%A8%E6%8A%A5-k3xv9q2a"], "a link's words percent-encoded");
  // The browser a command opens (browserLine): at the address its last line gives, none without one (no
  // server), none with --no-browser; GALLERY_NO_BROWSER, set here for this process as for every command
  // the test runs, opens none. gallery open and page open ask it by default; new, import and duplicate only
  // with --open (openAsked: --no-browser still taken, and with --open a mistake of the command line).
  assert.deepEqual([openAsked(new Set()), openAsked(new Set(["--no-browser"])), openAsked(new Set(["--open"]))], [false, false, true]);
  assert.throws(() => openAsked(new Set(["--open", "--no-browser"])), (error) => error instanceof UsageError && error.message === "--open and --no-browser say opposite things: give one.");
  process.env.GALLERY_NO_BROWSER = "1";
  const given = [`${USER_LINE}${url}`];
  assert.equal(await browserLine(["Preview: not started (--no-preview or GALLERY_NO_PREVIEW): …"], new Set()), null, "no address: no browser, no line");
  assert.equal(await browserLine(given, new Set(["--no-browser"])), "Not opened in a browser (--no-browser).");
  assert.equal(await browserLine(given, new Set()), "Not opened in a browser: GALLERY_NO_BROWSER is set.");

  // --version: the version alone, as fast as node itself nearly (the dispatcher loads no command).
  const timed = async (args) => {
    let best = Infinity;
    for (let attempt = 0; attempt < 3; attempt++) {
      const start = performance.now();
      await run(process.execPath, args, { cwd: root, env: { ...process.env, ...quiet } });
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };
  const versionRun = await gallery(["--version"], null);
  assert.deepEqual([versionRun.code, versionRun.stdout, versionRun.stderr], [0, `${versionOf()}\n`, ""]);
  assert.equal(versionOf(), JSON.parse(await fs.readFile(path.join(projectRoot, "package.json"), "utf8")).version);
  const [bare, version] = [await timed(["-e", "0"]), await timed([bin, "--version"])];
  assert.ok(version < bare * 1.5 + 30, `gallery --version took ${Math.round(version)} ms, node -e 0 ${Math.round(bare)} ms`);
  // The usage of the commands with subcommands (gallery block, gallery page) is kept by subcommand in ./usage-sections.mjs, which imports nothing.
  // gallery.mjs reads the format rows (pure data, and the tiers' numbers they name) for which words name a file.
  for (const file of ["gallery.mjs", "usage.mjs", "usage-sections.mjs"]) {
    const imports = [...(await fs.readFile(path.join(projectRoot, "src", "cli", file), "utf8")).matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]);
    assert.deepEqual(imports.filter((spec) => !spec.startsWith("node:") && spec !== "./usage.mjs" && !(file === "usage.mjs" && spec === "./usage-sections.mjs") && !(file === "gallery.mjs" && (spec === "../shared/project-id.mjs" || spec === "../shared/format-rows.mjs"))), [], `${file} imports nothing but node's and the usage at load`);
  }
  // --version's notes load Node's modules and four small ones of their own (the fourth says which Gallery this is: the desktop app's words), none reaching the workspace's.
  const importsOf = async (file) => [...(await fs.readFile(file, "utf8")).matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]).filter((spec) => !spec.startsWith("node:"));
  assert.deepEqual(await importsOf(path.join(projectRoot, "src", "cli", "updates.mjs")), ["../shared/distribution.mjs", "../shared/user-directory.mjs", "../shared/versions.mjs", "./skill-record.mjs"], "updates.mjs imports nothing heavy");
  for (const file of ["src/shared/distribution.mjs", "src/shared/user-directory.mjs", "src/shared/versions.mjs", "src/cli/skill-record.mjs", "src/shared/there.mjs"]) assert.deepEqual(await importsOf(path.join(projectRoot, file)), [], `${file} imports nothing but node's`);
  assert.deepEqual(await importsOf(path.join(projectRoot, "src", "shared", "files.mjs")), ["./there.mjs"], "files.mjs imports nothing heavy");
  // The writer of a skill, which --version loads only when it has one to write (or a folder to strike off its list): as light.
  assert.deepEqual(await importsOf(path.join(projectRoot, "src", "cli", "skill-write.mjs")), ["../shared/files.mjs", "../shared/user-directory.mjs", "../shared/versions.mjs", "./skill-record.mjs"], "skill-write.mjs imports nothing heavy");
  assert.equal(packagedSkill(versionOf()), null, "a source checkout carries no packaged skill: --version writes none from it");
  // The dispatcher run itself runs the command line, as src/cli/bin.mjs has it run; imported, it runs nothing.
  const dispatcher = await run(process.execPath, [path.join(projectRoot, "src", "cli", "gallery.mjs"), "--version"], { cwd: root, env: { ...process.env, ...quiet } });
  assert.equal(dispatcher.stdout, `${versionOf()}\n`, "node src/cli/gallery.mjs --version");

  // ---------- what --version says after the version ----------
  // Its pieces, in this process: where the cache is on each system (GALLERY_CACHE_DIR first), the
  // registry asked (GALLERY_REGISTRY, else npm's settings, else npm's own), the check's environment
  // (npm's proxy), the lines run by npx, when the cache is stale, what turns the check off, and the
  // folders gallery skill install writes the skill in, each once.
  {
    const home = path.join(root, "home");
    assert.equal(cacheDirectory({ env: { GALLERY_CACHE_DIR: "c", LOCALAPPDATA: "l" }, platform: "win32", home }), path.resolve("c"));
    assert.equal(cacheDirectory({ env: { LOCALAPPDATA: path.join(home, "Local") }, platform: "win32", home }), path.join(home, "Local", "gallery"));
    assert.equal(cacheDirectory({ env: {}, platform: "win32", home }), path.join(home, "AppData", "Local", "gallery"));
    assert.equal(cacheDirectory({ env: { XDG_CACHE_HOME: path.join(home, "x") }, platform: "darwin", home }), path.join(home, "Library", "Caches", "gallery"));
    assert.equal(cacheDirectory({ env: { XDG_CACHE_HOME: path.join(home, "x") }, platform: "linux", home }), path.join(home, "x", "gallery"));
    assert.equal(cacheDirectory({ env: {}, platform: "linux", home }), path.join(home, ".cache", "gallery"));
    // npm's settings read from folders of the test's own (a home, a node and the npm beside it): none yet.
    const npmrcs = path.join(root, "npmrcs");
    const node = path.join(npmrcs, "node");
    const execPath = path.join(node, "bin", "node");
    const settings = (env) => npmSettings({ env, home, platform: "linux", execPath });
    const none = () => undefined;
    assert.equal(registryOf({}, none), "https://registry.npmjs.org/");
    assert.equal(registryOf({}, settings({})), "https://registry.npmjs.org/", "npm says none: npm's own");
    assert.equal(registryOf({}, settings({ npm_config_registry: "https://registry.npmmirror.com" })), "https://registry.npmmirror.com/", "npm's registry, a mirror");
    assert.equal(registryOf({ GALLERY_REGISTRY: "http://127.0.0.1:9/npm/" }, settings({ npm_config_registry: "https://registry.npmmirror.com/" })), "http://127.0.0.1:9/npm/");
    assert.equal(latestUrl("https://registry.npmjs.org/"), "https://registry.npmjs.org/@heycys%2fgallery/latest");
    // npm's settings as npm finds them for npm i -g, which a global gallery's environment does not carry
    // (npm's shim runs node itself): an .npmrc as npm reads it; the environment's, then the user's .npmrc
    // ($HOME's, or npm_config_userconfig), the global npmrc (<prefix>/etc/npmrc, its prefix the
    // environment's, the user's, the builtin npmrc's, PREFIX, node's folder; or npm_config_globalconfig),
    // the builtin npmrc beside the npm that comes with node; the scope's registry before the registry.
    assert.deepEqual(parseNpmrc(`${String.fromCharCode(0xfeff)}; a comment\n# another\nregistry = "https://a.example/" \nproxy=http://p.example:1 ; a note\n@heycys:registry=\${MIRROR}/npm/\nempty=\${NOPE?}\nkept=\${NOPE}\n//a.example/:_authToken=x\n[section]\nregistry=https://b.example/\n`, { MIRROR: "https://m.example" }), {
      registry: "https://a.example/", proxy: "http://p.example:1", "@heycys:registry": "https://m.example/npm/", empty: "", kept: "${NOPE}", "//a.example/:_authToken": "x",
    }, "an .npmrc: comments, quotes, a note after ;, ${VAR} and ${VAR?}, a section's own left out");
    const write = async (file, text) => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    };
    await write(path.join(home, ".npmrc"), "registry=https://user.example/\nprefix=~/npm-global\n");
    await write(path.join(home, "npm-global", "etc", "npmrc"), "registry=https://global.example/\n@heycys:registry=https://scoped.example/\nproxy=http://proxy.example:8080\n");
    await write(path.join(node, "lib", "node_modules", "npm", "npmrc"), "prefix=${BUILTIN}\nregistry=https://builtin.example/\nnoproxy=builtin.example\n");
    await write(path.join(npmrcs, "builtin-prefix", "etc", "npmrc"), "registry=https://builtin-prefix.example/\n");
    await write(path.join(node, "etc", "npmrc"), "registry=https://node-prefix.example/\n");
    assert.equal(registryOf({}, settings({})), "https://scoped.example/", "the scope's registry (the global npmrc's, its prefix the user's ~/) before the user's registry");
    assert.equal(settings({})("registry"), "https://user.example/", "the user's .npmrc before the global's");
    assert.equal(registryOf({}, settings({ npm_config_registry: "https://env.example" })), "https://scoped.example/", "the environment's registry, but not before the scope's");
    assert.equal(registryOf({}, settings({ "NPM_CONFIG_@heycys:registry": "https://env-scoped.example" })), "https://env-scoped.example/", "the environment's, in any case");
    assert.equal(registryOf({}, settings({ npm_config_userconfig: path.join(npmrcs, "none"), BUILTIN: path.join(npmrcs, "builtin-prefix") })), "https://builtin-prefix.example/", "no user .npmrc: the builtin npmrc's prefix");
    assert.equal(registryOf({}, settings({ npm_config_userconfig: path.join(npmrcs, "none"), npm_config_globalconfig: path.join(npmrcs, "none") })), "https://builtin.example/", "the builtin npmrc last");
    await fs.rm(path.join(node, "lib"), { recursive: true });
    assert.equal(registryOf({}, settings({ npm_config_userconfig: path.join(npmrcs, "none") })), "https://node-prefix.example/", "no builtin npmrc: node's folder the prefix");
    assert.equal(registryOf({}, settings({ npm_config_userconfig: path.join(npmrcs, "none"), npm_config_prefix: path.join(npmrcs, "builtin-prefix") })), "https://builtin-prefix.example/", "the environment's prefix");
    assert.equal(registryOf({}, npmSettings({ env: { HOME: path.join(npmrcs, "none") }, platform: "linux", execPath })), "https://node-prefix.example/", "$HOME's .npmrc, as npm reads it");
    // The check's process: Node's fetch through a proxy (NODE_USE_ENV_PROXY), npm's proxy and noproxy
    // in place of the environment's (in any case), as npm takes them.
    const child = refreshEnv({ http_proxy: "http://env.example:1", HTTPS_PROXY: "http://env.example:1", no_proxy: "localhost", PATH: "p" }, settings({}));
    assert.deepEqual(child, { PATH: "p", no_proxy: "localhost", NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: "http://proxy.example:8080", HTTP_PROXY: "http://proxy.example:8080" }, "npm's proxy");
    assert.deepEqual(refreshEnv({ https_proxy: "http://env.example:1", no_proxy: "localhost" }, settings({ npm_config_noproxy: "a.example" })), { NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: "http://proxy.example:8080", HTTP_PROXY: "http://proxy.example:8080", NO_PROXY: "a.example" }, "npm's noproxy");
    assert.deepEqual(refreshEnv({ https_proxy: "http://env.example:1" }, none), { https_proxy: "http://env.example:1", NODE_USE_ENV_PROXY: "1" }, "no proxy of npm's: the environment's");
    // Run by npx (npm's _npx folder): both lines give the npx form, as no gallery command is installed.
    assert.deepEqual([viaNpx(path.join(home, "npm-cache", "_npx", "0a1b", "node_modules", "@heycys", "gallery", "dist", "cli.mjs")), viaNpx(path.join(home, "npm", "node_modules", "@heycys", "gallery", "dist", "cli.mjs"))], [true, false]);
    assert.ok(skillLine({ folder: "f", made: "0.1.0", where: "cwd" }, "0.1.2", true).endsWith("问用户要不要把它更新到 0.1.2，同意后运行 npx -y @heycys/gallery@^0.1.2 skill install --project（之后新开的 Agent 会话才读到新技能）"), "a skill line by npx");
    assert.equal(newerLine("0.2.0", "0.1.2", { npx: true }), "新版本：npm 上有 Gallery 0.2.0，这个 gallery 是 0.1.2。问过用户后运行 npx -y @heycys/gallery@^0.2.0 update --sync-skills（之后新开的 Agent 会话才读到新技能）", "the npm line by npx");
    const npxHome = path.join(npmrcs, "npx");
    await write(path.join(npxHome, "claude", "skills", "gallery", "SKILL.md"), `---\nname: gallery\n---\n\n${recordOf("0.1.0")}.\n`);
    const npxCache = path.join(npxHome, "cache");
    await write(path.join(npxCache, CACHE_FILE), JSON.stringify({ checked: Date.now(), registry: "http://127.0.0.1:9/", latest: "0.2.0" }));
    const npxEnv = { CLAUDE_CONFIG_DIR: path.join(npxHome, "claude"), CODEX_HOME: path.join(npxHome, "codex"), GALLERY_CACHE_DIR: npxCache, GALLERY_DATA_DIR: path.join(npxHome, "data"), GALLERY_REGISTRY: "http://127.0.0.1:9/" };
    // By npx nothing is written (that gallery is a temporary copy): the 新版本 line's one question names the skill.
    const npxSkill = path.join(npxHome, "claude", "skills", "gallery");
    assert.deepEqual(await versionNotes("0.1.2", { env: npxEnv, cwd: npxHome, npx: true, source: npxHome }), [
      `新版本：npm 上有 Gallery 0.2.0，这个 gallery 是 0.1.2。问过用户后运行 npx -y @heycys/gallery@^0.2.0 update --sync-skills（之后新开的 Agent 会话才读到新技能）`,
    ], "--version's lines by npx");
    assert.equal(await fs.readFile(path.join(npxSkill, "SKILL.md"), "utf8"), `---\nname: gallery\n---\n\n${recordOf("0.1.0")}.\n`, "by npx the skill is left as it was");
    await write(path.join(npxCache, CACHE_FILE), JSON.stringify({ checked: Date.now(), registry: "http://127.0.0.1:9/", latest: "0.1.2" }));
    assert.deepEqual(await versionNotes("0.1.2", { env: npxEnv, cwd: npxHome, npx: true, source: npxHome }), [skillLine({ folder: npxSkill, made: "0.1.0", where: "home" }, "0.1.2", true)], "by npx, nothing newer on npm: the skill asked about");
    assert.equal(viaNpx(), false, "this checkout is no npx folder");
    const at = Date.parse("2026-11-07T12:00:00Z");
    const registry = "https://registry.npmjs.org/";
    assert.deepEqual([
      stale(null, registry, at),
      stale({ checked: at - FRESH + 1000, registry, latest: "0.1.1" }, registry, at),
      stale({ checked: at - FRESH, registry, latest: "0.1.1" }, registry, at),
      stale({ checked: at - 1000, registry: "https://registry.npmmirror.com/", latest: "0.1.1" }, registry, at),
      stale({ checked: at - RETRY + 1000, registry, latest: null, failed: true }, registry, at),
      stale({ checked: at - RETRY, registry, latest: null, failed: true }, registry, at),
      stale({ checked: at + 60_000, registry, latest: "0.1.1" }, registry, at),
    ], [true, false, true, true, false, true, true], "stale: none, a day old, another registry's, an hour after a failure, from the future");
    assert.deepEqual([{}, { GALLERY_NO_UPDATE_CHECK: "1" }, { GALLERY_NO_UPDATE_CHECK: "0" }, { CI: "true" }, { CI: "false" }, { NO_UPDATE_NOTIFIER: "1" }].map(checkOff), [false, true, false, true, false, true]);
    const project = path.join(root, "project");
    const folders = skillFolders({ env: { CLAUDE_CONFIG_DIR: path.join(project, ".claude"), CODEX_HOME: path.join(root, "codex-home") }, cwd: project, recorded: [] });
    assert.deepEqual(folders, [
      { folder: path.join(project, ".claude", "skills", "gallery"), project: false, where: "home", listed: false },
      { folder: path.join(root, "codex-home", "skills", "gallery"), project: false, where: "home", listed: false },
      { folder: path.join(project, ".codex", "skills", "gallery"), project: true, where: "cwd", listed: false },
    ], "each folder once: a project whose .claude is the agent's home is the home");
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(npmrcs, { recursive: true, force: true });
  }

  // The commands, run as the Agent runs them: in a project folder, with the agents' homes and the
  // cache of the test's own, and a registry of its own on 127.0.0.1 that counts what it is asked.
  {
    const base = path.join(root, "notes");
    const claude = path.join(base, "claude");
    const codex = path.join(base, "codex");
    const project = path.join(base, "project");
    const cache = path.join(base, "cache");
    const cacheFile = path.join(cache, CACHE_FILE);
    await fs.mkdir(project, { recursive: true });
    const version = versionOf();
    const older = "0.0.9";
    const asked = [];
    let answer = () => ({ status: 200, body: JSON.stringify({ name: "@heycys/gallery", version: "9.1.0" }), delay: 0 });
    const npm = http.createServer((request, response) => {
      asked.push(request.url);
      const { status, body, delay } = answer();
      setTimeout(() => response.writeHead(status, { "Content-Type": "application/json" }).end(body), delay);
    });
    await new Promise((resolve) => npm.listen(0, "127.0.0.1", resolve));
    const registry = `http://127.0.0.1:${npm.address().port}/`;
    // The check on, as on a user's machine: none of what turns it off, npm's registry the test's; npm's
    // settings and the proxies of this machine's environment left out, its .npmrc files (the user's and
    // the global one) the test's, none unless the test writes them.
    const npmrc = path.join(base, "npmrc");
    const on = {
      GALLERY_INSTALLS_HOME: base, CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex, GALLERY_CACHE_DIR: cache, GALLERY_REGISTRY: registry, GALLERY_NO_UPDATE_CHECK: "", CI: "", NO_UPDATE_NOTIFIER: "",
      npm_config_userconfig: npmrc, npm_config_globalconfig: path.join(base, "global-npmrc"),
    };
    const machine = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_|proxy/i.test(key)));
    const versionRun = async (env = {}, cwd = project) => {
      const started = performance.now();
      const { stdout, stderr } = await run(process.execPath, [bin, "--version"], { cwd, env: { ...machine, ...on, ...env } });
      return { lines: linesOf(stdout), stderr, ms: performance.now() - started };
    };
    // The check run to its end: the cache no longer the claim --version wrote as it started it.
    const checkDone = async () => {
      const cached = await readCacheFile();
      return cached !== null && cached.checking === undefined;
    };
    const skillMd = (record) => `---\nname: gallery\ndescription: "x"\n---\n\n# Gallery\n\n## Before anything: the gallery command\n\n${record ? `${recordOf(record)} and needs it.` : "This skill needs it."}\n`;
    const putSkill = async (folder, text) => {
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, "SKILL.md"), text);
    };
    // What is waited for is a detached node process starting and one request to a server of this test: measured (5a-F3, 20 waits, one
    // machine, busy and not) 0.1 s each, the first of a run 0.2 to 1.4 s, 0.4 s at most inside npm run kit:check; the wait polls the cache file itself
    // (what the check writes last), so its condition is right and the time is the machine's: one run in a machine at 96% CPU with 44 node processes
    // gave up at 15 s and no run after it did. The ceiling is 30 s: ten times the measured worst, for a start that waits behind the other routes.
    const settle = async (test, what, ms = 30_000) => {
      for (const until = Date.now() + ms; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 100))) if (await test()) return;
      assert.fail(`not within ${ms} ms: ${what}`);
    };
    const readCacheFile = async () => JSON.parse(await fs.readFile(cacheFile, "utf8").catch(() => "null"));
    const fresh = (fields) => fs.mkdir(cache, { recursive: true }).then(() => fs.writeFile(cacheFile, JSON.stringify({ checked: Date.now(), registry, ...fields })));
    try {
      // Skills: Claude Code's made by an older Gallery, Codex's saying no version, the project's .claude
      // one older too (gallery skill install --project), its .codex one this version's; one line each,
      // in that order, the version first. Then a skill of the same version, a newer one, one of
      // something else and a git checkout: none.
      await fresh({ latest: version });
      await putSkill(path.join(claude, "skills", "gallery"), skillMd(older));
      await putSkill(path.join(codex, "skills", "gallery"), skillMd(null));
      await putSkill(path.join(project, ".claude", "skills", "gallery"), skillMd(older));
      await putSkill(path.join(project, ".codex", "skills", "gallery"), skillMd(version));
      // Run from this checkout, which carries no packaged skill, --version writes none: each is asked about.
      const four = await versionRun();
      assert.deepEqual(four.lines, [
        version,
        skillLine({ folder: path.join(claude, "skills", "gallery"), made: older, where: "home" }, version),
        skillLine({ folder: path.join(codex, "skills", "gallery"), made: null, where: "home" }, version),
        skillLine({ folder: path.join(project, ".claude", "skills", "gallery"), made: older, where: "cwd" }, version),
      ]);
      assert.equal(four.stderr, "");
      assert.equal(four.lines[1], `技能：${path.join(claude, "skills", "gallery")} 是 Gallery ${older} 的，比这个 gallery ${version} 旧；问用户要不要把它更新到 ${version}，同意后运行 gallery skill install（之后新开的 Agent 会话才读到新技能）`);
      assert.ok(four.lines[3].includes("同意后运行 gallery skill install --project（"), four.lines.join("\n"));
      assert.ok(four.lines[2].includes("是旧版 Gallery（没写版本）的，比这个 gallery"), four.lines[2]);
      await putSkill(path.join(claude, "skills", "gallery"), skillMd(version));
      await putSkill(path.join(codex, "skills", "gallery"), skillMd("99.0.0"));
      await putSkill(path.join(project, ".claude", "skills", "gallery"), skillMd(older).replace("name: gallery", "name: another"));
      await putSkill(path.join(project, ".codex", "skills", "gallery"), skillMd(older));
      await fs.mkdir(path.join(project, ".codex", "skills", "gallery", ".git"));
      assert.deepEqual((await versionRun()).lines, [version], "the same version, a newer one, another skill and a git checkout: nothing to say");
      // The skill the packager makes says the version that made it: this version's says nothing, an older one's its version.
      buildSkill(path.join(claude, "skills", "gallery"), { version });
      assert.deepEqual((await versionRun()).lines, [version], "the skill made for this version");
      buildSkill(path.join(claude, "skills", "gallery"), { version: older });
      assert.deepEqual((await versionRun()).lines, [version, skillLine({ folder: path.join(claude, "skills", "gallery"), made: older, where: "home" }, version)], "the skill made for an older version");
      await fs.rm(claude, { recursive: true });
      await fs.rm(codex, { recursive: true });
      await fs.rm(path.join(project, ".claude"), { recursive: true });
      await fs.rm(path.join(project, ".codex"), { recursive: true });

      // npm: a cache that knows a newer version says it, with what to run; one that knows this version,
      // an older one or no version as npm writes one says nothing. A fresh cache asks the registry nothing.
      await fresh({ latest: "9.0.0" });
      const newer = await versionRun();
      assert.deepEqual(newer.lines, [version, newerLine("9.0.0", version)]);
      assert.match(newer.lines[1], /npm 上有 Gallery 9\.0\.0.*运行 gallery update/, "the update path works regardless of PATH order");
      for (const latest of [version, older, "9.0.0-beta.1", "9.0.0\u001b[31m", null]) {
        await fresh({ latest });
        assert.deepEqual((await versionRun()).lines, [version], `a cache that knows ${JSON.stringify(latest)}`);
      }
      // GALLERY_NO_UPDATE_CHECK, CI and NO_UPDATE_NOTIFIER: no line from a cache that knows a newer
      // version, and no check started, though the cache is two days old.
      await fs.writeFile(cacheFile, JSON.stringify({ checked: Date.now() - 2 * FRESH, registry, latest: "9.0.0" }));
      for (const off of [{ GALLERY_NO_UPDATE_CHECK: "1" }, { CI: "true" }, { NO_UPDATE_NOTIFIER: "1" }]) assert.deepEqual((await versionRun(off)).lines, [version], JSON.stringify(off));
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.deepEqual(asked, [], "the registry was asked nothing");

      // A stale cache: --version says what it knows (an older version: nothing) and starts a check it does
      // not wait for (the registry answers 2 s later); the check writes the cache, and the next --version says it.
      await fs.writeFile(cacheFile, JSON.stringify({ checked: Date.now() - 2 * FRESH, registry, latest: older }));
      let answered = null;
      answer = () => {
        setTimeout(() => (answered = performance.now()), 2000);
        return { status: 200, body: JSON.stringify({ name: "@heycys/gallery", version: "9.1.0" }), delay: 2000 };
      };
      const before = performance.now();
      const staleRun = await versionRun();
      assert.deepEqual([staleRun.lines, staleRun.stderr], [[version], ""]);
      assert.ok(answered === null && staleRun.ms < 2000, `--version did not wait for the registry (${Math.round(staleRun.ms)} ms)`);
      // It claimed the check before starting it: the cache says a check runs (failed till it answers,
      // the version known before kept), so the runs meanwhile (other sessions' tasks) start none.
      const claimed = await readCacheFile();
      assert.deepEqual([claimed.registry, claimed.latest, claimed.failed, claimed.checking, Math.abs(Date.now() - claimed.checked) < 60_000], [registry, older, true, true, true], JSON.stringify(claimed));
      for (let again = 0; again < 2; again++) assert.deepEqual((await versionRun()).lines, [version], "a run while the check runs");
      await settle(async () => (await readCacheFile())?.latest === "9.1.0", "the check wrote the cache");
      assert.ok(answered !== null && answered - before >= 1900, "written once the registry answered");
      assert.deepEqual(asked, ["/@heycys%2fgallery/latest"], "the registry asked once, for the package's latest, though --version ran three times");
      const cached = await readCacheFile();
      assert.deepEqual([cached.registry, cached.failed, cached.checking, Math.abs(Date.now() - cached.checked) < 60_000], [registry, undefined, undefined, true]);
      assert.deepEqual((await versionRun()).lines, [version, newerLine("9.1.0", version)], "the next --version says it");
      assert.equal(asked.length, 1, "a fresh cache asks nothing");

      // A registry that fails (500, an answer with no version as npm writes one, a port nobody listens
      // on): no line, no error; the cache says the check failed and keeps the version known before.
      for (const [failing, kept] of [[{ status: 500, body: "{}" }, null], [{ status: 200, body: JSON.stringify({ version: "latest; rm -rf ~" }) }, null], [{ status: 200, body: "not json" }, "0.0.8"]]) {
        await fs.rm(cacheFile, { force: true });
        if (kept) await fs.writeFile(cacheFile, JSON.stringify({ checked: Date.now() - 2 * FRESH, registry, latest: kept }));
        answer = () => ({ ...failing, delay: 0 });
        const failed = await versionRun();
        assert.deepEqual([failed.lines, failed.stderr], [[version], ""], failing.body);
        await settle(async () => (await checkDone()) && (await readCacheFile()).failed === true, `the failed check written (${failing.body})`);
        assert.deepEqual((await readCacheFile()).latest, kept, "the version known before kept");
      }
      const asking = asked.length;
      assert.deepEqual((await versionRun()).lines, [version], "a failed check is not tried again within the hour");
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(asked.length, asking);
      const closed = await new Promise((resolve) => {
        const probe = http.createServer().listen(0, "127.0.0.1", () => {
          const { port } = probe.address();
          probe.close(() => resolve(port));
        });
      });
      const nowhere = `http://127.0.0.1:${closed}/`;
      await fs.rm(cacheFile, { force: true });
      const unreachable = await versionRun({ GALLERY_REGISTRY: nowhere });
      assert.deepEqual([unreachable.lines, unreachable.stderr], [[version], ""]);
      await settle(async () => (await checkDone()) && (await readCacheFile()).registry === nowhere, "the failed check of a registry nobody listens on written");
      assert.deepEqual([(await readCacheFile()).failed, (await readCacheFile()).latest], [true, null]);

      // A cache folder that cannot be written (a sandbox's): no check starts, its answer could never be
      // read; so none on every run either, and the registry is asked nothing.
      answer = () => ({ status: 200, body: JSON.stringify({ name: "@heycys/gallery", version: "9.1.0" }), delay: 0 });
      const blocked = path.join(base, "a-file");
      await fs.writeFile(blocked, "");
      const asked0 = asked.length;
      for (let again = 0; again < 2; again++) {
        const unwritable = await versionRun({ GALLERY_CACHE_DIR: path.join(blocked, "cache") });
        assert.deepEqual([unwritable.lines, unwritable.stderr], [[version], ""], "a cache that cannot be written");
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(asked.length, asked0, "no check started where the cache cannot be written");

      // The registry npm installs from, though npm's shim leaves no npm_config_registry to a global
      // gallery: a mirror the user's .npmrc names (npm config set registry …) is asked, and another
      // registry's version is not believed (a fresh cache of npm's own that knows 9.0.0 says nothing,
      // and is checked again of the mirror at once).
      const mirror = `${registry}mirror/`;
      await fs.writeFile(npmrc, `; npm config set registry\nregistry=${mirror}\n`);
      await fresh({ latest: "9.0.0" });
      const mirrored = await versionRun({ GALLERY_REGISTRY: "" });
      assert.deepEqual([mirrored.lines, mirrored.stderr], [[version], ""], "npm's own registry's version, the mirror asked");
      await settle(async () => (await checkDone()) && (await readCacheFile()).registry === mirror, "the mirror's answer written");
      assert.deepEqual([asked.at(-1), (await readCacheFile()).latest], ["/mirror/@heycys%2fgallery/latest", "9.1.0"]);
      assert.deepEqual((await versionRun({ GALLERY_REGISTRY: "" })).lines, [version, newerLine("9.1.0", version)], "the mirror's version said");

      // Behind a proxy (Node's fetch takes one where it honours NODE_USE_ENV_PROXY): npm's, from the
      // .npmrc, is the way to the registry, a host this machine cannot reach (.invalid) but through it.
      if (process.allowedNodeEnvironmentFlags.has("--use-env-proxy")) {
        const tunnels = [];
        const proxy = http.createServer((request, response) => response.writeHead(405).end());
        proxy.on("connect", (request, socket, head) => {
          tunnels.push(request.url);
          const upstream = net.connect(npm.address().port, "127.0.0.1", () => {
            socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
            if (head?.length) upstream.write(head);
            upstream.pipe(socket);
            socket.pipe(upstream);
          });
          upstream.on("error", () => socket.destroy());
          socket.on("error", () => upstream.destroy());
        });
        await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
        try {
          await fs.writeFile(npmrc, `registry=http://registry.invalid/mirror/\nproxy=http://127.0.0.1:${proxy.address().port}/\n`);
          await fs.rm(cacheFile, { force: true });
          const proxied = await versionRun({ GALLERY_REGISTRY: "" });
          assert.deepEqual([proxied.lines, proxied.stderr], [[version], ""]);
          await settle(async () => (await checkDone()) && (await readCacheFile()).registry === "http://registry.invalid/mirror/", "the answer through the proxy written");
          assert.deepEqual([tunnels, asked.at(-1), (await readCacheFile()).latest, (await readCacheFile()).failed], [["registry.invalid:80"], "/mirror/@heycys%2fgallery/latest", "9.1.0", undefined]);
        } finally {
          proxy.closeAllConnections();
          proxy.close();
        }
      }
    } finally {
      npm.closeAllConnections();
      npm.close();
      await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  // ---------- a server's announcement (src/shared/preview-server.mjs): the file it keeps in the data folder, whatever the layout ----------
  // Written, kept while the server listens and taken away when it closes; the lease the starter takes. `home` is the folder the server names
  // as its own (a workspace's, or with the folders the app root): one a test makes, the announcement reads no document of it.
  {
    const reports = path.join(aside, "announced-home");
    await fs.mkdir(reports, { recursive: true });
    const serverFile = serviceLocation().serverFile;
    await fs.mkdir(path.dirname(serverFile), { recursive: true });
    // A server started again in the same process (Vite restarting): the first one's closing takes away
    // only its own announcement, not the one written over it.
    // A lease left empty (a server killed between making it and writing it): one just made is another server starting,
    // one older than LEASE_WRITING is nobody's, taken away, and the server starts.
    {
      const lease = path.join(path.dirname(serverFile), "server.lock");
      await fs.writeFile(lease, "");
      await assert.rejects(announcePreviewServer({ home: reports, port: 1, token: "1".repeat(32) }), /Gallery is starting/, "a lease just made empty: a server starting");
      const old = new Date(Date.now() - LEASE_WRITING - 2000);
      await fs.utimes(lease, old, old);
      const started = await announcePreviewServer({ home: reports, port: 1, token: "1".repeat(32) });
      assert.equal(JSON.parse(await fs.readFile(lease, "utf8")).port, 1, "an empty lease older than LEASE_WRITING taken over");
      await started();
    }
    const first = await announcePreviewServer({ home: reports, port: 1, token: "1".repeat(32) });
    await assert.rejects(announcePreviewServer({ home: reports, port: 2, token: "2".repeat(32) }), /already runs/);
    const second = await announcePreviewServer({ home: reports, port: 1, token: "2".repeat(32) });
    await first();
    assert.deepEqual(await findPreviewServer(), { port: 1, token: "2".repeat(32), pid: process.pid, keeper: null, knows: [...SERVER_KNOWS] }, "the second announcement stays");
    if (process.platform === "win32") {
      const other = reports.replace(/^[a-z]/i, (letter) => (letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase()));
      assert.ok(sameDirectory(other, reports));
    }
    await second();

    // A server keeps its announcement while it listens: written again when the file is gone or names
    // a process that is gone; left while it names another process that runs (the keeper asks no port: a command reading it does,
    // readAnnouncement, and takes one whose port answers as no server of it for none: 5a-W); never again once the
    // server closed, nor into a workspace that is gone. A server that closes gives the announcement it
    // was written over back to its server while that one's process runs, and else takes it away.
    {
      const kept = path.join(root, "kept-workspace");
      await fs.mkdir(kept);
      const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
      const keptPort = async () => (await findPreviewServer())?.port;
      const keeping = await announcePreviewServer({ home: kept, port: 3, token: "3".repeat(32), every: 20 });
      const keptFile = serviceLocation().serverFile;
      await fs.rm(keptFile);
      await settle();
      assert.equal(await keptPort(), 3, "written again when the file is gone");
      const another = (pid) => `${JSON.stringify({ port: 4, pid, home: path.resolve(kept), token: "4".repeat(32), nonce: "another", kind: "dev", version: "0.0.0" })}\n`;
      await fs.writeFile(keptFile, another(sleeper.pid));
      await settle();
      assert.equal(JSON.parse(await fs.readFile(keptFile, "utf8")).port, 4, "another running process's left");
      assert.equal(await keptPort(), undefined, "read as none: nothing answers as a server on its port 4 (5a-W)");
      await fs.writeFile(keptFile, another(2147483646));
      await settle();
      assert.equal(await keptPort(), 3, "one whose process is gone written over");
      await keeping();
      await settle();
      assert.equal(await fs.stat(keptFile).catch(() => null), null, "never again once it closed");
      const gone = await announcePreviewServer({ home: kept, port: 5, token: "5".repeat(32), every: 0 });
      await fs.rm(keptFile, { force: true });
      await gone();
      assert.equal(await fs.stat(path.join(serviceLocation().data, "server.lock")).catch(() => null), null, "closing releases its lease even when the announcement was removed");
      await fs.rm(kept, { recursive: true });
    }

    await fs.rm(serverFile, { force: true });
  }

  // ---------- the commands ----------
  // A Gallery document one .html in 我的文档, named by its path; its data folder, asset folder, 我的文档 and recycle bin the test's own. Each
  // command's own help, each mistake of the command line said with the usage's first line and no document read or written, check and
  // export of a file: first, once, what the preview wrote of its natural HTML and the 批注 Gallery deleted (kept in the data folder by the
  // file's id, documents/<file id>/), check leaving the file byte for byte, the export written in the data folder's exports/ and the file
  // as it was, the same ids at every export. The old addresses' are in cli-unified.mjs.
  {
    const mine = path.join(aside, "我的文档");
    const data = path.join(aside, "udata");
    const assets = path.join(aside, "uassets");
    const base = { ...process.env, ...quiet, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(aside, "utrash"), GALLERY_NO_PREVIEW: "1", GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" };
    delete base.GALLERY_WORKSPACE;
    const galleryOn = async (args, cwd = root) => {
      try {
        const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd, timeout: 120000, env: base });
        return { code: 0, stdout, stderr };
      } catch (error) {
        if (typeof error.code !== "number") throw error;
        return { code: error.code, stdout: error.stdout, stderr: error.stderr };
      }
    };
    const exists = (target) => fs.stat(target).then(() => true, () => false);
    await fs.mkdir(mine, { recursive: true });
    const unifiedUsage = USAGE;
    const cases = [
      [["check", "--help"], 0, "check"],
      [["export", "-h"], 0, "export"],
      [["export", "natural.html", "--bogus", "--help"], 0, "export"],
      [["new", "--help"], 0, "new"],
      [["import", "-h"], 0, "import"],
      [["qa", "--help"], 0, "qa"],
      [["help", "open"], 0, "open"],
      [["export", "natural.html", "--bogus"], 2, "export", "Unknown option: --bogus"],
      [["check", "natural.html", "--dry-run"], 2, "check", "Unknown option: --dry-run"],
      [["new", "fresh.html", "标题", "说明", "多余"], 2, "new", "Name the file (a path ending in .html, .md or .xlsx), then its title if you choose one."],
      [["new", "fresh.html", "-Q3 回顾", "说明"], 2, "new", "Unknown option: -Q3 回顾"],
      // (5a-Z: a file's took both and made the document, exit 0.)
      [["new", "fresh.html", "标题", "--open", "--no-browser"], 2, "new", "--open and --no-browser say opposite things: give one."],
      [["import", "notes.md", "--no-browser", "--open"], 2, "import", "--open and --no-browser say opposite things: give one."],
      [["import"], 2, "import", "Name the file; then the first document's title, if you choose it (no slug: --to names the folder, or the .html, it goes to)."],
      [["import", "notes.md", "q3", "标题", "多余"], 2, "import", "Name the file; then the first document's title, if you choose it (no slug: --to names the folder, or the .html, it goes to)."],
      [["import", "notes.md", "--force"], 2, "import", "Unknown option: --force"],
      [["import", "figure.png"], 2, "import", "Not a kind of file gallery import takes: figure.png (.md .markdown .mdx .txt .text .html .htm .xhtml .csv .tsv .docx .pdf .epub .zip)."],
      [["open", "natural.html", "other.html"], 2, "open", "Name one file (the path of a file Gallery shows: a .html, .md, .xlsx, .csv, .json, .jsonl, .yaml, .txt…)."],
      [["stop", "now"], 2, "stop", "gallery stop takes no arguments: now"],
      [["serve", "--port", "x"], 2, "serve", "--port takes a port number: x"],
      [["list", "--every"], 2, "list", "Unknown option: --every"],
    ];
    const results = await Promise.all(cases.map(([args]) => galleryOn(args)));
    for (const [index, [args, code, command, message]] of cases.entries()) {
      const { code: exit, stdout, stderr } = results[index];
      const what = args.join(" ");
      assert.equal(exit, code, `${what}: exit code\n${stdout}${stderr}`);
      const [printed, quieter] = code === 0 ? [stdout, stderr] : [stderr, stdout];
      assert.equal(quieter, "", `${what}: nothing else`);
      if (code === 0) {
        assert.equal(printed, `${unifiedUsage[command]}\n`, `${what}: its usage`);
        continue;
      }
      // A mistake: why first, then one line, the usage's first, and where the rest is.
      assert.deepEqual(linesOf(printed), [message, `${unifiedUsage[command].split("\n")[0]}   (gallery ${command} --help says more)`], what);
    }
    const unknown = await galleryOn(["bogus"]);
    assert.deepEqual([unknown.code, linesOf(unknown.stderr)], [2, [`No such command: bogus (${COMMANDS.join(", ")}).`, `${OVERVIEW.split("\n")[0]}   (gallery help says more)`]]);
    const overview = await galleryOn([]);
    // Above it, while no Gallery skill is installed, the line for an Agent (tests/unit/agent-skill.mjs).
    assert.deepEqual([overview.code, linesOf(overview.stdout)[0].startsWith("下一步：an Agent without the Gallery skill runs "), overview.stdout.endsWith(`\n\n${OVERVIEW}\n`)], [0, true, true], overview.stdout.slice(0, 300));
    const brief = await galleryOn(["help", "--brief"]);
    assert.deepEqual([brief.code, brief.stdout, brief.stderr], [0, overview.stdout, ""], "of all of them, --brief says no less (it was read as a command's name)");
    assert.equal(await exists(path.join(data, "workspace")), false, "no <data>/workspace made by any of them (G9)");
    assert.deepEqual((await fs.readdir(root)).filter((name) => /^(fresh|notes)/.test(name)), [], "no document made by a mistaken command");

    // ---- check and export of a file ----
    const file = path.join(mine, "natural.html");
    const starter = await galleryStarter({ title: "自然写法", lang: "zh-CN", language: "zh" });
    const original = starter.replace("<p></p>", "<p>一段 <mark>标记过</mark> 的文字。</p>");
    assert.notEqual(original, starter, "the starter's empty paragraph replaced");
    await fs.writeFile(file, original);
    // 我的文档 registered as a command's first start registers it, the file taken in by a command that reads it with the registry (notes):
    // its file id, which names its folder in the data folder (documents/<file id>/: what the runtime keeps of a document).
    assert.equal((await galleryOn(["list"])).code, 0);
    assert.equal((await galleryOn(["notes", file, "--json"])).code, 0);
    const fileId = await (async () => {
      for (const folder of await fs.readdir(path.join(data, "folders"))) {
        const known = recordsOnDisk(data, folder);
        const found = Object.entries(known).find(([, record]) => record.relativePath === "natural.html");
        if (found) return found[0];
      }
      return null;
    })();
    assert.match(fileId ?? "", /^[a-z2-7]{26}$/, "natural.html registered in 我的文档's registry");
    const kept = (name) => path.join(data, "documents", fileId, name);
    const said = (stdout) => /^preview \S*natural\.html: at \d\d:\d\d, when the reader edited the page, the preview wrote your natural HTML as the kit's markup: line 12 details, line 20 chart t1$/.test(stdout.split(/\r?\n/)[0]);
    const rewrote = () => keepRewrite({ folder: kept("rewrites"), time: new Date().toISOString(), changes: [{ line: 20, rule: "chart", key: "t1" }, { line: 12, rule: "details" }] });
    await rewrote();
    // The file by its path, whole or from where the command runs: that document, once.
    for (const [name, cwd] of [[file, root], ["natural.html", mine]]) {
      const each = await galleryOn(["check", name, "--allow-failures"], cwd);
      assert.ok(each.code === 0 && (each.stdout.match(/^OK {3}\S*natural\.html\r?$/gm) ?? []).length === 1, `${name}: that document, once: ${each.stdout}${each.stderr}`);
      await rewrote();
    }
    const checked = await galleryOn(["check", file]);
    assert.equal(checked.code, 0, checked.stdout + checked.stderr);
    assert.ok(said(checked.stdout) && checked.stdout.includes("  those lines are the file's as you had left it"), `check says what the preview wrote, first: ${checked.stdout}`);
    // What an export would write (the kit's markup, the ids of blocks that have none) is not said: it asked nothing of the Agent and read as
    // a call to export (2026-12-04); the last line says what to do next, here hand over.
    assert.ok(!/not rewritten yet|without an id yet|the export gives/.test(checked.stdout), checked.stdout);
    assert.match(checked.stdout, /OK {3}\S*natural\.html/);
    assert.ok(checked.stdout.includes("Checked 1 document: 1 passed, 0 failed."), checked.stdout);
    assert.equal(linesOf(checked.stdout).at(-1), "下一步：nothing failed: hand the document over, briefly (a small edit: a sentence or two); no export unless the user asks", checked.stdout);
    // None named: with the unified folders no "every document" (a file's path is what a command takes), said at once, exit 1.
    const none = await galleryOn(["check"]);
    assert.equal(none.code, 1, none.stdout + none.stderr);
    assert.ok(none.stderr.includes("0.5.0 起没有“全部文档”和 slug 了"), none.stderr);
    // The 批注 Gallery deleted, their words gone: said once, by the check as by the export.
    const deleted = () => keepDropped({ folder: kept("dropped-annotations"), time: new Date().toISOString(), items: [{ id: "lob25hue", text: "补一句", quote: "一段标记过", kind: "text" }] });
    const deletion = (stdout) => new RegExp(`^annotations ${kept("annotations.json").replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}: at \\d\\d:\\d\\d, Gallery deleted 1 批注 \\(annotation\\) whose words are gone from the document \\(rewritten or deleted\\):\\n {2}lob25hue "补一句" on "一段标记过"\\n`, "m").test(stdout.replace(/\r\n/g, "\n"));
    await deleted();
    const told = await galleryOn(["check", file]);
    assert.ok(told.code === 0 && deletion(told.stdout), `the check says the deletion: ${told.stdout}`);
    assert.ok(!deletion((await galleryOn(["check", file])).stdout), "once");
    await deleted();
    assert.equal(await fs.readFile(file, "utf8"), original, "check leaves the natural file byte for byte");
    const exported = await galleryOn(["export", file]);
    assert.equal(exported.code, 0, exported.stdout + exported.stderr);
    assert.ok(!exported.stdout.includes("when the reader edited"), "said once");
    assert.ok(deletion(exported.stdout), `the export says the deletion: ${exported.stdout}`);
    // An export writes nothing of the file (since 2a): it is made of the file handed in in memory.
    const handed = await fs.readFile(file, "utf8");
    assert.equal(handed, original, "the export left the natural file byte for byte");
    // Written in the data folder's exports/, named by the document's title.
    const deliverablePath = path.join(data, "exports", "自然写法.html");
    const deliverableText = await fs.readFile(deliverablePath, "utf8");
    assert.ok(deliverableText.includes('<span class="doc-highlight-yellow">标记过</span>') && /<p data-block-id="[a-z][a-z0-9]{7}">一段/.test(deliverableText), "what it is made of: the kit's markup, every block an id");
    const lines = linesOf(exported.stdout);
    assert.ok(!lines.some((line) => /^(natural|ids) /.test(line)), `nothing said of a write: ${exported.stdout}`);
    // What it made first (its absolute path), and last the deliverable, the export's absolute path.
    const deliverable = `交给用户（离线文件）：${deliverablePath}`;
    assert.ok(lines.some((line) => line.startsWith(`Exported ${deliverablePath} (`)), exported.stdout);
    assert.ok(!lines.some((line) => line.startsWith("重读")), exported.stdout);
    assert.equal(lines.at(-1), deliverable, "the last line: the deliverable");
    const idsIn = (text) => [...text.matchAll(/data-block-id="([^"]+)"/g)].map((match) => match[1]).join();
    await rewrote();
    const again = await galleryOn(["export", file]);
    assert.equal(again.code, 0, again.stdout + again.stderr);
    assert.ok(said(again.stdout), `the export says it too, first: ${again.stdout}`);
    assert.equal(await fs.readFile(file, "utf8"), handed, "a second export changes nothing");
    assert.ok(!/^(natural|ids|重读：)/m.test(again.stdout), again.stdout);
    // A file name taken is not written over: the next export is numbered (docs/folders.md "gallery export <file.html>…": ` 2` when taken).
    const secondPath = path.join(data, "exports", "自然写法 2.html");
    assert.equal(idsIn(await fs.readFile(secondPath, "utf8")), idsIn(deliverableText), "the same ids at every export of the same file");
    assert.equal(await fs.readFile(deliverablePath, "utf8"), deliverableText, "the first export left as it was");
    assert.equal(linesOf(again.stdout).at(-1), `交给用户（离线文件）：${secondPath}`, "the deliverable whenever it exports");
    assert.equal(await exists(path.join(data, "workspace")), false, "no <data>/workspace made by check or export (G9)");
  }

  // No command here started a service, whose log now belongs to the shared data directory.
  assert.equal(await fs.stat(serviceLocation().serverLog).catch(() => null), null, 'no shared server started');

  // skill:package takes no argument (there is one skill): said before anything is packaged.
  const release = path.join(projectRoot, "release");
  const releaseBefore = await fs.stat(release).then((stat) => stat.mtimeMs, () => null);
  for (const [argument, saidPackage] of [["minimal", "Unknown argument: minimal (skill:package takes none: there is one skill)."], ["--minimal", "Unknown option: --minimal"]]) {
    const packaged = await run(process.execPath, [path.join(projectRoot, "src", "cli", "package-skill.mjs"), argument]).then(() => ({ code: 0 }), (error) => error);
    assert.equal(packaged.code, 2, packaged.stdout + packaged.stderr);
    assert.deepEqual(linesOf(packaged.stderr), [saidPackage, "Usage: npm run skill:package   (npm run skill:package -- --help says more)"], packaged.stderr);
    assert.equal(packaged.stdout, "", "nothing packaged");
  }
  assert.equal(await fs.stat(release).then((stat) => stat.mtimeMs, () => null), releaseBefore, "release/ as it was");
} finally {
  sleeper.kill();
  process.env.GALLERY_DEFAULT_WORKSPACE = previousHome;
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  await fs.rm(aside, { recursive: true, force: true, maxRetries: 5 });
}

console.log("Checked the gallery command: the command line (--version fast, its first line the version, then a line for each Gallery skill older than it and one for a newer Gallery a cache of the registry knows, the cache checked again in the background when stale and never waited for, claimed first so that one check runs at once, none where the cache cannot be written, of the registry npm installs from through npm's proxy (the user's .npmrc), another registry's version not believed, a failing registry saying nothing, run by npx the npx form of both lines, no check with GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER; help and --help, unknown commands and options, a path that is not a document's, and --version takes nothing else; why first, then the usage line, exit 0 or 2, nothing read or written), a server's announcement kept and given back (an older Gallery's server replaced and a newer or npm run dev's used, stale announcements passed over and their processes never ended by stop, a busy server never doubled, no port free said with how to start one), and, of a Gallery document named by its path (in 我的文档 or a folder of its own): check (none named: refused, with the unified folders there is no \"every document\") and export (the preview's rewrites and deleted 批注 said first, the kit's markup and an id for every block, the deliverable's absolute path last, the same ids at every export, nothing written of the file itself), no command here starting a server (tests/unit/cli-server.mjs starts real ones) or a shared service, and npm run skill:package's own usage.");
