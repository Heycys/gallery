import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { desktopLayout } from "../shared/distribution.mjs";
import { AGENTS, installsHome, looksAt, skillNameOf, toolSkillFolders } from "./skill-record.mjs";
import { distributionHere, galleryRun, packageFolder, readSkillList, viaNpx } from "./updates.mjs";

// An Agent that has the gallery command and not the Gallery skill: someone installed the desktop app alone (it puts the command on
// the PATH, docs/desktop.md) and asked their Agent for a Gallery document. What the command says then, so that the Agent installs
// the skill in its first step and reads it in the same session (the user, 2026-12-26: "希望agent可以很快知道要先给自己安装这个skill，
// 并且安装"). gallery.mjs loads this module.
// - Every command an Agent runs says it, one line on stderr before the command's own words (gallery --version: after them, its first
//   line is the version's), so that stdout is what it was; none with --json (a program reads it, and 2>&1 would put the line in it),
//   nor of the commands in QUIET, nor in a sandbox (GALLERY_SANDBOX: its agents' homes are the box's).
// - gallery and gallery help say it above the commands whoever runs them: most Agents start there, and a tool that sets none of
//   the variables below is known by nothing else.
// - Nothing at all once the skill is there. Files looked for, nothing written, nothing asked; whatever fails here is silence.

/**
 * The variables the Agents set for the commands they run, by whose they are. Codex before Claude Code: run by it, it has both. Only
 * those a person's own terminal has not: Cursor's terminal sets CURSOR_TRACE_ID and Replit's REPL_ID for its user too.
 */
export const AGENT_VARIABLES = {
  codex: ["CODEX_THREAD_ID", "CODEX_CI", "CODEX_SANDBOX"],
  claude: ["CLAUDECODE"],
  other: ["AI_AGENT", "CURSOR_AGENT", "GEMINI_CLI", "OPENCODE", "COPILOT_CLI", "COPILOT_AGENT_SESSION_ID", "ANTIGRAVITY_AGENT", "AUGMENT_AGENT"],
};
const set = (value) => !["", "0", "false", undefined].includes(value);

/** The Agent that runs this command: "codex", "claude", "other" (one gallery skill install has no name for), or null: none that says so. */
export const callerOf = (env = process.env) => Object.keys(AGENT_VARIABLES).find((agent) => AGENT_VARIABLES[agent].some((name) => set(env[name]))) ?? null;

// The current folder and those above it up to the repository's (an Agent reads a project's skills in all of them); outside a repository, the current folder.
function projectFolders(cwd, env) {
  const folders = [];
  const allowed = looksAt(env);
  for (let folder = path.resolve(cwd); ; folder = path.dirname(folder)) {
    if (folders.length && !allowed(folder)) break;
    folders.push(folder);
    if (existsSync(path.join(folder, ".git"))) return folders;
    if (path.dirname(folder) === folder) break;
  }
  return folders.slice(0, 1);
}

/**
 * Whether the Gallery skill is where `caller` reads skills: Claude Code's home and the project's .claude/; Codex's home, ~/.agents
 * and the project's .codex/ and .agents/; for any other, and for no Agent (null), anywhere it is on this computer (another tool's
 * folder, or one on the list gallery skill install keeps). Of any version: an older one has lines of its own (./updates.mjs).
 */
export function skillThere(caller, { env = process.env, cwd = process.cwd() } = {}) {
  const home = installsHome(env);
  const agents = home ? [path.join(home, ".agents")] : [];
  const homeOf = (agent) => AGENTS[agent].home(env) ?? [];
  const [homes, project] = caller === "claude" ? [[homeOf("claude")], [".claude"]]
    : caller === "codex" ? [[homeOf("codex"), agents], [".codex", ".agents"]]
      : [[homeOf("claude"), homeOf("codex"), agents], [".claude", ".codex", ".agents"]];
  const folders = [
    ...[...homes.flat(), ...projectFolders(cwd, env).flatMap((folder) => project.map((name) => path.join(folder, name)))].map((place) => path.join(place, "skills", "gallery")),
    ...(caller === "claude" || caller === "codex" ? [] : [...toolSkillFolders(home), ...readSkillList(env).map(({ folder }) => folder)]),
  ];
  return folders.some((folder) => {
    try {
      return ["gallery", "html-report-studio"].includes(skillNameOf(readFileSync(path.join(folder, "SKILL.md"), "utf8")));
    } catch {
      return false;
    }
  });
}

/** `rest` as this gallery is run here: gallery where the PATH has one, npx's form, else the desktop app's command by its whole path (an Agent open since before the install has the old PATH). */
export function commandHere(rest, version, env, { npx = viaNpx(), desktop = distributionHere() === "desktop", root = packageFolder(fileURLToPath(import.meta.url)) } = {}) {
  if (npx) return galleryRun(rest, version, true);
  const folders = String(env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  const names = process.platform === "win32" ? ["gallery.cmd", "gallery.exe"] : ["gallery"];
  if (!desktop || folders.some((folder) => names.some((name) => existsSync(path.join(folder.replace(/^"|"$/g, ""), name))))) return galleryRun(rest, version, false);
  const { command } = desktopLayout(root);
  return `"${command}" ${rest}`; // in quotes always: Git Bash takes the backslashes of a bare Windows path away
}

// The commands that say nothing of it: the one that installs it, a server's process, and those that change this installation.
const QUIET = new Set(["skill", "serve", "startup", "update"]);

const HOLDS = "how a Gallery document is written, checked and handed over";

/** The line for an Agent without the skill, or null when nothing is to be said: `argv` the whole command line, `overview`: it asks for gallery help, which says it to whoever reads it. */
export function missingSkillLine({ argv, version, overview = false, env = process.env, cwd = process.cwd() }) {
  try {
    const own = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;
    const caller = callerOf(env);
    if ((!caller && !overview) || env.GALLERY_SANDBOX || own.includes("--json") || QUIET.has(own[0] === "help" ? own[1] : own[0])) return null;
    if (skillThere(caller, { env, cwd })) return null;
    const install = commandHere("skill install", version, env);
    return caller
      ? `下一步：the Gallery skill is not installed for ${AGENTS[caller]?.name ?? "this Agent"}: run ${install} first, then read the SKILL.md it names and work by it (${HOLDS}).`
      : `下一步：an Agent without the Gallery skill runs ${install} first, then reads the SKILL.md it names and works by it (${HOLDS}).`;
  } catch {
    return null;
  }
}
