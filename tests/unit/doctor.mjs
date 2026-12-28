import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { examine, writable } from "../../src/cli/doctor.mjs";
import { attentionLine, readCommandLine, versionOf } from "../../src/cli/gallery.mjs";
import { attentionNotes, CACHE_FILE, npmStatus, registryOf, skillStates } from "../../src/cli/updates.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { USAGE } from "../../src/cli/usage.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";

// gallery doctor (src/cli/doctor.mjs, docs/internals.md "Doctor") and the line the other commands end
// with when something needs handling (src/cli/gallery.mjs attentionLine, src/cli/updates.mjs
// attentionNotes): each check good, a problem or a note, a single next step by the order of the
// problems, the exit code and --json, the data folder never made, 我的文档 as it stands, the cache read
// and the registry never asked, and the 需要处理 line said only when there is something to handle (and
// never with --json, doctor, serve or startup, nor under GALLERY_NO_UPDATE_CHECK).

const run = promisify(execFile);
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-doctor-"));
const folder = (name) => path.join(root, name);
const VERSION = versionOf();
const OLD = "0.0.1";
const registry = "http://127.0.0.1:9/"; // nothing listens: no test here asks it

/** A SKILL.md of Gallery `version` (null: one that says none) in <home>/skills/gallery. */
async function skillIn(home, version) {
  const directory = path.join(home, "skills", "gallery");
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, "SKILL.md"), `---\nname: gallery\n---\n${version ? `This skill is Gallery ${version}'s\n` : "no version here\n"}`);
  return directory;
}

/** An environment with the agents' homes, the update cache and the data folder (its list of skill folders) of the test's own, the cache holding `latest` (checked just now), or none. */
async function environment(name, { latest = null, off = true } = {}) {
  const base = folder(name);
  const env = {
    GALLERY_INSTALLS_HOME: base, CLAUDE_CONFIG_DIR: path.join(base, "claude"), CODEX_HOME: path.join(base, "codex"), GALLERY_CACHE_DIR: path.join(base, "cache"), GALLERY_DATA_DIR: path.join(base, "data"),
    // 我的文档 of its own (never made: "coming"), not the process's: kit:check's one process has documents there by now.
    GALLERY_DEFAULT_WORKSPACE: path.join(base, "documents"),
    GALLERY_REGISTRY: registry, GALLERY_NO_UPDATE_CHECK: off ? "1" : "", CI: "", NO_UPDATE_NOTIFIER: "", GALLERY_BROWSER: process.execPath,
  };
  await fs.mkdir(env.CLAUDE_CONFIG_DIR, { recursive: true });
  await fs.mkdir(env.CODEX_HOME, { recursive: true });
  if (latest) {
    await fs.mkdir(env.GALLERY_CACHE_DIR, { recursive: true });
    await fs.writeFile(path.join(env.GALLERY_CACHE_DIR, CACHE_FILE), JSON.stringify({ checked: Date.now(), registry, latest }));
  }
  return { base, env, claude: env.CLAUDE_CONFIG_DIR };
}

// No workspace, no --workspace (gallery.mjs retires it, and doctor notes a GALLERY_WORKSPACE set): the commands below name none,
// their environment holds none.
const gallery = async (args, env, { cwd = root } = {}) => {
  const all = { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PREVIEW: "1", ...env };
  if (!Object.hasOwn(env, "GALLERY_WORKSPACE")) delete all.GALLERY_WORKSPACE;
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd, timeout: 60000, env: all });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const linesOf = (text) => text.trimEnd().split(/\r?\n/);
const byId = (checks) => Object.fromEntries(checks.map((check) => [check.id, check]));

try {
  // ---------- examine: each check good, a problem or a note ----------
  {
    const { env, claude } = await environment("good");
    await skillIn(claude, VERSION);
    const good = await examine({ version: VERSION, env, cwd: root, node: "24.1.0", browser: { path: "/x/chrome" } });
    assert.equal(good.ok, true);
    assert.equal(good.next, null, "nothing to do: no next step");
    assert.deepEqual(good.checks.map(({ id, status }) => [id, status]), [["node", "ok"], ["gallery", "note"], ["skill", "ok"], ["data", "ok"], ["documents", "ok"], ["browser", "ok"]], "the update check is off here: a note");
    assert.deepEqual(Object.keys(good.checks[0]).slice(0, 3), ["id", "status", "text"], "id, status and text first in each check");
    assert.equal(byId(good.checks).data.path, env.GALLERY_DATA_DIR);
    assert.equal(byId(good.checks).data.writable, true);
    assert.equal(byId(good.checks).documents.path, env.GALLERY_DEFAULT_WORKSPACE);
    assert.equal(byId(good.checks).documents.state, "coming", "never made yet");
    assert.deepEqual(byId(good.checks).skill.installed.map(({ folder: at, project, version, older }) => [at, project, version, older]), [[path.join(claude, "skills", "gallery"), false, VERSION, false]]);
    assert.ok(byId(good.checks).node.text.includes("24.1.0"));
  }

  // No skill found anywhere is a note, not a problem: the skill may be loaded some other way.
  {
    const { env } = await environment("no-skill");
    const none = await examine({ version: VERSION, env, cwd: root, browser: { path: "/x/chrome" } });
    assert.equal(byId(none.checks).skill.status, "note");
    assert.deepEqual(byId(none.checks).skill.installed, []);
    assert.equal(none.ok, true);
  }

  // A skill older than this gallery (or saying no version): the problem with the one next step; a project's with --project.
  {
    const { env, claude } = await environment("old-skill");
    await skillIn(claude, OLD);
    const old = await examine({ version: VERSION, env, cwd: root, browser: { path: "/x/chrome" } });
    assert.equal(old.ok, false);
    assert.equal(byId(old.checks).skill.status, "problem");
    assert.equal(old.next, "运行 gallery skill install，然后开一个新的会话");
    assert.equal(byId(old.checks).skill.installed[0].older, true);
    assert.ok(byId(old.checks).skill.text.includes(`Gallery ${OLD}`) && byId(old.checks).skill.text.includes(`比这个 gallery ${VERSION} 旧`));
    // A project's skill too (the current folder's .claude/): both commands in the one step.
    const project = folder("old-skill-project");
    await skillIn(path.join(project, ".claude"), null);
    const both = await examine({ version: VERSION, env, cwd: project, browser: { path: "/x/chrome" } });
    assert.equal(both.next, "运行 gallery skill install，再运行 gallery skill install --project，然后开一个新的会话");
    assert.ok(byId(both.checks).skill.text.includes("旧版 Gallery（没写版本）"));
    // Run by npx, where there is no gallery command: the npx form.
    const npx = await examine({ version: VERSION, env, cwd: root, npx: true, browser: { path: "/x/chrome" } });
    assert.equal(npx.next, `运行 npx -y @heycys/gallery@^${VERSION} skill install，然后开一个新的会话`);
  }

  // A skill newer than this gallery: this gallery is the one to update (the user asked first).
  {
    const { env, claude } = await environment("new-skill");
    await skillIn(claude, "8.0.0");
    const ahead = await examine({ version: VERSION, env, cwd: root, browser: { path: "/x/chrome" } });
    assert.equal(byId(ahead.checks).skill.status, "problem");
    assert.match(ahead.next, /gallery update/);
    // The desktop app's own gallery: the user updates the app (设置 › 检查更新…), never npm beside it.
    const aheadDesktop = await examine({ version: VERSION, env, cwd: root, desktop: true, browser: { path: "/x/chrome" } });
    assert.equal(aheadDesktop.next, "告诉用户在 Gallery 的「设置 › 关于 Gallery」里点「检查更新」，把 Gallery 桌面版升到技能的版本（8.0.0 或更新的；不要用 npm 另装一套 Gallery），然后开一个新的会话");
  }

  // npm's newer version, as the cache knows it, never asked: a problem to ask the user about, after the skill's.
  {
    const { env, claude } = await environment("npm-newer", { latest: "9.0.0", off: false });
    await skillIn(claude, VERSION);
    assert.deepEqual(npmStatus(VERSION, { env }), { off: false, latest: "9.0.0", newer: true, checking: false });
    const newer = await examine({ version: VERSION, env, cwd: root, browser: { path: "/x/chrome" } });
    assert.equal(byId(newer.checks).gallery.status, "problem");
    assert.equal(byId(newer.checks).gallery.latest, "9.0.0");
    // The skill goes along (gallery --version brings it to the new version by itself, as its 新版本 line has it run).
    assert.equal(newer.next, "问过用户后运行 gallery update，然后开一个新的会话");
    const newerDesktop = await examine({ version: VERSION, env, cwd: root, desktop: true, browser: { path: "/x/chrome" } });
    assert.equal(byId(newerDesktop.checks).gallery.latest, null, "the desktop never infers an installer from the npm cache");
    await skillIn(claude, OLD);
    const first = await examine({ version: VERSION, env, cwd: root, browser: { path: "/x/chrome" } });
    assert.equal(first.next, "运行 gallery skill install，然后开一个新的会话", "the skill first: one step, the order of the problems");
    assert.equal(first.checks.filter((check) => check.status === "problem").length, 2, "both are said");
    // The cache knowing this version, or an older one: good, with what npm has.
    for (const latest of [VERSION, "0.1.0"]) {
      const same = await environment(`npm-same-${latest}`, { latest, off: false });
      const fine = await examine({ version: VERSION, env: same.env, cwd: root, browser: { path: "/x/chrome" } });
      assert.equal(byId(fine.checks).gallery.status, "ok");
      assert.equal(byId(fine.checks).gallery.latest, latest);
    }
    // A cache of another registry is not believed.
    assert.equal(npmStatus(VERSION, { env: { ...env, GALLERY_REGISTRY: "http://127.0.0.1:8/" } }).latest, null);
    assert.equal(registryOf(env), registry);
  }

  // The desktop app and npm's gallery at two versions: a problem that says which is which; at one version, or with one copy, no
  // line (the checks above have none).
  {
    const { env, base, claude } = await environment("copies");
    await skillIn(claude, VERSION);
    const said = (behind) => examine({ version: VERSION, env, cwd: root, browser: { path: "/x/chrome" }, behind });
    const older = await said({ copy: "npm", version: "0.5.1", to: "0.5.3" });
    assert.deepEqual(older.checks.map(({ id }) => id), ["node", "gallery", "copies", "skill", "data", "documents", "browser"]);
    assert.deepEqual([byId(older.checks).copies.status, byId(older.checks).copies.desktop, byId(older.checks).copies.npm], ["problem", "0.5.3", "0.5.1"]);
    assert.equal(byId(older.checks).copies.text, "这台电脑上有两份 Gallery，版本不一样：桌面版 0.5.3，npm 装的 gallery 命令 0.5.1");
    assert.equal(older.next, "问过用户后运行 gallery update，两份会到同一个版本");
    const cut = await said({ copy: "npm", version: null, to: "0.5.3" });
    assert.deepEqual([byId(cut.checks).copies.npm, cut.next], [null, "问过用户后运行 gallery update，把它重新装好"]);
    // The app the older one: nothing to do until its own check knows an installer.
    const app = await said({ copy: "desktop", version: "0.5.1", to: "0.5.3" });
    assert.deepEqual([app.ok, app.next, byId(app.checks).copies.status, byId(app.checks).copies.desktop, byId(app.checks).copies.npm], [true, null, "note", "0.5.1", "0.5.3"]);
    const known = path.join(env.GALLERY_DATA_DIR, "desktop", "update-check.json");
    await fs.mkdir(path.dirname(known), { recursive: true });
    await fs.writeFile(known, JSON.stringify({ key: `0.5.1 ${process.platform} ${process.arch} `, checked: Date.now(), outcome: { state: "newer", latest: "0.5.3" } }));
    const there = await examine({ version: VERSION, env: { ...env, GALLERY_NO_UPDATE_CHECK: "" }, cwd: root, browser: { path: "/x/chrome" }, behind: { copy: "desktop", version: "0.5.1", to: "0.5.3" } });
    assert.equal(byId(there.checks).copies.status, "problem");
    assert.ok(there.next.includes("请用户在桌面版的窗口里确认更新到 0.5.3"), there.next);
    assert.equal((await said(null)).ok, true);
    // The skill of another tool of the home: named as Claude Code's is.
    const droid = await skillIn(path.join(base, ".factory"), OLD);
    const tools = await said(null);
    assert.ok(byId(tools.checks).skill.text.includes(droid) && tools.next.startsWith("运行 gallery skill install --dir "), tools.next);
  }

  // The data folder: writable(), used for 1) made or not, 2) written or not, 3) another program's gallery.json.
  {
    const { base } = await environment("workspace");
    const made = path.join(base, "made");
    await fs.mkdir(made);
    await fs.writeFile(path.join(made, "gallery.json"), JSON.stringify({ gallery: "workspace", version: 1 }));
    assert.deepEqual(await writable(made), { exists: true, writable: true });
    assert.deepEqual(await fs.readdir(made), ["gallery.json"], "the file it tried is taken away");
    const later = path.join(base, "not", "made", "yet");
    assert.deepEqual(await writable(later), { exists: false, writable: true }, "not made yet: the nearest folder above is the one tried");
    assert.equal(await fs.stat(path.join(base, "not")).then(() => true, () => false), false, "and nothing made");
    const asFile = path.join(base, "a-file");
    await fs.writeFile(asFile, "x");
    assert.equal((await writable(path.join(asFile, "inside"))).writable, false, "under a file: not writable");
    const foreign = path.join(base, "foreign");
    await fs.mkdir(foreign);
    await fs.writeFile(path.join(foreign, "gallery.json"), JSON.stringify({ name: "another program's" }));
    assert.equal((await writable(foreign)).foreign, "ours");
    const broken = path.join(base, "broken");
    await fs.mkdir(broken);
    await fs.writeFile(path.join(broken, "gallery.json"), "{ not json");
    assert.equal((await writable(broken)).foreign, "json");
  }

  // No browser, and Node too old: the order of the problems (Node, data, skill, npm, browser).
  {
    const { env, claude } = await environment("order", { latest: "9.0.0", off: false });
    await skillIn(claude, OLD);
    const nothing = { path: null, why: "找不到 Chrome 或 Edge" };
    const all = await examine({ version: VERSION, env, cwd: root, node: "20.0.0", browser: nothing });
    assert.deepEqual(all.checks.map(({ id, status }) => [id, status]), [["node", "problem"], ["gallery", "problem"], ["skill", "problem"], ["data", "ok"], ["documents", "ok"], ["browser", "problem"]]);
    assert.ok(all.next.startsWith("装 Node 22.13 或更新的版本"), all.next);
    const noBrowser = await examine({ version: VERSION, env: { ...env, GALLERY_NO_UPDATE_CHECK: "1" }, cwd: root, browser: nothing });
    assert.equal(noBrowser.next, "运行 gallery skill install，然后开一个新的会话", "the skill before the browser");
    await skillIn(claude, VERSION);
    const last = await examine({ version: VERSION, env: { ...env, GALLERY_NO_UPDATE_CHECK: "1" }, cwd: root, browser: nothing });
    assert.equal(byId(last.checks).browser.status, "problem");
    assert.equal(byId(last.checks).browser.path, null);
    assert.match(last.next, /^装 Chrome 或 Edge，或用 GALLERY_BROWSER=<浏览器的可执行文件> 指一个；/);
  }

  // Gallery's data folder and 我的文档, and a GALLERY_WORKSPACE still set a note (no command reads it).
  {
    const { env, base, claude } = await environment("unified");
    // 我的文档's state is read of the process's environment (src/cli/own-workspace.mjs myDocumentsState: process.env, not
    // examine's env), so this block's own while it runs, put back at its end (5a-F2: kit:check's one process said "old" here).
    const kept = { home: process.env.GALLERY_DEFAULT_WORKSPACE, data: process.env.GALLERY_DATA_DIR };
    process.env.GALLERY_DEFAULT_WORKSPACE = env.GALLERY_DEFAULT_WORKSPACE;
    process.env.GALLERY_DATA_DIR = env.GALLERY_DATA_DIR;
    await skillIn(claude, VERSION);
    const variable = path.join(base, "旧变量");
    const fine = await examine({ version: VERSION, env: { ...env, GALLERY_WORKSPACE: variable }, cwd: root, browser: { path: "/x/chrome" } });
    assert.deepEqual(fine.checks.map(({ id }) => id), ["node", "gallery", "skill", "data", "documents", "workspace-variable", "browser"]);
    assert.equal(byId(fine.checks).data.path, env.GALLERY_DATA_DIR);
    assert.deepEqual([byId(fine.checks).data.status, byId(fine.checks).data.writable], ["ok", true]);
    assert.equal(byId(fine.checks)["workspace-variable"].status, "note");
    assert.equal(byId(fine.checks)["workspace-variable"].value, variable);
    assert.deepEqual([fine.ok, fine.next], [true, null], "notes alone: nothing to do");
    const asFile = path.join(base, "a-file");
    await fs.writeFile(asFile, "x");
    const blocked = await examine({ version: VERSION, env: { ...env, GALLERY_DATA_DIR: path.join(asFile, "data") }, cwd: root, browser: { path: "/x/chrome" } });
    assert.equal(byId(blocked.checks).data.status, "problem");
    assert.ok(blocked.next.startsWith("让 Gallery 能写它的数据文件夹"), blocked.next);
    for (const [key, value] of [["GALLERY_DEFAULT_WORKSPACE", kept.home], ["GALLERY_DATA_DIR", kept.data]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  // ---------- the command ----------
  assert.ok(USAGE.doctor.startsWith("Usage: gallery doctor [--json]") && !USAGE.doctor.includes("Not built yet"), "the usage is written");
  assert.deepEqual(readCommandLine(["doctor", "--json"]), { command: "doctor", argv: ["--json"] });
  {
    const { env, claude } = await environment("command");
    await skillIn(claude, VERSION);
    const good = await gallery(["doctor"], env);
    assert.equal(good.code, 0, good.stdout + good.stderr);
    const lines = linesOf(good.stdout);
    assert.ok(lines.every((line, at) => at === lines.length - 1 || /^(好|问题|提示)  /.test(line)), good.stdout);
    assert.equal(lines.at(-1), "一切正常。");
    // No note of GALLERY_WORKSPACE where the user set none.
    assert.ok(!lines.some((line) => line.includes("GALLERY_WORKSPACE")), good.stdout);
    assert.equal(lines.length, 7, `one line a check and the last: ${good.stdout}`);
    assert.equal(good.stderr, "");
    assert.equal(await fs.stat(path.join(root, "command", "claude", "skills", "gallery", "SKILL.md")).then(() => true, () => false), true);

    // A problem: exit 1, one 下一步 line (the last).
    await skillIn(claude, OLD);
    const bad = await gallery(["doctor"], env);
    assert.equal(bad.code, 1, bad.stdout + bad.stderr);
    const text = linesOf(bad.stdout);
    assert.equal(text.filter((line) => line.startsWith("下一步：")).length, 1);
    assert.equal(text.at(-1), "下一步：运行 gallery skill install，然后开一个新的会话");
    assert.ok(text.some((line) => line.startsWith("问题  技能 ")));
    assert.ok(!text.includes("一切正常。"));

    // --json: one object, 2-space indented, the fields the usage says.
    const json = await gallery(["doctor", "--json"], env);
    assert.equal(json.code, 1);
    assert.ok(json.stdout.startsWith("{\n  \""), "indented by two spaces");
    const parsed = JSON.parse(json.stdout);
    assert.deepEqual(Object.keys(parsed), ["ok", "version", "data", "checks", "next"]);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.next, "运行 gallery skill install，然后开一个新的会话");
    assert.deepEqual(parsed.checks.map((check) => check.id), ["node", "gallery", "skill", "data", "documents", "browser"]);
    assert.ok(parsed.checks.every((check) => ["ok", "problem", "note"].includes(check.status) && typeof check.text === "string"));
    assert.equal(json.stdout.trimEnd().split("\n").filter((line) => line.startsWith("需要处理")).length, 0, "doctor says no 需要处理 line");
    await skillIn(claude, VERSION);
    const fine = JSON.parse((await gallery(["doctor", "--json"], env)).stdout);
    assert.deepEqual([fine.ok, fine.next], [true, null]);

    // A browser GALLERY_BROWSER names that is not there is a problem.
    const lost = await gallery(["doctor"], { ...env, GALLERY_BROWSER: path.join(root, "no-such-browser.exe") });
    assert.equal(lost.code, 1);
    assert.ok(lost.stdout.includes("GALLERY_BROWSER 指的") && linesOf(lost.stdout).at(-1).startsWith("下一步：装 Chrome 或 Edge"), lost.stdout);

    // A wrong option: exit 2, the usage's first line.
    const wrong = await gallery(["doctor", "--fix"], env);
    assert.equal(wrong.code, 2);
    assert.ok(wrong.stderr.includes("Unknown option: --fix") && wrong.stderr.includes("Usage: gallery doctor [--json]"), wrong.stderr);
  }

  // ---------- 需要处理: the line the other commands end with ----------
  {
    const old = await environment("notice", { off: false });
    await skillIn(old.claude, OLD);
    const line = "需要处理：装了的技能比这个 gallery 旧（运行 gallery doctor）";
    assert.deepEqual(attentionNotes(VERSION, { env: old.env, cwd: root }), ["装了的技能比这个 gallery 旧"]);
    const said = await gallery(["list"], old.env);
    assert.equal(said.code, 0, said.stdout + said.stderr);
    assert.equal(linesOf(said.stdout).at(-1), line, said.stdout);
    assert.equal(said.stdout.split(line).length - 1, 1, "once");
    assert.equal(said.stderr, "");
    // Under GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER: none.
    for (const off of [{ GALLERY_NO_UPDATE_CHECK: "1" }, { CI: "true" }, { NO_UPDATE_NOTIFIER: "1" }]) {
      const quiet = await gallery(["list"], { ...old.env, ...off });
      assert.ok(!quiet.stdout.includes("需要处理") && !quiet.stderr.includes("需要处理"), JSON.stringify(off));
    }
    // Not when nothing is to be handled: a skill of this version, a cache that knows no newer one.
    await skillIn(old.claude, VERSION);
    const fine = await gallery(["list"], old.env);
    assert.ok(!fine.stdout.includes("需要处理"), fine.stdout);
    // Not with --version (the version alone first), with help, nor after doctor.
    await skillIn(old.claude, OLD);
    assert.ok(!(await gallery(["help", "list"], old.env)).stdout.includes("需要处理"));
    const version = await gallery(["--version"], old.env);
    assert.equal(linesOf(version.stdout)[0], VERSION);
    assert.ok(linesOf(version.stdout).slice(1).every((each) => each.startsWith("技能：") || each.startsWith("新版本：")), version.stdout);
    assert.ok(!(await gallery(["doctor"], old.env)).stdout.includes("需要处理"));
    // Not after a wrong command line (exit 2).
    const wrong = await gallery(["list", "--nope"], old.env);
    assert.equal(wrong.code, 2);
    assert.ok(!wrong.stdout.includes("需要处理") && !wrong.stderr.includes("需要处理"));

    // A newer Gallery on npm, from the cache (the cache never asked: the registry above has no listener): no
    // command ends with it (the user, 2026-11-13: told once a task, not at the end of every command);
    // gallery --version says it (新版本：, which the Agent tells the user) and so does gallery doctor.
    const newer = await environment("notice-npm", { latest: "9.0.0", off: false });
    const npm = await gallery(["list"], newer.env);
    assert.ok(npm.code === 0 && !npm.stdout.includes("需要处理") && !npm.stderr.includes("需要处理"), npm.stdout + npm.stderr);
    assert.deepEqual(attentionNotes(VERSION, { env: newer.env, cwd: root }), []);
    const told = await gallery(["--version"], newer.env);
    assert.ok(linesOf(told.stdout).some((line) => line.startsWith("新版本：npm 上有 Gallery 9.0.0")), told.stdout);
    // A skill older than gallery still is: the line names it alone.
    await skillIn(newer.claude, OLD);
    const twice = await gallery(["list"], newer.env);
    assert.equal(linesOf(twice.stdout).at(-1), "需要处理：装了的技能比这个 gallery 旧（运行 gallery doctor）", "the skill alone");
    assert.deepEqual(skillStates(VERSION, { env: newer.env, cwd: root }).map(({ older }) => older), [true]);

    // The line itself: none with --json (a program reads it), serve or startup; the npx form of the command.
    const before = { ...process.env };
    Object.assign(process.env, newer.env);
    try {
      assert.equal(await attentionLine("list", ["--json"], VERSION), null);
      assert.equal(await attentionLine("list", ["--", "--json"], VERSION) === null, false, "after -- it is a word of the command's");
      assert.equal(await attentionLine("doctor", [], VERSION), null);
      assert.equal(await attentionLine("serve", [], VERSION), null);
      assert.equal(await attentionLine("startup", [], VERSION), null);
      assert.equal(await attentionLine("list", [], VERSION), "需要处理：装了的技能比这个 gallery 旧（运行 gallery doctor）");
    } finally {
      for (const key of Object.keys(newer.env)) {
        if (before[key] === undefined) delete process.env[key];
        else process.env[key] = before[key];
      }
    }
  }
  // ---------- gallery check: what used to be a rule an Agent kept by heart ----------
  // A made-up block id, an id moved onto the paragraph of a list item, and a folder marked "instructions": true
  // each fail the check with how to mend it (src/render/identity-checks.mjs); a document of ids Gallery made passes.
  {
    // 5a: a Gallery document is one .html; gallery check <file> says each problem of its identity.
    const { env, base } = await environment("identity");
    const dir = path.join(base, "docs");
    await fs.mkdir(dir, { recursive: true });
    const starter = await galleryStarter({ title: "文档", lang: "zh-CN", language: "zh" });
    const own = /<meta name="gallery:id" content="([^"]+)">/.exec(starter)[1];
    const make = async (name, body, edit = (page) => page) => {
      const file = path.join(dir, `${name}.html`);
      await fs.writeFile(file, edit(starter.replace(/<\/main>/, `${body}\n  </main>`)));
      return file;
    };
    const good = await make("good", '<p data-block-id="k3xv9q2a">一段</p>\n    <ul><li data-block-id="aaaaaaaa">项</li></ul>');
    const invented = await make("invented", '<h2 data-block-id="intro">一节</h2>');
    const moved = await make("moved", '<ul>\n      <li><p data-block-id="k3xv9q2a">项</p></li>\n    </ul>');
    const nativeBad = await make("nativebad", "<p>一段</p>", (page) => page.replace(`data-doc-id="${own}"`, 'data-doc-id="nativebad"'));
    const before = await fs.readFile(good, "utf8");
    const check = (...files) => gallery(["check", ...files, "--no-look"], env);
    const shown = (file) => path.relative(root, file); // as gallery check names a file (its path from the command's folder)
    const passing = await check(good);
    assert.equal(passing.code, 0, passing.stdout + passing.stderr);
    assert.ok(passing.stdout.includes(`OK   ${shown(good)}`) && passing.stdout.includes("Checked 1 document: 1 passed, 0 failed."), passing.stdout);
    const madeUp = await check(invented);
    assert.equal(madeUp.code, 1);
    assert.match(madeUp.stderr, /FAIL .*invented\.html: 1 problem\n  - data-block-id is not an id Gallery made: "intro" \(line \d+\); an id is eight lowercase letters and digits/);
    const wrongId = await check(nativeBad);
    assert.equal(wrongId.code, 1, wrongId.stdout + wrongId.stderr);
    assert.ok(wrongId.stderr.includes(`nativebad.html: 1 problem\n  - <main data-doc-id="nativebad"> is not its <meta name="gallery:id"> (${own}): write data-doc-id="${own}" on <main>`), wrongId.stderr);
    const onParagraph = await check(moved);
    assert.equal(onParagraph.code, 1);
    assert.match(onParagraph.stderr, /FAIL .*moved\.html: 1 problem\n  - line \d+: the list item has no data-block-id but the paragraph in it has one \("k3xv9q2a", line \d+\)/);
    const mixed = await check(good, invented);
    assert.equal(mixed.code, 1);
    assert.ok(mixed.stdout.includes(`OK   ${shown(good)}`) && mixed.stderr.includes(`FAIL ${shown(invented)}`) && mixed.stderr.trimEnd().endsWith(`1 document failed: ${shown(invented)}`), mixed.stdout + mixed.stderr);
    assert.equal(await fs.readFile(good, "utf8"), before, "check writes nothing");
  }
  console.log("Checked gallery doctor: each check (Node, Gallery and npm's newer one from the cache, the desktop app and npm's copy at two versions, the skills older or newer, the data folder written or not and never made, 我的文档 as it stands, the browser), one next step by the order of the problems, the exit code, --json; and the 需要处理 line the other commands end with: said once when a skill is older, never for a newer one on npm (gallery --version and doctor say that), none under GALLERY_NO_UPDATE_CHECK, with --json, help, --version, doctor or a wrong command line; and gallery check failing a made-up block id, an id moved onto a list item's paragraph, each with how to mend it.");
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
