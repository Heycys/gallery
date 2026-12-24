import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { buildLauncher, CHECK_CODE, CHECK_WORD, compilerPath, LAUNCHER, launcherRuns, versionSource } from "../../desktop/scripts/build-launcher.mjs";

// GalleryOpen.exe (desktop/launcher/, docs/desktop.md "The launcher"): what Windows runs to open a file with Gallery. Held here: the message
// it gives the Gallery that runs is byte for byte what Chromium's own second start sends (read back as Chromium reads it, by the test),
// its quoting is what Windows' own CommandLineToArgvW reads whole, its data folder is the app's (paths.cjs); and whatever does not go
// that way starts the Gallery.exe beside it with the words it was given. The Gallery.exe is a stand-in of the test's own
// (tests/fixtures/desktop-launcher/), every run has the test's data folder and its own LOCALAPPDATA: nothing here can reach a Gallery that runs on this
// machine. desktop/main/opener.cjs (what the app does when the launcher is gone) is run on stand-ins of reg.exe and PowerShell on any
// system. The real app and the real shell are desktop/tests/launcher.mjs's and assoc-shell.mjs's.

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const paths = require("../../desktop/main/paths.cjs");
const opener = require("../../desktop/main/opener.cjs");
const desktopPackage = JSON.parse(read("desktop/package.json"));
const source = read("desktop/launcher/GalleryOpen.cs");

// ---------- what must say the same in several places ----------
assert.equal(LAUNCHER, "GalleryOpen.exe");
assert.equal(opener.OPENER, LAUNCHER, "the app looks for the launcher by its name");
assert.ok(source.includes(`CheckWord = "${CHECK_WORD}"`) && source.includes(`CheckCode = ${CHECK_CODE};`), "the question the build and the installer ask, and its answer");
const helper = read("desktop/nsis/gallery-installer.ps1");
assert.ok(helper.includes(`$OpenerName = '${LAUNCHER}'`) && helper.includes(`$file, '${CHECK_WORD}'`) && helper.includes(`ExitCode -ne ${CHECK_CODE}`), "…the installer's helper asks the same");
assert.match(source, /UserData\(Variable\("GALLERY_DATA_DIR"\), Variable\("LOCALAPPDATA"\), Variable\("USERPROFILE"\)/);
assert.ok(source.includes('App = "Gallery.exe"') && YAML.parse(read("desktop/electron-builder.yml")).productName === "Gallery", "the app beside it is <productName>.exe");
// Chromium answers a message it cannot read as if it had taken it, so the bytes must be right for the Electron the app carries. A new
// Electron: read its chrome/browser/win/chrome_process_finder.cc and process_singleton_win.cc (Electron's patch among them), run
// desktop/tests/launcher.mjs on it, then change this line.
assert.equal(desktopPackage.devDependencies.electron, "45.7.0", "the launcher's message was read, and tried, at this version of Electron");
const builder = YAML.parse(read("desktop/electron-builder.yml"));
assert.deepEqual(builder.win.extraFiles, [{ from: `stage/launcher/${LAUNCHER}`, to: LAUNCHER }], "the installer puts it beside Gallery.exe (the app's own folder, whose .exe files electron-builder signs), on Windows only");
assert.ok(!builder.extraFiles && !(builder.win.signExts ?? []).some((each) => LAUNCHER.endsWith(each.replace(/^!/, ""))), "nothing keeps it from being signed with the app");
const manifest = read("desktop/launcher/GalleryOpen.manifest");
assert.ok(manifest.includes('level="asInvoker"') && manifest.includes("PerMonitorV2") && manifest.includes("8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a"), "no elevation asked, high DPI, Windows 10 and later");
for (const word of ["System.Net", "System.IO", "File.", "Registry", "Socket", "WebRequest"]) assert.ok(!source.includes(word), `the launcher reads and writes nothing, reaches nothing: ${word}`);

// ---------- the build script ----------
assert.equal(compilerPath({ platform: "darwin", exists: () => true }), null, "no compiler but Windows'");
assert.equal(compilerPath({ platform: "win32", systemRoot: "W:\\Win", exists: (file) => file.includes("Framework64") }), "W:\\Win\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe", "the one the .NET Framework carries, by its whole path");
assert.equal(compilerPath({ platform: "win32", exists: () => false }), null);
assert.throws(() => buildLauncher({ out: "x.exe", version: "1.2.3", csc: null }), /built on Windows/, "without it the build says so");
const said = versionSource({ version: "1.2.3-beta.1", company: 'A "quoted" \\ name' });
assert.ok(said.includes('AssemblyTitle("Gallery")') && said.includes('AssemblyProduct("Gallery")'), "Windows names a program by its description: Gallery, not the file's name");
assert.ok(said.includes('AssemblyFileVersion("1.2.3.0")') && said.includes('AssemblyInformationalVersion("1.2.3-beta.1")') && said.includes('AssemblyCompany("A \\"quoted\\" \\\\ name")'));
assert.throws(() => versionSource({ version: "x", company: "" }), /Not a version/);

// ---------- the app, when the launcher is gone (opener.cjs) ----------
const exe = "D:\\装 的\\Gallery\\Gallery.exe";
assert.equal(opener.openerOf(exe), "D:\\装 的\\Gallery\\GalleryOpen.exe");
assert.equal(opener.openerOf(""), "");
{
  const runs = [];
  const system = (answers) => (file, args, options, done) => { runs.push({ file, args, options }); const [error, text] = answers[path.win32.basename(file)]; done(error ? new Error(error) : null, text); };
  const mend = (options) => { runs.length = 0; return opener.mendOpener({ exe, progId: "HeycysGallery.md", systemRoot: "C:\\Windows", exists: () => false, env: { KEPT: "1" }, ...options }); };
  const query = '\r\nHKEY_CURRENT_USER\\…\\command\r\n    (默认)    REG_SZ    "D:\\?? ??\\Gallery\\GalleryOpen.exe" -- "%1"\r\n';
  const looked = [];
  assert.equal(await mend({ exists: (file) => { looked.push(file); return true; }, execFile: system({}) }), "there");
  assert.deepEqual([looked, runs.length], [[opener.openerOf(exe)], 0], "the launcher in its place: one look at the disk, nothing run");
  for (const [name, answer] of [["no registration", ["exit 1", ""]], ["Gallery.exe registered", [null, query.replace("GalleryOpen", "Gallery")]], ["another program", [null, '    (Default)    REG_SZ    "C:\\NotGalleryOpen.exe" "%1"']]]) {
    assert.equal(await mend({ execFile: system({ "reg.exe": answer }) }), "not registered", name);
    assert.equal(runs.length, 1, `${name}: only asked`);
  }
  assert.deepEqual([runs[0].file, runs[0].args], ["C:\\Windows\\System32\\reg.exe", ["query", "HKCU\\Software\\Classes\\HeycysGallery.md\\shell\\open\\command", "/ve"]], "reg.exe by its whole path, a question");
  const lines = [];
  assert.equal(await mend({ execFile: system({ "reg.exe": [null, query], "powershell.exe": [null, "associations: no x\r\nassociations: 13 of 13 commands set again, run by y\r\n"] }), log: (line) => lines.push(line) }), "mended");
  assert.equal(runs[1].file, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  assert.deepEqual(runs[1].args.slice(-4), ["-File", "D:\\装 的\\Gallery\\resources\\installer\\gallery-installer.ps1", "-Action", "AssocCommands"], "the installer's own helper, the one action that only sets commands");
  assert.deepEqual([runs[1].options.env, runs[1].options.windowsHide], [{ KEPT: "1", GALLERY_EXE: exe }, true], "told which install, and no key but the person's own");
  assert.match(lines.join("\n"), /^opener: GalleryOpen\.exe is gone: files are opened by the app itself again: associations: 13 of 13/);
  assert.equal(await mend({ root: "Software\\Test", execFile: system({ "reg.exe": [null, query], "powershell.exe": ["exit 1", "no"] }), log: (line) => lines.push(line) }), "failed");
  assert.equal(runs[1].options.env.GALLERY_INSTALLER_CLASSES_KEY, "Software\\Test", "a test's key is the helper's too");
  assert.match(lines.at(-1), /NOT opened/);
  assert.equal(await mend({ execFile: () => { throw new Error("cannot start"); } }), "not registered", "nothing to ask with: nothing done");
  // Who looks: the installed app on Windows; while testing only on a test's key.
  const watch = (options) => { const timer = opener.watchOpener({ platform: "win32", packaged: true, exe, progId: "HeycysGallery.md", after: 1e6, ...options }); if (timer) clearTimeout(timer); return Boolean(timer); };
  assert.deepEqual([watch({}), watch({ platform: "darwin" }), watch({ packaged: false }), watch({ test: true }), watch({ test: true, root: "Software\\Test" }), watch({ progId: undefined })], [true, false, false, false, true, false]);
}

// ---------- the launcher itself (Windows, with the compiler it is built with) ----------
if (!compilerPath()) console.log(`desktop-launcher: the launcher itself skipped (${process.platform === "win32" ? "no .NET Framework 4 compiler here" : "not Windows"})`);
else {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-launcher-unit-")));
  const fixtures = path.join(root, "tests", "fixtures", "desktop-launcher");
  const started = new Set();
  const utf16 = (text) => Buffer.from(text, "utf16le");
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    // Two installs, one in a folder with a space and Chinese in its name; the stand-in is each one's Gallery.exe.
    const install = path.join(scratch, "装 的 Gallery");
    const elsewhere = path.join(scratch, "elsewhere");
    const launcher = path.join(install, LAUNCHER);
    const app = path.join(install, "Gallery.exe");
    const { bytes } = buildLauncher({ out: launcher, version: desktopPackage.version, company: desktopPackage.author });
    assert.deepEqual(fs.readdirSync(install), [LAUNCHER], "the build leaves the program and nothing beside it");
    const compile = (out, name, more = []) => buildLauncher({ out, version: "0.0.1", sources: [path.join(fixtures, `${name}.cs`), ...more], main: name, target: "exe" });
    compile(app, "StandIn");
    fs.mkdirSync(elsewhere);
    fs.copyFileSync(app, path.join(elsewhere, "Gallery.exe"));
    const harness = path.join(scratch, "words.exe");
    compile(harness, "Words");

    // ---- the file: a 64-bit Windows program (no console), small, named Gallery ----
    const file = fs.readFileSync(launcher);
    const header = file.readUInt32LE(0x3c);
    assert.deepEqual([file.toString("latin1", header, header + 4), file.readUInt16LE(header + 4), file.readUInt16LE(header + 24), file.readUInt16LE(header + 24 + 68)], ["PE\0\0", 0x8664, 0x20b, 2], "x64, and a Windows program: no console window");
    const property = (name) => { const at = file.indexOf(utf16(`${name}\0`)); let from = at + utf16(`${name}\0`).length; while (file.readUInt16LE(from) === 0) from += 2; let to = from; while (file.readUInt16LE(to) !== 0) to += 2; return file.toString("utf16le", from, to); };
    assert.deepEqual(["FileDescription", "ProductName", "FileVersion", "ProductVersion", "CompanyName"].map(property), ["Gallery", "Gallery", `${desktopPackage.version}.0`, desktopPackage.version, desktopPackage.author]);
    assert.ok(file.includes(fs.readFileSync(path.join(root, "desktop", "build", "icon.ico")).subarray(6 + 9 * 16, 6 + 9 * 16 + 4000)), "the app's icon is in it");
    assert.ok(bytes < 200_000, `${bytes} bytes`);
    assert.equal(launcherRuns(launcher), true, "--gallery-open-check: 64");

    // ---- its words, asked of its own functions ----
    const field = (text) => (text === null ? "-" : utf16(text).toString("base64"));
    const ask = (questions) => {
      const run = spawnSync(harness, [], { input: questions.map(([what, ...given]) => [what, ...given.map(field)].join(" ")).join("\n") + "\n", encoding: "latin1", windowsHide: true });
      assert.equal(run.status, 0, run.stderr);
      const answers = run.stdout.replace(/\r?\n$/, "").split(/\r?\n/).map((line) => (line === "null" ? null : line === "=" ? [] : line.slice(2).split(" ").map((each) => Buffer.from(each, "base64").toString("utf16le"))));
      assert.equal(answers.length, questions.length);
      return answers;
    };
    const ODD = [
      "D:\\文件夹\\说明.md", "D:\\with space\\a b.md", "D:\\100% & %USERNAME% %1 ^ ! ' ` $x (1) [2] {3};,=+@~#\\a&b.md", "\\\\server\\share\\文 件.md", "D:\\a\\-dash.md", "D:\\emoji 😀\\é ü.md",
      `D:\\${"很长的文件夹名\\".repeat(200)}a.md`, "D:/forward/slash.md", "D:\\ends in backslashes\\\\", "D:\\", 'a quote " in it', 'slashes then a quote \\\\" and \\"', "tab\there", "relative.md", "",
    ];
    const lines = ask(ODD.map((word) => ["line", app, word])).map(([line]) => line);
    ask(lines.map((line) => ["parse", line])).forEach((words, at) => assert.deepEqual(words, [app, "--", ODD[at]], `Windows reads the line back whole: ${ODD[at].slice(0, 60)}`));
    assert.equal(lines[1], `"${app}" -- "D:\\with space\\a b.md"`);
    assert.equal(lines[8], `"${app}" -- "D:\\ends in backslashes\\\\\\\\"`, "backslashes before the closing quote are doubled");
    const [several] = ask([["line", app, "D:\\a 1.md", "D:\\b.csv"]]);
    assert.deepEqual(several, [`"${app}" -- "D:\\a 1.md" "D:\\b.csv"`]);

    const FILES = [
      [["--", "D:\\a b.md"], ["D:\\a b.md"]], [["--", "D:\\a.md", "-b.md", "--"], ["D:\\a.md", "-b.md", "--"]], [["--", "/x.md"], ["/x.md"]], [["D:\\a.md"], ["D:\\a.md"]], [["a.md", "b.md"], ["a.md", "b.md"]], [["--", "\\\\server\\share\\a.md"], ["\\\\server\\share\\a.md"]],
      [[], null], [["--"], null], [["--gallery-update=1.2.3"], null], [["-x", "--", "D:\\a.md"], null], [["D:\\a.md", "--flag"], null], [["/x.md"], null], [["--", ""], null], [["--", 'C:"'], null], [["--", " a.md"], null], [["--", "D:\\a\u3000"], null], [["--", "C:a.md"], null], [["--", "C:"], null],
    ];
    ask(FILES.map(([words]) => ["files", ...words])).forEach((answer, at) => assert.deepEqual(answer, FILES[at][1], `the files of ${JSON.stringify(FILES[at][0])}`));
    const TAILS = [['"C:\\a b\\x.exe" -- "%1"', '-- "%1"'], ["C:\\x.exe  a  b ", "a  b "], ['"C:\\x.exe"', ""], ["x.exe", ""], ['C:\\"a b"\\x.exe\t"c d"', '"c d"'], ["", ""]];
    ask(TAILS.map(([line]) => ["tail", line])).forEach((answer, at) => assert.deepEqual(answer, [TAILS[at][1]], `what follows the program in ${TAILS[at][0]}`));

    // The data folder: paths.cjs' own answer for the same environment (Node's path, on this Windows), or none (then Gallery.exe is started).
    const cwd = path.join(scratch, "a folder");
    fs.mkdirSync(cwd);
    const appData = (env) => { const before = process.cwd(); process.chdir(cwd); try { return paths.appFiles(paths.dataDirectory({ env, platform: "win32", home: env.USERPROFILE })).userData; } finally { process.chdir(before); } };
    const FOLDERS = [
      { GALLERY_DATA_DIR: "D:\\数 据" }, { GALLERY_DATA_DIR: "D:/a//b/./c/../d/" }, { GALLERY_DATA_DIR: "d:\\" }, { GALLERY_DATA_DIR: "relative\\x" }, { GALLERY_DATA_DIR: "..\\up" }, { GALLERY_DATA_DIR: "\\from the root" }, { GALLERY_DATA_DIR: "\\\\server\\share\\x\\.." },
      { GALLERY_DATA_DIR: "\\\\server\\share\\数据" }, { GALLERY_DATA_DIR: "D:\\a\\..\\..\\.." }, { LOCALAPPDATA: "D:\\用户\\某人\\Local" }, { LOCALAPPDATA: "D:\\some one\\Local\\" }, { USERPROFILE: "D:\\some one" }, { GALLERY_DATA_DIR: "D:\\x", LOCALAPPDATA: "C:\\y" },
    ];
    ask(FOLDERS.map((env) => ["data", env.GALLERY_DATA_DIR ?? null, env.LOCALAPPDATA ?? null, env.USERPROFILE ?? null, cwd]))
      .forEach((answer, at) => assert.deepEqual(answer, [appData(FOLDERS[at])], `the data folder of ${JSON.stringify(FOLDERS[at])}`));
    assert.deepEqual(ask([["data", "C:x", null, null, cwd], ["data", null, null, null, cwd]]), [null, null], "a folder only the program knows, and no environment at all: none");
    assert.deepEqual(ask([["message", "D:\\a", '"x" -- "y"']]), [["START\0D:\\a\0\"x\" -- \"y\"\0"]]);

    // ---- run, as Windows runs it: a whole command line ----
    const data = path.join(scratch, "data");
    const title = path.join(data, "desktop");
    const own = path.join(scratch, "local"); // LOCALAPPDATA: never this machine's own
    let turn = 0;
    /** Runs the launcher (`line` what follows the program); { code, ms, app } — `app` what the stand-in said of how it was started. */
    const open = async (line, { env = {}, program = launcher, expectStart = false } = {}) => {
      const record = path.join(scratch, `started-${turn += 1}`);
      const at = Date.now();
      const code = await new Promise((resolve, reject) => {
        const child = spawn(program, [line], { cwd, windowsVerbatimArguments: true, argv0: `"${program}"`, windowsHide: true, stdio: "ignore", env: { ...process.env, LOCALAPPDATA: own, GALLERY_DATA_DIR: data, GALLERY_DESKTOP_TEST: "1", GALLERY_STANDIN_RECORD: record, ...env } });
        child.on("error", reject);
        child.on("exit", resolve);
      });
      const ms = Date.now() - at;
      for (const until = Date.now() + (expectStart ? 15_000 : 300); Date.now() < until && !fs.existsSync(record); await sleep(25));
      if (expectStart) await sleep(50);
      const [run, more] = fs.existsSync(record) ? fs.readFileSync(record, "utf8").trim().split("\n") : [];
      assert.equal(more, undefined, "Gallery.exe is started once");
      const [commandLine, folder, dataFolder] = run ? run.split(" ").map((each) => Buffer.from(each, "base64").toString("utf16le")) : [];
      return { code, ms, app: run ? { commandLine, folder, dataFolder } : null };
    };
    /** The stand-in as the app that runs: { messages(), stop() }. */
    const serve = async (how, { program = app, name = title } = {}) => {
      const record = path.join(scratch, `messages-${turn += 1}`);
      const child = spawn(program, ["serve", name, record, how], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, LOCALAPPDATA: own } });
      started.add(child);
      await new Promise((resolve, reject) => { child.stdout.once("data", resolve); child.once("exit", (code) => reject(new Error(`the stand-in ended (${code})`))); });
      child.removeAllListeners("exit");
      return {
        messages: () => (fs.existsSync(record) ? fs.readFileSync(record, "utf8").trim().split("\n").map((line) => Buffer.from(line, "base64")) : []),
        stop: () => new Promise((resolve) => { child.once("exit", resolve); child.stdin.end(); }),
      };
    };
    /** The message read as Chromium 156 with Electron 45's patch reads it (process_singleton_win.cc ParseCommandLine). */
    const readMessage = (bytes) => {
      assert.ok(bytes.length >= 7 * 2 && bytes.length % 2 === 0, "long enough, and whole UTF-16 units");
      const text = bytes.toString("utf16le");
      const first = text.indexOf("\0"), second = text.indexOf("\0", first + 1), third = text.indexOf("\0", second + 1), fourth = text.indexOf("\0", third + 1);
      assert.ok(first > 0 && second > first && third > second && first !== text.length - 1, "four parts");
      assert.equal(text.slice(0, first), "START");
      return { folder: text.slice(first + 1, second), commandLine: text.slice(second + 1, third), additional: fourth < 0 ? "" : text.slice(third + 1, fourth), rest: text.length - 1 - (fourth < 0 ? third : fourth) };
    };
    const handed = (bytes, words, label) => {
      const message = readMessage(bytes);
      assert.deepEqual([message.folder, message.additional, message.rest], [cwd, "", 0], `${label}: the folder it was run in, no additional data (the app reads argv), nothing after`);
      assert.deepEqual(ask([["parse", message.commandLine]])[0], [app, "--", ...words], `${label}: the command line of a second start of the app on those files`);
    };
    const fell = (result, line, label) => {
      assert.ok(result.app, `${label}: Gallery.exe was started`);
      assert.deepEqual(result.app, { commandLine: `"${app}"${line ? ` ${line}` : ""}`, folder: cwd, dataFolder: result.app.dataFolder }, `${label}: with the very words, in the same folder`);
      assert.equal(result.code, 0, `${label}: and the launcher ended well`);
    };
    const line = '-- "D:\\文 件\\a & b 100%.md"';
    const word = "D:\\文 件\\a & b 100%.md";

    // Handed over
    let running = await serve("take");
    let result = await open(line);
    assert.deepEqual([result.code, result.app], [0, null], "the Gallery that runs took it: nothing started");
    const times = [result.ms];
    handed(running.messages()[0], [word], "one file");
    const long = `D:\\${"很长的文件夹名\\".repeat(200)}长 a.md`;
    const MORE = [
      [`-- "${long}"`, [long], {}], ['-- "D:\\1 a.md" "D:\\2.csv"', ["D:\\1 a.md", "D:\\2.csv"], {}], ['"D:\\by hand.md"', ["D:\\by hand.md"], {}], ["-- relative.md", ["relative.md"], {}], ['-- "\\\\server\\share\\a b.md"', ["\\\\server\\share\\a b.md"], {}],
      [line, [word], { GALLERY_DATA_DIR: `${data.toUpperCase().replaceAll("\\", "/")}/x/../` }], // the same folder, written another way
      [line, [word], { GALLERY_DATA_DIR: "..\\data" }], // from the folder it is run in, as the app reads it
    ];
    for (const [given, words, env] of MORE) {
      const count = running.messages().length;
      result = await open(given, { env });
      times.push(result.ms);
      assert.deepEqual([result.code, result.app], [0, null], `${given.slice(0, 60)}: taken`);
      handed(running.messages()[count], words, given.slice(0, 60));
    }
    // The same install by another name of its folder (a junction): the same Gallery.exe on the disk.
    const junction = path.join(scratch, "junction");
    fs.symlinkSync(install, junction, "junction");
    let count = running.messages().length;
    result = await open(line, { program: path.join(junction, LAUNCHER) });
    assert.deepEqual([result.code, result.app, running.messages().length], [0, null, count + 1], "started through a junction: the same install");
    // Another program's window of the same name, found first or last: never given anything, and this install's is.
    const other = await serve("take", { program: path.join(elsewhere, "Gallery.exe") });
    count = running.messages().length;
    result = await open(line);
    assert.deepEqual([result.app, running.messages().length, other.messages().length], [null, count + 1, 0], "two windows of one name: the one of this install");
    // Words it does not take, though the app runs: Gallery.exe reads them itself.
    count = running.messages().length;
    for (const given of ["", "--", "--gallery-update=1.2.3", '--x -- "D:\\a.md"', "-dash.md", '-- "C:\\"', '-- "D:\\a.md "', '-- "D:\\a.md" "C:b.md"', '-- "a\\"b.md"', '--x  "a"b"c.md"  d ']) {
      fell(await open(given, { expectStart: true }), given, `words not its own (${given || "none"})`);
    }
    assert.equal(running.messages().length, count, "…and nothing of them was sent");
    await running.stop();

    // Not handed over
    fell(await open(line, { expectStart: true }), line, "the window is another install's");
    assert.equal(other.messages().length, 0, "…which was given nothing");
    await other.stop();
    result = await open(line, { expectStart: true });
    fell(result, line, "nothing runs");
    assert.equal(result.app.dataFolder, data, "…in the same environment");
    running = await serve("take", { name: path.join(scratch, "data 2", "desktop") });
    fell(await open(line, { expectStart: true }), line, "Gallery runs on another data folder");
    assert.equal(running.messages().length, 0);
    await running.stop();
    running = await serve("refuse");
    fell(await open(line, { expectStart: true }), line, "the app is quitting (it answers 0)");
    assert.equal(running.messages().length, 1);
    await running.stop();
    running = await serve("hang");
    result = await open(line, { expectStart: true });
    fell(result, line, "the app does not answer");
    assert.ok(result.ms >= 1400 && result.ms < 9000, `…given up in ${result.ms} ms (1.5 s is the wait)`);
    await running.stop();
    // The default data folder: %LOCALAPPDATA%\gallery (the test's own)
    running = await serve("take", { name: path.join(own, "gallery", "desktop") });
    result = await open(line, { env: { GALLERY_DATA_DIR: "" } });
    assert.deepEqual([result.code, result.app, running.messages().length], [0, null, 1], "no GALLERY_DATA_DIR: %LOCALAPPDATA%\\gallery");
    await running.stop();
    // Gallery.exe is gone too: said by the exit code (a person is told in a message, never while testing)
    const alone = path.join(scratch, "alone", LAUNCHER);
    fs.mkdirSync(path.dirname(alone));
    fs.copyFileSync(launcher, alone);
    result = await open(line, { program: alone });
    assert.deepEqual([result.code, result.app], [1, null]);
    console.log(`desktop-launcher: ${bytes} bytes; handed over in ${times.join(", ")} ms`);
  } finally {
    for (const child of started) child.kill();
    await sleep(200);
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
console.log("desktop-launcher: ok");
