import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { desktopInstalled, desktopLayout, distributionOf, npmCommand } from "../shared/distribution.mjs";
import { distribution, packageRoot } from "../shared/paths.mjs";
import { USUAL_PLACES } from "../shared/program-places.mjs";
import { userDirectory } from "../shared/user-directory.mjs";
import { compareVersions, RELEASED } from "../shared/versions.mjs";
import { installsHome, looksAt } from "./skill-record.mjs";
import { installCommand, npmSettings, PACKAGE, skillStates } from "./updates.mjs";

// Which Gallery copies this computer has (the desktop app, npm's global package), and the npm that keeps the second: looked for in
// files alone, nothing run and nothing asked. gallery update (./update.mjs), gallery --version, gallery doctor and the server read
// them here. Everything is looked for in the user's home of the env given (./skill-record.mjs installsHome) and on its PATH;
// GALLERY_INSTALLS_HOME (looksAt) leaves out whatever is outside it: the PATH's folders, /Applications, npm itself.

function read(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

// Read package metadata instead of running an arbitrary "gallery" found earlier on PATH.
export function installedPackage(folder, kind) {
  const pkg = read(path.join(folder, "package.json"));
  if (pkg?.name !== PACKAGE || !RELEASED.test(pkg.version) || distributionOf(folder) !== kind ||
      !existsSync(path.join(folder, "bin", "gallery.mjs"))) return null;
  return { root: realpathSync(folder), version: pkg.version };
}

/** npm's global package at `folder` when it is whole, its command there too (../shared/distribution.mjs npmCommand); else null: what npm left half way has a package.json that names the new version already. */
export const wholePackage = (folder) => (existsSync(npmCommand(folder)) ? installedPackage(folder, "npm") : null);

/** Whether `folder` is a folder itself, no link (npm link's checkout). */
function ownFolder(folder) {
  try { return lstatSync(folder).isDirectory(); } catch { return false; }
}

/** The bin folders of the Nodes nvm and fnm keep in the home, the newest Node first: on the PATH of a terminal alone. */
function managedNodes(home, win) {
  const kept = win ? [["AppData/Roaming/fnm/node-versions", "installation"]]
    : [[".nvm/versions/node", "bin"], [".local/share/fnm/node-versions", "installation/bin"], ["Library/Application Support/fnm/node-versions", "installation/bin"]];
  return kept.flatMap(([versions, bin]) => {
    const folder = path.join(home, ...versions.split("/"));
    let names = [];
    try { names = readdirSync(folder); } catch {}
    return names.sort((a, b) => compareVersions(b.replace(/^v/, ""), a.replace(/^v/, ""))).map((name) => path.join(folder, name, ...bin.split("/")));
  });
}

/**
 * The folders npm's global commands may be in, in the order they are looked at: the PATH's, npm's own prefix (its settings:
 * ./updates.mjs npmSettings), the usual places and nvm's and fnm's Nodes. The PATH alone is not enough: Gallery's server is started by
 * the desktop app too, whose PATH on macOS is the system's (/usr/bin:/bin:/usr/sbin:/sbin). A network share on Windows' PATH
 * (\\server\tools) is left out: one that does not answer holds the server's only thread for some twenty seconds.
 */
function commandFolders({ env, platform, home }) {
  const win = platform === "win32";
  const folders = (env.PATH || env.Path || "").split(path.delimiter).map((folder) => folder.replace(/^"|"$/g, "")).filter((folder) => !win || !/^[\\/]{2}/.test(folder));
  if (home) {
    const prefix = npmSettings({ env, home, platform })("prefix")?.replace(/^~(?=[\\/])/, () => home);
    if (prefix) folders.push(win ? prefix : path.join(prefix, "bin"));
    folders.push(...USUAL_PLACES({ env, platform, home }), ...managedNodes(home, win));
  }
  return [...new Set(folders.filter(Boolean))].filter(looksAt(env));
}

/** The copies: { desktop: { root, version, exe, arch } or null, npm: { root, version } or null }. npm's `version` is null when its package is there without its command: an install stopped half way (npmCommand). */
export function installations({ env = process.env, platform = process.platform, home = installsHome(env, platform),
  root = packageRoot, from = distribution, version, arch = process.arch } = {}) {
  const win = platform === "win32";
  const bins = commandFolders({ env, platform, home });
  const local = env.LOCALAPPDATA || (home && path.join(home, "AppData", "Local"));
  // What the desktop app wrote of itself at its first start (desktop/main/index.cjs), in the data folder.
  const hint = env.GALLERY_DATA_DIR || (home && !env.GALLERY_INSTALLS_HOME) ? read(path.join(userDirectory("data", { env, platform, home: home ?? undefined }), "desktop", "installation.json")) : null;
  const resources = [
    from === "desktop" && path.dirname(root),
    typeof hint?.resources === "string" && path.isAbsolute(hint.resources) && hint.resources,
    ...[
      ...(win ? [local && path.join(local, "Programs", "Gallery", "resources")]
        : ["/Applications", home && path.join(home, "Applications")].filter(Boolean).map(dir => path.join(dir, "Gallery.app", "Contents", "Resources"))),
      ...bins.filter(dir => /[\\/]resources[\\/]bin$/i.test(dir)).map(dir => path.dirname(dir)),
    ].filter(Boolean).filter(looksAt(env)),
  ].filter(Boolean);
  let desktop = null;
  if (win || platform === "darwin") {
    for (const dir of new Set(resources)) {
      if (path.basename(dir).toLowerCase() !== "resources") continue;
      const folder = path.join(dir, "gallery");
      const layout = desktopLayout(folder, platform);
      const exe = path.resolve(dir, "..", ...(win ? ["Gallery.exe"] : ["MacOS", "Gallery"]));
      if (!existsSync(exe) || !desktopInstalled({ node: layout.node, cli: layout.launcher })) continue;
      const pkg = installedPackage(folder, "desktop");
      if (!pkg) continue;
      const recordedArch = hint?.resources === dir && hint.version === pkg.version && ["x64", "arm64"].includes(hint.arch);
      desktop = { ...pkg, exe, arch: win ? "x64" : recordedArch ? hint.arch : arch };
      break;
    }
  }

  let npm = from === "npm" ? { root: realpathSync(root), version: version ?? read(path.join(root, "package.json"))?.version } : null;
  if (!npm && from !== "dev") {
    // Found by its files. Its global prefix is checked with npm itself before any write (./update.mjs upgradeNpm).
    let half = null;
    for (const bin of bins) {
      const folder = path.resolve(bin, ...(win ? [] : ["..", "lib"]), "node_modules", PACKAGE);
      if (existsSync(path.join(bin, win ? "gallery.cmd" : "gallery"))) npm = installedPackage(folder, "npm");
      else if (!half && ownFolder(folder)) half = { root: realpathSync(folder), version: null };
      if (npm) break;
    }
    npm ??= half;
  }
  return { desktop, npm };
}

/**
 * The npm that keeps the global copy `installed` (installations' npm), and what to run it with: { command, args (before npm's own),
 * env }, or null when none is found. The one beside the copy first (each Node of nvm, fnm or Homebrew has its own), then the
 * PATH's, the usual places' and `node`'s own (this process's). On Windows npm's script is run by the Node beside it, no .cmd and no
 * shell; elsewhere npm is run with those folders on its PATH, where its `env node` finds the Node beside it.
 */
export function npmFor(installed, { env = process.env, platform = process.platform, home = installsHome(env, platform), node = process.execPath } = {}) {
  const win = platform === "win32";
  const prefix = path.resolve(installed.root, "..", "..", "..", ...(win ? [] : [".."]));
  const folders = [...new Set([win ? prefix : path.join(prefix, "bin"), ...commandFolders({ env, platform, home }),
    ...(win && env.ProgramFiles ? [path.join(env.ProgramFiles, "nodejs")] : []), path.dirname(node)])].filter(looksAt(env));
  if (!win) {
    const folder = folders.find((each) => existsSync(path.join(each, "npm")));
    return folder ? { command: path.join(folder, "npm"), args: [], env: { ...env, PATH: [folder, ...folders, env.PATH].filter(Boolean).join(path.delimiter) } } : null;
  }
  const script = (folder) => path.join(folder, "node_modules", "npm", "bin", "npm-cli.js");
  const folder = folders.find((each) => existsSync(script(each)));
  if (!folder) return null;
  return { command: [folder, ...folders].map((each) => path.join(each, "node.exe")).find((file) => existsSync(file)) ?? node, args: [script(folder)], env };
}

/** Of two copies there (installations), the older: { copy: "npm" or "desktop", version (null: npm's, not installed whole), to (the other's version) }; null when they agree or there is one. */
export function behindOf({ desktop, npm }) {
  if (!desktop?.version || !npm) return null;
  const order = npm.version ? compareVersions(npm.version, desktop.version) : -1;
  if (!order) return null;
  return order < 0 ? { copy: "npm", version: npm.version, to: desktop.version } : { copy: "desktop", version: desktop.version, to: npm.version };
}

/** behindOf this computer's copies, for a line of gallery --version's and doctor's; null in a source checkout and by npx, which are neither copy. Never throws. */
export function copyBehind({ from = distribution, ...options } = {}) {
  if (from !== "desktop" && from !== "npm") return null;
  try {
    return behindOf(installations({ from, ...options }));
  } catch {
    return null;
  }
}

/**
 * How this computer's Gallery copies stand, for the server's page and whoever else asks: { desktop: { version } or null, npm: {
 * version (null: not installed whole) } or null, behind (behindOf), newest (the newest version among them and the one that asks), skills: the user's Gallery skills
 * older than it, which gallery update brings up ([{ folder, version (null: it says none), to }]), left: the older ones it leaves to
 * the user (the same fields, why ("git", "link", "project" or "old", ./updates.mjs skillScan) and the command that updates it) }. The current folder's skills are not
 * looked for (the server has none). From a source checkout: nothing. Files read, nothing asked or run; never throws.
 */
export function copiesHere({ version, from = distribution, env = process.env, ...options } = {}) {
  const nothing = { desktop: null, npm: null, behind: null, newest: null, skills: [], left: [] };
  if (from === "dev") return nothing;
  try {
    const { desktop, npm } = installations({ version, from, env, ...options });
    const newest = [version, desktop?.version, npm?.version].filter(Boolean).sort(compareVersions).at(-1) ?? null;
    const older = newest ? skillStates(newest, { env }).filter((state) => state.older && state.where !== "cwd") : [];
    const said = (state) => ({ folder: state.folder, version: state.made, to: newest });
    return {
      desktop: desktop && { version: desktop.version }, npm: npm && { version: npm.version }, behind: behindOf({ desktop, npm }), newest,
      skills: older.filter(({ project }) => !project).map(said), left: older.filter(({ project }) => project).map((state) => ({ ...said(state), why: state.why, command: installCommand(state, newest) })),
    };
  } catch {
    return nothing;
  }
}
