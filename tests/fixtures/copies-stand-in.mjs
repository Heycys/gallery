import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { desktopLayout } from "../../src/shared/distribution.mjs";

// A computer made up in a folder, for the tests of 设置 › 关于 Gallery's 一键同步 (tests/unit/copies.mjs, the scenario copiesInStep of
// tests/browser/scenarios/about-cards.mjs): the desktop app as it is installed, npm's global gallery, Agents' skills, and an npm of
// the test's own, a script that answers `npm root -g` and writes what `npm install -g @heycys/gallery@<version>` would. The server is
// kept to it by `env` (GALLERY_INSTALLS_HOME), so that this machine's own copies, skills and npm are never looked at or run.
// Windows and macOS, the systems with a desktop app.

const PACKAGE = "@heycys/gallery";
const win = process.platform === "win32";

export function standInCopies(home) {
  const write = (file, data = "") => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
  };
  const skillText = (version) => `---\nname: gallery\n---\n\nThis skill is Gallery ${version}'s.\n`;
  const files = (version, distribution) => ({
    "package.json": JSON.stringify({ name: PACKAGE, version }),
    "release.json": JSON.stringify({ version, distribution }),
    // What `gallery update --sync-skills --json` of that copy answers: the skills are the desktop app's to write here.
    "bin/gallery.mjs": `console.log(JSON.stringify({ ok: true, skills: { version: ${JSON.stringify(version)}, updated: [], skipped: [], pending: [], left: [] } }));\n`,
    "skill/SKILL.md": skillText(version),
  });
  const packaged = (folder, version, distribution) => {
    for (const [name, text] of Object.entries(files(version, distribution))) write(path.join(folder, name), text);
  };
  const app = win ? path.join(home, "AppData", "Local", "Programs", "Gallery") : path.join(home, "Applications", "Gallery.app", "Contents");
  const desktop = path.join(app, win ? "resources" : "Resources", "gallery");
  const prefix = win ? path.join(home, "AppData", "Roaming", "npm") : path.join(home, ".npm-global");
  const modules = win ? path.join(prefix, "node_modules") : path.join(prefix, "lib", "node_modules");
  const npm = path.join(modules, ...PACKAGE.split("/"));
  const command = path.join(prefix, ...(win ? ["gallery.cmd"] : ["bin", "gallery"]));
  const script = path.join(modules, "npm", "bin", "npm-cli.js");
  const mode = path.join(home, "npm-mode.json"), hold = path.join(home, "npm-hold"), calls = path.join(home, "npm-calls.jsonl");
  write(script, `const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");
if (args[0] === "root") console.log(${JSON.stringify(modules)});
if (args[0] === "install") (async () => {
  while (fs.existsSync(${JSON.stringify(hold)})) await new Promise((resolve) => setTimeout(resolve, 50));
  const { fail, remove, cut } = JSON.parse(fs.readFileSync(${JSON.stringify(mode)}, "utf8"));
  const to = args.find((each) => each.startsWith("${PACKAGE}@")).slice(${PACKAGE.length + 1});
  if (remove || cut) for (const each of ${JSON.stringify([npm, command])}) fs.rmSync(each, { recursive: true, force: true });
  if (cut) {
    // As npm stands when it is ended in the middle of its download: some of the new package's files, and no command yet.
    fs.mkdirSync(path.join(${JSON.stringify(npm)}, "bin"), { recursive: true });
    fs.writeFileSync(path.join(${JSON.stringify(npm)}, "package.json"), JSON.stringify({ name: "${PACKAGE}", version: to }));
    fs.writeFileSync(path.join(${JSON.stringify(npm)}, "release.json"), JSON.stringify({ version: to, distribution: "npm" }));
    fs.writeFileSync(path.join(${JSON.stringify(npm)}, "bin", "gallery.mjs"), 'import("../dist/cli.mjs"); // version: ""');
    process.exit(1);
  }
  if (fail) {
    console.error("npm error code " + fail);
    process.exit(1);
  }
  for (const [name, text] of Object.entries(${JSON.stringify(files("{to}", "npm"))})) {
    fs.mkdirSync(path.dirname(path.join(${JSON.stringify(npm)}, name)), { recursive: true });
    fs.writeFileSync(path.join(${JSON.stringify(npm)}, name), text.replaceAll("{to}", to));
  }
  fs.writeFileSync(${JSON.stringify(command)}, "");
})();
`);
  if (!win) {
    write(path.join(prefix, "bin", "npm"), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    chmodSync(path.join(prefix, "bin", "npm"), 0o755);
  }
  const skill = (tool) => path.join(home, tool, "skills", "gallery");
  return {
    env: { GALLERY_INSTALLS_HOME: home, HOME: home, USERPROFILE: home, APPDATA: path.join(home, "AppData", "Roaming"), LOCALAPPDATA: path.join(home, "AppData", "Local") },
    /** The computer as it stands: the versions of the two copies (null: none) and of each tool's skill ({ ".factory": "0.4.1" }). */
    set({ desktop: app054 = null, npm: installed = null, skills = {} } = {}) {
      for (const each of [desktop, npm, command]) rmSync(each, { recursive: true, force: true });
      if (app054) {
        const { node } = desktopLayout(desktop, process.platform);
        packaged(desktop, app054, "desktop");
        write(node);
        write(win ? path.join(app, "Gallery.exe") : path.join(app, "MacOS", "Gallery"));
      }
      if (installed) {
        packaged(npm, installed, "npm");
        write(command);
      }
      for (const [tool, version] of Object.entries(skills)) write(path.join(skill(tool), "SKILL.md"), skillText(version));
    },
    /** How npm's install ends: well, with an npm error code (`fail`), its package gone (`remove`), or itself ended half way (`cut`); `held`: it waits for release(). */
    npm({ fail = null, remove = false, cut = false, held = false } = {}) {
      write(mode, { fail, remove, cut });
      if (held) write(hold);
      else rmSync(hold, { force: true });
    },
    release: () => rmSync(hold, { force: true }),
    /** What npm was run with, one line each: ["root", "-g"], ["install", "-g", …]. */
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
    npmVersion: () => (existsSync(npm) ? JSON.parse(readFileSync(path.join(npm, "package.json"), "utf8")).version : null),
    skillFolder: skill,
    skillVersion: (tool) => /Gallery (\S+)'s/.exec(readFileSync(path.join(skill(tool), "SKILL.md"), "utf8"))?.[1] ?? null,
  };
}
