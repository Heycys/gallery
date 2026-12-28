#!/usr/bin/env node
// Usage: node desktop/tests/assoc-shell.mjs [--keep]
//
// The file types' registration tried the way the system uses it (docs/desktop.md "Opening files from the system"), on Windows and on
// the packaged app only (desktop/dist/win-unpacked: the command a registration runs is the launcher's beside Gallery.exe,
// `"<folder>\GalleryOpen.exe" -- "%1"`, docs/desktop.md "The launcher", which speaks to no development Electron). The installer's helper the app carries (resources/installer/gallery-installer.ps1, AssocAdd, with the list
// it carries) registers the app at desktop/dist/win-unpacked/Gallery.exe in a key of the run's own (GALLERY_INSTALLER_CLASSES_KEY,
// HKCU\Software\GalleryAssocShell-<process>-<time> standing for HKCU\Software). Then:
//   probe    the shell itself: a PowerShell of the run's (its C#, compiled by Add-Type) calls ShellExecuteEx with SEE_MASK_CLASSKEY, the
//            class key an identifier of the run's key, verb open, as Explorer opens a file whose program is that identifier's (no
//            default program is changed or needed). The identifier's command has the shape of Gallery's, `"<program>" -- "%1"`, its
//            program a recorder of the run's (the app's Node and a script that writes what it was given), and each file opened has a
//            made-up extension (.galleryassocshell, which nothing on any machine handles; see below why not a real one), in the
//            folders and with the names of the files below (spaces, Chinese, %, %USERNAME%, %1, &, ', ^, !) and by an 8.3 short name:
//            the shell must hand it this run's environment and, after `--`, exactly the path it was given (a short name's long one: the
//            shell names the file again), which is what the run's own reading of the command gives (`%1` put in for the path, nothing
//            else read in it): so that the files below can be opened with the command line the shell makes, without the shell;
//   cold     one Markdown file with nothing running, by `HeycysGallery.md`'s command as the shell makes it (the command read from the
//            run's key, `%1` the path, run as that whole command line: Node's windowsVerbatimArguments): the launcher starts the app and ends, the app's log in the
//            test's data folder, opens it (`open (command line): … opened`), a window with its tab;
//   burst    five files of five types, each by its own identifier's command, about 100 ms apart (Explorer starts one program a
//            file of several chosen and opened): each launcher ends by itself (exit 0), having handed its file over, each file `opened`, a tab each in the one
//            window;
//   types    a file of each other listed extension, by its own identifier's command: the same;
//   odd      the paths of the probe, a real extension each: the same, each by its whole name (nothing expanded, nothing cut);
//   short    a file by its 8.3 short name, where the volume makes them (GetShortPathName; else skipped and said), on the command line
//            as a shortcut or a script may name it (the shell itself hands over the long name, the probe says): opened, its tab the
//            long name's; then by its long name: no tab more;
// and: one window and one server process the whole time; assoc-check.ps1, read on the run's key, says "as installed" after AssocAdd
// and, after the helper's AssocRemove at the end, "as uninstalled"; never a window of the app on the screen; it quits within 5 s; session.json
// keeps every tab; no error in the app's log.
//
// Why the shell opens no file of a real extension here: for one, it keeps the person's Explorer record of the extension (it makes
// HKCU\...\Explorer\FileExts\<ext>\OpenWithList where there was none: seen on this test's first version, for .yaml and .markdown),
// and where a program was added for it that the person has not seen yet, it hands the file to Windows' own 打开方式
// (OpenWith.exe, "a new app can open this type": seen for .htm), a dialog on the person's screen. A made-up extension has neither.
//
// What it never does: register anything of the person's. The person's own registrations (each listed extension's key under
// HKCU\Software\Classes, RegisteredApplications, HeycysGallery, any HeycysGallery.<ext> identifier) and what Explorer keeps of the
// person's choices for each listed extension and for the made-up one (its FileExts key) are read before and after, and must be
// exactly as they were; no recent item may name a file of the run (the Recent folder, RecentDocs); no OpenWith.exe may start. The
// run's key is deleted at the end whatever happens (an exception, ^C), and one a run ended hard left (its process gone, an hour old)
// by the next run. The system is never told of an association (the helper does not tell it while a test's key is set, and the run
// never does). The four roots and HOME are temporary folders, the port is one of 13340-13379 (GALLERY_ASSOC_SHELL_PORTS=<from>-<to>
// moves it), and what the run started is ended by its process number and nothing else.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { alive, appEnvironment, appProcesses, checker, cleanUp, clock, desktop, flag, freePort, killTree, logged, sleep, testRoots, visibleWindows, windows } from "./launch.mjs";

if (!windows) {
  console.log("SKIPPED: this test opens files through the Windows shell; the macOS counterpart is smoke-mac.mjs's (open -a).");
  process.exit(0);
}
const unpacked = path.join(desktop, "dist", "win-unpacked");
const app = {
  kind: "packaged",
  program: path.join(unpacked, "Gallery.exe"),
  programArgs: [],
  node: path.join(unpacked, "resources", "node", "node.exe"),
  cli: path.join(unpacked, "resources", "gallery", "bin", "gallery.mjs"),
};
const opener = path.join(unpacked, "GalleryOpen.exe"); // what each command runs
const helper = path.join(unpacked, "resources", "installer", "gallery-installer.ps1");
const typesFile = path.join(unpacked, "resources", "installer", "file-types.json");
for (const file of [app.program, opener, app.node, app.cli, helper, typesFile]) {
  if (!fs.existsSync(file)) {
    console.error(`assoc-shell: ${file} is not there: run \`npm run release:build\` and \`npm run desktop:build\` first.`);
    process.exit(2);
  }
}
const types = JSON.parse(fs.readFileSync(typesFile, "utf8"));
const assocCheck = path.join(desktop, "tests", "assoc-check.ps1");
const typeOf = (file) => types.find((type) => type.ext === path.extname(file).toLowerCase());
/** The extension the probe's files have: handled by nothing on any machine. */
const MADE_UP = ".galleryassocshell";

const { failures, check } = checker();
const say = (text) => console.log(text);
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_ASSOC_SHELL_PORTS ?? "") ?? [null, 13340, 13379]).slice(1).map(Number);

// ---- the run's own key, and what is the person's ------------------------------------------------------------------------------
const KEY_PREFIX = "GalleryAssocShell";
const keyName = `Software\\${KEY_PREFIX}-${process.pid}-${Date.now()}`;
const powershell = (script, env = {}) => {
  const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true, timeout: 120_000 });
  if (run.status !== 0) throw new Error(`PowerShell: ${run.stderr || run.stdout || `exit ${run.status}`}`);
  return run.stdout.trim();
};
const keyThere = (name) => spawnSync("reg", ["query", `HKCU\\${name}`], { windowsHide: true, stdio: "ignore" }).status === 0;
const deleteKey = (name) => {
  if (!new RegExp(`^Software\\\\${KEY_PREFIX}-\\d+-\\d+$`).test(name)) return; // never another key
  spawnSync("reg", ["delete", `HKCU\\${name}`, "/f"], { windowsHide: true, stdio: "ignore" });
};
// A run ended hard (the memory watchdog, a closed terminal) left its key: one whose run is gone and that is an hour old goes first.
for (const line of (spawnSync("reg", ["query", "HKCU\\Software"], { encoding: "utf8", windowsHide: true }).stdout || "").split(/\r?\n/)) {
  const left = new RegExp(`\\\\(${KEY_PREFIX}-(\\d+)-(\\d+))\\s*$`).exec(line.trim());
  if (left && !alive(Number(left[2])) && Date.now() - Number(left[3]) > 3600_000) {
    deleteKey(`Software\\${left[1]}`);
    say(`  (HKCU\\Software\\${left[1]} deleted: a run before this one had ended without doing it)`);
  }
}
process.on("exit", () => deleteKey(keyName));
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));

const DUMP = `$hkcu = [Microsoft.Win32.Registry]::CurrentUser
function Dump($key, [string]$path, $out) {
  $values = [ordered]@{}
  foreach ($n in $key.GetValueNames()) {
    $data = $key.GetValue($n, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($data -is [byte[]]) { $data = [Convert]::ToBase64String($data) }
    $values[$n] = @($key.GetValueKind($n).ToString(), [string]$data)
  }
  $out[$path] = $values
  foreach ($s in $key.GetSubKeyNames()) { $sub = $key.OpenSubKey($s); try { Dump $sub $(if ($path) { $path + '\\' + $s } else { $s }) $out } finally { $sub.Close() } }
}
function Tree([string]$name) { $key = $hkcu.OpenSubKey($name); if (-not $key) { return $null }; $out = [ordered]@{}; try { Dump $key '' $out } finally { $key.Close() }; return $out }
function Json([string]$name) { $t = Tree $name; if ($null -eq $t) { return 'null' }; return [string]($t | ConvertTo-Json -Depth 6 -Compress) }`;
const treeOf = (name) => JSON.parse(powershell(`${DUMP}\n$t = Tree $env:ASSOC_SHELL_KEY; if ($null -eq $t) { 'null' } else { $t | ConvertTo-Json -Depth 6 -Compress }`, { ASSOC_SHELL_KEY: name }) || "null");
/**
 * The person's own, read only: each listed extension's key under Software\Classes, RegisteredApplications, HeycysGallery, the
 * HeycysGallery.<ext> identifiers, and what Explorer keeps of the person's choices for each listed extension and the made-up one
 * (FileExts\<ext>: the programs it was opened with, the default the person chose). { "<what>": <its tree as JSON text> }.
 */
const realState = () => JSON.parse(powershell(`${DUMP}
$o = [ordered]@{}
foreach ($e in ($env:ASSOC_SHELL_EXTS -split ' ')) {
  $o["Classes\\$e"] = Json ("Software\\Classes\\" + $e)
  $o["FileExts\\$e"] = Json ("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\" + $e)
}
$o['RegisteredApplications'] = Json 'Software\\RegisteredApplications'
$o['HeycysGallery'] = Json 'Software\\HeycysGallery'
$c = $hkcu.OpenSubKey('Software\\Classes'); $o['identifiers'] = (@($c.GetSubKeyNames() | Where-Object { $_ -like 'HeycysGallery*' }) -join ' '); $c.Close()
$o | ConvertTo-Json -Depth 3 -Compress`, { ASSOC_SHELL_EXTS: [...types.map((type) => type.ext), MADE_UP].join(" ") }));
const changedIn = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((what) => JSON.stringify(before[what] ?? null) !== JSON.stringify(after[what] ?? null));
/** The recent items that name one of `stems` (the Recent folder's shortcuts, RecentDocs' values, which hold the name in UTF-16). */
const recentNaming = (stems) => {
  const folder = path.join(process.env.APPDATA ?? "", "Microsoft", "Windows", "Recent");
  const shortcuts = (() => { try { return fs.readdirSync(folder); } catch { return []; } })().filter((name) => stems.some((stem) => name.includes(stem)));
  const blobs = JSON.parse(powershell(`$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\RecentDocs')
$script:o = @()
function Each($key, [string]$path) {
  foreach ($n in $key.GetValueNames()) { $v = $key.GetValue($n); if ($v -is [byte[]]) { $script:o += ,@(($path + '\\' + $n), [Convert]::ToBase64String($v)) } }
  foreach ($s in $key.GetSubKeyNames()) { $sub = $key.OpenSubKey($s); try { Each $sub ($path + '\\' + $s) } finally { $sub.Close() } }
}
if ($k) { try { Each $k 'RecentDocs' } finally { $k.Close() } }
ConvertTo-Json -InputObject @($script:o) -Compress -Depth 3`) || "[]");
  const named = (Array.isArray(blobs) ? blobs : []).filter((each) => Array.isArray(each) && typeof each[1] === "string" && stems.some((stem) => Buffer.from(each[1], "base64").toString("utf16le").includes(stem))).map((each) => each[0]);
  return [...shortcuts, ...named];
};
/** The OpenWith.exe processes (Windows' own 打开方式 dialog): their numbers. */
const openWithProcesses = () => {
  const text = powershell("Get-CimInstance Win32_Process -Filter \"Name='OpenWith.exe'\" | Select-Object -ExpandProperty ProcessId");
  return text.split(/\s+/).filter(Boolean).map(Number);
};

// ---- the shell: one PowerShell of the run's, ShellExecuteEx on an identifier of the run's key ----------------------------------------
// SEE_MASK_CLASSKEY 0x3 (hkeyClass: the identifier's key, opened KEY_READ), SEE_MASK_NOCLOSEPROCESS 0x40 (the process started, for its
// number and exit code), SEE_MASK_NOASYNC 0x100, SEE_MASK_FLAG_NO_UI 0x400 (no error dialog), SEE_MASK_NO_CONSOLE 0x8000 (the recorder, a
// console program, shares this hidden console), SEE_MASK_NOZONECHECKS 0x800000 (no security prompt; the run's files carry no zone
// anyway); nShow SW_HIDE. No flag that logs a use (SEE_MASK_FLAG_LOG_USAGE).
const SHELL = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class GalleryShellOpen {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Info {
    public int cbSize; public uint fMask; public IntPtr hwnd;
    [MarshalAs(UnmanagedType.LPWStr)] public string lpVerb;
    [MarshalAs(UnmanagedType.LPWStr)] public string lpFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string lpParameters;
    [MarshalAs(UnmanagedType.LPWStr)] public string lpDirectory;
    public int nShow; public IntPtr hInstApp; public IntPtr lpIDList;
    [MarshalAs(UnmanagedType.LPWStr)] public string lpClass;
    public IntPtr hkeyClass; public uint dwHotKey; public IntPtr hIcon; public IntPtr hProcess;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ShellExecuteExW(ref Info info);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegOpenKeyExW(IntPtr root, string sub, int options, int sam, out IntPtr key);
  [DllImport("advapi32.dll")] static extern int RegCloseKey(IntPtr key);
  [DllImport("kernel32.dll")] static extern int GetProcessId(IntPtr process);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetShortPathNameW(string path, StringBuilder shortPath, int size);
  static readonly IntPtr CurrentUser = new IntPtr(unchecked((int)0x80000001));
  static readonly Dictionary<int, IntPtr> started = new Dictionary<int, IntPtr>();
  public static string Open(string classKey, string file) {
    IntPtr key;
    int opened = RegOpenKeyExW(CurrentUser, classKey, 0, 0x20019, out key);
    if (opened != 0) return "error the key: " + opened;
    try {
      Info info = new Info();
      info.cbSize = Marshal.SizeOf(typeof(Info));
      info.fMask = 0x3 | 0x40 | 0x100 | 0x400 | 0x8000 | 0x800000;
      info.lpVerb = "open"; info.lpFile = file; info.nShow = 0; info.hkeyClass = key;
      if (!ShellExecuteExW(ref info)) return "error ShellExecuteEx: " + Marshal.GetLastWin32Error();
      if (info.hProcess == IntPtr.Zero) return "error no process";
      int pid = GetProcessId(info.hProcess);
      started[pid] = info.hProcess;
      return "pid " + pid;
    } finally { RegCloseKey(key); }
  }
  public static string Exit(int pid) {
    IntPtr handle; uint code;
    if (!started.TryGetValue(pid, out handle) || !GetExitCodeProcess(handle, out code)) return "unknown";
    return code == 259 ? "running" : "exit " + code;
  }
  public static string Short(string path) {
    StringBuilder text = new StringBuilder(1024);
    int length = GetShortPathNameW(path, text, text.Capacity);
    return length > 0 && length < text.Capacity ? text.ToString() : "";
  }
}
'@
function Text([string]$b) { return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)) }
[Console]::Out.WriteLine('READY')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $parts = $line.Split(' ')
  try {
    switch ($parts[0]) {
      'open' { [Console]::Out.WriteLine([GalleryShellOpen]::Open((Text $parts[1]), (Text $parts[2]))) }
      'exit' { [Console]::Out.WriteLine([GalleryShellOpen]::Exit([int]$parts[1])) }
      'short' { [Console]::Out.WriteLine('short ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([GalleryShellOpen]::Short((Text $parts[1]))))) }
      'quit' { exit 0 }
      default { [Console]::Out.WriteLine('error what') }
    }
  } catch { [Console]::Out.WriteLine('error ' + ($_.Exception.Message -replace '\\s+', ' ')) }
}`;
const base64 = (text) => Buffer.from(text, "utf8").toString("base64");
/** The run's shell (a PowerShell with `env`, its script a file in `folder`): ask(line) resolves to its answer line. */
function startShell(env, started, folder) {
  const script = path.join(folder, "shell-open.ps1");
  fs.writeFileSync(script, `${SHELL.replace(/\r?\n/g, "\r\n")}\r\n`);
  // In the run's folder: with the test's USERPROFILE (no AppData there) PowerShell finds no folder for its module cache and writes
  // Microsoft\Windows\PowerShell\ModuleAnalysisCache into the folder it runs in
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { cwd: folder, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  started.add(child.pid);
  const lines = [];
  let buffer = "";
  let errors = "";
  child.stdout.on("data", (data) => {
    buffer += data;
    for (let at; (at = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(at + 1)) lines.push(buffer.slice(0, at).trim());
  });
  child.stderr.on("data", (data) => { errors += data; });
  const next = async (ms = 60_000) => {
    for (const end = clock() + ms; clock() < end && !lines.length && child.exitCode === null; await sleep(20));
    if (!lines.length) throw new Error(`the run's shell said nothing${child.exitCode !== null ? ` (it exited ${child.exitCode})` : ""}: ${errors.trim().slice(0, 400)}`);
    return lines.shift();
  };
  return {
    ready: () => next(120_000).then((line) => { if (line !== "READY") throw new Error(`the run's shell: ${line}`); }),
    ask: (line) => { child.stdin.write(`${line}\n`); return next(); },
    quit: () => { try { child.stdin.write("quit\n"); child.stdin.end(); } catch {} },
  };
}

/**
 * The command line the shell makes of a command for `file`, read as the shell reads it for these commands: each `%1` the path as it was
 * handed over, nothing else read in it (the command is a REG_SZ: nothing expanded). The probe holds it to the shell's own.
 */
const commandLineOf = (command, file) => command.replaceAll("%1", () => file);
/** Its program: the quoted first word (every command of the list starts with one). */
const programOf = (line) => /^"([^"]+)"/.exec(line)?.[1] ?? null;

// ---- the run ------------------------------------------------------------------------------------------------------------------------
const roots = testRoots("gallery-desktop-assoc-shell-");
const port = await freePort(portsFrom, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const sessionFile = path.join(roots.data, "desktop", "session.json");
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile } });
const started = new Set();
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const readSession = () => { try { return JSON.parse(fs.readFileSync(sessionFile, "utf8")); } catch { return null; } };
const sessionTabs = () => (readSession()?.windows ?? []).map((each) => (each.tabs?.tabs ?? []).map((tab) => tab.title ?? ""));
async function until(test, ms = 20_000) {
  for (const end = clock() + ms; clock() < end; await sleep(200)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
say(`assoc-shell: ${app.program}\n  temporary folder ${roots.base}, port ${port}, the run's key HKCU\\${keyName}`);

let shell = null;
let appRun = null;
let removeAtEnd = null;
const visible = [];
const stems = [];
const realBefore = realState();
const openWithBefore = openWithProcesses();
try {
  // ---- the registration, in the run's key ----------------------------------------------------------------------------------------
  say("the registration: the helper's AssocAdd, in the run's key");
  const clean = { ...process.env };
  for (const name of ["GALLERY_EXE", "GALLERY_ASSOC_TYPES", "GALLERY_INSTALLER_LANG", "GALLERY_INSTALLER_CLASSES_KEY"]) delete clean[name];
  const added = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, "-Action", "AssocAdd"], {
    env: { ...clean, GALLERY_EXE: app.program, GALLERY_ASSOC_TYPES: typesFile, GALLERY_INSTALLER_LANG: "zh", GALLERY_INSTALLER_CLASSES_KEY: keyName },
    encoding: "utf8", windowsHide: true, timeout: 120_000,
  });
  check(added.status === 0, `AssocAdd: exit ${added.status} (${`${added.stdout}${added.stderr}`.trim().split(/\r?\n/).at(-1)})`);
  const tree = treeOf(keyName);
  const commandOf = (type) => tree?.[`Classes\\${type.progId}\\shell\\open\\command`]?.[""];
  const wrong = types.filter((type) => JSON.stringify(commandOf(type)) !== JSON.stringify(["String", `"${opener}" -- "%1"`]));
  check(Boolean(tree) && !wrong.length, `each identifier's command is "<GalleryOpen.exe>" -- "%1", a REG_SZ (${wrong.length ? `not: ${wrong.map((type) => `${type.progId} ${JSON.stringify(commandOf(type))}`).join(", ")}` : `${types.length} of them`})`);
  if (!tree || wrong.length) throw new Error("nothing registered to open files with");
  const checked = (expect) => {
    const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", assocCheck, "-Types", typesFile, "-Key", keyName, "-Expect", expect], { encoding: "utf8", windowsHide: true, timeout: 120_000 });
    return { code: run.status, last: `${run.stdout}${run.stderr}`.trim().split(/\r?\n/).slice(-2).join(" / ") };
  };
  const installed = checked("installed");
  check(installed.code === 0, `assoc-check.ps1 on the run's key: ${installed.last}`);
  removeAtEnd = () => {
    const removed = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, "-Action", "AssocRemove"], {
      env: { ...clean, GALLERY_EXE: app.program, GALLERY_ASSOC_TYPES: typesFile, GALLERY_INSTALLER_LANG: "zh", GALLERY_INSTALLER_CLASSES_KEY: keyName },
      encoding: "utf8", windowsHide: true, timeout: 120_000,
    });
    check(removed.status === 0, `AssocRemove: exit ${removed.status} (${`${removed.stdout}${removed.stderr}`.trim().split(/\r?\n/).at(-1)})`);
    // The probe's identifier is the run's own, not the helper's: taken away first, so that what is left is the helper's
    spawnSync("reg", ["delete", `HKCU\\${keyName}\\Classes\\GalleryAssocShellProbe`, "/f"], { windowsHide: true, stdio: "ignore" });
    const uninstalled = checked("uninstalled");
    check(uninstalled.code === 0, `assoc-check.ps1 on the run's key after AssocRemove: ${uninstalled.last}`);
  };

  const write = (folder, name, text) => {
    const at = path.join(folder, name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(at, text ?? (/\.(md|markdown)$/.test(name) ? `# ${name}\n\n${name}。\n` : /\.html?$/.test(name) ? `<!doctype html><title>${name}</title><p>${name}</p>\n` : /\.csv$/.test(name) ? "名字,数\n甲,1\n" : /\.tsv$/.test(name) ? "名字\t数\n甲\t1\n" : /\.(jsonl|ndjson)$/.test(name) ? `{"名字":"甲"}\n{"名字":"乙"}\n` : /\.json$/.test(name) ? `{"名字":"${name}"}\n` : /\.ya?ml$/.test(name) ? `名字: ${name}\n` : `${name}\n`));
    stems.push(path.basename(name, path.extname(name)));
    return at;
  };
  // The odd paths (the probe's, with the made-up extension, and the app's, with a real one) and the long name an 8.3 short name stands for
  const oddFolder = path.join(roots.docs, "带 空格 & 'x' ^ ! 100% 文件夹");
  const ODD = [
    [roots.docs, "带 空格 的 文件", ".md"],
    [roots.docs, "百分号 100% %USERNAME% %1 %PATH%", ".md"],
    [roots.docs, "and & caret ^ bang !", ".md"],
    [roots.docs, "it's 'quoted'", ".csv"],
    [oddFolder, "里面 a b 中文 %USERNAME% %1 & ' ^ !", ".md"],
  ];
  const longFolder = path.join(roots.docs, "长名字的文件夹");

  // ---- the probe: what the shell makes of a command, and hands the program -------------------------------------------------------
  say(`probe: the shell (ShellExecuteEx, SEE_MASK_CLASSKEY) on an identifier of the run's key, files of a made-up extension (${MADE_UP})`);
  const probeKey = `${keyName}\\Classes\\GalleryAssocShellProbe`;
  const probeScript = path.join(roots.base, "probe.cjs");
  const probeOut = path.join(roots.base, "probe.jsonl");
  fs.writeFileSync(probeScript, `require("node:fs").appendFileSync(${JSON.stringify(probeOut)}, JSON.stringify({ argv: process.argv.slice(2), data: process.env.GALLERY_DATA_DIR ?? null, test: process.env.GALLERY_DESKTOP_TEST ?? null }) + "\\n");\n`);
  const probeCommand = `"${app.node}" "${probeScript}" -- "%1"`;
  powershell(`$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($env:ASSOC_SHELL_KEY + '\\shell\\open\\command'); try { $k.SetValue('', $env:ASSOC_SHELL_COMMAND, [Microsoft.Win32.RegistryValueKind]::String) } finally { $k.Close() }`, { ASSOC_SHELL_KEY: probeKey, ASSOC_SHELL_COMMAND: probeCommand });
  shell = startShell(env, started, roots.base);
  await shell.ready();
  const probeFiles = ODD.map(([folder, stem]) => write(folder, `${stem}${MADE_UP}`, "probe\n"));
  const probeLong = write(longFolder, `a-rather-long-probe-name${MADE_UP}`, "probe\n");
  const probeShort = Buffer.from((await shell.ask(`short ${base64(probeLong)}`)).replace(/^short /, ""), "base64").toString("utf8");
  const hasShort = Boolean(probeShort) && probeShort !== probeLong && /~\d/.test(probeShort);
  const handed = [...probeFiles, ...(hasShort ? [probeShort] : [])];
  let environmentHanded = true;
  for (const [index, file] of handed.entries()) {
    const answer = await shell.ask(`open ${base64(probeKey)} ${base64(file)}`);
    const pid = Number(/^pid (\d+)$/.exec(answer)?.[1]);
    if (!check(Number.isInteger(pid), `probe: the shell started the recorder for ${path.basename(file)} (${answer})`)) { environmentHanded = false; continue; }
    started.add(pid);
    const got = await until(() => fs.existsSync(probeOut) && fs.readFileSync(probeOut, "utf8").trim().split(/\r?\n/).length > index, 30_000);
    const given = got ? JSON.parse(fs.readFileSync(probeOut, "utf8").trim().split(/\r?\n/)[index]) : null;
    if (!(given?.data === roots.data && given?.test === "1")) environmentHanded = false;
    // The shell puts the path in whole, and a short name's long one (it reads the file as an item of the file system, then names it)
    const wanted = file === probeShort ? probeLong : file;
    const ours = commandLineOf(probeCommand, wanted);
    check(JSON.stringify(given?.argv) === JSON.stringify(["--", wanted]), `probe: …given ${JSON.stringify(given?.argv?.at(-1) ?? null)} after -- (${file === probeShort ? "the long name of the short one handed over" : "the path whole"}; the run's own reading of the command: ${ours.slice(ours.indexOf(" -- ") + 1)})`);
  }
  check(environmentHanded, `probe: the shell hands the program this run's environment (its data folder, GALLERY_DESKTOP_TEST)`);
  if (!hasShort) say(`  (this volume makes no 8.3 short name: the short name's part skipped${probeShort ? `, ${probeShort}` : ""})`);
  if (!environmentHanded) throw new Error("the shell does not start the program as this run reads the command: Gallery is not started");

  // ---- the app, as the shell starts it ---------------------------------------------------------------------------------------------
  /** Starts the command line the shell makes of `file`'s identifier's command for `as` (the path handed over, else the file's own). */
  const shellStart = (file, as = file) => {
    const line = commandLineOf(commandOf(typeOf(file))[1], as);
    const program = programOf(line);
    const child = spawn(program, [line.slice(`"${program}"`.length).trimStart()], { cwd: path.dirname(as), env, windowsHide: true, windowsVerbatimArguments: true, argv0: `"${program}"`, stdio: "ignore" });
    started.add(child.pid);
    const run = { pid: child.pid, exited: null, at: clock() };
    child.on("exit", (code) => { run.exited = { code, at: clock() }; });
    child.on("error", (error) => { run.exited = { code: `error ${error.code}`, at: clock() }; });
    return run;
  };
  /** Each of `list` (a file, or [file, the path handed over]) started as the shell starts it, about 100 ms apart; resolves once each has ended. */
  const handOver = async (list) => {
    const runs = [];
    for (const [index, each] of list.entries()) {
      if (index) await sleep(100);
      const [file, as] = Array.isArray(each) ? each : [each, each];
      runs.push({ file: as, run: shellStart(file, as) });
    }
    for (const each of runs) {
      for (const end = each.run.at + 30_000; clock() < end && !each.run.exited; await sleep(50));
      if (!each.run.exited) killTree(each.run.pid);
    }
    return runs.map((each) => ({ file: each.file, code: each.run.exited?.code ?? "running", ms: (each.run.exited?.at ?? clock()) - each.run.at }));
  };
  const ended = (label, results) => check(results.every((each) => each.code === 0), `${label}: each launcher ended by itself (${results.map((each) => each.code === 0 ? `${each.ms} ms` : `${each.code}`).join(", ")})`);
  const allOpened = (files, mark) => (text) => files.every((each) => text.slice(mark).includes(`): ${each} opened`));
  const openedCount = (files, mark) => files.filter((each) => logText().slice(mark).includes(`): ${each} opened`)).length;
  /** session.json: one window whose tabs include `names`, each once. */
  const tabsHold = (names) => async () => {
    const windowsTabs = sessionTabs();
    return windowsTabs.length === 1 && names.every((name) => windowsTabs[0].filter((title) => title === name).length === 1);
  };
  const describeTabs = () => JSON.stringify(sessionTabs());
  let tabCount = 0;
  let starts = 0; // the lines of the log a started Gallery.exe writes, second starts too
  const caseOf = async (label, list, names = list.map((each) => path.basename(Array.isArray(each) ? each[0] : each))) => {
    const mark = logText().length;
    const handedOver = list.map((each) => (Array.isArray(each) ? each[1] : each));
    ended(label, await handOver(list));
    // One second start said by the app a file, and no Gallery.exe but the one that runs: the launcher gave each over itself
    check(await logged(logFile, (text) => (text.slice(mark).match(/second start: handed over, 1 file/g) ?? []).length >= handedOver.length, 60_000), `${label}: each handed over to the app that runs`);
    check((logText().match(/ start: Gallery desktop /g) ?? []).length === starts, `${label}: by the launcher itself (no Gallery.exe was started)`);
    check(await logged(logFile, allOpened(handedOver, mark), 60_000), `${label}: each opened (${openedCount(handedOver, mark)} of ${handedOver.length} in the log)`);
    check(await until(tabsHold(names), 30_000), `${label}: a tab each, in the one window (${describeTabs()})`);
    const now = sessionTabs()[0]?.length ?? 0;
    check(now === tabCount + new Set(names).size, `${label}: ${new Set(names).size} tab(s) more, none twice (${tabCount} → ${now})`);
    tabCount = now;
    visible.push(...visibleWindows([appRun.pid]));
  };

  // ---- cold: the app started with nothing running ------------------------------------------------------------------------------
  say("cold: a Markdown file, nothing running");
  const cold = write(roots.docs, "冷启动.md");
  ended("cold", await handOver([cold]));
  // Nothing to hand it to: the launcher started Gallery.exe with the same words, whose number the app's log says
  await logged(logFile, (text) => / start: Gallery desktop .*\bpid \d+/.test(text) && text.includes("before Electron is ready"), 60_000);
  appRun = { pid: Number(/ start: Gallery desktop .*?\bpid (\d+)/.exec(logText())?.[1]), exited: null };
  if (!check(Number.isInteger(appRun.pid) && appProcesses(app.program, [cold]).includes(appRun.pid), `the launcher started Gallery.exe with the file, its log in the run's data folder (pid ${appRun.pid})`)) throw new Error("the app did not start");
  started.add(appRun.pid);
  void (async () => { while (alive(appRun.pid)) await sleep(50); appRun.exited = { at: clock() }; })();
  starts = (logText().match(/ start: Gallery desktop /g) ?? []).length;
  const startLine = logText().split(/\r?\n/).find((line) => line.includes(`pid ${appRun.pid}`)) ?? "";
  check(startLine.includes("packaged true") && startLine.trimEnd().endsWith(`data ${roots.data}`), `…the packaged app, the run's data folder (${startLine.replace(/^.*?start: /, "").slice(0, 200)})`);
  check(await logged(logFile, (text) => text.includes(`open (command line): ${cold} opened`), 90_000), "cold: opened (open (command line))");
  // The file's own tab, in front. The home page's may stand beside it: the window loads the home page as the service answers, and the
  // file's address takes the window while that page is on its way, or is a tab beside it once the page listens, whichever comes first
  // (0.5.4 the one, 0.5.5's faster start the other). A tab alone has no name in session.json (the tab bar, which is drawn from two tabs
  // up, is what notes it), so it is told by the window's own address
  const coldTab = async () => {
    const all = readSession()?.windows ?? [];
    const tabs = all[0]?.tabs?.tabs ?? [];
    return all.length === 1 && tabs.length <= 2 && tabs.filter((tab) => tab.kind === "document").length === 1 && tabs.every((tab) => ["document", "page"].includes(tab.kind)) && decodeURIComponent(all[0].hash ?? "").startsWith(`#${path.parse(cold).name}-`);
  };
  check(await until(coldTab, 30_000), `cold: its tab, one window (${JSON.stringify((readSession()?.windows ?? []).map((each) => [each.hash, ...(each.tabs?.tabs ?? []).map((tab) => tab.kind)]))})`);
  tabCount = sessionTabs()[0]?.length ?? 0;
  const announcement = () => { try { const record = JSON.parse(fs.readFileSync(path.join(roots.data, "server.json"), "utf8")); return `${record.pid}/${record.keeper}`; } catch { return null; } };
  const server = announcement();
  check(Boolean(server) && (await fetch(`${origin}/__gallery/workspace/info`).then((response) => response.ok, () => false)), `the server answers on ${port} (${server})`);
  visible.push(...visibleWindows([appRun.pid]));

  // ---- burst: five files of five types, 100 ms apart -----------------------------------------------------------------------------
  say("burst: five files of five types, each by its own identifier, about 100 ms apart");
  await sleep(1000);
  const burst = ["一阵1.md", "一阵2.csv", "一阵3.json", "一阵4.txt", "一阵5.yaml"].map((name) => write(roots.docs, name));
  await caseOf("burst", burst);

  // ---- types: each other listed extension --------------------------------------------------------------------------------------
  const done = new Set(burst.map((each) => path.extname(each)));
  const rest = types.filter((type) => !done.has(type.ext));
  say(`types: a file of each other listed extension (${rest.map((type) => type.ext).join(" ")})`);
  await sleep(1000);
  await caseOf("types", rest.map((type) => write(roots.docs, `类型${type.ext.slice(1)}${type.ext}`)));

  // ---- odd: the probe's paths, a real extension each ---------------------------------------------------------------------------
  say("odd: the probe's paths (spaces, Chinese, %, %USERNAME%, %1, &, ', ^, !), a real extension each");
  await sleep(1000);
  await caseOf("odd", ODD.map(([folder, stem, ext]) => write(folder, `${stem}${ext}`)));

  // ---- short: an 8.3 short name ------------------------------------------------------------------------------------------------
  const long = write(longFolder, "a-rather-long-file-name.md");
  const short = Buffer.from((await shell.ask(`short ${base64(long)}`)).replace(/^short /, ""), "base64").toString("utf8");
  if (!short || short === long || !/~\d/.test(path.basename(short))) say(`short: this volume makes no 8.3 short name for it (${short || "none"}): skipped`);
  else {
    say(`short: by its 8.3 short name (${short})`);
    await sleep(1000);
    await caseOf("short", [[long, short]], [path.basename(long)]);
    say("short: again, by its long name");
    await sleep(1000);
    const mark = logText().length;
    ended("short (long)", await handOver([long]));
    check(await logged(logFile, allOpened([long], mark), 60_000), "short (long): opened");
    await sleep(1500);
    check((sessionTabs()[0]?.length ?? 0) === tabCount && (await tabsHold([path.basename(long)])()), `short (long): no tab more (${tabCount} → ${sessionTabs()[0]?.length})`);
  }

  // ---- the rest --------------------------------------------------------------------------------------------------------------------
  check(announcement() === server, `one server process the whole time (${server} → ${announcement()})`);
  check((readSession()?.windows ?? []).length === 1, `one window the whole time (session.json: ${(readSession()?.windows ?? []).length})`);
  visible.push(...visibleWindows([appRun.pid]));
  const before = sessionTabs()[0]?.length ?? 0;
  const at = clock();
  fs.writeFileSync(quitFile, "quit");
  for (const end = clock() + 5000; clock() < end && !appRun.exited; await sleep(50));
  check(Boolean(appRun.exited), `the app quit ${appRun.exited ? `in ${appRun.exited.at - at} ms` : "NOT within 5 s"}`);
  check((readSession()?.windows ?? []).length === 1 && (sessionTabs()[0]?.length ?? 0) === before, `session.json keeps the window's ${before} tabs (${(sessionTabs()[0] ?? []).length})`);
  check(visible.length === 0, `no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  const errors = logText().split(/\r?\n/).filter((line) => /uncaughtException|unhandledRejection|showErrorBox|page gone/.test(line));
  check(!errors.length, `the app's log has no error${errors.length ? ` (${errors.slice(0, 3).join(" | ").slice(0, 400)})` : ""}`);
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  shell?.quit();
  await sleep(300);
  await cleanUp({ started, app, env, roots, marks: [roots.base], keep: Boolean(flag("keep")), say });
  check(appProcesses(app.program, [roots.base]).length === 0, "no process of the app is left");
  try { removeAtEnd?.(); } catch (error) { failures.push(`AssocRemove: ${error.message}`); }
  deleteKey(keyName);
  check(!keyThere(keyName), `the run's key is gone (HKCU\\${keyName})`);
  const changed = changedIn(realBefore, realState());
  check(!changed.length, `the person's own registrations and choices are exactly as they were (each listed extension's and ${MADE_UP}'s Classes and FileExts keys, RegisteredApplications, HeycysGallery, the identifiers)${changed.length ? `: changed ${changed.join(", ")}` : ""}`);
  const openWith = openWithProcesses().filter((pid) => !openWithBefore.includes(pid));
  check(!openWith.length, `Windows' own 打开方式 (OpenWith.exe) did not start${openWith.length ? ` (${openWith.join(", ")}: left as it is)` : ""}`);
  const recent = recentNaming(stems.filter((stem) => stem.length >= 4));
  check(recent.length === 0, `no recent item names a file of the run${recent.length ? ` (${recent.join(", ")})` : ""}`);
}
say(failures.length ? `assoc-shell: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "assoc-shell: all passed");
process.exit(failures.length ? 1 : 0);
