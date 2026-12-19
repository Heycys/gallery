import { existsSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { desktopInstalled, desktopLayout, distributionOf } from "../shared/distribution.mjs";
import { distribution, packageRoot } from "../shared/paths.mjs";
import { userDirectory } from "../shared/user-directory.mjs";
import { RELEASED } from "../shared/versions.mjs";
import { PACKAGE } from "./updates.mjs";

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

export function installations({ env = process.env, platform = process.platform, home = os.homedir(),
  root = packageRoot, from = distribution, version, arch = process.arch } = {}) {
  const win = platform === "win32";
  const bins = (env.PATH || env.Path || "").split(path.delimiter).map(s => s.replace(/^"|"$/g, "")).filter(path.isAbsolute);
  const hint = read(path.join(userDirectory("data", { env, platform, home }), "desktop", "installation.json"));
  const resources = [
    from === "desktop" && path.dirname(root),
    typeof hint?.resources === "string" && path.isAbsolute(hint.resources) && hint.resources,
    ...(win ? [path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs", "Gallery", "resources")]
      : ["/Applications", path.join(home, "Applications")].map(dir => path.join(dir, "Gallery.app", "Contents", "Resources"))),
    ...bins.filter(dir => /[\\/]resources[\\/]bin$/i.test(dir)).map(dir => path.dirname(dir)),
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

  let npm = from === "npm" ? { root: realpathSync(root), version } : null;
  if (!npm && from !== "dev") {
    // A second copy is information only. Its global prefix is checked with npm itself before any write.
    for (const bin of bins) {
      if (!existsSync(path.join(bin, win ? "gallery.cmd" : "gallery"))) continue;
      npm = installedPackage(path.resolve(bin, ...(win ? [] : ["..", "lib"]), "node_modules", PACKAGE), "npm");
      if (npm) break;
    }
  }
  return { desktop, npm };
}
