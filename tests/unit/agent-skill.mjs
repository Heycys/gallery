import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_VARIABLES, callerOf, commandHere, missingSkillLine, skillThere } from "../../src/cli/agent-skill.mjs";
import { targetsOf } from "../../src/cli/skill.mjs";
import { OVERVIEW } from "../../src/cli/usage.mjs";
import { desktopLayout } from "../../src/shared/distribution.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// An Agent that has the gallery command and not the Gallery skill (src/cli/agent-skill.mjs): each command as an Agent runs it (the
// variable its tool sets, its output a pipe), in a home of the test's. Said by every command on stderr, first, until the skill is
// there, and by gallery help to whoever reads it; stdout is what it was, and --json says nothing at all. Then gallery skill install
// writes it for the Agent that runs it, names the SKILL.md to read in the same session, and nothing more is said.

const temp = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "agent-skill-")));
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const { version } = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
let round = 0;
function setting(marks = {}) {
  const base = path.join(temp, `run-${++round}`);
  const home = path.join(base, "home");
  const cwd = path.join(base, "work");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(cwd);
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, GALLERY_INSTALLS_HOME: home, GALLERY_DATA_DIR: path.join(base, "data"), GALLERY_CACHE_DIR: path.join(base, "cache"), GALLERY_ASSETS_DIR: path.join(base, "assets"),
    GALLERY_DEFAULT_WORKSPACE: path.join(base, "documents"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PREVIEW: "1", GALLERY_NO_UPDATE_CHECK: "1", ...marks,
  };
  for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete env[name];
  return { base, home, cwd, env };
}
const gallery = (args, { env, cwd }) => {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
};
const skillIn = (folder, name = "gallery") => {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "SKILL.md"), `---\nname: ${name}\n---\nThis skill is Gallery ${version}'s\n`);
};
const LINE = (whose) => `下一步：the Gallery skill is not installed for ${whose}: run gallery skill install first, then read the SKILL.md it names and work by it (how a Gallery document is written, checked and handed over).`;

// ---------- who runs it ----------
assert.equal(callerOf({}), null);
assert.equal(callerOf({ CLAUDECODE: "0", AI_AGENT: "" }), null, "a variable set to nothing says nothing");
for (const [agent, names] of Object.entries(AGENT_VARIABLES)) for (const name of names) assert.equal(callerOf({ [name]: "1" }), agent, name);
assert.equal(callerOf({ CLAUDECODE: "1", CODEX_CI: "1" }), "codex", "Codex run by Claude Code is Codex");
assert.equal(callerOf({ CLAUDECODE: "1", AI_AGENT: "claude-code" }), "claude");
assert.equal(callerOf({ CURSOR_TRACE_ID: "x", REPL_ID: "x" }), null, "what a person's own terminal has too");
assert.equal(callerOf(process.env), null, "no test is an Agent's (./workspace-env.mjs)");

// ---------- how it is run here ----------
{
  const root = path.join(temp, "Program Files", "Gallery", "resources", "gallery");
  const { bin: own, command } = desktopLayout(root);
  const run = (env, options) => commandHere("skill install", "0.5.4", env, { npx: false, desktop: true, root, ...options });
  assert.equal(run({ PATH: temp }), `"${command}" skill install`, "the app's command by its path, in quotes: the PATH of an Agent open since before the install");
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(command, "");
  assert.equal(run({ PATH: `${temp}${path.delimiter}${own}` }), "gallery skill install");
  assert.equal(run({ PATH: temp }, { desktop: false }), "gallery skill install", "npm's is on the PATH");
  assert.equal(run({}, { npx: true }), "npx -y @heycys/gallery@^0.5.4 skill install");
}

// ---------- where its skill is ----------
{
  const { env, home, cwd } = setting();
  const at = (caller, from = cwd) => skillThere(caller, { env, cwd: from });
  assert.deepEqual([at("claude"), at("codex"), at("other"), at(null)], [false, false, false, false]);
  skillIn(path.join(home, ".claude", "skills", "gallery"), "another");
  assert.equal(at("claude"), false, "another skill in a folder of that name");
  skillIn(path.join(home, ".claude", "skills", "gallery"));
  assert.deepEqual([at("claude"), at("codex"), at("other"), at(null)], [true, false, true, true], "Claude Code's is not Codex's");
  skillIn(path.join(home, ".agents", "skills", "gallery"));
  assert.equal(at("codex"), true, "~/.agents, which Codex reads too");
}
{
  // A project's skill, from a folder in it: up to the repository's, and no further.
  const { env, base, cwd } = setting();
  env.GALLERY_INSTALLS_HOME = base;
  const deep = path.join(cwd, "docs", "a");
  fs.mkdirSync(deep, { recursive: true });
  skillIn(path.join(base, ".claude", "skills", "gallery"));
  fs.mkdirSync(path.join(cwd, ".git"));
  env.CLAUDE_CONFIG_DIR = path.join(base, "elsewhere");
  assert.equal(skillThere("claude", { env, cwd: deep }), false, "above the repository");
  skillIn(path.join(cwd, ".claude", "skills", "gallery"));
  assert.equal(skillThere("claude", { env, cwd: deep }), true, "the repository's, from a folder in it");
}

// ---------- what the commands say ----------
{
  const mine = setting({ CLAUDECODE: "1" });
  const line = LINE("Claude Code");
  const file = path.join(mine.cwd, "a.html");
  const said = (args, code = 0) => {
    const result = gallery(args, mine);
    assert.equal(result.code, code, `${args.join(" ")}: ${result.stderr}`);
    return result;
  };
  assert.equal(said([]).stdout, `${line}\n\n${OVERVIEW}\n`, "gallery: above the commands");
  assert.equal(said(["--help"]).stderr, "");
  const versioned = said(["--version"]);
  assert.deepEqual([versioned.stdout, versioned.stderr], [`${version}\n`, `${line}\n`], "stdout is the version alone");
  assert.equal(said(["new", file, "周报"]).stderr, `${line}\n`);
  for (const args of [["list"], ["status"], ["check", file], ["read", file], ["help", "new"], ["new", "--help"]]) assert.equal(said(args).stderr, `${line}\n`, args.join(" "));
  assert.equal(said(["bogus"], 2).stderr.split(/\r?\n/)[0], line, "a word that is no command");
  assert.equal(said(["init"], 1).stderr.split(/\r?\n/)[0], line, "a command of 0.4");
  // What a program reads.
  for (const args of [["list", "--json"], ["status", "--json"], ["read", file, "--json"]]) {
    const result = said(args);
    assert.equal(result.stderr, "", `${args.join(" ")}: nothing on stderr`);
    JSON.parse(result.stdout);
  }
  assert.equal(said(["skill", "--help"]).stderr, "", "the command that installs it");
  assert.equal(gallery(["list"], { ...mine, env: { ...mine.env, GALLERY_SANDBOX: "x" } }).stderr, "", "a sandbox");

  // Installed, read at once, and never said again.
  const target = path.join(mine.home, ".claude", "skills", "gallery");
  const next = `下一步：read ${path.join(target, "SKILL.md")} now and work by it in this session (new sessions load it by themselves).`;
  assert.deepEqual(said(["skill", "install"]).stdout.trimEnd().split(/\r?\n/), [`Installed the Gallery skill ${version} for Claude Code: ${target}`, next]);
  assert.equal(said(["skill", "install"]).stdout.trimEnd().split(/\r?\n/).at(-1), next, "there already: what to read all the same");
  assert.equal(said([]).stdout, `${OVERVIEW}\n`);
  for (const args of [["--version"], ["list"], ["check", file]]) assert.equal(said(args).stderr, "", `${args.join(" ")}: nothing more`);
}
{
  // No Agent known by a variable (a person in a terminal, a script, a tool that sets none): gallery help alone, while there is no skill at all.
  const mine = setting();
  const overview = gallery([], mine);
  assert.equal(overview.stdout, `下一步：an Agent without the Gallery skill runs gallery skill install first, then reads the SKILL.md it names and works by it (how a Gallery document is written, checked and handed over).\n\n${OVERVIEW}\n`);
  assert.deepEqual([overview.stderr, gallery(["list"], mine).stderr, gallery(["--version"], mine).stderr], ["", "", ""]);
  skillIn(path.join(mine.home, ".factory", "skills", "gallery"));
  assert.equal(gallery([], mine).stdout, `${OVERVIEW}\n`, "another tool's skill is one");
}

// ---------- whose folder it is written to ----------
{
  const mine = setting({ CODEX_CI: "1" });
  fs.mkdirSync(path.join(mine.home, ".claude"));
  const targets = targetsOf({ env: mine.env, cwd: mine.cwd }).map(({ agent }) => agent);
  assert.deepEqual(targets, ["claude", "codex"], "the one that runs it too, its folder not there yet");
  const done = gallery(["skill", "install"], mine);
  assert.equal(done.code, 0, done.stderr);
  assert.ok(done.stdout.trimEnd().endsWith(`下一步：read ${path.join(mine.home, ".codex", "skills", "gallery", "SKILL.md")} now and work by it in this session (new sessions load it by themselves).`), done.stdout);
  assert.equal(gallery(["list"], mine).stderr, "");
}
assert.equal(missingSkillLine({ argv: ["list"], version, env: { CLAUDECODE: "1" }, cwd: temp }).includes("Claude Code"), true, "an env that names no home");

console.log("agent-skill: said until it is installed, to an Agent alone");
