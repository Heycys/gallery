import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { performUpdate, syncSkills, upgradeNpm } from "../../src/cli/update.mjs";
import { installations } from "../../src/cli/update-target.mjs";
import { CACHE_FILE, PACKAGE, registryOf, skillListFile } from "../../src/cli/updates.mjs";
import { askNpm } from "../../src/server/update-check.mjs";
import { createInstaller } from "../../desktop/main/install-update.cjs";
import { registerUpdates } from "../../desktop/main/updates.cjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-update-"));
const write = (file, data = "") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const version = "1.0.0", latest = "1.1.0";
const env = { GALLERY_DATA_DIR: path.join(root, "data"), GALLERY_CACHE_DIR: path.join(root, "cache"),
  CLAUDE_CONFIG_DIR: path.join(root, "claude"), CODEX_HOME: path.join(root, "codex"), GALLERY_REGISTRY: "https://registry.npmjs.org/" };
try {
  const source = path.join(root, "source"), custom = path.join(root, "other-agent", "gallery");
  const project = path.join(root, "project", "gallery"), newer = path.join(env.CODEX_HOME, "skills", "gallery");
  const missing = path.join(env.CLAUDE_CONFIG_DIR, "skills", "gallery");
  const git = path.join(root, "checkout", "skills", "gallery");
  const skill = (folder, v) => write(path.join(folder, "SKILL.md"), "---\nname: gallery\n---\nThis skill is Gallery " + v + "'s.\n");
  skill(source, latest);
  skill(custom, version);
  skill(project, version);
  skill(git, version);
  skill(newer, "2.0.0");
  write(path.join(root, "checkout", ".git"));
  write(skillListFile(env), { version: 1, skills: [custom, git, project].map(folder => ({ folder, project: folder === project })) });
  const synced = await syncSkills(latest, { env, cwd: root, source });
  assert.deepEqual(synced.updated, [custom]);
  assert.deepEqual(new Set(synced.skipped), new Set([newer, project, git]));
  assert.equal(fs.existsSync(missing), false);
  assert.deepEqual((await syncSkills(latest, { env, cwd: root, source })).updated, []);
  assert.match(fs.readFileSync(path.join(newer, "SKILL.md"), "utf8"), /2\.0\.0/);

  write(path.join(env.GALLERY_CACHE_DIR, CACHE_FILE), { registry: registryOf(env), latest });
  assert.equal((await askNpm({ version, env, now: true, refresh: async () => false })).state, "offline", "failed refresh never trusts old latest");
  const global = path.join(root, "node_modules");
  const folder = path.join(global, PACKAGE);
  const pkg = (dir, v, distribution) => {
    write(path.join(dir, "package.json"), { name: PACKAGE, version: v });
    write(path.join(dir, "release.json"), { distribution });
    write(path.join(dir, "bin", "gallery.mjs"));
  };
  pkg(folder, version, "npm");
  const base = { version, env, from: "npm", root: folder, platform: "win32", home: root, arch: "x64" };
  const discover = () => installations(base);
  const lookup = async input => {
    assert.equal(input.now, true);
    return { state: "newer", latest };
  };
  const installed = discover().npm;
  let installs = 0;
  const install = async input => {
    ++installs;
    assert.equal(input.installed.root, installed.root);
    return { action: "updated" };
  };
  const config = { ...base, discover, lookup, install, open: assert.fail, synchronize: assert.fail };
  assert.equal((await performUpdate({ ...config, check: true })).action, "checked");
  assert.equal(installs, 0);
  assert.equal((await performUpdate(config)).action, "updated");
  const res = path.join(root, "custom install", "resources");
  write(path.join(env.GALLERY_DATA_DIR, "desktop", "installation.json"), { resources: res, version, arch: "x64" });
  assert.equal(discover().desktop, null, "stale location ignored");
  pkg(path.join(res, "gallery"), version, "desktop");
  write(path.join(res, "node", "node.exe"));
  const app = path.join(root, "custom install", "Gallery.exe");
  write(app);
  let opened = 0;
  config.open = async file => { assert.equal(file, app); ++opened; };
  assert.equal((await performUpdate({ ...config, check: true })).target, "desktop");
  assert.equal(opened, 0);
  assert.equal((await performUpdate(config)).action, "desktop-requested");
  assert.equal((await performUpdate({ ...config, from: "desktop", discover: () => ({ desktop: discover().desktop }) })).action, "desktop-requested");
  assert.equal(opened, 2);
  assert.equal(installs, 1, "mixed install leaves npm alone");
  assert.equal((await performUpdate({ ...config, explicitNpm: true })).action, "updated");
  assert.equal(installs, 2);
  for (const state of ["noInstaller", "offline", "refused"]) {
    const failed = await performUpdate({ ...config, lookup: async () => ({ state, latest }) });
    assert.equal(failed.ok, false);
    assert.equal(failed.action, state);
  }
  assert.equal(opened, 2);
  assert.equal((await performUpdate({ version, from: "npx", discover: () => ({}), lookup: assert.fail })).action, "npx");

  const target = { installed, env, latest };
  assert.equal((await upgradeNpm({ ...target, runNpm: async () => root })).action, "wrong-prefix");
  let writes = 0;
  const runNpm = async args => {
    if (args[0] === "root") return global;
    ++writes;
    assert.ok(args.includes(PACKAGE + "@" + latest));
    pkg(folder, latest, "npm");
  };
  const runNode = async (_exe, args) => {
    assert.deepEqual(args, [path.join(folder, "bin", "gallery.mjs"), "update", "--sync-skills", "--json"]);
    return { stdout: JSON.stringify({ ok: true, skills: { version: latest, updated: [] } }) };
  };
  assert.equal((await upgradeNpm({ ...target, runNpm, runNode })).action, "updated");
  assert.equal((await upgradeNpm({ ...target, runNpm, runNode: async () => { throw new Error(); } })).action, "sync-pending");
  assert.equal(writes, 1, "rechecked before writing, no reinstallation");

  // Native updater fixtures. Never run an installer or contact a network.
  const bytes = "tiny NSIS fixture";
  const hash = createHash("sha256").update(bytes).digest("hex");
  const name = "Gallery-Setup-" + latest + "-x64.exe";
  const baseUrl = "https://github.com/Heycys/gallery/releases/download/v" + latest + "/";
  const asset = name => ({ name, browser_download_url: baseUrl + name, size: bytes.length, digest: "sha256:" + hash });
  const release = { tag_name: "v" + latest, assets: [asset(name)] };
  const dir = path.join(root, "staging");
  let calls = 0, quits = 0, launches = 0, content = bytes;
  const context = { enabled: true, platform: "win32", arch: "x64", version, dir, quit: () => { ++quits; },
    launch: async file => { assert.equal(fs.readFileSync(file, "utf8"), bytes); ++launches; },
    fetchImpl: async url => {
      if (url.startsWith("https://api.github.com/")) return Response.json(release);
      assert.equal(url, baseUrl + name);
      ++calls;
      return new Response(content);
    } };
  async function settle(installer) {
    for (let i = 0; i < 200; i++) {
      const state = await installer.request("status");
      if (state.phase !== "downloading") return state;
      await wait(10);
    }
    assert.fail("download did not finish");
  }
  // Connect the trusted background checker to the real installer with an inert
  // fixture. Even a normal quit after downloading must not launch the NSIS file.
  let background;
  const automatic = createInstaller({ ...context, dir: path.join(root, "background") });
  registerUpdates({
    ipcMain: { handle(_channel, handler) { background = handler; } },
    app: { getVersion: () => version, getPath: () => path.join(root, "app") },
    net: { fetch: context.fetchImpl }, env: {}, platform: "win32", arch: "x64", trusted: () => true,
    prepare: target => automatic.request("download", target),
  });
  await Promise.all([background({}, {}), background({}, {})]);
  assert.deepEqual(await settle(automatic), { phase: "ready", latest });
  assert.equal(calls, 1, "two windows stage just one verified official asset");
  assert.equal(await automatic.apply(), false);
  assert.equal(quits + launches, 0, "a ready background update alone cannot restart or install");
  calls = 0;
  const update = createInstaller(context);
  assert.equal((await update.request("download", "../unsafe")).phase, "error");
  await update.request("install", latest);
  assert.equal(quits, 0);
  await Promise.all([update.request("download", latest), update.request("download", latest)]);
  assert.equal((await settle(update)).phase, "ready");
  assert.equal(calls, 1);
  await update.request("install", latest);
  assert.equal(quits, 1);
  update.cancel();
  assert.equal(await update.apply(), false);
  assert.equal(launches, 0);
  const again = createInstaller(context);
  await again.request("download", latest);
  assert.equal((await settle(again)).phase, "ready");
  assert.equal(calls, 1, "verified complete download reused across restarts");
  await again.request("install", latest);
  assert.equal(await again.apply(), true);
  assert.equal(launches, 1);
  const abandoned = path.join(dir, "Gallery-Setup-1.2.0-x64.exe.part");
  const previous = path.join(dir, "Gallery-Setup-0.9.9-x64.exe");
  const unrelated = path.join(dir, "keep.txt");
  for (const file of [abandoned, previous, unrelated]) write(file);
  createInstaller(context);
  assert.ok(!fs.existsSync(abandoned) && !fs.existsSync(previous));
  assert.ok(fs.existsSync(unrelated) && fs.existsSync(path.join(dir, name)));
  write(path.join(dir, name), "tampered");
  assert.equal((await update.request("install", latest)).reason, "integrity");
  content = "incomplete";
  await update.request("download", latest);
  assert.equal((await settle(update)).reason, "integrity");
  assert.equal(fs.existsSync(path.join(dir, name + ".part")), false);
  release.assets[0].digest = null;
  await update.request("download", latest);
  assert.equal((await settle(update)).phase, "manual");
  assert.equal((await createInstaller({ ...context, enabled: false }).request("download", latest)).phase, "manual");

  const mac = new EventEmitter();
  let restarted = false;
  const macName = "Gallery-" + latest + "-arm64.";
  release.assets = ["dmg", "zip", "json"].map(ext => asset(macName + ext));
  mac.setFeedURL = options => assert.equal(options.url, baseUrl + macName + "json");
  mac.checkForUpdates = () => mac.emit("checking");
  mac.quitAndInstall = () => { restarted = true; };
  const signed = createInstaller({ ...context, platform: "darwin", arch: "arm64", updater: mac });
  const checking = once(mac, "checking");
  await signed.request("download", latest);
  await checking;
  mac.emit("update-downloaded");
  assert.equal((await settle(signed)).phase, "ready");
  assert.equal(restarted, false);
  await signed.request("install", latest);
  await signed.apply();
  assert.equal(restarted, true);
  const rejected = createInstaller({ ...context, platform: "darwin", arch: "arm64", updater: mac });
  mac.checkForUpdates = () => mac.emit("error", new Error("signature rejected"));
  await rejected.request("download", latest);
  assert.equal((await settle(rejected)).phase, "error");
  assert.equal(await rejected.apply(), false);
  release.assets = [asset(macName + "dmg")];
  await rejected.request("download", latest);
  assert.equal((await settle(rejected)).phase, "manual", "DMG alone is not an automatic update");
} finally {
  fs.rmSync(root, { force: true, recursive: true });
}
console.log("Gallery update flow passed (agents, global CLI, desktop, mixed installs, verification and recovery).");
