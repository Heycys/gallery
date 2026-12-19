import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { release, skillDirectory } from "../shared/paths.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";
import { AGENTS } from "./skill-record.mjs";
import { kindOf, rememberSkillFolders, rename, writeSkill } from "./skill-write.mjs";
import { skillListFile } from "./updates.mjs";

// gallery skill install [--agent claude|codex] [--project] [--dir <path>] (./usage.mjs): the Gallery
// skill that matches this gallery command (the release's skill/, which npm run release:build made
// with package-skill.mjs buildSkill; in a source checkout, buildSkill run into a temporary folder)
// written where an Agent reads skills: Claude Code's <home>/skills/gallery (its home CLAUDE_CONFIG_DIR,
// else ~/.claude), Codex's (CODEX_HOME, else ~/.codex), for each agent whose home is there (neither:
// Claude Code's), or --agent's; --project: <cwd>/.claude/skills/gallery or <cwd>/.codex/skills/gallery
// (each agent whose folder is in <cwd>, else Claude Code's); --dir: that folder itself. What a target
// holds decides what is done (kindOf): nothing → the skill copied in; a Gallery skill (SKILL.md named
// gallery, no tools) → replaced, swapped in by renames (nothing when it holds the same files); an
// older Gallery's skill, the whole tools (SKILL.md named gallery or html-report-studio, package.json
// and src/ or reports/) → the folder moved whole, its documents (reports/) and exports with it, into Gallery's data folder
// (old-skills/old-skill-<date>/), never deleted, its documents left to gallery migrate (5a: no workspace to copy them into);
// anything else → refused. In an agent's
// skills folder every other such old skill (any folder name) is moved out too, so the Agent sees one
// Gallery skill; --dir looks at its own folder alone (its neighbours are not a skills folder: a
// checkout of Gallery itself could stand there). Everything is looked at before anything is done: a
// refusal changes nothing. Exits 1 on a refusal (a target holding something else, an old skill whose
// server runs, a move that could not be made), 2 for a wrong command line. Each folder written goes on
// the list of skill folders in the user's data folder (./skill-record.mjs SKILL_LIST), so that gallery --version finds a skill written anywhere (--dir, for another agent) and
// keeps it up to date as it does the agents' own (./updates.mjs).

/** The agents a skill is written for (./skill-record.mjs, which gallery --version reads too), and what a folder holds (./skill-write.mjs, which writes the skill for both). */
export { AGENTS, kindOf };

const isFolder = (target) => statSync(target, { throwIfNoEntry: false })?.isDirectory() ?? false;

/**
 * Where the skill goes: [{ agent (a key of AGENTS, or null for --dir), target (the skill's folder),
 * skills (the folder of skills it stands in, whose other old skills are moved out; null for --dir) }].
 */
export function targetsOf({ agent = null, project = false, dir = null, cwd = process.cwd(), env = process.env } = {}) {
  if (dir) return [{ agent: null, target: path.resolve(cwd, dir), skills: null }];
  const keys = agent ? [agent] : Object.keys(AGENTS);
  const homeOf = (key) => (project ? path.join(path.resolve(cwd), AGENTS[key].project) : path.resolve(AGENTS[key].home(env)));
  const present = keys.filter((key) => isFolder(homeOf(key)));
  return (agent || present.length ? (agent ? keys : present) : ["claude"]).map((key) => {
    const skills = path.join(homeOf(key), "skills");
    return { agent: key, target: path.join(skills, "gallery"), skills };
  });
}

/** The older skills (kind "fat") in a folder of skills, by their folder: Gallery's, under any folder name. */
function oldSkillsIn(skills) {
  if (!isFolder(skills)) return [];
  return readdirSync(skills, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => path.join(skills, entry.name))
    .filter((folder) => kindOf(folder).kind === "fat");
}

// Where an older skill (Gallery 0.0, the editor's old name) kept its edit state: <folder>/node_modules/.cache/report-edit.
const oldStateOf = (folder) => path.join(folder, "node_modules", ".cache", "report-edit");

/** An older skill's preview servers still running: [{ pid, port }] from its announcements whose process runs. */
function serversOf(folder) {
  const announced = path.join(oldStateOf(folder), "servers");
  if (!isFolder(announced)) return [];
  return readdirSync(announced).filter((name) => name.endsWith(".json")).flatMap((name) => {
    try {
      const { pid, port } = JSON.parse(readFileSync(path.join(announced, name), "utf8"));
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return [];
      process.kill(pid, 0);
      return [{ pid, port }];
    } catch (error) {
      return error.code === "EPERM" ? [{ pid: Number.NaN, port: null }] : [];
    }
  });
}

/** Every file of a folder (symbolic links as themselves), and their bytes. */
async function sizeOf(folder) {
  let files = 0;
  let bytes = 0;
  const walk = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        files++;
        bytes += (await fs.lstat(full)).size;
      }
    }
  };
  await walk(folder).catch(() => {});
  return { files, bytes };
}

const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** The folder an old skill moves to: <data folder>/old-skills/old-skill-<YYYY-MM-DD>, -2, -3… when that is taken. */
function movedFolder(now = new Date()) {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  // 5a: into Gallery's data folder (old-skills/), no workspace's .gallery/ (none is made: gallery.mjs).
  const base = path.join(dataDirectory(), "old-skills", `old-skill-${day}`);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    if (!existsSync(candidate)) return candidate;
  }
}

/**
 * An older skill moved to `destination`: renamed on the same volume; across volumes copied whole,
 * checked (as many files, as many bytes), then removed. Resolves to null, or why it could not be moved.
 */
async function moveFolder(folder, destination) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  try {
    await rename(folder, destination);
    return null;
  } catch (error) {
    if (error.code !== "EXDEV") return `${error.code ?? error.message}`;
  }
  const before = await sizeOf(folder);
  await fs.cp(folder, destination, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true, force: false });
  const after = await sizeOf(destination);
  if (after.files !== before.files || after.bytes !== before.bytes) return `the copy holds ${after.files} files, ${after.bytes} bytes, of ${before.files}, ${before.bytes}: the old folder was left as it was`;
  await fs.rm(folder, { recursive: true, force: true });
  return null;
}

export async function run(argv, { version }) {
  const { positional, options, values } = commandArguments({ options: ["--project"], values: ["--agent", "--dir"], argv });
  if (positional[0] !== "install") throw new UsageError(positional.length ? `No such skill command: ${positional[0]} (install).` : "Say what to do: gallery skill install.");
  if (positional.length > 1) throw new UsageError(`gallery skill install takes no other argument: ${positional[1]}`);
  const agent = values.get("--agent") ?? null;
  if (agent !== null && !Object.hasOwn(AGENTS, agent)) throw new UsageError(`--agent is claude or codex, not ${agent}.`);
  const dir = values.get("--dir") ?? null;
  if (dir !== null && (agent !== null || options.has("--project"))) throw new UsageError("--dir names the skill's folder itself: not with --agent or --project.");
  const targets = targetsOf({ agent, project: options.has("--project"), dir });

  // Everything looked at first: what each target holds, the older skills to move out, their servers.
  const refusals = [];
  const plans = targets.map((entry) => ({ ...entry, ...kindOf(entry.target) }));
  for (const { target, kind, why } of plans) if (kind === "other") refusals.push(`${target} holds something that is not a Gallery skill (${why}): move it away, or pass --dir <another folder>.`);
  const old = [...new Set(plans.flatMap(({ target, kind, skills }) => [...(kind === "fat" ? [target] : []), ...(skills ? oldSkillsIn(skills) : [])]))];
  for (const folder of old) {
    for (const { pid, port } of serversOf(folder)) {
      refusals.push(Number.isNaN(pid)
        ? `The older Gallery skill ${folder} has a preview server running that this user cannot see: stop it first.`
        : `The older Gallery skill ${folder} has its preview server running (pid ${pid}${port ? `, port ${port}` : ""}): stop it first (close the window that runs it, or end process ${pid}), then run gallery skill install again.`);
    }
  }
  if (refusals.length) {
    for (const line of refusals) console.error(line);
    console.error("Nothing was changed.");
    process.exit(1);
  }

  // The older skills (5a: no workspace to copy them into): each moved out of the skills folder into Gallery's data folder whole,
  // its documents (reports/, Gallery 0.0's layout) and exports with it; gallery migrate makes the documents files.
  for (const folder of old) {
    const { bytes } = await sizeOf(folder);
    const modules = await sizeOf(path.join(folder, "node_modules"));
    const destination = movedFolder();
    const failed = await moveFolder(folder, destination);
    if (failed) {
      console.error(`Could not move ${folder} to ${destination} (${failed}): move the folder out of the skills folder yourself (it is never needed in it again), then run gallery skill install again.`);
      process.exit(1);
    }
    console.log(`An older Gallery skill (the whole tools) was in ${folder}: moved to ${destination} (${megabytes(bytes)}${modules.files ? `; its node_modules/, ${megabytes(modules.bytes)}, may be deleted: nothing reads it any more` : ""}).`);
    if (isFolder(path.join(destination, "reports"))) console.log(`  Its documents are in ${path.join(destination, "reports")}, of an old layout: gallery migrate "${path.join(destination, "reports")}" makes them Gallery documents of one .html each.`);
  }

  // The skill, from the package (the release's skill/), or made now from this checkout.
  let source = skillDirectory;
  let made = null;
  if (!release) {
    const { buildSkill } = await import("./package-skill.mjs");
    made = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-skill-"));
    source = path.join(made, "gallery");
    buildSkill(source, { version });
  }
  try {
    let changed = false;
    for (const { agent: key, target } of plans) {
      const kind = kindOf(target).kind; // the old skill there moved out: absent now
      const done = await writeSkill(source, target, kind);
      const whose = key ? ` for ${AGENTS[key].name}` : "";
      if (done.kept) {
        console.log(`Kept the newer Gallery skill ${done.kept}${whose}: ${target}. This CLI is ${version}. Use Gallery ${done.kept} or newer.`);
        continue;
      }
      if (done === "same") console.log(`The Gallery skill ${version}${whose} is installed already, unchanged: ${target}`);
      else console.log(`${done === "updated" ? "Updated" : "Installed"} the Gallery skill ${version}${whose}: ${target}`);
      changed ||= done !== "same";
    }
    // Every folder written (or found holding this skill already) on the list in the user's data folder, which gallery
    // --version looks at too (./updates.mjs skillFolders); a list that cannot be written is let be.
    await rememberSkillFolders(skillListFile(), plans.map(({ target }) => ({ folder: target, project: options.has("--project") }))).catch(() => {});
    if (changed) console.log("下一步：open a new Agent session to use it.");
  } finally {
    if (made) await fs.rm(made, { recursive: true, force: true });
  }
}
