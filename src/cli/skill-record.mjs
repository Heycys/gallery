import { readdirSync } from "node:fs";
import path from "node:path";

// What a Gallery skill says of itself, and where the agents read skills: shared by gallery skill
// install (./skill.mjs, which writes a skill there), the packager (./package-skill.mjs, which writes
// the version into a skill's SKILL.md) and gallery --version (./updates.mjs, which reads it back and
// so imports nothing heavier than Node's own modules: --version stays as fast as Node's start).

/**
 * The home in which Gallery looks for what is installed on the machine (the agents' skills here; the desktop app, npm's global
 * packages and npm itself: ./update-target.mjs): USERPROFILE on Windows, HOME elsewhere, as `env` says it, never asked of the system,
 * so that an env made up by a test reaches no real home: null when it names none, and then nothing is looked for. GALLERY_INSTALLS_HOME
 * (the tests' and a sandbox's) names another home, and nothing outside it is looked at (looksAt): not the agents' own variables below,
 * not the PATH's folders.
 */
export function installsHome(env = process.env, platform = process.platform) {
  const named = env.GALLERY_INSTALLS_HOME || (platform === "win32" ? env.USERPROFILE : env.HOME);
  return named && path.isAbsolute(named) ? path.resolve(named) : null;
}
/** Whether a folder may be looked at for what is installed: any (whole) one, or GALLERY_INSTALLS_HOME's alone. */
export const looksAt = (env) => (folder) => {
  if (!path.isAbsolute(folder)) return false;
  const way = env.GALLERY_INSTALLS_HOME ? path.relative(path.resolve(env.GALLERY_INSTALLS_HOME), folder) : "";
  return !way.startsWith("..") && !path.isAbsolute(way);
};
const homeOf = (env, variable, name) => {
  const named = env[variable];
  if (named && looksAt(env)(path.resolve(named))) return named;
  const home = installsHome(env);
  return home && path.join(home, name);
};

/** The agents a skill is written for: their name, their home (the env's, else in the user's folder: null when the env names none) and their folder in a project. */
export const AGENTS = {
  claude: { name: "Claude Code", home: (env) => homeOf(env, "CLAUDE_CONFIG_DIR", ".claude"), project: ".claude" },
  codex: { name: "Codex", home: (env) => homeOf(env, "CODEX_HOME", ".codex"), project: ".codex" },
};

// Where the other tools read a user's skills, in the home: <tool>/skills for every folder of a dot name (~/.factory, ~/.agents,
// ~/.cursor…) and of ~/.config, and these few that keep them deeper. Checked against the folders the "skills" installer
// (npx skills add -g) writes to.
const DEEPER = [".gemini/config/skills", ".gemini/antigravity/skills", ".gemini/antigravity/global_skills", ".gemini/antigravity-cli/skills", ".astrbot/data/skills", ".snowflake/cortex/skills"];
const NO_TOOL = new Set([".config", ".Trash"]);

/**
 * The folders in `home` where a tool may hold a skill named gallery: <tool's skills>/gallery, there or not (a listing of the home and
 * of ~/.config; whose skill it holds is for the reader to say: ./updates.mjs skillScan). [] with no home.
 */
export function toolSkillFolders(home) {
  if (!home) return [];
  const folders = (parent) => {
    try {
      return readdirSync(parent, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map(({ name }) => name).sort();
    } catch {
      return [];
    }
  };
  const config = path.join(home, ".config");
  return [
    ...folders(home).filter((name) => name.startsWith(".") && !NO_TOOL.has(name)).map((name) => path.join(home, name, "skills")),
    ...folders(config).map((name) => path.join(config, name, "skills")),
    ...DEEPER.map((skills) => path.join(home, ...skills.split("/"))),
  ].map((skills) => path.join(skills, "gallery"));
}

/** The `name` of a SKILL.md's front matter (its text), or null. */
export function skillNameOf(text) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^﻿/, ""));
  return front ? (/^name:\s*["']?([\w.-]+)["']?\s*$/m.exec(front[1])?.[1] ?? null) : null;
}

/**
 * The words in SKILL.md's first section that say which Gallery made the skill (`This skill is Gallery
 * 0.1.2's`): the packager writes package.json's version there as it writes the range (withRange), and
 * gallery --version compares its own version with it. A skill made before the words were there has none.
 */
export const RECORD = /\bThis skill is Gallery (\d+\.\d+\.\d+(?:-[\w.]+)?)'s\b/;
export const recordOf = (version) => `This skill is Gallery ${version}'s`;

/** The Gallery version a SKILL.md's text says made it, or null. */
export const recordedVersion = (text) => RECORD.exec(text)?.[1] ?? null;

/**
 * The list of the folders gallery skill install wrote a skill to (each agent's, --project's, --dir's),
 * a file in the user's data folder (./updates.mjs skillListFile, beside the registry of workspaces):
 *   { "version": 1, "skills": [{ "folder": "<absolute path>", "project": <written by --project> }] }
 * gallery --version looks at these folders too, so that a skill written for another agent (--dir) is
 * kept up to date as the agents' own are (./updates.mjs skillFolders).
 */
export const SKILL_LIST = "skill-folders.json";

/** A folder as one key, however it is spelt: absolute, and lower case on Windows. */
export const folderKey = (folder, platform = process.platform) => (platform === "win32" ? path.resolve(folder).toLowerCase() : path.resolve(folder));

/** The list as `text` (the file's, or null) holds it: [{ folder, project }], each absolute folder once, in the file's order; what does not read, none. */
export function skillListOf(text) {
  let stored = null;
  try {
    stored = JSON.parse(String(text ?? "").replace(/^﻿/, ""));
  } catch {}
  const list = [];
  for (const entry of Array.isArray(stored?.skills) ? stored.skills : []) {
    if (typeof entry?.folder !== "string" || !path.isAbsolute(entry.folder) || list.some((other) => folderKey(other.folder) === folderKey(entry.folder))) continue;
    list.push({ folder: path.resolve(entry.folder), project: entry.project === true });
  }
  return list;
}
