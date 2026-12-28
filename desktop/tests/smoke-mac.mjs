#!/usr/bin/env node
// Usage: node desktop/tests/smoke-mac.mjs [--dmg <Gallery-X.Y.Z-arm64.dmg>] [--expect-signed] [--expect-notarized] [--check-update-zip] [--assoc] [--update] [--keep]
//
// The macOS disk image tried the way a person would first meet it, on nothing of the person's: the counterpart of smoke.mjs (the
// Windows installer's), run by the GitHub Actions workflow (.github/workflows/desktop.yml) on each Mac it builds on, and by hand on
// a Mac (docs/desktop.md). It
//   1. mounts the disk image (hdiutil attach, read only, not shown in the Finder) and copies Gallery.app out of it into a temporary
//      folder under ~/Applications for association checks, under the system temp directory otherwise,
//   2. reads the app: its identity and version, the architecture of the app and of the Node it carries, the package's release.json
//      ("distribution": "desktop"), the commands (also through a symbolic link, as the "install the gallery command" menu item makes one),
//      the Electron fuses, the signature (`codesign --verify --deep --strict` must pass; Developer ID, the hardened runtime, the stapled
//      notarization and Gatekeeper's verdict are asked for with --expect-signed and --expect-notarized, else the ad hoc signature of a
//      preview is only reported), and the file types the system offers it for (M1: Info.plist's CFBundleDocumentTypes name exactly the
//      extensions of desktop/main/file-types.json, each an alternate editor, LSHandlerRank Alternate, CFBundleTypeRole Editor, by
//      extension alone: no LSItemContentTypes), and the icons its Info.plist names (each there, and each size as iconutil reads it the
//      drawing of desktop/build),
//   3. starts the app (hidden, quitting by itself once the page is loaded) with four temporary roots and a port of its own, waits for
//      the server to answer, checks the app's log and that the server runs from the app's own Node and outlives the window, then stops it
//      the way an Agent would (`gallery stop`) and looks for what is left,
//   4. on GitHub Actions' Macs (GITHUB_ACTIONS=true) or with --assoc only, since both register the copy with the Mac's Launch Services:
//      M2, the copy registered (lsregister -f): the default program of a .md, a .html and a .csv file is the one it was before
//      (NSWorkspace URLForApplicationToOpenURL, asked through JXA) and Gallery is among the candidates (URLsForApplicationsToOpenURL);
//      M3, files opened as Finder opens them (`open --env … -g -a <the copy>`, the test's environment handed over by --env: skipped,
//      and said, where `open` has no --env): a.md with nothing running (cold), then b.csv and c.jsonl while it runs; each `opened` in
//      the app's log (open (Finder)), one app process, one window with the three tabs (session.json), then it quits (the test's quit
//      file) and the service is stopped; the copy is unregistered again at the end (lsregister -u),
//   5. on GitHub Actions' Macs or with --update: the app's updater with macOS's own (update-run.mjs --app: copies of the app under an
//      identifier of their own, never this one): a download that is cut goes on, macOS installs and starts the newer version, and one
//      signed as another application is refused.
//
// What it never does: show a window or a dialog (GALLERY_DESKTOP_TEST: no window is shown or focused and no move-to-Applications
// question is asked), touch the person's data (the data, assets, documents and system trash folders are temporary, the port is one of
// 12500-12539, never 8080, GALLERY_NO_AUTOSTART keeps the app from making a login item), change a file's default program (M2 checks
// that registering the copy does not), or end a process it did not start.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { asDrawn, iconFiles, readPictures } from "../scripts/mac-icons.mjs";

const desktop = path.resolve(import.meta.dirname, "..");
const metadata = JSON.parse(fs.readFileSync(path.join(desktop, "package.json"), "utf8"));
const flag = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? null : process.argv[at + 1] && !process.argv[at + 1].startsWith("--") ? process.argv[at + 1] : true;
};
if (process.platform !== "darwin") {
  console.log("SKIPPED: this smoke mounts the macOS disk image; the Windows installer's is smoke.mjs.");
  process.exit(0);
}

const architecture = process.arch === "arm64" ? "arm64" : "x64";
const wantedArchs = architecture === "arm64" ? ["arm64"] : ["x86_64"];
const dmg = path.resolve(String(flag("dmg") || path.join(desktop, "dist", `Gallery-${metadata.version}-${architecture}.dmg`)));
if (!fs.existsSync(dmg)) {
  console.error(`smoke-mac: ${dmg} is not there: run \`npm run desktop:build\` first.`);
  process.exit(2);
}
const checkUpdateZip = Boolean(flag("check-update-zip"));
const expectNotarized = Boolean(flag("expect-notarized")) || checkUpdateZip;
const expectSigned = Boolean(flag("expect-signed")) || expectNotarized;
/** M2 and M3 register the copy with Launch Services (lsregister -f, open -a): on GitHub Actions' throwaway Macs, or when asked. */
const assocSteps = Boolean(flag("assoc")) || process.env.GITHUB_ACTIONS === "true";
const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

const failures = [];
const timings = {};
const say = (text) => console.log(text);
const check = (ok, text) => {
  say(`  ${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failures.push(text);
  return ok;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clock = () => Date.now();
const run = (program, args, options = {}) => spawnSync(program, args, { encoding: "utf8", timeout: 120_000, ...options });
const both = (result) => `${result.stdout || ""}${result.stderr || ""}`;
const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const freePort = async (from, to) => {
  for (let port = from; port <= to; port += 1) {
    const free = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.once("error", () => resolve(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error(`no free port in ${from}-${to}`);
};
/** The processes whose command line has `place` in it (as written, or as the file system names it: /var is /private/var on a Mac): [{ pid, command }]. */
const processesWith = (place) => {
  let real = place;
  try { real = fs.realpathSync(place); } catch { /* not there any more: the name as written */ }
  return run("ps", ["-axo", "pid=,command="]).stdout
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .filter((match) => match && (match[2].includes(place) || match[2].includes(real)) && Number(match[1]) !== process.pid)
    .map((match) => ({ pid: Number(match[1]), command: match[2] }));
};

say(`smoke-mac: ${path.basename(dmg)} (${megabytes(fs.statSync(dmg).size)}), this machine is ${process.arch}`);
const base = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-smoke-"));
const mount = path.join(base, "mount");
fs.mkdirSync(mount);
// Test "Open With" from an installed location. Launch Services can register an app
// under the per-user temp directory without offering it in NSWorkspace's results.
const installRoot = assocSteps ? path.join(os.homedir(), "Applications") : base;
if (assocSteps) fs.mkdirSync(installRoot, { recursive: true });
const copy = fs.mkdtempSync(path.join(installRoot, "GallerySmoke-"));
const roots = { data: path.join(base, "data"), assets: path.join(base, "assets"), docs: path.join(base, "docs"), trash: path.join(base, "trash") };
for (const directory of Object.values(roots)) fs.mkdirSync(directory, { recursive: true });
const port = await freePort(12500, 12539);
const env = {
  ...process.env,
  GALLERY_DATA_DIR: roots.data, GALLERY_ASSETS_DIR: roots.assets, GALLERY_DEFAULT_WORKSPACE: roots.docs, GALLERY_SYSTEM_TRASH: roots.trash,
  GALLERY_INSTALLS_HOME: path.join(base, "home"), // ./launch.mjs appEnvironment
  GALLERY_PORT: String(port), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_WELCOME: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_DESKTOP_TEST: "1", GALLERY_DESKTOP_QUIT_AFTER_LOAD: "1",
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.GALLERY_DESKTOP_SHOW;
say(`  temporary folder ${base}, port ${port}`);

const started = []; // process numbers of what this run started: the only things it may end
let mounted = false;
let registered = false; // the copy registered with Launch Services (M2, M3): unregistered at the end
const detach = () => {
  if (!mounted) return;
  let result = run("hdiutil", ["detach", mount]);
  if (result.status !== 0) result = run("hdiutil", ["detach", "-force", mount]);
  if (result.status === 0) mounted = false;
  else say(`  WARNING: the disk image is still mounted at ${mount}: ${both(result).trim()}`);
};
const ask = async (ms = 1500) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/__gallery/workspace/info`, { signal: AbortSignal.timeout(ms) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
};
const waitForServer = async (until, app = null) => {
  let info = null;
  for (const stop = clock() + until; clock() < stop && !info && !(app && app.exit); await sleep(250)) info = await ask(1000);
  return info;
};
const desktopLog = () => { try { return fs.readFileSync(path.join(roots.data, "logs", "desktop.log"), "utf8"); } catch { return ""; } };

process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));
const app = path.join(copy, "Gallery.app");
const contents = path.join(app, "Contents");
const resources = path.join(contents, "Resources");
const nodeBinary = path.join(resources, "node", "bin", "node");
const galleryMjs = path.join(resources, "gallery", "bin", "gallery.mjs");
const gallery = (...args) => run(nodeBinary, [galleryMjs, ...args], { env, timeout: 60_000 });
try {
  // ==== 1. the disk image ========================================================================================================
  say("the disk image");
  if (checkUpdateZip) {
    check(run("codesign", ["--verify", "--strict", dmg]).status === 0, "the disk image has a valid signature");
    check(run("xcrun", ["stapler", "validate", dmg]).status === 0, "the disk image has a notarization ticket");
    check(run("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", dmg]).status === 0, "Gatekeeper accepts the disk image");
  }
  let t = clock();
  const attach = run("hdiutil", ["attach", "-nobrowse", "-readonly", "-noverify", "-noautoopen", "-mountpoint", mount, dmg]);
  mounted = attach.status === 0;
  timings.attach = clock() - t;
  check(attach.status === 0, `hdiutil attach mounted it in ${(timings.attach / 1000).toFixed(1)} s (exit ${attach.status}${attach.status ? `: ${both(attach).trim()}` : ""})`);
  if (!mounted) throw new Error("the disk image did not mount");
  const entries = fs.readdirSync(mount);
  check(entries.includes("Gallery.app"), `the disk image holds Gallery.app (${entries.join(", ")})`);
  let alias = null;
  try { alias = fs.readlinkSync(path.join(mount, "Applications")); } catch { /* none */ }
  check(alias === "/Applications", `and a link to /Applications to drag it onto (${alias ?? "none"})`);
  t = clock();
  const ditto = run("ditto", [path.join(mount, "Gallery.app"), app]);
  timings.copy = clock() - t;
  check(ditto.status === 0 && fs.existsSync(contents), `the app is copied out (ditto, ${(timings.copy / 1000).toFixed(1)} s, exit ${ditto.status})`);
  detach();
  check(!mounted, "the disk image is detached again");

  // ==== 2. the app ===============================================================================================================
  say("the app");
  const plist = JSON.parse(run("plutil", ["-convert", "json", "-o", "-", path.join(contents, "Info.plist")]).stdout || "{}");
  check(plist.CFBundleIdentifier === "com.heycys.gallery", `the bundle identifier is ${plist.CFBundleIdentifier} (wanted com.heycys.gallery)`);
  check(plist.CFBundleShortVersionString === metadata.version, `the version is ${plist.CFBundleShortVersionString} (wanted ${metadata.version})`);
  check(plist.CFBundleName === "Gallery", `the name is ${plist.CFBundleName} (wanted Gallery)`);
  // M1: the file types the system offers Gallery for (docs/desktop.md "Opening files from the system")
  {
    const list = JSON.parse(fs.readFileSync(path.join(desktop, "main", "file-types.json"), "utf8")).map((type) => String(type.ext).replace(/^\./, ""));
    const documentTypes = Array.isArray(plist.CFBundleDocumentTypes) ? plist.CFBundleDocumentTypes : [];
    const declared = documentTypes.flatMap((type) => (Array.isArray(type.CFBundleTypeExtensions) ? type.CFBundleTypeExtensions : []).map((ext) => String(ext).toLowerCase()));
    check(declared.length === new Set(declared).size && [...declared].sort().join(" ") === [...list].sort().join(" "), `M1: Info.plist's CFBundleDocumentTypes name exactly the list's extensions, each once (${declared.join(" ") || "none"}; the list: ${list.join(" ")})`);
    const wrong = documentTypes.filter((type) => type.LSHandlerRank !== "Alternate" || type.CFBundleTypeRole !== "Editor" || type.LSItemContentTypes !== undefined);
    check(documentTypes.length > 0 && !wrong.length, `M1: each of the ${documentTypes.length} is an alternate editor by extension alone (LSHandlerRank Alternate, CFBundleTypeRole Editor, no LSItemContentTypes)${wrong.length ? `: not ${wrong.map((type) => `${type.CFBundleTypeName} ${type.LSHandlerRank}/${type.CFBundleTypeRole}${type.LSItemContentTypes ? " with UTIs" : ""}`).join(", ")}` : ""}`);
  }
  // The app's icon and each file type's, as macOS's own iconutil reads them, against the drawings (scripts/mac-icons.mjs).
  {
    const named = new Set([plist.CFBundleIconFile, ...(plist.CFBundleDocumentTypes ?? []).map((type) => type.CFBundleTypeIconFile)].map((name) => `${String(name).replace(/\.icns$/, "")}.icns`));
    const drawn = new Map(iconFiles().map((file) => [path.basename(file), file]));
    check([...named].sort().join() === [...drawn.keys()].sort().join(), `Info.plist names the ${drawn.size} icons (${[...named].join(" ")})`);
    for (const name of named) {
      let said;
      try { said = `at most ${asDrawn(path.join(resources, name), readPictures(drawn.get(name))).toFixed(1)} of 255 apart`; } catch (error) { said = null; check(false, `${name}: ${error.message}`); }
      if (said) check(true, `${name}: every size is the drawing (${said})`);
    }
  }
  const executableName = plist.CFBundleExecutable || "Gallery";
  const executable = path.join(contents, "MacOS", executableName);
  const archsOf = (file) => run("lipo", ["-archs", file]).stdout.trim().split(/\s+/).filter(Boolean);
  check(wantedArchs.every((each) => archsOf(executable).includes(each)), `the app is built for ${archsOf(executable).join(" ")} (this machine: ${wantedArchs.join(" ")})`);
  check(wantedArchs.every((each) => archsOf(nodeBinary).includes(each)), `the Node it carries is built for ${archsOf(nodeBinary).join(" ")}`);
  const release = (() => { try { return JSON.parse(fs.readFileSync(path.join(resources, "gallery", "release.json"), "utf8")); } catch { return {}; } })();
  check(release.distribution === "desktop" && release.version === metadata.version, `resources/gallery/release.json says version ${release.version}, "distribution": "${release.distribution}" (wanted ${metadata.version}, desktop)`);
  for (const file of ["gallery/bin/gallery.mjs", "gallery/dist/server.mjs", "gallery/web/index.html", "bin/gallery", "node/bin/node"]) check(fs.existsSync(path.join(resources, file)), `the app carries ${file}`);
  for (const file of ["bin/gallery", "node/bin/node"]) {
    let executableBit = false;
    try { fs.accessSync(path.join(resources, file), fs.constants.X_OK); executableBit = true; } catch { /* no */ }
    check(executableBit, `${file} can be run`);
  }
  const nodeVersion = run(nodeBinary, ["--version"]).stdout.trim();
  check(nodeVersion === `v${metadata.galleryDesktop.node}`, `the Node it carries is ${nodeVersion} (wanted v${metadata.galleryDesktop.node})`);
  // The command an Agent runs, by its own path and through a link, which is what "Install the gallery command" makes in /usr/local/bin.
  {
    const command = path.join(resources, "bin", "gallery");
    const direct = run(command, ["--version"], { env, timeout: 60_000 });
    check(direct.status === 0 && direct.stdout.trim() === metadata.version, `${path.relative(contents, command)} --version says ${JSON.stringify((direct.stdout || "").trim())} (exit ${direct.status}; wanted ${metadata.version})`);
    const link = path.join(base, "gallery-link");
    fs.symlinkSync(command, link);
    const linked = run(link, ["--version"], { env, timeout: 60_000 });
    check(linked.status === 0 && linked.stdout.trim() === metadata.version, `the same through a symbolic link says ${JSON.stringify((linked.stdout || "").trim())} (exit ${linked.status})`);
  }
  // The Electron fuses (the dev dependency of desktop/ reads them; not there when `npm run desktop:install` was not run).
  {
    const reader = path.join(desktop, "node_modules", ".bin", "electron-fuses");
    if (fs.existsSync(reader)) {
      const fuses = both(run(reader, ["read", "--app", app]));
      for (const wanted of ["RunAsNode is Disabled", "EnableNodeOptionsEnvironmentVariable is Disabled", "EnableNodeCliInspectArguments is Disabled", "EnableEmbeddedAsarIntegrityValidation is Enabled", "OnlyLoadAppFromAsar is Enabled", "GrantFileProtocolExtraPrivileges is Disabled"]) {
        check(fuses.includes(wanted), `the fuses: ${wanted}`);
      }
    } else say("  note: the fuses were not read (desktop/node_modules is not there)");
  }

  // ==== the signature ============================================================================================================
  say(expectSigned ? `the signature (a Developer ID signature${expectNotarized ? ", notarized and stapled" : ""} is expected)` : "the signature (an unsigned preview: an ad hoc signature is expected)");
  {
    const described = both(run("codesign", ["-dv", "--verbose=4", app]));
    const line = (name) => (new RegExp(`^${name}=(.*)$`, "m").exec(described) || [])[1] ?? null;
    say(`  codesign says: Signature=${line("Signature") ?? "(a real one)"}, Authority=${line("Authority") ?? "none"}, TeamIdentifier=${line("TeamIdentifier") ?? "none"}, flags ${((/flags=(.*)/.exec(described) || [])[1]) ?? "none"}`);
    const verify = run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app]);
    check(verify.status === 0, `codesign --verify --deep --strict passes (exit ${verify.status}${verify.status ? `: ${both(verify).trim().split("\n").slice(-3).join(" | ")}` : ""})`);
    const verifyNode = run("codesign", ["--verify", "--strict", nodeBinary]);
    check(verifyNode.status === 0, `and the Node it carries is signed too (exit ${verifyNode.status})`);
    if (expectSigned) {
      check(/Developer ID Application/.test(described), `signed by a Developer ID Application certificate (${line("Authority") ?? "no authority"})`);
      check(Boolean(line("TeamIdentifier")) && line("TeamIdentifier") !== "not set", `with a team (${line("TeamIdentifier")})`);
      check(/flags=0x[0-9a-f]+\([^)]*runtime/.test(described), "with the hardened runtime");
      const entitlements = both(run("codesign", ["-d", "--entitlements", ":-", nodeBinary]));
      check(entitlements.includes("com.apple.security.cs.allow-jit") && entitlements.includes("com.apple.security.cs.allow-unsigned-executable-memory"), "the Node it carries has the entitlements it runs with under the hardened runtime");
    } else {
      check(line("Signature") === "adhoc", `an unsigned preview carries the ad hoc signature (Signature=${line("Signature") ?? "none"})`);
    }
    if (expectNotarized) {
      if (checkUpdateZip) {
        // Squirrel installs the ZIP's app. Check its seal and compare it with the app we actually start.
        const archive = dmg.replace(/\.dmg$/, ".zip");
        const extracted = path.join(base, "update");
        const unpack = run("ditto", ["-x", "-k", archive, extracted]);
        if (unpack.status !== 0) throw new Error(`could not unpack the update ZIP: ${both(unpack)}`);
        const update = path.join(extracted, "Gallery.app");
        check(fs.readdirSync(extracted).join() === "Gallery.app", "the update contains only Gallery.app");
        check(run("codesign", ["--verify", "--deep", "--strict", update]).status === 0, "the update signature is valid");
        check(run("xcrun", ["stapler", "validate", update]).status === 0, "the update app has a notarization ticket");
        const details = both(run("codesign", ["-dv", "--verbose=4", update]));
        check(Boolean(line("CDHash")) && details.split("\n").includes(`CDHash=${line("CDHash")}`), "the ZIP and disk image have the same signed app");
      }
      const stapled = run("xcrun", ["stapler", "validate", app]);
      check(stapled.status === 0, `the notarization ticket is stapled (xcrun stapler validate, exit ${stapled.status}${stapled.status ? `: ${both(stapled).trim()}` : ""})`);
      const assessed = run("spctl", ["--assess", "--type", "execute", "--verbose=4", app]);
      check(assessed.status === 0 && /Notarized Developer ID/.test(both(assessed)), `Gatekeeper accepts it (spctl: ${both(assessed).trim().replace(/\n/g, "; ")})`);
    } else {
      const assessed = run("spctl", ["--assess", "--type", "execute", "--verbose=4", app]);
      say(`  for the record, Gatekeeper's verdict (not a check here): ${both(assessed).trim().replace(/\n/g, "; ") || `exit ${assessed.status}`}`);
    }
  }

  // ==== 3. start the app =========================================================================================================
  say("start the app (hidden), it quits by itself");
  check(!(await ask()), `nothing answers on ${port} before`);
  t = clock();
  const child = spawn(executable, [], { env, detached: false, stdio: "ignore" });
  started.push(child.pid);
  const state = { exit: null };
  child.on("exit", (code, signal) => { state.exit = { code, signal, at: clock() }; });
  const info = await waitForServer(120_000, state);
  timings.answer = clock() - t;
  check(Boolean(info), `the server answers on ${port} ${(timings.answer / 1000).toFixed(1)} s after the app starts`);
  if (info) {
    started.push(info.server?.pid);
    check(path.resolve(String(info.server?.data)) === path.resolve(roots.data) || fs.realpathSync(String(info.server?.data)) === fs.realpathSync(roots.data), `the server's data folder is the test's (${info.server?.data})`);
    const serverProcess = run("ps", ["-p", String(info.server?.pid), "-o", "command="]).stdout.trim();
    check(serverProcess.includes(nodeBinary) || serverProcess.includes(fs.realpathSync(nodeBinary)), `the server runs on the app's own Node (${serverProcess.slice(0, 140)})`);
  }
  for (const until = clock() + 45_000; clock() < until && !state.exit; await sleep(250));
  timings.exit = state.exit ? state.exit.at - t : null;
  check(Boolean(state.exit), `the app quits by itself ${state.exit ? `${((state.exit.at - t) / 1000).toFixed(1)} s after it started (exit ${state.exit.code ?? state.exit.signal})` : "(it did not within 45 s after the server answered)"}`);
  if (!state.exit) child.kill("SIGKILL");
  const logText = desktopLog();
  check(/did-finish-load/.test(logText), "the window loaded the workbench");
  check(!/uncaughtException|unhandledRejection|renderer gone|showErrorBox/.test(logText), "the app's log has no error");
  if (!/did-finish-load/.test(logText) || /uncaughtException|unhandledRejection|renderer gone|showErrorBox/.test(logText)) say(`  --- desktop.log ---\n${logText.split("\n").map((line) => `  ${line}`).join("\n")}`);
  check(Boolean(await ask()), "the server is still there after the app quit (it is Gallery's, not the window's)");

  // ==== stop it the way an Agent would ==============================================================================================
  say("stop the service, and what is left");
  const stop = gallery("stop");
  check(stop.status === 0 && /Stopped the server/.test(stop.stdout), `gallery stop says ${JSON.stringify((stop.stdout || both(stop)).trim().slice(0, 120))} (exit ${stop.status})`);
  for (const until = clock() + 15_000; clock() < until && (await ask(500)); await sleep(250));
  check(!(await ask(500)), "the server is gone");
  check(!fs.existsSync(path.join(roots.data, "server.json")), "the service took its announcement away (<data>/server.json)");
  await sleep(1000);
  const left = processesWith(copy);
  check(left.length === 0, `nothing runs from the app's folder any more${left.length ? `: ${left.map((each) => `${each.pid} ${each.command.slice(0, 100)}`).join("; ")}` : ""}`);
  check(fs.existsSync(path.join(roots.data, "desktop")) || fs.existsSync(path.join(roots.data, "logs")), "Chromium's and the app's own files are in the data folder");

  // ==== 4. the file types, with Launch Services (M2, M3) =============================================================================
  if (!assocSteps) say("M2, M3 (the copy registered with Launch Services, files opened as Finder opens them): skipped, they register the copy with this Mac's Launch Services; on GitHub Actions they run, elsewhere pass --assoc");
  else {
    say("M2: the copy registered with Launch Services, no default program changed");
    const samples = path.join(base, "samples");
    fs.mkdirSync(samples);
    const sample = (name, body) => { const at = path.join(samples, name); fs.writeFileSync(at, body); return at; };
    const asked = [sample("a.md", "# a\n\na.\n"), sample("a.html", "<!doctype html><title>a</title><p>a</p>\n"), sample("a.csv", "name,n\na,1\n")];
    // NSWorkspace's answer for each file: its default program and the candidates (their bundles' paths)
    const jxa = path.join(base, "programs.js");
    fs.writeFileSync(jxa, [
      "ObjC.import('AppKit');",
      "function run(argv) {",
      "  const workspace = $.NSWorkspace.sharedWorkspace;",
      "  const out = {};",
      "  for (const file of argv) {",
      "    const url = $.NSURL.fileURLWithPath(file);",
      "    const chosen = workspace.URLForApplicationToOpenURL(url);",
      "    const candidates = [];",
      "    try { const list = workspace.URLsForApplicationsToOpenURL(url); for (let i = 0; i < list.count; i += 1) candidates.push(ObjC.unwrap(list.objectAtIndex(i).path)); } catch (error) { candidates.push('error: ' + error); }",
      "    out[file] = { chosen: chosen.isNil() ? null : ObjC.unwrap(chosen.path), candidates };",
      "  }",
      "  return JSON.stringify(out);",
      "}",
    ].join("\n"));
    const programs = () => { const result = run("osascript", ["-l", "JavaScript", jxa, ...asked]); try { return JSON.parse(result.stdout); } catch { return { error: both(result).trim() }; } };
    const real = (at) => { try { return fs.realpathSync(at); } catch { return at; } };
    const ours = real(app);
    const before = programs();
    check(!before.error, `NSWorkspace answers (JXA): ${asked.map((file) => `${path.basename(file)} → ${before[file]?.chosen ?? "none"}`).join(", ") || before.error}`);
    const registering = fs.existsSync(LSREGISTER) ? run(LSREGISTER, ["-f", app]) : { status: "missing", stdout: "", stderr: LSREGISTER };
    registered = registering.status === 0;
    check(registered, `lsregister -f registered the copy (exit ${registering.status}${registering.status ? `: ${both(registering).trim()}` : ""})`);
    let after = programs();
    for (const until = clock() + 15_000; clock() < until && !asked.every((file) => (after[file]?.candidates ?? []).some((each) => real(each) === ours)); await sleep(500)) after = programs();
    for (const file of asked) {
      const name = path.basename(file);
      check((after[file]?.chosen ?? null) === (before[file]?.chosen ?? null), `M2: ${name}'s default program is the one it was (${before[file]?.chosen ?? "none"} → ${after[file]?.chosen ?? "none"}${real(after[file]?.chosen ?? "") === ours ? ": Gallery became it" : ""})`);
      const candidates = after[file]?.candidates ?? [];
      const present = candidates.some((each) => real(each) === ours);
      check(present, `M2: Gallery is among ${name}'s candidates (${candidates.length} of them)`);
      if (!present) {
        const matches = candidates.filter((entry) => /gallery\.app|^error:/i.test(entry));
        say(`  M2: Gallery candidates: ${matches.join(", ") || "none"}; wanted ${ours}`);
      }
    }

    say("M3: files opened as Finder opens them (open -a), cold and while it runs");
    const help = both(run("open", ["-h"]));
    if (!help.includes("--env")) say("  M3: skipped: this Mac's open has no --env (the test's environment cannot be handed to the app it starts)");
    else {
      const quitFile = path.join(base, "quit");
      const handed = { ...env, GALLERY_DESKTOP_TEST_QUIT: quitFile };
      delete handed.GALLERY_DESKTOP_QUIT_AFTER_LOAD;
      const envArgs = Object.entries(handed).filter(([name]) => name.startsWith("GALLERY_")).flatMap(([name, value]) => ["--env", `${name}=${value}`]);
      const opening = (files) => run("open", [...envArgs, "-g", "-a", app, ...files]);
      const mark = desktopLog().length;
      const since = () => desktopLog().slice(mark);
      const opened = (files) => files.every((each) => since().includes(`/${path.basename(each)} opened`));
      const until = async (test, ms) => { for (const end = clock() + ms; clock() < end; await sleep(250)) { if (await test()) return true; } return false; };
      const mainProcesses = () => processesWith(path.join(copy, "Gallery.app", "Contents", "MacOS"));
      const docs = [sample("a.md", "# a\n\na.\n"), sample("b.csv", "name,n\nb,2\n"), sample("c.jsonl", '{"name":"c"}\n')];
      check(!(await ask()), `nothing answers on ${port} before`);
      const cold = opening([docs[0]]);
      check(cold.status === 0, `open --env … -g -a Gallery.app a.md (exit ${cold.status}${cold.status ? `: ${both(cold).trim()}` : ""})`);
      check(await until(() => opened([docs[0]]), 120_000), "M3: a.md opened, the app cold (open (Finder))");
      const startLines = since().split("\n").filter((line) => line.includes("start: Gallery desktop"));
      check(startLines.length === 1 && startLines[0].includes("packaged true") && startLines[0].includes("testing"), `the app started once, with the test's environment (${(startLines[0] ?? "no start line").replace(/^.*?start: /, "").slice(0, 160)})`);
      for (const pid of mainProcesses().map((each) => each.pid)) started.push(pid);
      const info = await ask();
      if (info?.server?.pid) started.push(info.server.pid);
      const warm = opening(docs.slice(1));
      check(warm.status === 0, `open … -a Gallery.app b.csv c.jsonl while it runs (exit ${warm.status})`);
      check(await until(() => opened(docs), 60_000), `M3: b.csv and c.jsonl opened (${docs.filter((each) => since().includes(`/${path.basename(each)} opened`)).length} of 3 in the log)`);
      check(since().split("\n").filter((line) => line.includes("start: Gallery desktop")).length === 1 && mainProcesses().length === 1, `one app process (${mainProcesses().map((each) => each.pid).join(", ") || "none"})`);
      const sessionFile = path.join(roots.data, "desktop", "session.json");
      const tabs = () => { try { return (JSON.parse(fs.readFileSync(sessionFile, "utf8")).windows ?? []).map((each) => (each.tabs?.tabs ?? []).map((tab) => tab.title ?? "")); } catch { return []; } };
      check(await until(() => tabs().length === 1 && ["a.md", "b.csv", "c.jsonl"].every((name) => tabs()[0].includes(name)), 30_000), `M3: one window with the three tabs (session.json: ${JSON.stringify(tabs())})`);
      fs.writeFileSync(quitFile, "quit");
      check(await until(() => mainProcesses().length === 0, 15_000), "M3: the app quit (the test's quit file)");
      const stopped = gallery("stop");
      check(stopped.status === 0, `gallery stop (exit ${stopped.status})`);
      for (const end = clock() + 15_000; clock() < end && (await ask(500)); await sleep(250));
      const errors = since().split("\n").filter((line) => /uncaughtException|unhandledRejection|renderer gone|showErrorBox/.test(line));
      check(!errors.length, `M3: the app's log has no error${errors.length ? ` (${errors.slice(0, 3).join(" | ").slice(0, 300)})` : ""}`);
      if (errors.length || !opened(docs)) say(`  --- desktop.log, from M3 ---\n${since().split("\n").map((line) => `  ${line}`).join("\n")}`);
      await sleep(1000);
      const leftNow = processesWith(copy);
      check(leftNow.length === 0, `nothing runs from the app's folder any more${leftNow.length ? `: ${leftNow.map((each) => `${each.pid} ${each.command.slice(0, 100)}`).join("; ")}` : ""}`);
    }
  }

  // ==== 5. an update, by Squirrel.Mac ===============================================================================================
  if (process.env.GITHUB_ACTIONS === "true" || flag("update")) {
    say("an update, downloaded by the app and installed by macOS");
    const update = run(process.execPath, [path.join(desktop, "tests", "update-run.mjs"), "--app", app], { env, timeout: 900_000 });
    say(both(update).trimEnd());
    check(update.status === 0, `update-run.mjs --app (exit ${update.status ?? update.signal})`);
  }
} catch (error) {
  failures.push(`the smoke itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  // What is left of this run, ended by its number or its folder; the disk image let go of; the folder removed.
  for (const pid of started.filter(Number.isInteger)) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
  for (const each of processesWith(copy)) { try { process.kill(each.pid, "SIGKILL"); } catch { /* gone */ } }
  if (assocSteps && fs.existsSync(LSREGISTER) && fs.existsSync(app)) {
    // open -a registers the copy too: unregistered whether or not lsregister -f ran
    const unregistering = run(LSREGISTER, ["-u", app]);
    say(`  the copy unregistered from Launch Services (lsregister -u, exit ${unregistering.status}${registered ? "" : "; it was registered by open -a, if at all"})`);
  }
  detach();
  if (!flag("keep")) {
    for (const directory of [copy, base]) {
      for (let attempt = 0; attempt < 5 && fs.existsSync(directory); attempt += 1) {
        try { fs.rmSync(directory, { recursive: true, force: true }); } catch { await sleep(1000); }
      }
      if (fs.existsSync(directory)) failures.push(`could not remove test folder: ${directory}`);
    }
  }
}
say(`times: attach ${timings.attach ? (timings.attach / 1000).toFixed(1) : "never"} s, copy ${timings.copy ? (timings.copy / 1000).toFixed(1) : "never"} s, server answered ${timings.answer ? (timings.answer / 1000).toFixed(1) : "never"} s after the app started, app quit ${timings.exit ? (timings.exit / 1000).toFixed(1) : "never"} s after`);
say(failures.length ? `smoke-mac: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "smoke-mac: all passed");
process.exit(failures.length ? 1 : 0);
