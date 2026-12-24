import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// How this Gallery came to the machine (its distribution), and where the desktop app keeps its own Node and gallery command.
// Node's modules alone, so that gallery --version (src/cli/updates.mjs) reads it as fast as Node starts.
// - "dev": a source checkout (no release.json beside package.json: npm run dev, node src/cli/bin.mjs).
// - "desktop": the release inside the desktop app (desktop/): its release.json
//   says "distribution": "desktop" (desktop/scripts/stage.mjs writes it as it copies release/npm in).
// - "npx": the release in npm's npx cache (<npm cache>/_npx/<hash>/node_modules/@heycys/gallery), where no gallery command is installed.
// - "npm": any other release (npm i -g: <prefix>/node_modules/@heycys/gallery; the release smoke test's temporary global folder).
// docs/internals.md "Distributions" says what each changes.

/** The distributions, as GET /__gallery/about and gallery open --json say them. */
export const DISTRIBUTIONS = Object.freeze(["desktop", "npm", "npx", "dev"]);

/** What `root`'s release.json says: its parsed object, or null (none, or not JSON). */
export function releaseOf(root) {
  try {
    const value = JSON.parse(readFileSync(path.join(root, "release.json"), "utf8"));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/** Whether `root` is in npm's npx cache. */
export const inNpx = (root) => /(?:^|[\\/])_npx[\\/]/.test(root);

/** The distribution of the package at `root` (the folder of its package.json): one of DISTRIBUTIONS. `release`: whether it is the release build (release.json there). */
export function distributionOf(root, { release = existsSync(path.join(root, "release.json")) } = {}) {
  if (!release) return "dev";
  if (releaseOf(root)?.distribution === "desktop") return "desktop";
  return inNpx(root) ? "npx" : "npm";
}

/**
 * Where the desktop app keeps what it carries beside the release at `root` (its resources/gallery): the folder above it (the
 * app's resources/), its own Node (resources/node/node.exe on Windows, resources/node/bin/node on macOS: the official build, of
 * Electron's Node line) and its gallery command for Agents (resources/bin/: gallery.cmd and gallery.ps1 beside a gallery for
 * Git Bash on Windows; one sh script, gallery, on macOS). Only paths: nothing is read.
 */
export function desktopLayout(root, platform = process.platform) {
  const resources = path.dirname(root);
  const windows = platform === "win32";
  return {
    resources,
    node: windows ? path.join(resources, "node", "node.exe") : path.join(resources, "node", "bin", "node"),
    bin: path.join(resources, "bin"),
    command: path.join(resources, "bin", windows ? "gallery.cmd" : "gallery"),
    launcher: path.join(root, "bin", "gallery.mjs"),
  };
}

/**
 * Where npm puts the `gallery` command of its global package at `root` (<prefix>/node_modules/@heycys/gallery, below lib/ but on
 * Windows). An install takes it away together with the old package and writes it after the new one's last file, so that a package
 * without it is one npm was stopped over. Only a path.
 */
export const npmCommand = (root, platform = process.platform) =>
  platform === "win32" ? path.resolve(root, "..", "..", "..", "gallery.cmd") : path.resolve(root, "..", "..", "..", "..", "bin", "gallery");

/**
 * Whether `cli` (a gallery launcher, <package>/bin/gallery.mjs) is the desktop app's and is there now, with the Node beside it:
 * its package's release.json says "distribution": "desktop", and both files exist. What gallery startup reads of a login item
 * another Gallery registered (src/shared/startup.mjs).
 */
export function desktopInstalled({ node, cli }) {
  if (typeof cli !== "string" || typeof node !== "string" || !cli || !node) return false;
  const root = path.dirname(path.dirname(cli));
  return releaseOf(root)?.distribution === "desktop" && existsSync(cli) && existsSync(node);
}
