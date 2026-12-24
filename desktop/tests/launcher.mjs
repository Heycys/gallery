#!/usr/bin/env node
// Usage: node desktop/tests/launcher.mjs [--keep]
//
// GalleryOpen.exe, what Windows runs to open a file with Gallery (docs/desktop.md "The launcher"), on the packaged app
// (desktop/dist/win-unpacked: `npm run dist:dir --prefix desktop`), Windows only. The app is run from a copy of the run's own (hard links
// where the disk allows, in a folder with a space and Chinese in its name), so that its launcher can be taken away; the file types are
// registered by the installer's helper in a key of the run's own (GALLERY_INSTALLER_CLASSES_KEY). Raise Electron only with this test
// run on it: the app answers a message it cannot read as if it had taken it.
//   cold     the launcher with a file, nothing running: it starts Gallery.exe with the same words, which opens the file;
//   hand     the app open: the launcher hands a file over itself (`second start: handed over`, no Gallery.exe started) and it opens; odd
//            names, a name from its own folder, several files at once; each launcher ends well, in how long;
//   app      a second Gallery.exe hands its file over as it always did (its own message carries more: both are read);
//   words    the launcher with no file: Gallery.exe is started, which brings the app forward as a second start;
//   gone     the launcher deleted: at its next start the app has the commands set to Gallery.exe itself (opener.cjs), so files open;
// and: no window of the app on the screen, no error in its log, the person's own registration of .md as it was.
// Everything has the test's roots (launch.mjs): the launcher started without them would speak to the person's own Gallery. Its port is one
// of 13540-13559 (GALLERY_LAUNCHER_PORTS=<from>-<to> moves it).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { alive, appEnvironment, appProcesses, checker, cleanUp, clock, desktop, flag, freePort, logged, sleep, testRoots, visibleWindows, windows } from "./launch.mjs";

if (!windows) {
  console.log("SKIPPED: the launcher is Windows' only.");
  process.exit(0);
}
const unpacked = path.join(desktop, "dist", "win-unpacked");
for (const name of ["Gallery.exe", "GalleryOpen.exe"]) {
  if (!fs.existsSync(path.join(unpacked, name))) {
    console.error(`launcher: ${path.join(unpacked, name)} is not there: run \`node desktop/scripts/stage.mjs\` and \`npm run dist:dir --prefix desktop\` first.`);
    process.exit(2);
  }
}
const { failures, check } = checker();
const say = (text) => console.log(text);
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_LAUNCHER_PORTS ?? "") ?? [null, 13540, 13559]).slice(1).map(Number);
const roots = testRoots("gallery-desktop-launcher-");
const port = await freePort(portsFrom, portsTo);
const keyName = `Software\\GalleryLauncherTest-${process.pid}-${Date.now()}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_INSTALLER_CLASSES_KEY: keyName } });
const started = new Set();
const visible = [];
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const starts = () => (logText().match(/ start: Gallery desktop /g) ?? []).length;
const deleteKey = () => spawnSync("reg", ["delete", `HKCU\\${keyName}`, "/f"], { windowsHide: true, stdio: "ignore" });
process.on("exit", deleteKey);
process.on("SIGINT", () => process.exit(130));
const commandIn = (root) => spawnSync("reg", ["query", `HKCU\\${root}\\Classes\\HeycysGallery.md\\shell\\open\\command`, "/ve"], { encoding: "latin1", windowsHide: true }).stdout ?? "";
const theirs = commandIn("Software");

// ---- the install of the run's own ----
const install = path.join(roots.base, "装 的 Gallery");
const app = { kind: "packaged", program: path.join(install, "Gallery.exe"), programArgs: [], node: path.join(install, "resources", "node", "node.exe"), cli: path.join(install, "resources", "gallery", "bin", "gallery.mjs") };
const opener = path.join(install, "GalleryOpen.exe");
const copy = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) { copy(source, target); continue; }
    try { fs.linkSync(source, target); } catch { fs.copyFileSync(source, target); }
  }
};
copy(unpacked, install);
say(`launcher: ${app.program}\n  port ${port}, the run's key HKCU\\${keyName}`);

const outside = path.join(roots.base, "别 处");
fs.mkdirSync(outside);
const file = (name) => { const at = path.join(outside, name); fs.writeFileSync(at, `# ${name}\n\n${name}。\n`); return at; };
/** Runs `program` with `words`; resolves once it ended to { code, ms }. */
const run = (program, words, cwd = outside) => new Promise((resolve) => {
  const at = clock();
  const child = spawn(program, words, { cwd, env, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  const late = setTimeout(() => { resolve({ code: "running", ms: clock() - at }); }, 30_000);
  child.on("error", (error) => { clearTimeout(late); resolve({ code: error.code, ms: clock() - at }); });
  child.on("exit", (code) => { clearTimeout(late); started.delete(child.pid); resolve({ code, ms: clock() - at }); });
});
const helper = (action) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(install, "resources", "installer", "gallery-installer.ps1"), "-Action", action], { env: { ...env, GALLERY_EXE: app.program, GALLERY_ASSOC_TYPES: path.join(install, "resources", "installer", "file-types.json"), GALLERY_INSTALLER_LANG: "zh" }, encoding: "utf8", windowsHide: true, timeout: 120_000 });
/** The app that started last: its number, from its log; undefined when none did. */
const appPid = () => { const said = [...logText().matchAll(/ start: Gallery desktop .*?\bpid (\d+)/g)].at(-1); return said ? Number(said[1]) : undefined; };
const quit = async (pid) => {
  fs.writeFileSync(quitFile, "quit");
  for (const until = clock() + 15_000; clock() < until && alive(pid); await sleep(50));
  fs.rmSync(quitFile, { force: true });
  return !alive(pid);
};
const opened = (how, name, mark = 0) => logged(logFile, (text) => text.slice(mark).includes(`open (${how}): ${name} opened`), 60_000);

try {
  const added = helper("AssocAdd");
  check(added.status === 0 && commandIn(keyName).includes(`\\GalleryOpen.exe" -- "%1"`), `the file types registered in the run's key run the launcher (${`${added.stdout}${added.stderr}`.trim().split(/\r?\n/).at(-1)})`);

  say("cold: nothing runs");
  const first = file("冷启动 a & b.md");
  let ended = await run(opener, ["--", first]);
  check(ended.code === 0, `the launcher ended by itself (exit ${ended.code}, ${ended.ms} ms)`);
  check(await logged(logFile, (text) => text.includes(" start: Gallery desktop "), 60_000), "it started Gallery.exe");
  const pid = appPid();
  started.add(pid);
  check(logText().includes(`packaged true, pid ${pid}, testing) data ${roots.data}`) && appProcesses(app.program, [first]).includes(pid), `…the one beside it, with the file, in the same environment (pid ${pid})`);
  if (!check(await opened("command line", first), "…which opened the file")) throw new Error("the app did not open the first file");
  visible.push(...visibleWindows([pid]));

  say("hand: the app is open");
  await sleep(1500);
  const times = [];
  const HANDED = [
    ["one file", ["二.md"]], ["an odd name", ["带 空格 & 'x' ^ ! 100% %USERNAME% %1.md"]], ["several at once", ["三 1.md", "三 2.md", "三 3.md"]],
  ];
  for (const [label, names] of HANDED) {
    const files = names.map(file);
    const mark = logText().length;
    ended = await run(opener, ["--", ...files]);
    times.push(ended.ms);
    check(ended.code === 0, `${label}: the launcher ended by itself (exit ${ended.code}, ${ended.ms} ms)`);
    check(await logged(logFile, (text) => text.slice(mark).includes(`second start: handed over, ${files.length} file(s): ${files.join(", ")}`)), `${label}: handed over whole`);
    let all = true;
    for (const each of files) all = (await opened("second start", each, mark)) && all;
    check(all, `${label}: opened`);
  }
  {
    const near = file("就在这里.md");
    const mark = logText().length;
    await run(opener, [path.basename(near)]);
    check(await opened("second start", near, mark), "a name from the folder it is run in, no --: opened as that folder's file");
  }
  check(starts() === 1, `no second Gallery.exe was started for any of them (${starts()} start in the log)`);

  say("app: a second Gallery.exe");
  {
    const mark = logText().length;
    const other = file("第二个.md");
    ended = await run(app.program, ["--", other]);
    check(ended.code === 0 && (await opened("second start", other, mark)) && starts() === 2, `hands its file over as before (exit ${ended.code}, ${ended.ms} ms; the launcher: ${times.join(", ")} ms)`);
  }

  say("words: the launcher with no file");
  {
    const mark = logText().length;
    ended = await run(opener, []);
    check(ended.code === 0 && (await logged(logFile, (text) => /second start: handed over$/m.test(text.slice(mark)))) && starts() === 3, "starts Gallery.exe, which the app that runs hears as a second start with no file");
  }
  visible.push(...visibleWindows([pid]));
  check(!logText().includes("opener:"), "with the launcher in its place the app says nothing of it");
  check(alive(pid) && (await quit(pid)), "the app ran all the while, and quits");

  say("gone: the launcher deleted");
  fs.rmSync(opener);
  const before = starts();
  const child = spawn(app.program, [], { env, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  check(await logged(logFile, (text) => text.includes("opener: GalleryOpen.exe is gone: files are opened by the app itself again: "), 90_000), `the app has the commands set at its next start (${(logText().match(/opener: .*/g) ?? []).at(-1)})`);
  check(starts() === before + 1 && commandIn(keyName).includes(`\\Gallery.exe" -- "%1"`) && !commandIn(keyName).includes("GalleryOpen"), "the file types run Gallery.exe itself");
  visible.push(...visibleWindows([child.pid]));
  check(await quit(child.pid), "the app quits");
  const removed = helper("AssocRemove");
  check(removed.status === 0 && !commandIn(keyName).trim(), "and an uninstall takes the registration away");

  check(visible.length === 0, `no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  const errors = logText().split(/\r?\n/).filter((line) => /uncaughtException|unhandledRejection|showErrorBox|page gone/.test(line));
  check(!errors.length, `the app's log has no error${errors.length ? ` (${errors.slice(0, 3).join(" | ").slice(0, 400)})` : ""}`);
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}\n${logText().split("\n").slice(-20).join("\n")}`);
} finally {
  await cleanUp({ started, app, env, roots, marks: [roots.base], keep: Boolean(flag("keep")), say });
  deleteKey();
  check(commandIn("Software") === theirs, "the person's own registration of .md is as it was");
}
say(failures.length ? `launcher: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "launcher: all passed");
process.exit(failures.length ? 1 : 0);
