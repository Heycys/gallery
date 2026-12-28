import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { describe, INSTALL_LIMIT, performUpdate, runNpmOf, syncSkills, upgradeNpm } from "../../src/cli/update.mjs";
import { behindOf, copiesHere, copyBehind, installations, npmFor } from "../../src/cli/update-target.mjs";
import { behindLine, CACHE_FILE, installCommand, PACKAGE, registryOf, skillListFile, skillStates, versionNotes } from "../../src/cli/updates.mjs";
import { askNpm } from "../../src/server/update-check.mjs";
import { npmCommand } from "../../src/shared/distribution.mjs";
import { createInstaller } from "../../desktop/main/install-update.cjs";
import { registerUpdates } from "../../desktop/main/updates.cjs";
import { runTempEnv } from "../sweep-temp.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-update-"));
const write = (file, data = "") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
/** Files of a package of ours: `kind` "npm" or "desktop". */
const packaged = (dir, version, kind) => {
  write(path.join(dir, "package.json"), { name: PACKAGE, version });
  write(path.join(dir, "release.json"), { distribution: kind });
  write(path.join(dir, "bin", "gallery.mjs"));
};
const skillAt = (folder, version, name = "gallery") => write(path.join(folder, "SKILL.md"), "---\nname: " + name + "\n---\n" + (version ? "This skill is Gallery " + version + "'s.\n" : "Nobody's version.\n"));
const versionAt = (folder) => /Gallery ([\d.]+)'s/.exec(fs.readFileSync(path.join(folder, "SKILL.md"), "utf8"))?.[1] ?? null;

// The copies as the server the desktop app started looks for them, with the short PATH of an app macOS's Finder starts.
async function findsWhatIsInstalled() {
  const home = path.join(root, "finder"), node = path.join(home, "app", "Gallery.app", "Contents", "Resources", "node", "bin", "node");
  const own = path.join(home, "app", "Gallery.app", "Contents", "Resources", "gallery");
  packaged(own, "1.1.0", "desktop");
  const env = { HOME: home, PATH: ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(path.delimiter), GALLERY_INSTALLS_HOME: home };
  const options = { env, platform: "darwin", from: "desktop", root: own, version: "1.1.0" };
  assert.equal(installations(options).npm, null);
  const prefixes = [["Library", "Application Support", "fnm", "node-versions", "v22.13.0", "installation"], [".nvm", "versions", "node", "v24.2.0"], [".nvm", "versions", "node", "v24.10.0"], [".npm-global"], ["mine"]]
    .map((parts) => path.join(home, ...parts));
  let last = null;
  for (const [at, prefix] of prefixes.entries()) {
    if (at === 4) write(path.join(home, ".npmrc"), "prefix=~/mine\n");
    last = "1.0." + at;
    packaged(path.join(prefix, "lib", "node_modules", PACKAGE), last, "npm");
    write(path.join(prefix, "bin", "gallery"));
    assert.equal(installations(options).npm?.version, last, "found in " + prefix + ", before the ones above it");
  }
  // npm: the one beside the copy, else another that is there, with its folder first on the PATH its env node reads; none: null.
  const copy = { root: fs.realpathSync(path.join(prefixes[2], "lib", "node_modules", PACKAGE)) };
  const npmOptions = { env, platform: "darwin", node };
  assert.equal(npmFor(copy, npmOptions), null, "no npm there: null, nothing thrown");
  write(path.join(prefixes[3], "bin", "npm"));
  assert.equal(npmFor(copy, npmOptions).command, path.join(prefixes[3], "bin", "npm"));
  write(path.join(prefixes[2], "bin", "npm"));
  const beside = npmFor(copy, npmOptions);
  assert.deepEqual([beside.command, beside.args, beside.env.PATH.startsWith(path.dirname(beside.command) + path.delimiter)], [path.join(fs.realpathSync(prefixes[2]), "bin", "npm"), [], true]);
  // Windows: npm's script and the Node beside it, no .cmd; npm's folder with neither: the Node this runs on.
  const win = path.join(root, "winhome"), nodejs = path.join(win, "nodejs"), roaming = path.join(win, "AppData", "Roaming", "npm");
  packaged(path.join(roaming, "node_modules", PACKAGE), "1.0.0", "npm");
  write(path.join(roaming, "gallery.cmd"));
  const winOptions = { env: { USERPROFILE: win, GALLERY_INSTALLS_HOME: win }, platform: "win32", node: path.join(win, "app", "node.exe") };
  const winCopy = installations({ ...winOptions, from: "desktop", root: own, version: "1.1.0" }).npm;
  assert.equal(winCopy.version, "1.0.0", "%APPDATA%\\npm, on no PATH");
  assert.equal(npmFor(winCopy, winOptions), null);
  const script = path.join("node_modules", "npm", "bin", "npm-cli.js");
  write(path.join(nodejs, script));
  const onPath = { ...winOptions, env: { ...winOptions.env, Path: nodejs } };
  assert.deepEqual([npmFor(winCopy, onPath).command, npmFor(winCopy, onPath).args], [winOptions.node, [path.join(nodejs, script)]]);
  write(path.join(nodejs, "node.exe"));
  assert.equal(npmFor(winCopy, onPath).command, path.join(nodejs, "node.exe"));
  // Nothing outside GALLERY_INSTALLS_HOME is looked at, and with no home in the env nothing at all.
  const outside = path.join(root, "outside");
  packaged(path.join(outside, "node_modules", PACKAGE), "3.0.0", "npm");
  write(path.join(outside, "gallery.cmd"));
  const strange = { platform: "win32", from: "npx", root: own };
  assert.equal(installations({ ...strange, env: { PATH: outside, USERPROFILE: win } }).npm.version, "3.0.0");
  assert.equal(installations({ ...strange, env: { PATH: outside, USERPROFILE: win, GALLERY_INSTALLS_HOME: path.join(root, "nothing") } }).npm, null);
  assert.deepEqual(installations({ ...strange, env: {} }), { desktop: null, npm: null });
  // A network share on Windows' PATH is not looked at (one that does not answer holds the caller for twenty seconds): this machine's
  // own folder, spelt as such a path, stands in for it.
  if (process.platform === "win32") assert.equal(installations({ ...strange, env: { PATH: "\\\\?\\" + outside, USERPROFILE: path.join(root, "nobody") } }).npm, null, "no share of the PATH's");
  // npm stopped half way (its package there, no command): a copy that is not whole, never one at the version its package.json says.
  // Not a checkout npm link points to, and the whole copy of a folder after it wins.
  const half = path.join(root, "half"), whole = path.join(root, "whole"), halfPackage = path.join(half, "node_modules", PACKAGE);
  packaged(halfPackage, "1.1.0", "npm");
  packaged(path.join(whole, "node_modules", PACKAGE), "1.0.0", "npm");
  write(path.join(whole, "gallery.cmd"));
  const only = (...folders) => installations({ ...strange, env: { PATH: folders.join(path.delimiter), USERPROFILE: path.join(root, "nobody") } }).npm;
  assert.deepEqual(only(half), { root: fs.realpathSync(halfPackage), version: null });
  assert.equal(only(half, whole).version, "1.0.0");
  const linkedIn = path.join(root, "npm-link");
  fs.mkdirSync(path.join(linkedIn, "node_modules", path.dirname(PACKAGE)), { recursive: true });
  fs.symlinkSync(halfPackage, path.join(linkedIn, "node_modules", PACKAGE), "junction");
  assert.equal(only(linkedIn), null);
  assert.deepEqual([npmCommand(path.join("/usr/local/lib/node_modules", PACKAGE), "linux"), npmCommand(halfPackage, "win32")], [path.resolve("/usr/local/bin/gallery"), path.join(half, "gallery.cmd")]);

  assert.deepEqual([behindOf({ desktop: { version: "1.10.0" }, npm: { version: "1.9.0" } }), behindOf({ desktop: { version: "1.9.0" }, npm: { version: "1.10.0" } }), behindOf({ desktop: { version: "1.9.0" }, npm: { version: "1.9.0" } }), behindOf({ desktop: null, npm: { version: "1.9.0" } }), behindOf({ desktop: { version: "1.9.0" }, npm: { version: null } })],
    [{ copy: "npm", version: "1.9.0", to: "1.10.0" }, { copy: "desktop", version: "1.9.0", to: "1.10.0" }, null, null, { copy: "npm", version: null, to: "1.9.0" }]);

  // copiesHere: what the server says of them, and the line of gallery --version.
  const app = path.join(win, "AppData", "Local", "Programs", "Gallery"), gallery = path.join(app, "resources", "gallery");
  packaged(gallery, "1.1.0", "desktop");
  write(path.join(app, "Gallery.exe"));
  write(path.join(app, "resources", "node", "node.exe"));
  const droid = path.join(win, ".factory", "skills", "gallery"), linked = path.join(win, ".cursor", "skills", "gallery");
  skillAt(droid, "0.4.1");
  skillAt(path.join(win, "shared"), "0.4.0");
  fs.mkdirSync(path.dirname(linked), { recursive: true });
  fs.symlinkSync(path.join(win, "shared"), linked, "junction");
  const here = { env: { ...winOptions.env, GALLERY_DATA_DIR: path.join(win, "data"), GALLERY_CACHE_DIR: path.join(win, "cache") }, platform: "win32" };
  const behind = { copy: "npm", version: "1.0.0", to: "1.1.0" };
  if (process.platform === "win32") assert.deepEqual(copiesHere({ ...here, from: "desktop", root: gallery, version: "1.1.0" }), {
    desktop: { version: "1.1.0" }, npm: { version: "1.0.0" }, behind, newest: "1.1.0",
    skills: [{ folder: droid, version: "0.4.1", to: "1.1.0" }], left: [{ folder: linked, version: "0.4.0", to: "1.1.0", why: "link", command: installCommand({ where: "tool", folder: linked }, "1.1.0") }],
  });
  assert.deepEqual(copiesHere({ ...here, from: "dev" }), { desktop: null, npm: null, behind: null, newest: null, skills: [], left: [] });
  assert.deepEqual(copiesHere({ from: "npm", root: path.join(root, "gone"), version: "1.0.0", env: {} }).npm, null, "never throws");
  assert.deepEqual(copyBehind({ ...here, from: "npm", root: path.join(roaming, "node_modules", PACKAGE), version: "1.0.0" }), behind);
  assert.equal(copyBehind({ ...here, from: "npx" }), null);
  const notes = { env: { ...here.env, GALLERY_REGISTRY: "http://127.0.0.1:9/" }, cwd: root, npx: false, desktop: false, source: null, behind };
  const known = (latest) => write(path.join(here.env.GALLERY_CACHE_DIR, CACHE_FILE), { checked: Date.now(), registry: "http://127.0.0.1:9/", latest });
  const newest = async (extra) => (await versionNotes("1.0.0", { ...notes, ...extra })).filter((line) => line.startsWith("新版本："));
  known("1.0.0");
  assert.deepEqual(await newest(), ["新版本：这台电脑上有两份 Gallery，版本不一样：桌面版 1.1.0，npm 装的 gallery 命令 1.0.0。问过用户后运行 gallery update，两份会到同一个版本。"]);
  known("1.1.0");
  assert.deepEqual(await newest(), [behindLine(behind)], "the newer version the app already is: one line");
  known("1.2.0");
  assert.equal((await newest()).length, 2);
  assert.deepEqual(await newest({ env: { ...notes.env, GALLERY_NO_UPDATE_CHECK: "1" }, behind: undefined }), [], "the check off: not looked for");
  known("1.0.0");
  assert.deepEqual(await newest({ behind: { copy: "npm", version: null, to: "1.1.0" } }), ["新版本：这台电脑上 npm 装的 gallery 命令没有装好（更新停在了一半），桌面版是 1.1.0。问过用户后运行 gallery update，把它重新装好。"]);
  // The app the older one: said only once its own check knows an installer to go to. Else gallery update has nothing to do, and the
  // Agent would ask the user the same at every task.
  const ahead = { copy: "desktop", version: "0.9.0", to: "1.0.0" };
  const checked = (state, latest) => write(path.join(here.env.GALLERY_DATA_DIR, "desktop", CACHE_FILE), { key: ["0.9.0", process.platform, process.arch, ""].join(" "), checked: Date.now(), outcome: { state, latest } });
  assert.deepEqual(await newest({ behind: ahead }), [], "the app's check has not answered");
  for (const [state, latest] of [["latest", "0.9.0"], ["noInstaller", "1.0.0"]]) {
    checked(state, latest);
    assert.deepEqual(await newest({ behind: ahead }), [], state);
  }
  checked("newer", "1.0.0");
  assert.deepEqual(await newest({ behind: ahead }), [behindLine(ahead)]);
}

// The skills of the other tools in the home: those there already, once each, by the rules Claude Code's have.
async function followsOtherTools() {
  const home = path.join(root, "tools"), at = (...parts) => path.join(home, ...parts, "skills", "gallery");
  const env = { [process.platform === "win32" ? "USERPROFILE" : "HOME"]: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), GALLERY_DATA_DIR: path.join(root, "tools-data") };
  const version = "1.1.0", source = path.join(root, "tools-source");
  skillAt(source, version);
  const old = [at(".agents"), at(".claude"), at(".factory"), at(".config", "opencode"), at(".gemini", "config"), at(".gemini", "antigravity-cli"), path.join(home, ".gemini", "antigravity", "global_skills", "gallery"), at(".astrbot", "data"), at(".snowflake", "cortex")];
  for (const folder of old) skillAt(folder, "0.4.1");
  const newer = at(".kiro"), other = at(".cursor"), unsaid = at(".windsurf"), checkout = at(".codeium");
  skillAt(newer, "2.0.0");
  skillAt(other, "0.4.1", "another");
  skillAt(unsaid, null); // called gallery, but no Gallery's record in it: someone else's, for all this knows
  skillAt(checkout, "0.4.1");
  write(path.join(home, ".codeium", ".git"));
  skillAt(path.join(home, "Documents", "skills", "gallery"), "0.4.1"); // no tool's folder
  // Reached twice: a link beside the folder itself (what npx skills add -g makes), and a folder on the list too.
  fs.mkdirSync(path.join(home, ".continue", "skills"), { recursive: true });
  fs.symlinkSync(at(".agents"), at(".continue"), "junction");
  write(skillListFile(env), { version: 1, skills: [{ folder: at(".factory") }] });
  const states = skillStates(version, { env, cwd: home });
  assert.deepEqual(states.filter(({ older }) => older).map(({ folder }) => folder).sort(), [...old, checkout].sort());
  const done = await syncSkills(version, { env, cwd: home, source });
  assert.deepEqual([...done.updated].sort(), [...old].sort());
  for (const folder of old) assert.equal(versionAt(folder), version, folder);
  assert.deepEqual(done.left, [{ folder: checkout, version: "0.4.1", why: "git", command: installCommand({ where: "tool", folder: checkout }, version) }], "one in a git work tree is left, and said");
  assert.deepEqual([versionAt(newer), versionAt(other), versionAt(unsaid), versionAt(checkout), versionAt(path.join(home, "Documents", "skills", "gallery"))], ["2.0.0", "0.4.1", null, "0.4.1", "0.4.1"]);
  assert.ok(fs.lstatSync(at(".continue")).isSymbolicLink() && !fs.existsSync(at(".codex")), "the link kept, and none made where there was none");
  // A link higher up (a tool's own folder, or its skills folder, that stands elsewhere) is not written through; the first Gallery's
  // skill, the whole tools, is gallery skill install's to move out, not one whose folder could not be written.
  const elsewhere = path.join(root, "elsewhere"), linkedTool = at(".linked-tool"), linkedSkills = at(".linked-skills"), first = at(".claude");
  for (const name of ["tool", ""]) skillAt(path.join(elsewhere, name, "skills", "gallery"), "0.4.1");
  fs.symlinkSync(path.join(elsewhere, "tool"), path.join(home, ".linked-tool"), "junction");
  fs.mkdirSync(path.join(home, ".linked-skills"));
  fs.symlinkSync(path.join(elsewhere, "skills"), path.join(home, ".linked-skills", "skills"), "junction");
  fs.rmSync(first, { recursive: true });
  skillAt(first, null, "html-report-studio");
  write(path.join(first, "package.json"), {});
  write(path.join(first, "src", "a.mjs"));
  const linkedUp = await syncSkills(version, { env, cwd: home, source });
  assert.deepEqual([linkedUp.updated, linkedUp.pending, versionAt(linkedTool), versionAt(linkedSkills)], [[], [], "0.4.1", "0.4.1"]);
  assert.deepEqual(new Map(linkedUp.left.map(({ folder, why }) => [folder, why])), new Map([[first, "old"], [checkout, "git"], [linkedSkills, "link"], [linkedTool, "link"]]));
  assert.equal(linkedUp.left.find(({ why }) => why === "old").command, "gallery skill install");
  for (const link of [path.join(home, ".linked-tool"), path.join(home, ".linked-skills", "skills")]) fs.rmSync(link, { force: true, recursive: false });
  fs.rmSync(first, { recursive: true });

  // The user's own files beside the skill: the old folder kept whole in the data folder, and said; where it cannot be, nothing written.
  const mine = at(".factory"), own = { "my-notes.md": "mine", "references/house-style.md": "ours", ".DS_Store": "" };
  const withOwn = () => { skillAt(mine, "0.4.1"); for (const [name, text] of Object.entries(own)) write(path.join(mine, name), text); };
  withOwn();
  const swapped = await syncSkills(version, { env, cwd: home, source });
  assert.deepEqual([swapped.updated, swapped.kept.map(({ folder }) => folder), versionAt(mine), fs.readdirSync(path.dirname(mine))], [[mine], [mine], version, ["gallery"]]);
  const keptIn = swapped.kept[0].kept;
  assert.equal(path.dirname(keptIn), path.join(env.GALLERY_DATA_DIR, "old-skills"));
  assert.deepEqual([versionAt(keptIn), fs.readFileSync(path.join(keptIn, "my-notes.md"), "utf8"), fs.readFileSync(path.join(keptIn, "references", "house-style.md"), "utf8")], ["0.4.1", "mine", "ours"]);
  assert.ok(describe({ action: "synced", skills: swapped }).includes(keptIn));
  withOwn();
  const said = await versionNotes(version, { env: { ...env, GALLERY_NO_UPDATE_CHECK: "" , CI: "", GALLERY_REGISTRY: "http://127.0.0.1:9/", GALLERY_CACHE_DIR: path.join(root, "tools-cache") }, cwd: home, npx: false, desktop: false, source, behind: null });
  assert.ok(said.some((line) => line.startsWith("技能：已把 " + mine) && line.includes(keptIn + "-2")), said.join("\n"));
  skillAt(mine, "0.4.1");
  write(path.join(mine, ".DS_Store"));
  fs.rmSync(path.join(mine, "references"), { recursive: true, force: true });
  assert.deepEqual((await syncSkills(version, { env, cwd: home, source })).kept, [], "what the system leaves in a folder is nobody's");
  withOwn();
  const shut = path.join(root, "tools-shut");
  write(path.join(shut, "old-skills"), "a file where the folder should be");
  const refused = await syncSkills(version, { env: { ...env, GALLERY_DATA_DIR: shut }, cwd: home, source });
  assert.deepEqual([refused.updated, refused.pending, versionAt(mine), fs.readFileSync(path.join(mine, "my-notes.md"), "utf8"), fs.readdirSync(path.dirname(mine))], [[], [mine], "0.4.1", "mine", ["gallery"]]);
  // A home kept in git: today's rule for a git work tree, none written, each said.
  write(path.join(home, ".git", "HEAD"), "ref: refs/heads/main\n");
  skillAt(at(".factory"), "0.4.1");
  const kept = await syncSkills(version, { env, cwd: home, source });
  assert.deepEqual([kept.updated, versionAt(at(".factory")), kept.left.map(({ folder, why }) => [folder, why])], [[], "0.4.1", [[checkout, "git"], [at(".factory"), "git"]]]);
  // An env that names no home looks for none.
  assert.deepEqual(skillStates(version, { env: {}, cwd: root }), []);
}

// Every environment the tests start a gallery, a server or the desktop app with keeps it to a home of its own (GALLERY_INSTALLS_HOME),
// so that none reads or writes this machine's copies and skills.
function testEnvironments() {
  const repo = path.resolve(import.meta.dirname, "..", "..");
  assert.equal(runTempEnv(path.join(root, "run")).GALLERY_INSTALLS_HOME, path.join(root, "run", "installs"), "the runners' processes");
  const text = (...parts) => fs.readFileSync(path.join(repo, ...parts), "utf8");
  for (const file of [["tests", "unit", "workspace-env.mjs"], ["tests", "unit", "folder-env.mjs"], ["tests", "browser", "harness.mjs"]]) assert.match(text(...file), /process\.env\.GALLERY_INSTALLS_HOME \|\|= /, file.join("/"));
  for (const file of ["smoke", "previews", "extension-dev"]) assert.match(text("tests", "release", file + ".mjs"), /GALLERY_INSTALLS_HOME: /, file);
  for (const file of fs.readdirSync(path.join(repo, "desktop", "tests"))) {
    const source = file.endsWith(".mjs") ? text("desktop", "tests", file) : "";
    if (/GALLERY_DATA_DIR:/.test(source)) assert.match(source, /GALLERY_INSTALLS_HOME: /, "desktop/tests/" + file);
  }
  // The maintainers' runners are in a private folder (a public checkout has none), named by its parts.
  const units = path.join(repo, "notes", "release", "run-units.mjs");
  if (fs.existsSync(units)) assert.match(fs.readFileSync(units, "utf8"), /env: \{[^}]*\.\.\.runTempEnv\(temp\) \}/);
  assert.match(text("tests", "browser", "shards.mjs"), /env: \{[^}]*\.\.\.runTempEnv\(temp\) \}/);
}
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
  const global = path.join(root, ...(process.platform === "win32" ? [] : ["prefix", "lib"]), "node_modules");
  const folder = path.join(global, PACKAGE);
  const pkg = (dir, v, distribution) => {
    write(path.join(dir, "package.json"), { name: PACKAGE, version: v });
    write(path.join(dir, "release.json"), { distribution });
    write(path.join(dir, "bin", "gallery.mjs"));
  };
  pkg(folder, version, "npm");
  write(npmCommand(folder));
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
  const synchronize = async (to) => ({ version: to, updated: [], skipped: [], pending: [], left: [] });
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
  assert.equal((await performUpdate({ ...config, from: "desktop", discover: () => ({ desktop: discover().desktop, npm: null }), install: assert.fail })).action, "desktop-requested", "no npm copy: none is installed");
  assert.deepEqual([opened, installs], [1, 1]);

  // The desktop app and npm's copy together: whichever command asks, npm's follows the app.
  config.synchronize = synchronize;
  for (const from of ["npm", "desktop"]) {
    const both = await performUpdate({ ...config, from, discover });
    assert.deepEqual([both.action, both.ok, both.npm, both.behind], ["desktop-requested", true, { action: "updated", ok: true, version: latest, to: latest }, { copy: "desktop", version, to: latest }],
      "npm's copy at the new version, the app's window asked for it: " + from);
  }
  assert.deepEqual([opened, installs], [3, 3]);
  const asked = await performUpdate({ ...config, check: true, install: assert.fail, open: assert.fail, synchronize: assert.fail });
  assert.deepEqual([asked.action, asked.ok, asked.npm, asked.behind], ["checked", true, { action: "behind", ok: true, version, to: latest }, null], "--check says it, nothing changed");
  assert.equal((await performUpdate({ ...config, explicitNpm: true, open: assert.fail })).action, "updated", "--npm: npm's alone");
  assert.equal(installs, 4);
  // The app already newer than npm's: brought to the app's version, though nothing newer is out or nobody could be asked.
  const copies = (desktopVersion, npmVersion) => () => ({ desktop: { ...discover().desktop, version: desktopVersion }, npm: { ...discover().npm, version: npmVersion } });
  const wanted = [];
  const follow = { ...config, open: assert.fail, install: async ({ latest: to }) => { wanted.push(to); return { action: "updated", installedVersion: to, skills: { updated: [custom] } }; } };
  for (const [state, action] of [["latest", "current"], ["offline", "offline"], ["refused", "refused"], ["noInstaller", "noInstaller"]]) {
    const result = await performUpdate({ ...follow, discover: copies("1.0.5", version), lookup: async () => ({ state, latest }) });
    assert.deepEqual([result.action, result.ok, result.npm, result.behind, result.skills.updated], [action, state === "latest", { action: "updated", ok: true, version: "1.0.5", to: "1.0.5" }, null, [custom]], state);
  }
  assert.deepEqual(wanted, Array(4).fill("1.0.5"));
  // Never to an older version, and nothing run when they are level.
  for (const [mine, state] of [["1.2.0", "newer"], ["1.0.5", "latest"], ["1.0.9", "latest"]]) {
    const kept = await performUpdate({ ...config, open: async () => {}, install: assert.fail, discover: copies("1.0.5", mine), lookup: async () => ({ state, latest }) });
    assert.deepEqual([kept.npm.action, kept.npm.version, kept.ok], ["current", mine, true], mine);
  }
  // The skills last, from the newest copy there is.
  const levels = [];
  await performUpdate({ ...config, open: assert.fail, install: assert.fail, discover: copies("1.0.5", "1.0.9"), lookup: async () => ({ state: "latest", latest: "1.0.5" }), synchronize: async (to) => { levels.push(to); return synchronize(to); } });
  assert.deepEqual(levels, ["1.0.9"]);
  // One part's failure is its own: said with the command to run by hand, the other done.
  const denied = await performUpdate({ ...config, install: async () => ({ action: "no-permission", code: "EACCES", installedVersion: version }) });
  assert.deepEqual([denied.action, denied.ok, denied.npm, denied.behind], ["desktop-requested", false, { action: "no-permission", ok: false, code: "EACCES", version, to: latest, command: "npm i -g " + PACKAGE + "@" + latest }, null]);
  const closed = await performUpdate({ ...config, open: async () => { throw new Error(); } });
  assert.deepEqual([closed.action, closed.ok, closed.npm.action, closed.skills.version], ["open-failed", false, "updated", latest], "npm's and the skills done though the app did not open");
  // 一键同步 (copies): no release looked up, no window opened; npm's to the app's version, and the skills.
  const level = { ...follow, copies: true, lookup: assert.fail };
  const levelled = await performUpdate({ ...level, discover: copies("1.0.5", version) });
  assert.deepEqual([levelled.action, levelled.ok, levelled.npm.version, levelled.behind, levelled.skills.version], ["synced", true, "1.0.5", null, "1.0.5"]);
  assert.deepEqual((await performUpdate({ ...level, install: assert.fail, discover: copies("1.0.5", "1.0.5") })).npm.action, "current");
  assert.deepEqual((await performUpdate({ ...level, install: assert.fail, discover: () => ({ desktop: null, npm: discover().npm }) })).action, "synced", "npm's alone: its skills");
  // One npm at a time, whoever asks.
  let running = 0;
  const slow = { ...level, discover: copies("1.0.5", version), install: async () => { assert.equal(++running, 1); await wait(60); --running; return { action: "updated" }; } };
  await Promise.all([performUpdate(slow), performUpdate(slow)]);
  // npm's copy not whole: installed again by the same click or command, and said by --check; one that npm is still at work on
  // (whoever started it gone since) is left to it, with no command that would start a second.
  const broken = () => ({ desktop: copies("1.0.5", version)().desktop, npm: { ...installed, version: null } });
  for (const options of [level, { ...follow, lookup: async () => ({ state: "latest", latest: "1.0.5" }) }]) {
    const repaired = await performUpdate({ ...options, discover: broken });
    assert.deepEqual([repaired.ok, repaired.npmVersion, repaired.npm, repaired.behind], [true, null, { action: "updated", ok: true, version: "1.0.5", to: "1.0.5" }, null]);
    assert.ok(describe(repaired).includes("npm 装的 gallery 命令：没有装好 → 1.0.5，更新完成。"));
  }
  const seen = await performUpdate({ ...follow, check: true, install: assert.fail, discover: broken, lookup: async () => ({ state: "latest", latest: "1.0.5" }) });
  assert.deepEqual([seen.npm, seen.behind], [{ action: "behind", ok: true, version: null, to: "1.0.5" }, { copy: "npm", version: null, to: "1.0.5" }]);
  assert.ok(describe(seen).includes("没有装好"));
  assert.deepEqual((await performUpdate({ ...follow, explicitNpm: true, discover: broken, lookup: async (input) => { assert.equal(input.version, "0.0.0"); return { state: "newer", latest }; } })).action, "updated", "--npm too");
  const note = path.join(env.GALLERY_DATA_DIR, "npm-update.pid");
  write(note, String(process.pid));
  const busy = await performUpdate({ ...level, install: assert.fail, discover: broken });
  assert.deepEqual([busy.ok, busy.npm], [false, { action: "busy", ok: false, version: null, to: "1.0.5" }]);
  assert.ok(!describe(busy).includes("npm i -g"));
  for (const gone of ["999999999", ""]) {
    write(note, gone);
    assert.equal((await performUpdate({ ...level, discover: broken })).ok, true, "ended since: " + gone);
  }
  fs.rmSync(note);
  // npm's copy the newer one, no installer of its version for the app: said so, and no 已是最新版本 that sends an Agent round again.
  const waiting = await performUpdate({ ...config, open: assert.fail, install: assert.fail, discover: copies("1.0.5", "1.0.9"), lookup: async () => ({ state: "latest", latest: "1.0.5" }) });
  assert.deepEqual([waiting.ok, waiting.behind], [true, { copy: "desktop", version: "1.0.5", to: "1.0.9" }]);
  assert.ok(describe(waiting).includes("桌面版还没有 1.0.9 的安装包") && !describe(waiting).includes("已是最新版本"), describe(waiting));
  assert.ok(describe(await performUpdate({ ...config, check: true, discover: copies("1.0.5", "1.0.5"), lookup: async () => ({ state: "latest", latest: "1.0.5" }) })).includes("已是最新版本"));
  // A skill npm's new command left, written by the sync after it.
  const mended = await performUpdate({ ...level, discover: copies("1.0.5", version), install: async () => ({ action: "sync-pending", installedVersion: "1.0.5" }) });
  assert.deepEqual([mended.ok, mended.npm.action], [true, "updated"]);

  opened = 0;
  for (const state of ["noInstaller", "offline", "refused"]) {
    const failed = await performUpdate({ ...config, lookup: async () => ({ state, latest }) });
    assert.equal(failed.ok, false);
    assert.equal(failed.action, state);
  }
  assert.equal(opened, 0);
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
  const refusing = code => async args => {
    if (args[0] === "root") return global;
    throw Object.assign(new Error("npm"), { code: 1, stderr: "npm error code " + code + "\nnpm error syscall rename\n" });
  };
  const higher = { ...target, latest: "1.2.0" };
  assert.deepEqual(await upgradeNpm({ ...higher, runNpm: refusing("EACCES") }), { action: "no-permission", code: "EACCES", installedVersion: latest });
  assert.deepEqual(await upgradeNpm({ ...higher, runNpm: refusing("ETARGET") }), { action: "install-failed", code: "ETARGET", installedVersion: latest });
  // npm stopped half way: the package.json and the launcher of the new version are there already, its command is not. No version of
  // it is said to be there; the next run installs it again, what npm had moved aside taken away first.
  const aside = path.join(path.dirname(folder), ".gallery-lfEWcn7N");
  const cut = async args => {
    if (args[0] === "root") return global;
    write(path.join(aside, "package.json"), {});
    fs.rmSync(npmCommand(folder));
    fs.rmSync(folder, { recursive: true });
    write(path.join(folder, "package.json"), { name: PACKAGE, version: "1.2.0" });
    write(path.join(folder, "release.json"), {});
    write(path.join(folder, "bin", "gallery.mjs"));
    throw Object.assign(new Error("npm did not finish"), { code: "SIGTERM", stderr: "" });
  };
  assert.deepEqual(await upgradeNpm({ ...higher, runNpm: cut }), { action: "install-failed", code: "SIGTERM", installedVersion: null });
  const whole = async args => {
    if (args[0] === "root") return global;
    assert.equal(fs.existsSync(aside), false);
    pkg(folder, "1.2.0", "npm");
    write(npmCommand(folder));
  };
  assert.equal((await upgradeNpm({ ...higher, runNpm: whole, runNode: async () => ({ stdout: JSON.stringify({ ok: true, skills: { version: "1.2.0", updated: [] } }) }) })).action, "updated", "the same version, whole this time");
  assert.ok(INSTALL_LIMIT >= 15 * 60_000, "npm is given a slow line's time");
  pkg(folder, latest, "npm");
  assert.deepEqual(await upgradeNpm({ ...higher, runNpm: null }), { action: "no-npm" }, "no npm found: said, nothing thrown");
  assert.deepEqual(await upgradeNpm({ ...higher, runNpm: async () => { throw Object.assign(new Error(), { code: "ENOENT" }); } }), { action: "no-npm", code: "ENOENT" });

  // npm is run on its own: what it printed, or its code; and it ends its work though what started it has ended.
  const node = { command: process.execPath, args: ["-e"], env: process.env };
  assert.equal(await runNpmOf(node, ["console.log('here')"]), "here\n");
  await assert.rejects(runNpmOf(node, ["console.error('npm error code EACCES'); process.exitCode = 243"]), { code: 243, stderr: "npm error code EACCES\n" });
  await assert.rejects(runNpmOf({ ...node, command: path.join(root, "no-npm") }, [""]), { code: "ENOENT" });
  // Its process's number in the file named for it, while it runs.
  const noted = runNpmOf(node, ["setTimeout(() => console.log(process.pid), 500)"], 60_000, note);
  const pid = fs.readFileSync(note, "utf8");
  assert.deepEqual([(await noted).trim(), fs.existsSync(note)], [pid, false]);
  const mark = path.join(root, "finished");
  const module = new URL("../../src/cli/update.mjs", import.meta.url).href;
  const starter = `const { runNpmOf } = await import(${JSON.stringify(module)}); runNpmOf({ command: process.execPath, args: ["-e"], env: process.env }, [${JSON.stringify(`setTimeout(() => { console.log("printed to nobody"); require("fs").writeFileSync(${JSON.stringify(mark)}, ""); }, 1500)`)}]).catch(() => {}); setTimeout(() => process.exit(0), 300);`;
  spawnSync(process.execPath, ["--input-type=module", "-e", starter], { windowsHide: true });
  assert.equal(fs.existsSync(mark), false, "what started it has ended first");
  for (let waited = 0; waited < 20_000 && !fs.existsSync(mark); waited += 100) await wait(100);
  assert.ok(fs.existsSync(mark), "npm's work done all the same");

  await findsWhatIsInstalled();
  await followsOtherTools();
  testEnvironments();

  // Native updater fixtures. Never run an installer or contact a network.
  const bytes = "tiny NSIS fixture";
  const hash = createHash("sha256").update(bytes).digest("hex");
  const name = "Gallery-Setup-" + latest + "-x64.exe";
  const baseUrl = "https://github.com/Heycys/gallery/releases/download/v" + latest + "/";
  const asset = name => ({ name, browser_download_url: baseUrl + name, size: bytes.length, digest: "sha256:" + hash });
  const release = { tag_name: "v" + latest, assets: [asset(name)] };
  const dir = path.join(root, "staging");
  let calls = 0, quits = 0, launches = 0, content = bytes;
  const context = { enabled: true, second: 1, platform: "win32", arch: "x64", version, dir, quit: () => { ++quits; },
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
  const begun = path.join(dir, name + "." + hash.slice(0, 16) + ".part");
  const unrelated = path.join(dir, "keep.txt");
  for (const file of [abandoned, previous, begun, unrelated]) write(file);
  createInstaller(context);
  assert.ok(!fs.existsSync(abandoned) && !fs.existsSync(previous));
  assert.ok(fs.existsSync(unrelated) && fs.existsSync(path.join(dir, name)) && fs.existsSync(begun), "a newer version's file, whole or begun, waits for the next try");
  fs.rmSync(begun);
  write(path.join(dir, name), "tampered");
  assert.equal((await update.request("install", latest)).reason, "integrity");
  content = "other NSIS bytes.";
  await update.request("download", latest);
  assert.equal((await settle(update)).reason, "integrity");
  assert.deepEqual(fs.readdirSync(dir), ["keep.txt"], "nothing of a file that is not the release's stays");
  content = "tiny NSIS";
  await update.request("download", latest);
  assert.equal((await settle(update)).reason, "network", "a file that ends early is never a whole one");
  assert.equal(fs.existsSync(path.join(dir, name)), false);
  content = bytes;
  release.assets[0].digest = null;
  await update.request("download", latest);
  assert.equal((await settle(update)).phase, "manual");
  assert.equal((await createInstaller({ ...context, enabled: false }).request("download", latest)).phase, "manual");

  // A Mac: the same download, of the signed ZIP, then handed to a stand-in of Squirrel, which fetches it from this computer.
  const macName = "Gallery-" + latest + "-arm64.";
  release.assets = ["dmg", "zip", "json"].map(ext => asset(macName + ext));
  const mac = new EventEmitter();
  let restarted = false, feed = null, given = null, verdict = "update-downloaded";
  mac.setFeedURL = options => { feed = options.url; };
  mac.checkForUpdates = async () => {
    const { url } = await (await fetch(feed)).json();
    given = await (await fetch(url)).text();
    mac.emit(verdict, new Error("signature rejected"));
  };
  mac.quitAndInstall = () => { restarted = true; };
  const macDir = path.join(root, "mac"), told = [];
  const signed = createInstaller({ ...context, dir: macDir, platform: "darwin", arch: "arm64", updater: mac, fetchImpl: async url => {
    if (!url.startsWith("https://api.github.com/")) {
      assert.equal(url, baseUrl + macName + "zip", "the ZIP, not the feed older versions read");
      return new Response(content);
    }
    return Response.json(release);
  } });
  mac.on("update-downloaded", async () => told.push(await signed.request("status")));
  await signed.request("download", latest);
  assert.deepEqual(await settle(signed), { phase: "ready", latest });
  assert.equal(given, bytes, "Squirrel was given the verified bytes");
  assert.deepEqual(told, [{ phase: "downloading", latest, checking: true }], "while Squirrel checks the page is told so");
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{64}\/feed$/.test(feed), "from an address on this computer nobody can guess");
  await assert.rejects(fetch(feed), "which is gone once it has them");
  assert.deepEqual(fs.readdirSync(macDir), [], "and the ZIP with it");
  assert.equal(restarted, false);
  await signed.request("install", latest);
  await signed.apply();
  assert.equal(restarted, true);
  verdict = "error";
  const rejected = createInstaller({ ...context, dir: macDir, platform: "darwin", arch: "arm64", updater: mac, fetchImpl: async url => url.startsWith("https://api.github.com/") ? Response.json(release) : new Response(content) });
  await rejected.request("download", latest);
  assert.equal((await settle(rejected)).phase, "error", "a signature Squirrel refuses is an update that did not happen");
  await assert.rejects(fetch(feed));
  assert.equal(await rejected.apply(), false);
  given = null;
  content = "other NSIS bytes.";
  fs.rmSync(path.join(macDir, macName + "zip"));
  await rejected.request("download", latest);
  assert.equal((await settle(rejected)).reason, "integrity");
  assert.equal(given, null, "bytes that are not the release's never reach Squirrel");
  release.assets = [asset(macName + "dmg")];
  await rejected.request("download", latest);
  assert.equal((await settle(rejected)).phase, "manual", "DMG alone is not an automatic update");
} finally {
  fs.rmSync(root, { force: true, recursive: true });
}
console.log("Gallery update flow passed (agents, global CLI, desktop, mixed installs, verification and recovery).");
