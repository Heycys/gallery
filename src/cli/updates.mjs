import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { distributionOf } from "../shared/distribution.mjs";
import { userDirectory } from "../shared/user-directory.mjs";
import { compareVersions, RELEASED } from "../shared/versions.mjs";
import { AGENTS, folderKey, installsHome, recordedVersion, SKILL_LIST, skillListOf, skillNameOf, toolSkillFolders } from "./skill-record.mjs";

// What gallery --version says after the version (its first line, which scripts may read), one line
// each, when there is something to say; no other command says it (the skill runs gallery --version at
// the start of every task). gallery.mjs loads this module for --version alone, and it imports nothing
// but Node's modules and four small ones (../shared/distribution.mjs the fourth: distributionHere), so that --version stays as fast as Node's start (the writer
// of a skill, ./skill-write.mjs, is loaded only when there is a skill to write). Every failure here is
// quiet: --version prints its version whatever happens.
// - 技能：the Gallery skills looked for (skillFolders): each agent's home (CLAUDE_CONFIG_DIR or ~/.claude,
//   CODEX_HOME or ~/.codex), the skills folders of the other tools in the user's home (~/.factory/skills,
//   ~/.agents/skills…: ./skill-record.mjs toolSkillFolders; a skill that is there already, never a new
//   one), the current folder's .claude/ and .codex/, and the folders on the list of
//   those gallery skill install wrote (./skill-record.mjs SKILL_LIST, in the user's data folder: --dir's
//   for another agent, a project's elsewhere; one that holds no Gallery skill now is struck off). A skill
//   made by an older Gallery than this one, or saying no version (made before the packager wrote it:
//   ./skill-record.mjs RECORD), is brought to this version by --version itself when it is no project's
//   (an agent's or a tool's in the home, or a listed folder, neither written by --project, a link nor in a git work tree): the
//   package's own skill (packagedSkill) written over it by the code gallery skill install writes with
//   (./skill-write.mjs writeSkill: copied beside it, swapped in whole, the old one kept on any failure, and
//   moved whole into the data folder where it held files of the user's own),
//   and its line says so (followedLine); the user updated npm, the skill follows (the user, 2026-12-05:
//   "每次应该把skill也一起更新了"). A project's skill (someone's repository's files), one that cannot be
//   written, one run by npx (a temporary copy), from a source checkout (its skill is work in progress)
//   or with GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER set (no update machinery wanted, nor
//   writes on an unattended machine) is left as it is, and its line words the question for the user,
//   with the command to run after their yes (skillLine).
// - 新版本：npm has a newer @heycys/gallery than this one, as a cached check of the registry knows it
//   (in the user's cache folder: cacheDirectory). gallery update resolves which installation to update
//   and syncs user skills with the resulting package. The check never makes --version
//   wait: the cache is read, and when it is a day old (an hour after a failed check), missing or of
//   another registry, --version claims the check by writing the cache as a check that has not answered
//   yet (claimCheck: counted as failed, so that no other --version starts one within the hour, and one
//   that never answers is tried again an hour later; a cache that cannot be written starts none, since
//   its answer could never be read), then a detached process (./update-fetch.mjs) asks the registry
//   npm would install from (registryOf: GALLERY_REGISTRY, else npm's own setting, its environment and
//   .npmrc files, else registry.npmjs.org) for the package's latest, a few seconds at most, through
//   npm's proxy or the environment's where Node can (refreshEnv), and writes the cache for the next
//   --version. GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER set: no cache read, no process
//   started, no line. The same word starts the line of the desktop app and npm's gallery standing at
//   two versions on this computer (behindLine), found by files alone (./update-target.mjs, loaded then).
// Run by npx (from npm's _npx folder: viaNpx), where no gallery command is installed, both lines give
// the npx form of their command. The desktop app's own gallery (distributionHere "desktop": ../shared/distribution.mjs) reads the
// desktop update cache only, so a newer npm package alone never triggers a desktop update prompt.
// GALLERY_UPDATE_FEED (the tests' alone) names a server of the tests' that stands in for npm's registry and GitHub's API alike
// (registryOf, releasesUrl). Nothing else is changed without the user: the Agent asks, and acts after a yes (SKILL.md's first
// section).

export const PACKAGE = "@heycys/gallery";
export const SKILL_LINE = "技能：";
export const NEWER_LINE = "新版本：";
/**
 * The cache's file in the cache folder: { checked (ms), registry, latest (a version, or null), failed
 * (true after a failed check, and while one runs), checking (true while one runs: claimCheck) }.
 */
export const CACHE_FILE = "update-check.json";
/** How long the registry's answer is believed, and how soon a failed check is tried again; how long the registry is waited for. */
export const FRESH = 24 * 60 * 60 * 1000;
export const RETRY = 60 * 60 * 1000;
export const TIMEOUT = 5000;
const DEFAULT_REGISTRY = "https://registry.npmjs.org/";
/** Where GitHub's API is, and the public repository whose releases carry the desktop app's installers. */
export const GITHUB_API = "https://api.github.com/";
export const REPOSITORY = "Heycys/gallery";
/** The releases' page, for a person (检查更新…'s 查看发布页). */
export const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases`;
const SCOPE = PACKAGE.split("/")[0];
const NEW_SESSION = "（之后新开的 Agent 会话才读到新技能）";

const set = (value) => !["", "0", "false", undefined].includes(value);

/** Whether the registry is never asked: GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER set (not to "", "0" or "false"). */
export const checkOff = (env = process.env) => set(env.GALLERY_NO_UPDATE_CHECK) || set(env.CI) || set(env.NO_UPDATE_NOTIFIER);

/** Whether this gallery runs from npm's npx folder (<npm cache>/_npx/<hash>/node_modules/…), where no gallery command is installed. */
export const viaNpx = (file = fileURLToPath(import.meta.url)) => /[\\/]_npx[\\/]/.test(file);

/** The folder of the package `file` is in (the one up from it whose package.json is @heycys/gallery's), or null. */
export function packageFolder(file) {
  for (let folder = path.dirname(file); ; folder = path.dirname(folder)) {
    try {
      if (JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")).name === PACKAGE) return folder;
    } catch {}
    if (path.dirname(folder) === folder) return null;
  }
}

/** How this gallery came to the machine (../shared/distribution.mjs distributionOf): "desktop" (the desktop app's own), "npm", "npx" or "dev". */
export function distributionHere(file = fileURLToPath(import.meta.url)) {
  const folder = packageFolder(file);
  return folder ? distributionOf(folder) : "dev";
}

/**
 * The user's cache folder for Gallery (../shared/user-directory.mjs, "cache"): GALLERY_CACHE_DIR when
 * set; else %LOCALAPPDATA%\gallery on Windows, ~/Library/Caches/gallery on macOS,
 * $XDG_CACHE_HOME/gallery or ~/.cache/gallery elsewhere.
 */
export const cacheDirectory = (options = {}) => userDirectory("cache", options);

/** An .npmrc's top-level settings (ini as npm reads it: ; and # comments, quoted values, ${VAR} and ${VAR?} from the environment; a [section]'s own left out). */
export function parseNpmrc(text, env = process.env) {
  const fill = (value) => value.replace(/(?<!\\)\$\{([^${}?]+)(\?)?\}/g, (whole, name, optional) => env[name] ?? (optional ? "" : whole));
  const settings = {};
  let inSection = false;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^[;#]/.test(line)) continue;
    if (/^\[.*\]$/.test(line)) {
      inSection = true;
      continue;
    }
    const at = line.indexOf("=");
    if (inSection || at < 1) continue;
    let value = line.slice(at + 1).trim();
    if (/^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    else value = value.split(/(?<!\\)[;#]/)[0].replace(/\\([;#])/g, "$1").trim();
    settings[fill(line.slice(0, at).trim())] = fill(value);
  }
  return settings;
}

/**
 * npm's settings as npm itself finds them for a global install (npm i -g reads no project's .npmrc),
 * each source after the one before it: the environment (npm_config_<key>, in any case, _ for -), the
 * user's .npmrc (npm_config_userconfig, else $HOME/.npmrc), the global npmrc (npm_config_globalconfig,
 * else <prefix>/etc/npmrc, its prefix the environment's, the user's .npmrc's, the builtin npmrc's (on
 * Windows npm's own says ${APPDATA}\npm), PREFIX, else node's folder), npm's builtin npmrc (beside the
 * npm that comes with node). A function of a key, read lazily: nothing is read until a key is asked
 * that the sources before do not hold.
 */
export function npmSettings({ env = process.env, home = env.HOME || os.homedir(), platform = process.platform, execPath = process.execPath } = {}) {
  const fromEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!/^npm_config_/i.test(key) || !value) continue;
    const name = key.slice("npm_config_".length);
    fromEnv[name.startsWith("//") ? name : name.replace(/(?!^)_/g, "-").toLowerCase()] = value;
  }
  const file = (name) => {
    try {
      return parseNpmrc(readFileSync(name, "utf8"), env);
    } catch {
      return {};
    }
  };
  const asPath = (value) => path.resolve(/^~[\\/]/.test(value) ? path.join(home, value.slice(2)) : value);
  const nodeFolder = platform === "win32" ? path.dirname(execPath) : path.dirname(path.dirname(execPath));
  const sources = [];
  const loaders = [
    () => fromEnv,
    () => file(asPath(fromEnv.userconfig || path.join(home, ".npmrc"))),
    () => {
      const builtin = (sources[3] ??= loaders[3]());
      const prefix = fromEnv.prefix || sources[1].prefix || builtin.prefix || env.PREFIX || nodeFolder;
      return file(asPath(fromEnv.globalconfig || path.join(asPath(prefix), "etc", "npmrc")));
    },
    () => file(platform === "win32" ? path.join(nodeFolder, "node_modules", "npm", "npmrc") : path.join(nodeFolder, "lib", "node_modules", "npm", "npmrc")),
  ];
  return (key) => {
    for (let index = 0; index < loaders.length; index++) {
      sources[index] ??= loaders[index]();
      if (sources[index][key]) return sources[index][key];
    }
    return undefined;
  };
}

/**
 * The registry asked, the one npm would install the package from: GALLERY_UPDATE_FEED (a test's server), else GALLERY_REGISTRY, else npm's setting
 * for the package's scope (@heycys:registry), else npm's registry (a mirror set by npm config set
 * registry is in the user's .npmrc: npmSettings), else npm's own; ending in "/".
 */
export function registryOf(env = process.env, npm = npmSettings({ env })) {
  const named = env.GALLERY_UPDATE_FEED || env.GALLERY_REGISTRY || npm(`${SCOPE}:registry`) || npm("registry") || DEFAULT_REGISTRY;
  return named.endsWith("/") ? named : `${named}/`;
}

/**
 * The environment ./update-fetch.mjs runs in: NODE_USE_ENV_PROXY=1, so that Node's fetch goes through
 * HTTPS_PROXY/HTTP_PROXY and leaves out NO_PROXY's hosts (Node 24, 22.21 and later; an older Node
 * ignores it, and behind a proxy the check fails, quietly), npm's proxy (https-proxy, else proxy) and
 * noproxy taking the environment's place as they do for npm.
 */
export function refreshEnv(env = process.env, npm = npmSettings({ env })) {
  const next = { ...env, NODE_USE_ENV_PROXY: "1" };
  const replace = (pattern, value) => {
    for (const key of Object.keys(next)) if (pattern.test(key)) delete next[key];
    Object.assign(next, value);
  };
  const proxy = npm("https-proxy") || npm("proxy");
  if (proxy) replace(/^https?_proxy$/i, { HTTPS_PROXY: proxy, HTTP_PROXY: proxy });
  const noProxy = npm("noproxy");
  if (noProxy) replace(/^no_proxy$/i, { NO_PROXY: noProxy });
  return next;
}

/** Where a registry says the package's latest version: <registry>@heycys%2fgallery/latest. */
export const latestUrl = (registry) => `${registry}${PACKAGE.replace("/", "%2f")}/latest`;

/**
 * Where GitHub says the latest release of Gallery (its tag_name, its assets: the desktop app's installers): GITHUB_API's
 * repos/Heycys/gallery/releases/latest, or GALLERY_UPDATE_FEED's (a test's server, ending in "/", stands in for both: npm's
 * <feed>@heycys%2fgallery/latest beside GitHub's <feed>repos/Heycys/gallery/releases/latest). The desktop app's 检查更新… asks it.
 */
export function releasesUrl(env = process.env) {
  const feed = env.GALLERY_UPDATE_FEED;
  return `${feed ? (feed.endsWith("/") ? feed : `${feed}/`) : GITHUB_API}repos/${REPOSITORY}/releases/latest`;
}

/** The desktop app's installer for Gallery `version` on `platform` and `arch`, by the name the release carries it (desktop/electron-builder.yml), or null where there is none. */
export function installerName(version, platform = process.platform, arch = process.arch) {
  if (platform === "win32" && arch === "x64") return `Gallery-Setup-${version}-x64.exe`;
  if (platform === "darwin" && (arch === "arm64" || arch === "x64")) return `Gallery-${version}-${arch}.dmg`;
  return null;
}

/** The cache as written, or null (none, or not JSON). */
export function readCache(file) {
  try {
    const cache = JSON.parse(readFileSync(file, "utf8"));
    return cache && typeof cache === "object" ? cache : null;
  } catch {
    return null;
  }
}

/** Whether the cache is to be written again: none, of another registry, a day old (an hour after a failed check, or one that has not answered), or from the future. */
export function stale(cache, registry, now = Date.now()) {
  if (!cache || !Number.isFinite(cache.checked) || cache.registry !== registry) return true;
  const age = now - cache.checked;
  return age < 0 || age >= (cache.failed ? RETRY : FRESH);
}

/** The latest version a cache knows of `registry` (another registry's is not believed), or null. */
const knownLatest = (cache, registry) => (cache?.registry === registry && typeof cache.latest === "string" && RELEASED.test(cache.latest) ? cache.latest : null);

/**
 * The check claimed before it starts (what --version writes, at once): the cache written as a check
 * that has not answered, which counts as failed (stale's hour), with the version known before, so that
 * no other --version starts one while it runs, nor within the hour when it never answers. False when
 * the cache cannot be written: then no check starts, as its answer could never be read.
 */
export function claimCheck(file, registry, cache, now = Date.now()) {
  const written = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(written, `${JSON.stringify({ checked: now, registry, latest: knownLatest(cache, registry), failed: true, checking: true })}\n`);
    renameSync(written, file);
    return true;
  } catch {
    return false;
  } finally {
    try {
      rmSync(written, { force: true });
    } catch {}
  }
}

/** The cache written afresh from the registry (what ./update-fetch.mjs runs): its latest, or after a failure the one known before of that registry, marked failed. */
export async function refreshCache(file, registry, { timeout = TIMEOUT, now = Date.now } = {}) {
  let latest = null;
  try {
    const response = await fetch(latestUrl(registry), { signal: AbortSignal.timeout(timeout), headers: { Accept: "application/json" } });
    if (response.ok) {
      const { version } = await response.json();
      if (typeof version === "string" && RELEASED.test(version)) latest = version;
    }
  } catch {}
  const record = latest ? { checked: now(), registry, latest } : { checked: now(), registry, latest: knownLatest(readCache(file), registry), failed: true };
  await fs.mkdir(path.dirname(file), { recursive: true });
  const written = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(written, `${JSON.stringify(record)}\n`);
    await fs.rename(written, file);
  } finally {
    await fs.rm(written, { force: true }).catch(() => {});
  }
  return record;
}

/**
 * ./update-fetch.mjs run and waited for, `wait` ms at most (then ended): 设置 › 检查更新… asking npm's registry now (src/server/
 * update-check.mjs), through npm's proxy as --version's check goes (pass refreshEnv's environment). Resolves when it is done; quiet.
 * Here beside startRefresh because the file is found beside this module's (dist/update-fetch.mjs beside its chunk in the release).
 */
export function refreshWaited(file, registry, { env = process.env, wait = TIMEOUT + 3000 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(process.execPath, [fileURLToPath(new URL("./update-fetch.mjs", import.meta.url)), file, registry], { cwd: os.homedir(), env, stdio: "ignore", windowsHide: true });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      resolve(false);
    }, wait);
    const done = (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    };
    child.on("error", done);
    child.on("exit", done);
  });
}

/** ./update-fetch.mjs started, detached and unwaited for, to write the cache; a failure to start it is quiet. */
export function startRefresh(file, registry, { env = process.env } = {}) {
  try {
    const child = spawn(process.execPath, [fileURLToPath(new URL("./update-fetch.mjs", import.meta.url)), file, registry], {
      cwd: os.homedir(), // never the caller's folder, which Windows would keep from being deleted meanwhile
      env,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** The list of the folders gallery skill install wrote a skill to: <data folder>/skill-folders.json (./skill-record.mjs SKILL_LIST, beside the registry of workspaces). Only a path. */
export const skillListFile = (env = process.env) => path.join(userDirectory("data", { env }), SKILL_LIST);

/** The folders on that list ([{ folder, project }]); none when it is not there or does not read, nor for an env that names neither a data folder nor a home. */
export function readSkillList(env = process.env) {
  if (!env.GALLERY_DATA_DIR && !installsHome(env)) return [];
  try {
    return skillListOf(readFileSync(skillListFile(env), "utf8"));
  } catch {
    return [];
  }
}

/** Whether `folder` stands in a git work tree: a .git (a repository's folder, or a worktree's file) in a folder above it. */
export function insideGit(folder) {
  for (let above = path.dirname(path.resolve(folder)); ; above = path.dirname(above)) {
    if (existsSync(path.join(above, ".git"))) return true;
    if (path.dirname(above) === above) return false;
  }
}

/**
 * The folders where a Gallery skill is looked for, each once: [{ folder, project, where, listed }].
 * `where`: "home", where gallery skill install writes it for each agent (its home's skills/gallery);
 * "tool", where another tool of the user's home reads skills (./skill-record.mjs toolSkillFolders);
 * "cwd", where gallery skill install --project would (the current folder's .claude/ and .codex/);
 * "recorded", a folder on the list of those gallery skill install wrote (readSkillList: --dir's, another
 * agent's, a project's elsewhere). `project`: a project's files, which gallery --version only asks
 * about: every "cwd" one; a "recorded" one written by --project, or standing in a git work tree (insideGit);
 * never one of the user's home. `listed`: on the list (any of the others may be too).
 */
export function skillFolders({ env = process.env, cwd = process.cwd(), recorded = readSkillList(env) } = {}) {
  const found = [
    ...Object.values(AGENTS).map((agent) => agent.home(env)).filter(Boolean).map((home) => ({ folder: path.join(path.resolve(home), "skills", "gallery"), project: false, where: "home" })),
    ...toolSkillFolders(installsHome(env)).map((folder) => ({ folder, project: false, where: "tool" })),
    ...Object.values(AGENTS).map((agent) => ({ folder: path.join(path.resolve(cwd), agent.project, "skills", "gallery"), project: true, where: "cwd" })),
    ...recorded.map(({ folder, project }) => ({ folder: path.resolve(folder), project, where: "recorded" })),
  ];
  const listed = new Set(recorded.map(({ folder }) => folderKey(folder)));
  return found
    .filter(({ folder }, index) => found.findIndex((other) => folderKey(other.folder) === folderKey(folder)) === index)
    .map((entry) => ({ ...entry, project: entry.where === "recorded" ? entry.project || insideGit(entry.folder) : entry.project, listed: listed.has(folderKey(entry.folder)) }));
}

/**
 * The Gallery skills found in skillFolders (a git checkout, which gallery skill install refuses, left
 * alone): { states: [{ folder, project, where, listed, made (the version its SKILL.md says, or null),
 * older (made by an older Gallery than `version`, or says none), why (of a `project` one, left to the
 * user: "git", it stands in a git work tree, a home kept in one among them; "link", it is a link, or a
 * tool's folder above it is one; "project"; "old", a first Gallery's, the whole tools, which gallery skill
 * install alone moves out; else null) }], gone: the listed folders that hold no Gallery skill now (none there, another
 * skill, a checkout), to strike off the list }. In another tool's folder ("tool") only a skill that says
 * which Gallery made it is Gallery's: another's may be called gallery too. One folder reached two ways (a
 * link to it, a home that is one) is one skill, by the folder itself when that is among them. Files read, nothing else.
 */
export function skillScan(version, { env = process.env, cwd = process.cwd(), recorded = readSkillList(env) } = {}) {
  const states = [];
  const gone = [];
  const real = (folder) => {
    try {
      return folderKey(realpathSync.native(folder));
    } catch {
      return folderKey(folder);
    }
  };
  const byProject = new Set(recorded.filter(({ project }) => project).map(({ folder }) => real(folder)));
  const home = installsHome(env);
  for (const entry of skillFolders({ env, cwd, recorded })) {
    let text;
    try {
      text = readFileSync(path.join(entry.folder, "SKILL.md"), "utf8");
    } catch (error) {
      if (entry.listed && ["ENOENT", "ENOTDIR"].includes(error.code)) gone.push(entry.folder);
      continue;
    }
    if (!["gallery", "html-report-studio"].includes(skillNameOf(text)) || existsSync(path.join(entry.folder, ".git"))) {
      if (entry.listed) gone.push(entry.folder);
      continue;
    }
    const made = recordedVersion(text);
    if (entry.where === "tool" && !entry.listed && !made) continue;
    // A configured agent home can itself be a checkout or link to a project skill.
    let why = entry.project ? "project" : null;
    try {
      const actual = realpathSync(entry.folder);
      if (existsSync(path.join(actual, ".git")) || insideGit(actual)) why = "git";
      else if (byProject.has(real(entry.folder))) why = "project";
      else if (lstatSync(entry.folder).isSymbolicLink() ||
        (entry.where === "tool" && folderKey(actual) !== folderKey(path.join(realpathSync(home), path.relative(home, entry.folder))))) why ??= "link";
    } catch { why ??= "link"; }
    // What ./skill-write.mjs kindOf does not call "thin", which is all that followSkills writes over.
    if (skillNameOf(text) !== "gallery" || ["package.json", "src", "reports"].some((name) => existsSync(path.join(entry.folder, name)))) why ??= "old";
    states.push({ ...entry, project: Boolean(why), made, older: !made || compareVersions(made, version) < 0, why });
  }
  const once = new Map(); // the folder itself -> the state that stands for it
  for (const state of states) {
    const key = real(state.folder);
    const kept = once.get(key);
    const own = folderKey(state.folder) === key;
    if (!kept || own || (kept.project && !state.project && folderKey(kept.folder) !== key)) once.set(key, state);
  }
  return { states: states.filter((state) => once.get(real(state.folder)) === state), gone };
}

/** The Gallery skills of skillScan. */
export const skillStates = (version, options = {}) => skillScan(version, options).states;

/** The command that runs Gallery `version` (a range: ^<it>) with `rest`: gallery, or by npx its npx form. */
export const galleryRun = (rest, version, npx) => (npx ? `npx -y ${PACKAGE}@^${version} ${rest}` : `gallery ${rest}`);

const quoted = (folder) => (/^[\w.:\\/~+-]+$/.test(folder) ? folder : `"${folder}"`);
const madeBy = (made) => (made ? ` Gallery ${made} ` : "旧版 Gallery（没写版本）");

/** The command that writes Gallery `version`'s skill over the skill of a state of skillScan: gallery skill install, --project for the current folder's, --dir <its folder> for another tool's and one on the list. */
export const installCommand = ({ where, folder }, version, npx = false) =>
  galleryRun(`skill install${where === "cwd" ? " --project" : where === "recorded" || where === "tool" ? ` --dir ${quoted(folder)}` : ""}`, version, npx);

/** The 技能 line of a skill (a state of skillScan) older than this gallery `version` that is left to the user: what to run after their yes; `npx`: run by npx. */
export const skillLine = (state, version, npx = false) =>
  `${SKILL_LINE}${state.folder} 是${madeBy(state.made)}的，比这个 gallery ${version} 旧；问用户要不要把它更新到 ${version}，同意后运行 ${installCommand(state, version, npx)}${NEW_SESSION}`;

/** The 技能 line of a skill gallery --version brought to its own `version` by itself (followSkills); `kept`: where its old folder went. */
export const followedLine = (state, version) => `${SKILL_LINE}已把 ${state.folder} 从${madeBy(state.made)}更新到 ${version}${NEW_SESSION}${state.kept ? `。${keptSaid(state)}` : ""}`;
/** Of a skill whose old folder held files that are not Gallery's: where it is, whole. */
export const keptSaid = ({ folder, kept }) => `原来的 ${folder} 里有不是 Gallery 的文件，整个文件夹留在 ${kept}`;

// Keep the suggested command independent of PATH order. The handler selects the installation again at run time.
export const upgradeRun = (latest, npx = false) => npx ? galleryRun("update --sync-skills", latest, true) : "gallery update";
export const desktopUpgrade = () => "问过用户后运行 gallery update，在桌面版确认重启。已安装的用户技能会随新版同步。";

/** The two copies of this computer at two versions (`behind`: ./update-target.mjs behindOf), in words: which is which. */
export function copiesSaid({ copy, version, to }) {
  if (!version) return `这台电脑上 npm 装的 gallery 命令没有装好（更新停在了一半），桌面版是 ${to}`;
  const [desktop, npm] = copy === "npm" ? [to, version] : [version, to];
  return `这台电脑上有两份 Gallery，版本不一样：桌面版 ${desktop}，npm 装的 gallery 命令 ${npm}`;
}
/**
 * Whether gallery update can do something about `behind` now: npm's copy goes to the app's version; the app only to a release with an
 * installer for this computer, as its own last check knows it (desktopStatus). npm has a version before the release's installers are
 * built, and some releases have none: asking the user then would change nothing, and be asked again at the next task.
 */
export const canLevel = ({ copy, version }, env = process.env) => copy === "npm" || desktopStatus(version, env).newer === true;
/** What brings the older one up, for an Agent. */
export const copiesNext = ({ copy, version, to }) => `问过用户后运行 gallery update${copy === "npm" ? (version ? "，两份会到同一个版本" : "，把它重新装好") : `，再请用户在桌面版的窗口里确认更新到 ${to} 或更新的版本`}`;
/** The 新版本 line of the two: the word an Agent already knows to ask the user about (SKILL.md's first section). */
export const behindLine = (behind) => `${NEWER_LINE}${copiesSaid(behind)}。${copiesNext(behind)}。`;

export function newerLine(latest, version, { npx = false, desktop = false } = {}) {
  if (desktop) return `${NEWER_LINE}Gallery 桌面版有 ${latest}，当前是 ${version}。${desktopUpgrade()}`;
  return `${NEWER_LINE}npm 上有 Gallery ${latest}，这个 gallery 是 ${version}。问过用户后运行 ${upgradeRun(latest, npx)}${NEW_SESSION}`;
}

// A desktop release may lack an installer even when npm is already live. Only use the shell's own fresh result.
export function desktopStatus(version, env) {
  if (checkOff(env)) return { off: true };
  const kept = readCache(path.join(userDirectory("data", { env }), "desktop", CACHE_FILE));
  const age = Date.now() - kept?.checked;
  const latest = kept?.outcome?.latest;
  if (kept?.key !== `${version} ${process.platform} ${process.arch} ${env.GALLERY_UPDATE_FEED ?? ""}` ||
      !(age >= 0 && age < FRESH) || !RELEASED.test(latest) || !["newer", "latest"].includes(kept.outcome.state)) return {};
  return { latest, newer: compareVersions(latest, version) > 0 };
}

/**
 * The skill this package carries (<package>/skill/, beside release.json), when it is this `version`'s:
 * what gallery skill install writes from an installed package, and gallery --version brings older
 * skills to. Null in a source checkout (npm run dev, node src/cli/bin.mjs), whose skill is work in
 * progress that gallery skill install alone makes and writes, and when it is missing.
 */
export function packagedSkill(version, file = fileURLToPath(import.meta.url)) {
  const folder = packageFolder(file);
  if (!folder) return null;
  const skill = path.join(folder, "skill");
  try {
    return existsSync(path.join(folder, "release.json")) && recordedVersion(readFileSync(path.join(skill, "SKILL.md"), "utf8")) === version ? skill : null;
  } catch {
    return null;
  }
}

/**
 * The skills of `states` (skillScan) older than this gallery `version` that are no project's, brought
 * to its version by gallery --version itself: those that are Gallery's skill as gallery skill install
 * writes it (kindOf "thin"), each written by its writeSkill (./skill-write.mjs, loaded only now) from
 * `source` (packagedSkill), swapped in whole, a refused rename tried `retries` times; a skill that
 * cannot be written is left as it was, quietly. Resolves to the states it updated, each with `kept`:
 * where its old folder went (the data folder of `env`), when that held files of the user's own.
 */
export async function followSkills(states, version, { source, env = process.env, retries = 2 } = {}) {
  const due = states.filter(({ older, project }) => older && !project);
  const updated = [];
  if (!due.length || !source) return updated;
  const { kindOf, writeSkill } = await import("./skill-write.mjs");
  for (const state of due) {
    try {
      let kept = null;
      if (kindOf(state.folder).kind === "thin" && (await writeSkill(source, state.folder, "thin", { retries, data: userDirectory("data", { env }), moved: (to) => { kept = to; } })) === "updated") updated.push(kept ? { ...state, kept } : state);
    } catch {}
  }
  return updated;
}

/**
 * What the update cache says of npm, never asking it: { off (GALLERY_NO_UPDATE_CHECK, CI or
 * NO_UPDATE_NOTIFIER: nothing read), latest (the version the registry asked last answered, or null: no
 * answer yet), newer (that version is newer than `version`), checking (no answer is known: a check
 * runs, or was claimed within the hour) }. With `refresh`, a stale cache is claimed and its check
 * started as gallery --version does (detached, never waited for). Never throws.
 */
export function npmStatus(version, { env = process.env, now = Date.now(), refresh = false } = {}) {
  if (checkOff(env)) return { off: true, latest: null, newer: false, checking: false };
  try {
    const npm = npmSettings({ env });
    const registry = registryOf(env, npm);
    const file = path.join(cacheDirectory({ env }), CACHE_FILE);
    const cache = readCache(file);
    if (refresh && stale(cache, registry, now) && claimCheck(file, registry, cache, now)) startRefresh(file, registry, { env: refreshEnv(env, npm) });
    const latest = knownLatest(cache, registry);
    return { off: false, latest, newer: Boolean(latest) && compareVersions(latest, version) > 0, checking: latest === null };
  } catch {
    return { off: false, latest: null, newer: false, checking: true };
  }
}

/**
 * What needs handling that every command may say in one line at its end (gallery.mjs, `需要处理：…`):
 * a skill older than this gallery, a mismatch that makes the skill and the commands disagree. A newer
 * Gallery on npm is no such thing: gallery --version says it (新版本：, which the Agent tells the user
 * once, in the task that ran it) and gallery doctor does, and the other commands no longer repeat it at
 * the end of every command of every task (the user, 2026-11-13). Cheap (four small files), never asks
 * the registry; nothing under GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER. [] when there is
 * nothing; never throws.
 */
export function attentionNotes(version, { env = process.env, cwd = process.cwd() } = {}) {
  if (checkOff(env)) return [];
  const notes = [];
  try {
    if (skillStates(version, { env, cwd }).some(({ older }) => older)) notes.push("装了的技能比这个 gallery 旧");
  } catch {}
  return notes;
}

/**
 * What gallery --version prints after `version`. First the skills (skillScan; the listed folders that
 * hold none now struck off the list, quietly): those older than it and no project's brought to its
 * version by itself (followSkills: an installed package's own skill, never by npx nor with the
 * registry's check off), a 技能 line each saying so; then, when the cache knows a newer version of
 * the registry asked (its check claimed and started first when it is stale), the 新版本 line.
 * Otherwise a 技能 line for each
 * skill older than this version left to the user (a project's, or one that could not be written). Last,
 * where the desktop app and npm's gallery are both here at two versions, a 新版本 line that says which is
 * which (behindLine; not by npx nor with the check off, nor while nothing can be done about it: canLevel). `source`: the skill to write (packagedSkill when
 * not given); `behind`: the two copies (looked for when not given). Never throws.
 */
export async function versionNotes(version, { env = process.env, cwd = process.cwd(), now = Date.now(), npx = viaNpx(), desktop = distributionHere() === "desktop", source, behind } = {}) {
  const lines = [];
  let states = [];
  let followed = [];
  try {
    const scan = skillScan(version, { env, cwd });
    states = scan.states;
    if (scan.gone.length) {
      const { forgetSkillFolders } = await import("./skill-write.mjs");
      await forgetSkillFolders(skillListFile(env), scan.gone).catch(() => {});
    }
    if (!npx && !checkOff(env) && states.some(({ older, project }) => older && !project)) {
      followed = await followSkills(states, version, { env, source: source === undefined ? packagedSkill(version) : source });
    }
  } catch {}
  lines.push(...followed.map((state) => followedLine(state, version)));
  const status = desktop ? desktopStatus(version, env) : npmStatus(version, { env, now, refresh: true });
  // The other copy of this computer (./update-target.mjs, loaded here alone), when the two differ. A newer version the other copy
  // already is needs no line of its own: the one of the two copies says it, and what to run is the same.
  if (behind === undefined && !npx && !checkOff(env)) behind = await import("./update-target.mjs").then(({ copyBehind }) => copyBehind({ version, env }), () => null);
  if (behind && !canLevel(behind, env)) behind = null;
  if (status.newer && !(behind && compareVersions(status.latest, behind.to) <= 0)) {
    lines.push(newerLine(status.latest, version, { npx, desktop }));
  } else {
    const done = new Set(followed.map(({ folder }) => folderKey(folder)));
    lines.push(...states.filter(({ older, folder }) => older && !done.has(folderKey(folder))).map((state) => skillLine(state, version, npx)));
  }
  if (behind) lines.push(behindLine(behind));
  return lines;
}
