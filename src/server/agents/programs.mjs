import { readFileSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataDirectory } from "../../shared/gallery-paths.mjs";
import { said } from "../../shared/i18n/index.mjs";
import { absoluteOn, programNames, programRefusal } from "../../shared/program-guard.mjs";

// Where an Agent tool's program is (发送给 Agent, docs/workbench.md "Sending notes to an Agent"): what an adapter of ./providers.mjs
// starts, found the way 在外部编辑器中打开 finds its program (src/workbench/external-editor.mjs): never named by a request.
//
//   in this order   1. <data>/agent-programs.json ({ "codex": "/absolute/path", … }: the reader's own file, read each time, never
//                      written by Gallery: a program to start is not something any of Gallery's writers may set); 2. the PATH of the
//                      server's own environment; 3. the usual places (~/.local/bin, /opt/homebrew/bin, /usr/local/bin, %APPDATA%\npm,
//                      and those an adapter adds). No login shell is started to learn a PATH: a desktop app on macOS has no
//                      terminal's PATH, and agent-programs.json is where its reader says where the program is.
//   never           a .cmd or .bat and a command interpreter or a launcher that hands its arguments to one (cmd, powershell, sh,
//                   bash, wt, wsl…: src/shared/program-guard.mjs, the external editor's list), by the name written and the real one.
//   npm's shims     on Windows a command npm installed is a .cmd (%APPDATA%\npm\codex.cmd) that runs node with a script beside it:
//                   such a shim, and only one of npm's own shape ("%dp0%\node_modules\…\x.js" %*), is read and its script run by
//                   this very Node (process.execPath), the shim itself never started.
//   a launcher      a tool's own .bat that runs its .exe with a fixed word (Antigravity's agentapi.bat: `"…\language_server.exe"
//                   agentapi %*`): read by the adapter's `shim` (fixedLauncher, that one shape alone) and the .exe run with the word,
//                   the .bat never started; the .exe looked at as any program (absolute, there, no script, no interpreter).
// Answers { ok: true, command, args (put before the adapter's own: the shim's script), program (the file found), from } or
// { ok: false, why: said(), missing? (none found anywhere: the adapter may say it in its own words) }.

/** The file the reader names the programs in, under the data folder. */
export const PROGRAMS_FILE = "agent-programs.json";
/** The usual places a tool's program is, besides the PATH (an adapter adds its own). */
export const USUAL_PLACES = ({ env = process.env, platform = process.platform, home = os.homedir() } = {}) => (platform === "win32"
  ? [env.APPDATA ? path.join(env.APPDATA, "npm") : path.join(home, "AppData", "Roaming", "npm"), path.join(home, ".local", "bin")]
  : [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", path.join(home, ".npm-global", "bin")]);

// npm's shim (cmd-shim): the line that runs node with its script, "%dp0%\node_modules\…\x.js" (older npm: "%~dp0\…").
const NPM_SHIM = /"%(?:dp0%|~dp0)\\([^"%\r\n]+\.(?:js|mjs|cjs))"\s+%\*/i;
const SHIM_MOST = 16 * 1024;

/** What agent-programs.json of `data` says: { <tool id>: absolute path } (only strings kept); {} for none or one that does not read. */
export function agentProgramsConfig({ data = dataDirectory(), file = path.join(data, PROGRAMS_FILE) } = {}) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([key, program]) => /^[a-z][a-z0-9-]{0,31}$/.test(key) && typeof program === "string" && program.length <= 4096 && !program.includes("\0")));
  } catch {
    return {};
  }
}

const isFile = (file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};
const inside = (child, parent, platform) => {
  const relative = (platform === "win32" ? path.win32 : path.posix).relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !(platform === "win32" ? path.win32 : path.posix).isAbsolute(relative);
};

/**
 * The script npm's shim `shim` (a .cmd's path) runs, or null where it is not one of npm's shape: a .js, .mjs or .cjs under the
 * node_modules beside the shim (its real path there too), a file.
 */
export function npmShimScript(shim, { platform = process.platform, realpath = realpathSync.native, readFile = readFileSync } = {}) {
  let text;
  try {
    const bytes = readFile(shim);
    if (bytes.length > SHIM_MOST) return null;
    text = bytes.toString("utf8");
  } catch {
    return null;
  }
  const found = NPM_SHIM.exec(text);
  if (!found) return null;
  const join = platform === "win32" ? path.win32 : path.posix;
  const folder = join.dirname(shim);
  const script = join.resolve(folder, ...found[1].split(/[\\/]+/));
  const modules = join.join(folder, "node_modules");
  if (!inside(script, modules, platform)) return null;
  let real;
  let realModules;
  try {
    real = realpath(script);
    realModules = realpath(modules);
  } catch {
    return null;
  }
  return inside(real, realModules, platform) && isFile(real) ? real : null;
}

/**
 * How program `file` (absolute) is started: { command, args } or { refused: "script" | "interpreter" }. An npm shim (above) as this
 * Node with its script; another .cmd or .bat, and an interpreter, refused.
 */
export function startOf(file, { platform = process.platform, realpath = realpathSync.native, readFile = readFileSync, node = process.execPath } = {}) {
  const names = programNames(platform, file, realpath);
  const refused = programRefusal(platform, names);
  if (refused === "script") {
    const script = npmShimScript(file, { platform, realpath, readFile });
    return script ? { command: node, args: [script] } : { refused };
  }
  if (refused) return { refused };
  return { command: file, args: [] };
}

// A one-line launcher a tool installs on Windows (Antigravity's agentapi.bat: `"…\language_server.exe" agentapi %*`): an absolute .exe,
// plain words after it, then %* (what it was given, as it was given), and nothing else but @echo off.
const LAUNCHER = /^"([A-Za-z]:\\[^"%\r\n]+\.exe)"((?:[ \t]+[A-Za-z0-9_][A-Za-z0-9_.-]*)*)[ \t]+%\*[ \t]*$/i;
const LAUNCHER_WORD = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * What the Windows launcher `file` (a .bat or .cmd, above) runs: { command (the .exe), args (its words) }, or null for one of another
 * shape. An adapter hands it to findProgram (`shim`) for its own tool's launcher, and findProgram looks at the .exe as at any program.
 */
export function fixedLauncher(file, { readFile = readFileSync } = {}) {
  let text;
  try {
    const bytes = readFile(file);
    if (bytes.length > 4096) return null;
    text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const rest = lines.filter((line) => !/^@echo off$/i.test(line));
  if (rest.length !== 1) return null;
  const found = LAUNCHER.exec(rest[0]);
  if (!found) return null;
  return { command: found[1], args: found[2].trim() ? found[2].trim().split(/[ \t]+/) : [] };
}

/**
 * Program `name` of tool `tool` (its id: the key of agent-programs.json): the file named there, else the first `names` (the program's
 * file names, by platform: ["codex.exe", "codex.cmd"] on Windows, ["codex"] elsewhere) found on the PATH, else in `places`
 * (USUAL_PLACES' and the adapter's). Answers as above. `shim`: the adapter's reader of its tool's own launcher (file → { command,
 * args } or null), asked of a .cmd or .bat npm did not write; the program it names absolute, there, and no script or interpreter
 * itself, its words plain.
 */
export function findProgram(tool, { names, places = [], data = dataDirectory(), env = process.env, platform = process.platform, home = os.homedir(), realpath = realpathSync.native, readFile = readFileSync, exists = isFile, node = process.execPath, shim = null } = {}) {
  const join = platform === "win32" ? path.win32 : path.posix;
  const named = agentProgramsConfig({ data })[tool];
  const answer = (file, from) => {
    const how = startOf(file, { platform, realpath, readFile, node });
    if (how.refused === "script" && typeof shim === "function") {
      let own = null;
      try {
        own = shim(file, { platform, realpath, readFile });
      } catch {
        own = null;
      }
      if (own && typeof own.command === "string" && absoluteOn(platform, own.command) && exists(own.command) && Array.isArray(own.args) && own.args.every((word) => typeof word === "string" && LAUNCHER_WORD.test(word)) && !programRefusal(platform, programNames(platform, own.command, realpath))) {
        return { ok: true, command: own.command, args: [...own.args], program: file, from };
      }
    }
    if (how.refused === "script") return { ok: false, why: said("{0} 是 .cmd 或 .bat，不能用它启动：在 {1} 里改写成它的 .exe", file, join.join(data, PROGRAMS_FILE)) };
    if (how.refused) return { ok: false, why: said("{0} 是命令解释器，不能用它启动：在 {1} 里改写成工具本身的程序", file, join.join(data, PROGRAMS_FILE)) };
    return { ok: true, command: how.command, args: how.args, program: file, from };
  };
  if (named !== undefined) {
    if (!absoluteOn(platform, named)) return { ok: false, why: said("{0} 里写的程序要是完整路径：{1}", join.join(data, PROGRAMS_FILE), named) };
    if (!exists(named)) return { ok: false, why: said("找不到 {0} 里写的程序：{1}", join.join(data, PROGRAMS_FILE), named) };
    return answer(named, "config");
  }
  const list = Array.isArray(names) ? names.filter((each) => typeof each === "string" && each && !/[\\/]/.test(each)) : [];
  const pathOf = platform === "win32" ? env.Path ?? env.PATH ?? "" : env.PATH ?? "";
  const folders = String(pathOf).split(platform === "win32" ? ";" : ":").map((each) => each.trim().replace(/^"(.*)"$/, "$1")).filter((each) => each && absoluteOn(platform, each));
  for (const [from, where] of [["path", folders], ["usual", [...places, ...USUAL_PLACES({ env, platform, home })]]]) {
    for (const folder of where) {
      for (const name of list) {
        const file = join.join(folder, name);
        if (exists(file)) {
          const found = answer(file, from);
          if (found.ok) return found;
        }
      }
    }
  }
  return { ok: false, missing: true, why: said("没找到 {0} 的程序：装好以后重开 Gallery，或者在 {1} 里写上它的完整路径", tool, join.join(data, PROGRAMS_FILE)) };
}
