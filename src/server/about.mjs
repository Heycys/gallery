import { existsSync } from "node:fs";
import path from "node:path";
import { checkOff, PACKAGE } from "../cli/updates.mjs";
import { desktopLayout } from "../shared/distribution.mjs";
import { WIRE_VERSIONS } from "../shared/embed-wire.mjs";
import { distribution as here, launcherFile, packageRoot } from "../shared/paths.mjs";
import { galleryVersion } from "../shared/preview-server.mjs";
import { serviceLocation } from "../shared/service-location.mjs";

// GET /__gallery/about (src/server/projects.mjs): which Gallery this server is, for the workbench's 设置 › 安装 Skill… and 检查更新…
// and the desktop app's 关于. Read alone, by a
// page of this server (no token: nothing in it is a secret a page of this origin could not read of the workbench's own info).
// docs/internals.md "GET /__gallery/about" says each field.

/** The shape's version: a field is only ever added. */
export const ABOUT_VERSION = 1;

const plain = (word) => /^[\w.:\\/~+@^-]+$/.test(word);
/** A path as a shell command takes it: as it is, or in double quotes when it holds anything but letters, digits and path signs (a space). */
export const shellQuoted = (file) => (plain(file) ? file : `"${file}"`);

/**
 * The command that runs this Gallery's gallery on this machine, as an Agent types it ({ command, path }): `command` the whole of
 * it, ready to type before a subcommand (`<command> skill install --agent claude`); `path` the one file it runs, or null.
 * - desktop: the app's own command by its absolute path (PATH may not have it yet: the plan's 1.3), quoted when it holds a space:
 *   resources\bin\gallery.cmd on Windows, resources/bin/gallery on macOS (./../shared/distribution.mjs desktopLayout); its Node
 *   and launcher (`"<node>" "<launcher>"`) when the app carries no such file.
 * - npm: gallery (the global install put it on PATH).
 * - npx: npx -y @heycys/gallery@^<version> (no gallery is installed).
 * - dev: node "<checkout>/src/cli/bin.mjs".
 */
export function commandOf({ distribution = here, root = packageRoot, platform = process.platform, version = galleryVersion, node = process.execPath, launcher = launcherFile, exists = existsSync } = {}) {
  if (distribution === "desktop") {
    const layout = desktopLayout(root, platform);
    if (exists(layout.command)) return { command: shellQuoted(layout.command), path: layout.command };
    return { command: `${shellQuoted(exists(layout.node) ? layout.node : node)} ${shellQuoted(launcher)}`, path: launcher };
  }
  if (distribution === "npm") return { command: "gallery", path: null };
  if (distribution === "npx") return { command: `npx -y ${PACKAGE}@^${version}`, path: null };
  return { command: `node ${shellQuoted(launcher)}`, path: launcher };
}

/**
 * What GET /__gallery/about answers (`port`: the one the request came in on): { ok, about (ABOUT_VERSION), name, version (this
 * server's Gallery), distribution ("desktop" | "npm" | "npx" | "dev"), release, platform, arch, node (Node's version), command and
 * commandPath (commandOf), package (the package's folder), data (the data folder), port, pid, updates: { source ("github" for the
 * desktop app, whose window asks GitHub's releases itself; "npm"; "none" for npx, which takes the newest itself, and a source
 * checkout), off (GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER set: no check in the background) }, host: { protocols (the
 * embed's protocols this server's panels speak, src/shared/embed-wire.mjs WIRE_VERSIONS: a host's SDK looks for its own, embed/host.mjs) } }.
 */
export function aboutOf({ port = null, distribution = here, env = process.env, platform = process.platform, arch = process.arch, root = packageRoot, version = galleryVersion, data = serviceLocation().data, ...rest } = {}) {
  const { command, path: commandPath } = commandOf({ distribution, root, platform, version, ...rest });
  return {
    ok: true,
    about: ABOUT_VERSION,
    name: "Gallery",
    version,
    distribution,
    release: distribution !== "dev",
    platform,
    arch,
    node: process.versions.node,
    command,
    commandPath,
    package: path.resolve(root),
    data,
    port,
    pid: process.pid,
    updates: { source: distribution === "desktop" ? "github" : distribution === "npm" ? "npm" : "none", off: checkOff(env) },
    host: { protocols: [...WIRE_VERSIONS] },
  };
}
