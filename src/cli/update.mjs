import { execFile, spawn } from "node:child_process";
import { readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { withLock } from "../shared/file-lock.mjs";
import { distribution } from "../shared/paths.mjs";
import { userDirectory } from "../shared/user-directory.mjs";
import { compareVersions, RELEASED } from "../shared/versions.mjs";
import { updatesOf } from "../server/update-check.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";
import { behindOf, installations, installedPackage, npmFor, wholePackage } from "./update-target.mjs";
import { followSkills, installCommand, keptSaid, packagedSkill, skillScan, PACKAGE, registryOf } from "./updates.mjs";

// gallery update (docs/internals.md "Updating an installation"): the Gallery copies of this computer brought to one version, the
// desktop app by its own window (which asks the user), npm's global package by npm, and the user's Agent skills after them. The
// server's 一键同步 runs the same performUpdate with `copies`. Never a copy or a skill where there was none, and never an older one.

const execute = promisify(execFile);

// May be invoked by the packaged desktop on startup, with no network and no agent discovery/install.
// `left`: the older skills this leaves to the user, each with why (./updates.mjs skillScan), so that nobody takes them for up to date.
// `kept`: of those updated, the ones whose old folder held files that are not Gallery's, and where that folder is now.
export async function syncSkills(version, { env = process.env, cwd = process.cwd(), source = packagedSkill(version) } = {}) {
  const { states } = skillScan(version, { env, cwd });
  const changed = await followSkills(states, version, { env, source });
  const pending = skillScan(version, { env, cwd }).states.filter(item => item.older && !item.project);
  const folders = list => list.map(item => item.folder);
  return { version, updated: folders(changed), skipped: folders(states.filter(item => item.project || !item.older)), pending: folders(pending),
    kept: changed.filter(item => item.kept).map(({ folder, kept }) => ({ folder, kept })),
    left: states.filter(item => item.older && item.project).map(item => ({ folder: item.folder, version: item.made, why: item.why, command: installCommand(item, version) })) };
}

async function showDesktop(exe, latest) {
  await new Promise((resolve, reject) => {
    const child = spawn(exe, ["--gallery-update=" + latest], { detached: true, stdio: "ignore", cwd: os.homedir() });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

/**
 * npm run to its end: what it printed, else an Error with its `code` and `stderr`, as execFile's. No shell, no sudo, no local project
 * .npmrc. It is on its own (detached, which execFile cannot be): a server run from npm's copy stops once its package is being replaced
 * (src/server/production.mjs), and on Windows a process takes its children along, which would leave half a package.
 * `note`: a file that holds npm's process number while it runs (npmRuns).
 */
export function runNpmOf({ command, args: before, env }, args, timeout = 180_000, note = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...before, ...args], { cwd: os.homedir(), env, windowsHide: true, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    if (note && child.pid) try { writeFileSync(note, String(child.pid)); } catch {}
    let stdout = "", stderr = "";
    child.stdout.on("data", text => { stdout += text; });
    child.stderr.on("data", text => { stderr += text; });
    const timer = setTimeout(() => child.kill(), timeout);
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (note) try { rmSync(note, { force: true }); } catch {}
      if (code === 0) resolve(stdout);
      else reject(Object.assign(new Error("npm did not finish"), { code: code ?? signal, stderr }));
    });
  });
}
// How long npm's install may take: a slow line's whole download (some 17 MB). npm takes the old package and its commands away before
// it, so that one ended before its time leaves no gallery command at all.
export const INSTALL_LIMIT = 30 * 60_000;
const npmNote = env => path.join(userDirectory("data", { env }), "npm-update.pid");
/** Whether an npm install started here still runs, whoever started it gone since (a terminal closed, an Agent's time limit): a second one in the same folder would spoil both. */
function npmRuns(env) {
  try {
    const pid = Number(readFileSync(npmNote(env), "utf8"));
    if (!(pid > 0) || Date.now() - statSync(npmNote(env)).mtimeMs > INSTALL_LIMIT) return false;
    process.kill(pid, 0);
    return true;
  } catch (error) { return error.code === "EPERM"; }
}
function npmRunner(installed, env) {
  const npm = npmFor(installed, { env });
  return npm && (args => args[0] === "install" ? runNpmOf(npm, args, INSTALL_LIMIT, npmNote(env)) : runNpmOf(npm, args));
}

/** The code npm gave its failure ("EACCES", "ETARGET", "ENOTFOUND"…: its "npm error code X" line), else the process's own, or null. */
const npmCode = error => /^npm (?:error|ERR!) code (\w+)/m.exec(String(error?.stderr ?? ""))?.[1] ?? (typeof error?.code === "string" ? error.code : null);
// npm's folder is another user's (a system-wide Node), or on Windows a file in it is held open. Nothing here asks for more rights.
const REFUSED = new Set(["EACCES", "EPERM", "EBUSY"]);

export async function upgradeNpm({ installed, latest, env, runNpm = npmRunner(installed, env), runNode = execute }) {
  const registry = registryOf(env);
  if (!RELEASED.test(latest) || env.GALLERY_UPDATE_FEED || !registry.startsWith("https://")) return { action: "manual" };
  if (!runNpm) return { action: "no-npm" };
  let global;
  try { global = (await runNpm(["root", "-g"], env)).trim(); } catch (error) { return { action: "no-npm", code: npmCode(error) }; }
  if (!path.isAbsolute(global)) return { action: "wrong-prefix" };
  const root = path.join(global, PACKAGE);
  let there = null;
  try { there = realpathSync(root); } catch {}
  if (there !== installed.root) return { action: "wrong-prefix" };
  const before = wholePackage(root);
  if (!before || compareVersions(latest, before.version) > 0) {
    try {
      // What npm had moved aside when it was stopped half way: an older npm cannot move the half package over it (ENOTEMPTY).
      if (!before) for (const name of await fs.readdir(path.dirname(root))) {
        if (/^\.gallery-\w+$/.test(name)) await fs.rm(path.join(path.dirname(root), name), { recursive: true, force: true }).catch(() => {});
      }
      await runNpm(["install", "-g", PACKAGE + "@" + latest, "--@heycys:registry=" + registry,
        "--ignore-scripts", "--no-fund", "--no-audit"], env);
    } catch (error) {
      const code = npmCode(error);
      return { action: REFUSED.has(code) ? "no-permission" : "install-failed", code, installedVersion: wholePackage(root)?.version ?? null };
    }
  }
  const after = installedPackage(root, "npm");
  if (!after || compareVersions(after.version, latest) < 0) return { action: "verify-failed" };
  // The calling code belongs to the old package. Only the newly installed binary can synchronize its own Skill.
  try {
    const { stdout } = await runNode(process.execPath, [path.join(root, "bin", "gallery.mjs"), "update", "--sync-skills", "--json"],
      { env, windowsHide: true, timeout: 45_000, cwd: os.homedir() });
    const result = JSON.parse(stdout);
    if (result.ok && result.skills?.version === after.version) return { action: "updated", installedVersion: after.version, skills: result.skills };
  } catch {}
  return { action: "sync-pending", installedVersion: after.version };
}

const success = new Set(["checked", "current", "updated", "synced", "desktop-requested", "npx", "dev", "behind"]);

/**
 * What gallery update does, and what it found ({ from, version, action, ok, … }: docs/internals.md says each field). `sync`: the
 * skills alone. `explicitNpm`: npm's copy alone. `check`: the release source asked, nothing changed. `copies`: the copies there are
 * brought to the version of the newer one without asking for a newer release or opening the desktop app (the server's 一键同步), so
 * npm's to the desktop app's, and the skills. With both copies, npm's follows the desktop app: to the release found when the app can
 * go to it too, else to the app's version (the release source silent, or no installer of the new one for this computer yet: npm's alone
 * at a newer version would be two versions again). A copy npm was stopped over half way (its version null) is installed again. What
 * becomes of npm's copy is `npm`, a failure there no hindrance to the rest.
 */
export async function performUpdate({ version, from = distribution, check = false, sync = false, explicitNpm = false, copies = false,
  env = process.env, platform = process.platform, arch = process.arch, discover = installations,
  lookup = updatesOf, open = showDesktop, install = upgradeNpm, synchronize = syncSkills } = {}) {
  const base = { from, version };
  const finish = (action, details = {}) => ({ ...base, ...details, action, ok: success.has(action) && details.npm?.ok !== false });
  const synced = async (copy, action, details = {}) => {
    const skills = await synchronize(copy.version, { env, source: packagedSkill(copy.version, path.join(copy.root, "bin", "gallery.mjs")) });
    return finish(skills.pending.length && (action === "current" || action === "synced") ? "sync-pending" : action, { ...details, skills });
  };
  if (sync) {
    const skills = await synchronize(version, { env });
    return finish(skills.pending.length ? "sync-pending" : "synced", { skills });
  }
  if (from === "dev") return finish("dev");
  const { desktop, npm: global } = discover({ from, version, env, platform, arch });
  const target = !explicitNpm && desktop ? "desktop" : explicitNpm || from === "npm" ? "npm" : from;
  Object.assign(base, { target, desktopVersion: desktop?.version ?? null, npmVersion: global?.version ?? null });
  if (target === "npx") return finish("npx");
  const installed = target === "desktop" ? desktop : global;
  if (!installed) return finish("missing");
  // This very package may be the one npm replaces: the module that writes the skills afterwards is loaded while its file is there.
  if (!check) await import("./skill-write.mjs");

  const have = installed.version ?? "0.0.0"; // npm's copy when it is not installed whole: any version is newer

  // npm's copy brought to version `to` (never a lower one), one npm at a time.
  const bring = async (to) => {
    const done = { version: global.version, to };
    if (global.version && compareVersions(to, global.version) <= 0) return { action: "current", ok: true, ...done };
    if (check) return { action: "behind", ok: true, ...done };
    let outcome;
    try {
      outcome = await withLock(path.join(userDirectory("data", { env }), "npm-update"), () => npmRuns(env) ? { action: "busy" } : install({ installed: global, latest: to, env }));
    } catch (error) { outcome = error?.code === "ELOCKED" ? { action: "busy" } : { action: "install-failed", code: npmCode(error) }; }
    const ok = success.has(outcome.action);
    const now = outcome.installedVersion === undefined ? (ok ? to : global.version) : outcome.installedVersion;
    return { ...outcome, ok, ...done, version: now, ...(ok || ["sync-pending", "busy"].includes(outcome.action) ? {} : { command: "npm i -g " + PACKAGE + "@" + to }) };
  };

  let result = { state: null, latest: null, page: null };
  if (!copies) {
    result = await lookup({ now: true, distribution: target, version: have, env, platform, arch: installed.arch ?? arch });
    Object.assign(base, { current: installed.version, state: result.state, latest: result.latest, page: result.page });
  }
  const answered = ["newer", "latest"].includes(result.state);
  const valid = result.state === "newer" && RELEASED.test(result.latest) && compareVersions(result.latest, have) > 0;

  if (target === "npm") {
    if (copies) return synced(global, "synced");
    if (!answered) return finish(result.state);
    if (check) return finish("checked");
    if (result.state === "latest") return synced(global, "current");
    if (!valid) return finish("verify-failed");
    if (env.GALLERY_UPDATE_FEED) return finish("manual");
    const { action, ok, version: now, to, ...outcome } = await bring(result.latest);
    return finish(action, outcome);
  }

  // The desktop app, and npm's copy beside it: npm's first, for the app's window may restart this very process's Node.
  const npm = global && await bring(valid ? result.latest : desktop.version);
  const details = {};
  if (npm) {
    const { skills, installedVersion, ...outcome } = npm;
    details.npm = outcome;
    details.behind = behindOf({ desktop, npm: outcome });
  }
  if (check) return finish(answered ? "checked" : result.state, details);
  let action = copies ? "synced" : result.state;
  if (result.state === "latest") action = "current";
  if (result.state === "newer") {
    if (!valid) action = "verify-failed";
    else if (env.GALLERY_UPDATE_FEED) action = "manual";
    else {
      try { await open(desktop.exe, result.latest); action = "desktop-requested"; }
      catch { action = "open-failed"; }
    }
  }
  if (!npm && action !== "current" && action !== "synced") return finish(action, details);
  // The skills last, from the newest copy there is now: a newer npm's own command has written them already, but it may know fewer folders.
  const newest = npm?.version && compareVersions(npm.version, desktop.version) > 0 ? { version: npm.version, root: global.root } : desktop;
  const all = await synced(newest, action, details);
  all.skills.updated = [...new Set([...(npm?.skills?.updated ?? []), ...all.skills.updated])];
  all.skills.kept = [...(npm?.skills?.kept ?? []), ...(all.skills.kept ?? [])];
  if (npm?.action === "sync-pending" && !all.skills.pending.length) all.npm = { ...details.npm, action: "updated", ok: true };
  return { ...all, ok: success.has(all.action) && all.npm?.ok !== false };
}

const FAILED = {
  "wrong-prefix": "当前 npm 的全局目录不是装着它的那个（可能有几个 Node，或者是用 Volta 这类工具装的）",
  "verify-failed": "未能确认新版本。请检查 gallery --version", "install-failed": "npm 更新未完成。请检查网络和 npm 日志后重试",
  "no-permission": process.platform === "win32" ? "npm 的全局目录写不进去：没有权限，或者里面有文件正被别的程序占用" : "没有权限写 npm 的全局目录（多半是当初用 sudo 装的，或者 Node 是系统自带的）。Gallery 不会用管理员权限，请照当初安装的办法更新",
  "no-npm": "没找到能运行的 npm", busy: "另一次 npm 更新还在进行，稍后再试", manual: "请从正式发布源手动更新",
};

/** The result in words, for a terminal. */
export function describe(result) {
  const both = Boolean(result.npm);
  // npm's copy the newer one and no installer of its version yet: nothing to run, the app offers it when there is one.
  const level = result.behind?.copy === "desktop" ? "桌面版还没有 " + result.behind.to + " 的安装包，有了以后它自己会提示更新。" : "已是最新版本。";
  const actions = {
    checked: result.state === "newer" ? "发现新版本。运行 gallery update 更新。" : level,
    current: level, updated: "npm 更新完成。", synced: "已检查本机用户 Skill。",
    "desktop-requested": "已请求桌面版打开更新界面。请在桌面版中确认安装，重启后再检查版本。",
    "sync-pending": "部分 Skill 未同步。请检查目录权限后运行 gallery update --sync-skills。",
    "open-failed": "无法打开桌面版。请从设置中检查更新。", missing: "未找到对应的安装，请检查命令路径。",
    noInstaller: "该平台的安装包还未发布，稍后再试。", offline: "无法连接更新源，请检查网络后重试。",
    refused: "更新源暂时限制了检查，请稍后再试。",
    npx: "下次使用 npx -y @heycys/gallery@latest 运行。", dev: "源码版本，请通过源码仓库更新。",
  };
  const failed = ({ action, code, command }) => (code === "ETARGET" ? "npm 的源里还没有这个版本（镜像会晚一些），稍后再试" : FAILED[action]) + (code ? "（" + code + "）" : "") + "。" +
    (command ? (action === "wrong-prefix" ? "请在装它时用的那个环境里运行：" : "也可以在终端里自己运行：") + command : "");
  const was = result.npmVersion ?? "没有装好";
  const npmLine = ({ action, version, to, ...rest }) => ({
    current: "npm 装的 gallery 命令是 " + version + "，不用更新。",
    behind: version ? "npm 装的 gallery 命令是 " + version + "，比 " + to + " 旧。运行 gallery update 一起更新。" : "npm 装的 gallery 命令没有装好（更新停在了一半）。运行 gallery update 重新装好它。",
    updated: "npm 装的 gallery 命令：" + was + " → " + version + "，更新完成。",
    "sync-pending": "npm 装的 gallery 命令：" + was + " → " + version + "，更新完成。",
  })[action] ?? "npm 装的 gallery 命令" + (version ? "还是 " + version : "没有装好") + "，要更新到 " + to + "：" + failed({ action, ...rest });
  const left = result.skills?.left ?? [];
  return [
    result.current && [result.target, result.current, result.state === "newer" && "→ " + result.latest].filter(Boolean).join(" "),
    (both && ["offline", "refused"].includes(result.action) ? "没查到桌面版有没有新版本：" : "") + (actions[result.action] ?? failed(result)),
    both && npmLine(result.npm),
    result.skills?.updated.length && "已更新 " + result.skills.updated.length + " 份 Skill，新开的 Agent 会话生效。",
    ...(result.skills?.kept ?? []).map(each => keptSaid(each) + "。"),
    result.action !== "sync-pending" && result.skills?.pending.length && actions["sync-pending"],
    ...left.map(({ folder, version, why, command }) => "没有动 " + folder + " 的 Skill（" + (version ? "Gallery " + version : "没写版本") + "）：它" +
      ({ git: "在 git 仓库里", link: "是个链接", old: "是最早那种整套工具" }[why] ?? "属于一个项目") + "。要更新的话运行 " + command),
  ].filter(Boolean).join("\n");
}

export async function run(argv, { version }) {
  const { options, positional } = commandArguments({ argv, options: ["--json", "--check", "--npm", "--sync-skills"], values: [] });
  const sync = options.has("--sync-skills"), check = options.has("--check"), explicitNpm = options.has("--npm");
  if (positional.length || (sync && (check || explicitNpm))) throw new UsageError("Use gallery update [--check] [--npm] or gallery update --sync-skills.");
  const result = await performUpdate({ version, sync, check, explicitNpm });
  console.log(options.has("--json") ? JSON.stringify(result) : describe(result));
  if (!result.ok) process.exitCode = 1;
}
