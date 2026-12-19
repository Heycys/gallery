import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { withLock } from "../shared/file-lock.mjs";
import { distribution } from "../shared/paths.mjs";
import { userDirectory } from "../shared/user-directory.mjs";
import { compareVersions, RELEASED } from "../shared/versions.mjs";
import { updatesOf } from "../server/update-check.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";
import { installations, installedPackage } from "./update-target.mjs";
import { followSkills, packagedSkill, skillScan, PACKAGE, registryOf } from "./updates.mjs";

const execute = promisify(execFile);

// May be invoked by the packaged desktop on startup, with no network and no agent discovery/install.
export async function syncSkills(version, { env = process.env, cwd = process.cwd(), source = packagedSkill(version) } = {}) {
  const { states } = skillScan(version, { env, cwd });
  const changed = await followSkills(states, version, { source });
  const pending = skillScan(version, { env, cwd }).states.filter(item => item.older && !item.project);
  const folders = list => list.map(item => item.folder);
  return { version, updated: folders(changed), skipped: folders(states.filter(item => item.project || !item.older)), pending: folders(pending) };
}

async function showDesktop(exe, latest) {
  await new Promise((resolve, reject) => {
    const child = spawn(exe, ["--gallery-update=" + latest], { detached: true, stdio: "ignore", cwd: os.homedir() });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

// No shell, no sudo, no local project .npmrc. Resolve Windows npm via its JS entry point.
async function npm(args, env) {
  const options = { cwd: os.homedir(), env, windowsHide: true, timeout: 180_000 };
  if (process.platform !== "win32") return (await execute("npm", args, options)).stdout;
  const bins = [...(env.PATH || env.Path || "").split(";"), path.dirname(process.execPath)];
  const cli = bins.map(dir => dir.replace(/^"|"$/g, "")).filter(path.isAbsolute)
    .map(dir => path.join(dir, "node_modules", "npm", "bin", "npm-cli.js")).find(file => existsSync(file));
  if (!cli) throw new Error("npm unavailable");
  return (await execute(process.execPath, [cli, ...args], options)).stdout;
}

export async function upgradeNpm({ installed, latest, env, runNpm = npm, runNode = execute }) {
  const registry = registryOf(env);
  if (!RELEASED.test(latest) || env.GALLERY_UPDATE_FEED || !registry.startsWith("https://")) return { action: "manual" };
  const global = (await runNpm(["root", "-g"], env)).trim();
  if (!path.isAbsolute(global)) return { action: "wrong-prefix" };
  const root = path.join(global, PACKAGE);
  const before = installedPackage(root, "npm");
  if (!before || before.root !== installed.root) return { action: "wrong-prefix" };
  if (compareVersions(latest, before.version) > 0) {
    await runNpm(["install", "-g", PACKAGE + "@" + latest, "--@heycys:registry=" + registry,
      "--ignore-scripts", "--no-fund", "--no-audit"], env);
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

const success = new Set(["checked", "current", "updated", "synced", "desktop-requested", "npx", "dev"]);
export async function performUpdate({ version, from = distribution, check = false, sync = false, explicitNpm = false,
  env = process.env, platform = process.platform, arch = process.arch, discover = installations,
  lookup = updatesOf, open = showDesktop, install = upgradeNpm, synchronize = syncSkills } = {}) {
  const base = { from, version };
  const finish = (action, details) => ({ ...base, ...details, action, ok: success.has(action) });
  const refresh = async (action) => {
    const skills = await synchronize(version, { env });
    return finish(skills.pending.length ? "sync-pending" : action, { skills });
  };
  if (sync) return refresh("synced");
  if (from === "dev") return finish("dev");
  const { desktop, npm: global } = discover({ from, version, env, platform, arch });
  const target = !explicitNpm && desktop ? "desktop" : explicitNpm || from === "npm" ? "npm" : from;
  Object.assign(base, { target, desktopVersion: desktop?.version ?? null, npmVersion: global?.version ?? null });
  if (target === "npx") return finish("npx");
  const installed = target === "desktop" ? desktop : global;
  if (!installed) return finish("missing");
  const result = await lookup({ now: true, distribution: target, version: installed.version, env, platform, arch: installed.arch ?? arch });
  Object.assign(base, { current: installed.version, state: result.state, latest: result.latest, page: result.page });
  if (!["newer", "latest"].includes(result.state)) return finish(result.state);
  if (check) return finish("checked");
  if (result.state === "latest") {
    // A global command may be older than the desktop. Read the chosen release's matching files directly.
    if (target === from && installed.version === version) return refresh("current");
    const skills = await synchronize(installed.version, { env, source: packagedSkill(installed.version, path.join(installed.root, "bin", "gallery.mjs")) });
    return finish(skills.pending.length ? "sync-pending" : "current", { skills });
  }
  if (!RELEASED.test(result.latest) || compareVersions(result.latest, installed.version) <= 0) return finish("verify-failed");
  if (env.GALLERY_UPDATE_FEED) return finish("manual");
  if (target === "desktop") {
    try { await open(desktop.exe, result.latest); return finish("desktop-requested"); }
    catch { return finish("open-failed"); }
  }
  try {
    const outcome = await withLock(path.join(userDirectory("data", { env }), "npm-update"),
      () => install({ installed, latest: result.latest, env }));
    return finish(outcome.action, outcome);
  } catch { return finish("install-failed"); }
}

function describe(result) {
  const actions = {
    checked: result.state === "newer" ? "发现新版本。运行 gallery update 更新。" : "已是最新版本。",
    current: "已是最新版本。", updated: "npm 更新完成。", synced: "已检查本机用户 Skill。",
    "desktop-requested": "已请求桌面版打开更新界面。请在桌面版中确认安装，重启后再检查版本。",
    "sync-pending": "部分 Skill 未同步。请检查目录权限后运行 gallery update --sync-skills。",
    "wrong-prefix": "当前 npm 全局目录和这个 Gallery 不匹配。请检查 npm root -g 和 gallery 的位置。",
    "verify-failed": "未能确认新版本。请检查 gallery --version。", "install-failed": "npm 更新未完成。请检查网络、目录权限和 npm 日志后重试。",
    "open-failed": "无法打开桌面版。请从设置中检查更新。", missing: "未找到对应的安装，请检查命令路径。",
    noInstaller: "该平台的安装包还未发布，稍后再试。", offline: "无法连接更新源，请检查网络后重试。",
    refused: "更新源暂时限制了检查，请稍后再试。", manual: "请从正式发布源手动更新。",
    npx: "下次使用 npx -y @heycys/gallery@latest 运行。", dev: "源码版本，请通过源码仓库更新。",
  };
  return [
    result.current && [result.target, result.current, result.state === "newer" && "→ " + result.latest].filter(Boolean).join(" "),
    actions[result.action], result.desktopVersion && result.npmVersion && result.target === "desktop" && "全局 npm 保持原样。单独更新它可运行 gallery update --npm。",
    result.skills?.updated.length && "已更新 " + result.skills.updated.length + " 份 Skill，新开的 Agent 会话生效。",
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
