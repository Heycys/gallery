import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { promisify } from "node:util";
import { distribution as here, launcherFile, packageRoot, release } from "./paths.mjs";
import { desktopInstalled, desktopLayout } from "./distribution.mjs";
import { serviceLocation } from "./service-location.mjs";
import { defaultFolderPath } from "./places.mjs";
import { writeAtomic } from "./files.mjs";

const execute = promisify(execFile);
const RUN = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const DEFAULT_NAME = "HeycysGallery";
const DEFAULT_LABEL = "com.heycys.gallery";
// A name a test may give the login item in place of the two above (GALLERY_AUTOSTART_NAME): nothing else is taken for one.
const TEST_NAME = /^GalleryTest[A-Za-z0-9._-]{1,40}$/;
const xml = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]);
const quoted = value => '"' + String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"';
const read = file => fs.readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
const unxml = value => value.replace(/&(lt|gt|quot|apos|amp);/g, (whole, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name]);

/**
 * The name a test gave the login item (env GALLERY_AUTOSTART_NAME), or null: only GalleryTest and 1 to 40 of A-Z a-z 0-9 . _ - is
 * taken, so that a test can try the whole of the item's life on a name that is nobody's (the Windows Run value, the macOS
 * LaunchAgent's label and the file named after it) and never on the real ones; anything else is as if it was not set.
 */
export function autostartName(env = process.env) {
  const name = env?.GALLERY_AUTOSTART_NAME;
  return typeof name === "string" && TEST_NAME.test(name) ? name : null;
}

/** A path as the file system has it (links and junctions followed; for what is not there yet, its nearest folder that is). */
function realPath(file) {
  const rest = [];
  for (let at = path.resolve(file); ;) {
    try { return path.join(realpathSync.native(at), ...rest.reverse()); } catch {
      const parent = path.dirname(at);
      if (parent === at) return path.resolve(file);
      rest.push(path.basename(at));
      at = parent;
    }
  }
}

/**
 * Whether `file` is the system's temporary folder (os.tmpdir(), or `temporary`) or inside it, by real paths: a folder that is
 * reached through a link or a junction, a case of the letters (Windows, macOS) and a short name are the same folder; a folder whose
 * name only begins like it is not inside.
 */
export function inTemporaryFolder(file, temporary = os.tmpdir(), platform = process.platform) {
  const fold = value => platform === "linux" ? value : value.toLowerCase();
  const relative = path.relative(fold(realPath(temporary)), fold(realPath(file)));
  return relative === "" || (relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative));
}

/**
 * The home folder the environment names (USERPROFILE, HOME: os.homedir()) when it is not the one the system knows of the account
 * that is signed in (os.userInfo, which no variable changes); null when they are one folder, or the system names none. A program
 * given another home is a trial of Gallery, wherever its folders are, and the login item is the account's, not that home's.
 */
export function borrowedHome({ home = os.homedir(), account, platform = process.platform } = {}) {
  if (account === undefined) try { account = os.userInfo().homedir; } catch { account = null; }
  if (!home || !account) return null;
  const fold = value => platform === "linux" ? value : value.toLowerCase();
  return fold(realPath(home)) === fold(realPath(account)) ? null : home;
}

/** A Windows command line split into its arguments as a program's C runtime reads it (the reverse of `quoted` above). */
export function argvOf(line) {
  const args = [];
  for (let at = 0; at < line.length;) {
    while (line[at] === " " || line[at] === "\t") at++;
    if (at >= line.length) break;
    let arg = "", quoting = false;
    while (at < line.length && (quoting || (line[at] !== " " && line[at] !== "\t"))) {
      if (line[at] === "\\") {
        let count = 0;
        while (line[at] === "\\") { count++; at++; }
        if (line[at] === '"') { arg += "\\".repeat(count >> 1); if (count & 1) { arg += '"'; at++; } }
        else arg += "\\".repeat(count);
      } else if (line[at] === '"') { quoting = !quoting; at++; }
      else arg += line[at++];
    }
    args.push(arg);
  }
  return args;
}

/**
 * The Node and the gallery launcher a login item runs ({ node, cli }), or null: `script`, the Windows launcher (startup.js: its
 * shell.Run line, ASCII with \\u escapes, a JSON string of the quoted command), or `plist`, the macOS LaunchAgent (its
 * ProgramArguments). What the item says, whichever Gallery wrote it.
 */
export function launchedBy({ script = null, plist = null }) {
  let args = null;
  if (script !== null) {
    const literal = /shell\.Run\(("(?:[^"\\]|\\.)*")/.exec(script)?.[1];
    try { args = literal ? argvOf(JSON.parse(literal)) : null; } catch { args = null; }
  } else if (plist !== null) {
    const list = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1];
    args = list === undefined ? null : [...list.matchAll(/<string>([\s\S]*?)<\/string>/g)].map(match => unxml(match[1]));
  }
  return args && args.length >= 2 && args.at(-2) === "startup" && args.at(-1) === "run" ? { node: args[0], cli: args[1] } : null;
}

/**
 * Whether this Gallery may register the login item: an installed release (`release`) that is the desktop app's
 * (`distribution` "desktop") or a global npm install (`root`, its package's folder, <prefix>/node_modules/@heycys/gallery, not
 * in npm's npx cache), unless GALLERY_NO_AUTOSTART=1. A source checkout, an npx run and a release elsewhere never do. (createStartup
 * adds two more: never the real names for a data folder or launcher in the system's temporary folder, nor with a borrowed home.)
 */
export function startupAvailable({ release: built = release, distribution = here, root = packageRoot, env = process.env } = {}) {
  return Boolean(built) && (distribution === "desktop" || (/[\\/]node_modules[\\/]@heycys[\\/]gallery$/.test(root) && !/(?:^|[\\/])_npx[\\/]/.test(root))) && env.GALLERY_NO_AUTOSTART !== "1";
}

/** The Node the login item runs: the desktop app's own (./distribution.mjs desktopLayout) when it is there, else the one running. */
export function startupNode({ distribution = here, root = packageRoot, platform = process.platform, execPath = process.execPath, exists = existsSync } = {}) {
  const own = distribution === "desktop" ? desktopLayout(root, platform).node : null;
  return own && exists(own) ? own : execPath;
}

// One user-level login item, pointing to the installed CLI. The CLI reuses serverFor's
// single-service lock, saved port and hidden process creation; it never opens a browser.
// No postinstall hook or administrator access. The server's keeper (src/server/supervisor.mjs) starts a
// crashed server again, never a stopped one: gallery stop stays stopped.
// One item for the npm package and the desktop app alike (the user's choice in
// <data>/startup.json, shared): the desktop app's service writes it to run the app's own Node and launcher (`distribution`
// "desktop": ./distribution.mjs desktopLayout), as the npm package's does its own; but the npm package's leaves an item that
// runs a desktop app still there (`installed`: ./distribution.mjs desktopInstalled) as it is, so that the two never write it
// back and forth; and the desktop app's uninstaller takes away the item that runs it (unregister, gallery startup unregister),
// after which the npm package's next service writes its own again (the user's choice being on).
// Three things keep a test (or a probe) from ever touching the real item (it did twice: an installed package tried with folders of its
// own made the person's login item point to a folder that was gone, so that Gallery did not start with the computer): GALLERY_NO_AUTOSTART=1, which every test
// sets, and, for the one that forgot, the default names are never written for a data folder or launcher in the system's temporary
// folder, nor by a Gallery whose home is not the signed-in account's (borrowedHome: a trial kept anywhere else) (`blocked`: nothing registered, changed or taken away, one warning line, the status says not available; a login item
// that points there is never what a person wants). A test that must try the real thing gives the item a name of its own
// (GALLERY_AUTOSTART_NAME=GalleryTest-<anything>, autostartName), which is never turned away and is the only name it touches.
export function createStartup({ platform = process.platform, home = os.homedir(), data = serviceLocation().data,
  workspace = defaultFolderPath(), distribution = here, node = startupNode({ distribution, platform }), cli = launcherFile,
  env = process.env, available = startupAvailable({ distribution, env }),
  installed = desktopInstalled, temporary = os.tmpdir(), borrowed = borrowedHome({ platform }), warn = line => console.warn(line),
  run = (program, args) => execute(program, args, { windowsHide: true, timeout: 10000 }) } = {}) {
  // Cellar upgrades remove the versioned executable recorded by process.execPath.
  if (platform === "darwin") {
    const link = node.replace(/\/Cellar\/node(?:@\d+)?\/[^/]+\/bin\/node$/, "/bin/node");
    try {
      if (link !== node && realpathSync(link) === node) node = link;
    } catch { /* No usable link. Keep the original executable. */ }
  }
  const supported = platform === "win32" || platform === "darwin";
  const testName = autostartName(env);
  const NAME = testName ?? DEFAULT_NAME, LABEL = testName ?? DEFAULT_LABEL;
  const inside = testName ? undefined : [data, cli].find(file => inTemporaryFolder(file, temporary, platform));
  const lent = testName ? null : borrowed;
  const blocked = inside !== undefined || Boolean(lent), usable = available && !blocked;
  const why = inside !== undefined ? `${inside} is in the temporary folder (${temporary})` : `${lent} is not the home folder of the account that is signed in`;
  let warned = false;
  // The one line said when a Gallery that would have registered the item is turned away (once for this one).
  const warnBlocked = () => {
    if (warned) return;
    warned = true;
    warn(`[gallery] login startup: not registered, ${why}; a login item of such a Gallery is never wanted. Nothing was changed.`);
  };
  const settings = path.join(data, "startup.json");
  const script = path.join(data, "startup.js");
  const plist = path.join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
  let queue = Promise.resolve();
  const serial = task => { const next = queue.then(task); queue = next.catch(() => {}); return next; };
  const config = async () => {
    const text = await read(settings);
    const value = text === null ? {} : JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value) || (value.enabled !== undefined && typeof value.enabled !== "boolean")) throw new Error("Invalid Gallery startup settings");
    return { text, value };
  };
  async function registration() {
    if (platform === "darwin") return read(plist);
    if (platform !== "win32") return null;
    try {
      const { stdout } = await run("reg.exe", ["query", RUN, "/v", NAME]);
      return /REG_SZ\s+(.+?)\s*$/m.exec(stdout)?.[1] ?? null;
    } catch (error) { if (error.code === 1) return null; throw error; }
  }
  const command = [path.join(process.env.SystemRoot || "C:\\Windows", "System32", "wscript.exe"), "//B", "//Nologo", script].map(quoted).join(" ");
  const environment = { GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: workspace, GALLERY_NO_BROWSER: "1", GALLERY_NO_UPDATE_CHECK: "1", ...(testName ? { GALLERY_AUTOSTART_NAME: testName } : {}) };
  const windowsScript = `// Gallery login launcher. Window style 0: no console or browser.\nvar shell = new ActiveXObject("WScript.Shell");\nvar env = shell.Environment("Process");\n${Object.entries(environment).map(([key, value]) => `env(${JSON.stringify(key)}) = ${JSON.stringify(value)};`).join("\n")}\nshell.Run(${JSON.stringify([node, cli, "startup", "run"].map(quoted).join(" "))}, 0, false);\n`;
  const macPlist = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array>${[node, cli, "startup", "run"].map(value => `<string>${xml(value)}</string>`).join("")}</array>
<key>RunAtLoad</key><true/>
<key>AbandonProcessGroup</key><true/>
<key>EnvironmentVariables</key><dict>${Object.entries(environment).map(([key, value]) => `<key>${xml(key)}</key><string>${xml(value)}</string>`).join("")}</dict>
<key>StandardOutPath</key><string>${xml(path.join(data, "logs", "startup.log"))}</string>
<key>StandardErrorPath</key><string>${xml(path.join(data, "logs", "startup.log"))}</string>
</dict></plist>\n`;
  const desired = platform === "win32" ? command : macPlist;
  // What the registered item runs ({ node, cli }, launchedBy), or null: on Windows the launcher script its Run value names
  // (another data folder's, it may be), on macOS the LaunchAgent's own arguments.
  async function target(current) {
    if (current === null) return null;
    if (platform === "darwin") return launchedBy({ plist: current });
    const script = argvOf(current).at(-1);
    return script ? launchedBy({ script: await read(script).catch(() => null) ?? "" }) : null;
  }
  const same = (a, b) => typeof a === "string" && typeof b === "string" && (platform === "win32" || platform === "darwin" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
  async function apply(enabled) {
    const current = await registration();
    // An item that runs the desktop app, still installed, is the desktop app's: the npm package's service leaves it.
    if (enabled && distribution !== "desktop" && current !== null) {
      const runs = await target(current);
      if (runs && !same(runs.cli, cli) && installed(runs)) return;
    }
    if (enabled) {
      await fs.mkdir(path.join(data, "logs"), { recursive: true });
      if (platform === "win32") {
        // WSH reads ANSI by default. ASCII Unicode escapes preserve Chinese user paths
        // independently of the machine's active code page.
        const encoded = windowsScript.replace(/[^\x00-\x7f]/g, character => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
        if (await read(script) !== encoded) await writeAtomic(script, encoded);
        if (current !== desired) await run("reg.exe", ["add", RUN, "/v", NAME, "/t", "REG_SZ", "/d", command, "/f"]);
      } else if (current !== desired) {
        await fs.mkdir(path.dirname(plist), { recursive: true });
        await writeAtomic(plist, macPlist);
      }
    } else if (current !== null) {
      if (platform === "win32") await run("reg.exe", ["delete", RUN, "/v", NAME, "/f"]);
      else await fs.unlink(plist);
    }
  }
  async function status() {
    const { value } = await config();
    const installed = supported && usable && await registration() !== null;
    return { supported, available: supported && usable, enabled: Boolean(installed) && value.enabled !== false, requested: value.enabled !== false };
  }
  return {
    status,
    /**
     * The desktop app's uninstaller's (gallery startup unregister): the login item taken away when it runs this Gallery (its
     * launcher, `cli`), left when it runs another; <data>/startup.json (the user's choice) kept. { removed, ...status() }.
     */
    unregister: () => serial(async () => {
      if (!supported || blocked) return { removed: false, ...await status() };
      const current = await registration();
      const runs = await target(current);
      const removed = Boolean(runs) && same(runs.cli, cli);
      if (removed) {
        if (platform === "win32") await run("reg.exe", ["delete", RUN, "/v", NAME, "/f"]);
        else await fs.unlink(plist);
      }
      return { removed, ...await status() };
    }),
    sync: () => serial(async () => {
      if (supported && available && blocked) warnBlocked();
      else if (supported && usable) await apply((await config()).value.enabled !== false);
      return status();
    }),
    set: enabled => serial(async () => {
      if (typeof enabled !== "boolean") throw new Error("enabled must be a boolean");
      if (supported && available && blocked) throw new Error(`Autostart is not registered: ${why}, and a login item of such a Gallery is never wanted`);
      if (!supported || !available) throw new Error("Autostart requires an installed Gallery package on Windows or macOS");
      const { text, value } = await config();
      await fs.mkdir(data, { recursive: true });
      // Persist the user's choice first. A failed OS operation remains retryable, and a
      // disabled choice can never be silently turned back on by the next package update.
      if (!await writeAtomic(settings, JSON.stringify({ ...value, enabled }, null, 2) + "\n", { expect: text })) throw new Error("Startup settings changed; try again");
      await apply(enabled);
      return status();
    }),
  };
}

let manager;
export const startup = () => manager ??= createStartup();
