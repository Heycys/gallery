import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATS, formatOf } from "../../src/formats/registry.mjs";
import { PREVIEWS, externalOf, previewOf } from "../../src/shared/format-rows.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { addFolder } from "../../src/shared/folders.mjs";
import { globalPlaces } from "../../src/shared/gallery-paths.mjs";
import { told } from "../../src/shared/i18n/index.mjs";
import { LIMITS, SAFE_EXTENSIONS, editorCommand, externalEditorConfig, openInEditor, openableFile } from "../../src/workbench/external-editor.mjs";
import { createWorkspaceService } from "../../src/workbench/service.mjs";

// 在外部编辑器中打开 (MF-2; docs/folders.md "Open in an external editor"): which
// program opens a file (editorCommand: the external-editor.json's, else the system's own, by platform; never a member of settings.json), that
// a file's name is always one argument (and explorer.exe gets it in quotes whole, rundll32.exe as it is: quotes make OpenAs fail), that a .cmd or .bat and a command
// interpreter or launcher are refused (by the name as written, without trailing dots, spaces and a :stream, and by the real one), which
// files a request may name (openableFile, with SAFE_EXTENSIONS, the extensions looked over), the process really started (a program of ours
// writes the arguments it got), and POST external-editor of the workbench's service: a file of a registered folder of a format Gallery
// lists, nothing of a program in the request, the Host, Origin and token checks, a sandbox refused.

// GALLERY_NO_SYSTEM_OPEN (the tests', tests/unit/workspace-env.mjs) taken away: the matrix below says its own env, the real starts
// theirs. GALLERY_NO_BROWSER set the whole file, as a desktop app's server has it: it holds back no editor (src/workbench/reveal.mjs).
const kept = process.env.GALLERY_NO_SYSTEM_OPEN;
const keptBrowser = process.env.GALLERY_NO_BROWSER;
delete process.env.GALLERY_NO_SYSTEM_OPEN;
process.env.GALLERY_NO_BROWSER = "1";
const base = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-external-editor-")));
const win = process.platform === "win32";
const quote = (file) => `"${file}"`;

// ---------- the command, by platform ----------
const plain = { env: {} };
const win32 = { platform: "win32", env: { SystemRoot: "C:\\Windows" } };
const posix = (platform) => ({ platform, env: { DISPLAY: ":0" } });
{
  // Windows, no config: the default program through explorer.exe; a web page through the "open with" dialog, never a browser. Both read their
  // own command line: the path goes in quotes, whole, and the command line as it is (verbatim).
  assert.deepEqual(editorCommand("C:\\我的 文档\\笔记.md", win32), { command: "C:\\Windows\\explorer.exe", args: [quote("C:\\我的 文档\\笔记.md")], watch: false, verbatim: true });
  assert.deepEqual(editorCommand("C:\\Users\\me\\a.csv", { platform: "win32", env: { windir: "D:\\WINNT" } }), { command: "D:\\WINNT\\explorer.exe", args: [quote("C:\\Users\\me\\a.csv")], watch: false, verbatim: true }, "windir when SystemRoot is not set");
  for (const name of ["page.html", "page.HTM", "x.Html"]) {
    assert.deepEqual(editorCommand(`C:\\w\\${name}`, win32), { command: "C:\\Windows\\System32\\rundll32.exe", args: ["shell32.dll,OpenAs_RunDLL", `C:\\w\\${name}`], watch: false, verbatim: true }, `${name}: rundll32 OpenAs_RunDLL, no browser, the path NOT in quotes (they make OpenAs fail: tried by hand)`);
  }
  assert.deepEqual(editorCommand("\\\\server\\share\\a.md", win32).args, [quote("\\\\server\\share\\a.md")], "a UNC path is absolute");
  // A , or = outside quotes parts explorer's command line (notes,v2.md, a=b.md): in quotes each is one path.
  for (const name of ["notes,v2.md", "a=b.md", "a, b=c.md", "run.exe,x.md", "a;b.md", "a&b.md"]) {
    const how = editorCommand(`C:\\p\\${name}`, win32);
    assert.deepEqual([how.args, how.verbatim], [[quote(`C:\\p\\${name}`)], true], `${name}: the whole path in quotes`);
  }
  assert.ok(editorCommand("C:\\p\\a\"b.md", win32).refuse, "a quote in a name (none on Windows) would end the quotes: refused");
  assert.ok(editorCommand("C:\\p\\a\"b.html", win32).refuse);
  // macOS: the default text editor of every format.
  assert.deepEqual(editorCommand("/Users/me/笔记.md", posix("darwin")), { command: "open", args: ["-t", "/Users/me/笔记.md"], watch: true });
  assert.deepEqual(editorCommand("/Users/me/page.html", posix("darwin")), { command: "open", args: ["-t", "/Users/me/page.html"], watch: true }, "open -t: the text editor, not a browser, for a .html too");
  // Linux: xdg-open; a .html is never handed over (that would be a browser); no display, nothing started.
  assert.deepEqual(editorCommand("/home/me/a.md", posix("linux")), { command: "xdg-open", args: ["/home/me/a.md"], watch: true });
  assert.deepEqual(editorCommand("/home/me/a.md", { platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }).command, "xdg-open", "Wayland is a display");
  for (const name of ["a.html", "a.HTM"]) {
    const refused = editorCommand(`/home/me/${name}`, posix("linux"));
    assert.ok(refused.refuse && !refused.command, `${name} on Linux is refused`);
    assert.equal(told(refused.refuse), "没设置外部编辑器：.html 不交给浏览器打开");
  }
  assert.ok(editorCommand("/home/me/a.md", { platform: "linux", env: {} }).skip, "Linux with no display: skipped");
  // A file of a format opened by the configured program alone (its row's open.external "configured": what a system would run): never
  // the system's own program, on any platform, GALLERY_NO_SYSTEM_OPEN set or not; the configured program as ever. Another word: refused.
  for (const [platform, file] of [["win32", "C:\\w\\run.js"], ["darwin", "/Users/me/run.js"], ["linux", "/home/me/run.js"]]) {
    for (const env of [{ DISPLAY: ":0", SystemRoot: "C:\\Windows" }, { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: "1" }]) {
      const refused = editorCommand(file, { platform, env, external: "configured" });
      assert.ok(refused.refuse && !refused.command, `${platform}: no config, a configured format's file refused`);
      // What to do said whole (the LaTeX acceptance's fourth finding, 2026-12-15): the place of external-editor.json and a line of it.
      assert.equal(refused.refuse.text, "没设置外部编辑器：这种文件只交给编辑器本身打开，不交给系统的默认程序。在 {0} 里写上编辑器的程序，例如 {1}");
      assert.equal(refused.refuse.values[0], globalPlaces().externalEditor, "the file's place, as the data folder has it");
      assert.ok(JSON.parse(refused.refuse.values[1]).command, `${platform}: a line of external-editor.json that reads`);
      assert.equal(editorCommand(file, { platform, env, external: "configured", configFile: "/x/external-editor.json" }).refuse.values[0], "/x/external-editor.json");
    }
    assert.deepEqual(editorCommand(file, { platform, env: {}, external: "configured", config: { command: "code" } }), { command: "code", args: [file], watch: true }, `${platform}: the configured program opens it`);
    assert.ok(editorCommand(file, { platform, env: { DISPLAY: ":0" }, external: "none" }).refuse, `${platform}: "none" is never opened`);
    assert.ok(editorCommand(file, { platform, env: { DISPLAY: ":0" }, external: "none", config: { command: "code" } }).refuse, `${platform}: "none" not by the configured program either`);
  }
  // A preview's file (a picture, a PDF, a sound, a video: "own", docs/folders.md "Previews"): the system's own program alone, whatever
  // external-editor.json says (用默认程序打开: the plan's D13); macOS's open without -t (its default program, not the text editor).
  assert.deepEqual(editorCommand("C:\\w\\shot.png", { ...win32, external: "own", config: { command: "code" } }), { command: "C:\\Windows\\explorer.exe", args: [quote("C:\\w\\shot.png")], watch: false, verbatim: true }, "Windows: explorer.exe, never the configured editor");
  assert.deepEqual(editorCommand("/Users/me/a.pdf", { ...posix("darwin"), external: "own", config: { command: "code" } }), { command: "open", args: ["/Users/me/a.pdf"], watch: true }, "macOS: open, its default program");
  assert.deepEqual(editorCommand("/home/me/a.mp4", { ...posix("linux"), external: "own", config: { command: "code" } }), { command: "xdg-open", args: ["/home/me/a.mp4"], watch: true }, "Linux: xdg-open");
  assert.ok(editorCommand("/home/me/a.mp4", { platform: "linux", env: {}, external: "own" }).skip, "no display: skipped");
  assert.equal(editorCommand("/home/me/a.mp4", { platform: "linux", env: {}, external: "own" }).text, "这台电脑没有图形界面，打不开系统的默认程序", "said in the reader's words");
  assert.ok(editorCommand("C:\\w\\shot.png", { platform: "win32", env: { SystemRoot: "C:\\Windows", GALLERY_NO_SYSTEM_OPEN: "1" }, external: "own" }).skip, "GALLERY_NO_SYSTEM_OPEN: skipped");
  assert.ok(editorCommand("C:\\w\\shot.png", { platform: "win32", env: { SystemRoot: "C:\\Windows", GALLERY_NO_BROWSER: "1" }, external: "own" }).command.endsWith("explorer.exe"), "GALLERY_NO_BROWSER: opened all the same (a click, not a browser opened by itself)");
  assert.ok(editorCommand("C:\\w\\shot.png", { ...win32, external: "own", config: { command: "cmd.exe" } }).command.endsWith("explorer.exe"), "a config that would be refused is not even read");
  // A launcher hands the file to the system's own program (explorer.exe, rundll32 url.dll,FileProtocolHandler, open, xdg-open, gio open,
  // wslview, cygstart…), and a configured format's file is one that program would run: as external-editor.json's program it is refused
  // there, by the name as written (without trailing dots, spaces and a :stream) and by the real one, whatever its arguments. A file of a
  // "system" format is opened by it as ever (the system's own program is what that file may be given).
  const launchers = [["win32", "explorer.exe", undefined], ["win32", "C:\\Windows\\explorer.exe", undefined], ["win32", "C:\\Windows\\SysWOW64\\EXPLORER.EXE. ", undefined], ["win32", "C:\\Windows\\explorer.exe::$DATA", undefined],
    ["win32", "C:\\Windows\\System32\\rundll32.exe", ["url.dll,FileProtocolHandler", "{file}"]], ["win32", "rundll32", ["shell32.dll,ShellExec_RunDLL", "{file}"]], ["win32", "C:\\Windows\\SysWOW64\\RunDll32.EXE", ["zipfldr.dll,RouteTheCall", "{file}"]],
    ["win32", "pcalua.exe", ["-a", "{file}"]], ["win32", "C:\\cygwin64\\bin\\cygstart.exe", undefined], ["win32", "start", undefined],
    ["darwin", "open", undefined], ["darwin", "/usr/bin/open", ["-a", "Terminal", "{file}"]], ["darwin", "/usr/bin/open", ["-t", "{file}"]],
    ["linux", "xdg-open", undefined], ["linux", "/usr/bin/xdg-open", undefined], ["linux", "xdg-open.", undefined], ["linux", "/usr/bin/open", undefined], ["linux", "gio", ["open", "{file}"]], ["linux", "gvfs-open", undefined], ["linux", "kde-open", undefined], ["linux", "kde-open5", undefined],
    ["linux", "kioclient5", ["exec", "{file}"]], ["linux", "kioclient", ["exec", "{file}"]], ["linux", "gnome-open", undefined], ["linux", "exo-open", undefined], ["linux", "wslview", undefined], ["linux", "mimeopen", ["-n", "{file}"]], ["linux", "mimeo", undefined],
    ["linux", "handlr", ["open", "{file}"]], ["linux", "run-mailcap", undefined], ["linux", "see", undefined], ["linux", "dex", undefined]];
  for (const [platform, command, args] of launchers) {
    const file = platform === "win32" ? "C:\\w\\run.bat" : platform === "darwin" ? "/Users/me/run.command" : "/home/me/run.sh";
    const env = { DISPLAY: ":0", SystemRoot: "C:\\Windows" };
    const refused = editorCommand(file, { platform, env, external: "configured", config: { command, args } });
    assert.ok(refused.refuse && !refused.command, `${JSON.stringify(command)} ${JSON.stringify(args ?? [])} on ${platform}: a launcher is not the configured program of a configured format's file`);
    assert.equal(told(refused.refuse), `外部编辑器（${command.trim()}）会把文件交给系统的默认程序：这种文件只交给编辑器本身打开，请直接指向编辑器的程序`, "the message names it");
    assert.ok(editorCommand(file, { platform, env: { ...env, GALLERY_NO_SYSTEM_OPEN: "1" }, external: "configured", config: { command, args } }).refuse, `${command}: a refusal whether or not the start is skipped`);
    const plainFile = platform === "win32" ? "C:\\w\\a.md" : "/home/me/a.md";
    assert.equal(editorCommand(plainFile, { platform, env, config: { command, args } }).command, command.trim(), `${command} on ${platform}: a "system" format's file by it as ever`);
  }
  // openInEditor starts nothing for it, and says why.
  {
    const started = [];
    const spy = (command, args) => {
      started.push([command, args]);
      const child = new EventEmitter();
      child.unref = () => {};
      setImmediate(() => child.emit("spawn"));
      return child;
    };
    const answer = await openInEditor("C:\\w\\run.bat", { platform: "win32", env: { SystemRoot: "C:\\Windows" }, external: "configured", config: { command: "C:\\Windows\\explorer.exe" }, start: spy, wait: 10 });
    assert.deepEqual([answer.opened, answer.why, started.length], [false, "refused", 0], "explorer.exe for a configured format's file: refused, nothing started");
    assert.equal(told(answer), "外部编辑器（C:\\Windows\\explorer.exe）会把文件交给系统的默认程序：这种文件只交给编辑器本身打开，请直接指向编辑器的程序");
    assert.deepEqual(await openInEditor("C:\\w\\a.md", { platform: "win32", env: { SystemRoot: "C:\\Windows" }, config: { command: "C:\\Windows\\explorer.exe" }, start: spy, wait: 10 }), { opened: true });
    assert.deepEqual(started, [["C:\\Windows\\explorer.exe", ["C:\\w\\a.md"]]], "the same program for a \"system\" format's file: as ever");
  }
  // By its real name too: a link or a short name of explorer.exe is explorer.exe.
  {
    const leadsTo = (map) => (command) => {
      if (command in map) return map[command];
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    };
    const at = { platform: "win32", env: { SystemRoot: "C:\\Windows" }, external: "configured" };
    assert.ok(editorCommand("C:\\w\\run.bat", { ...at, config: { command: "C:\\tools\\my-editor.exe" }, realpath: leadsTo({ "C:\\tools\\my-editor.exe": "C:\\Windows\\explorer.exe" }) }).refuse, "a link to explorer.exe");
    assert.ok(editorCommand("C:\\w\\run.bat", { ...at, config: { command: "C:\\Windows\\System32\\RUNDLL~1.EXE" }, realpath: leadsTo({ "C:\\Windows\\System32\\RUNDLL~1.EXE": "C:\\Windows\\System32\\rundll32.exe" }) }).refuse, "a short name of rundll32.exe");
    assert.ok(editorCommand("/home/me/run.sh", { platform: "linux", env: {}, external: "configured", config: { command: "/usr/local/bin/ed" }, realpath: leadsTo({ "/usr/local/bin/ed": "/usr/bin/xdg-open" }) }).refuse, "a link to xdg-open");
    assert.ok(editorCommand("C:\\w\\run.bat", { ...at, config: { command: "C:\\tools\\my-editor.exe" }, realpath: leadsTo({ "C:\\tools\\my-editor.exe": "C:\\tools\\Real Editor.exe" }) }).command, "a program whose real name is its own");
  }
  // Names that only begin with or contain one of them are programs of their own.
  for (const [platform, command] of [["win32", "C:\\tools\\explorer++.exe"], ["win32", "C:\\tools\\opener.exe"], ["linux", "/usr/bin/openscad"], ["linux", "/usr/bin/gedit"], ["linux", "/usr/bin/xdg-open-editor"], ["darwin", "/usr/local/bin/code"], ["win32", "C:\\Windows\\explorer\\code.exe"], ["linux", "/usr/bin/seed"], ["linux", "/usr/bin/kate"]]) {
    assert.ok(editorCommand(platform === "win32" ? "C:\\w\\run.bat" : "/home/me/run.sh", { platform, env: {}, external: "configured", config: { command } }).command, `${command} is a program of its own`);
  }
  // GALLERY_NO_SYSTEM_OPEN: nothing to start, on every platform and whatever the program would be, said in the reader's words; "" and
  // "0" are not set. GALLERY_NO_BROWSER (a desktop app's server has it, 0.5.1's 4.1) holds back nothing: an editor opened is a click.
  for (const [platform, file] of [["win32", "C:\\a.md"], ["darwin", "/a.md"], ["linux", "/a.md"]]) {
    assert.deepEqual(editorCommand(file, { platform, env: { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: "1" } }), { skip: "GALLERY_NO_SYSTEM_OPEN is set", message: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", text: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", values: [] }, platform);
    assert.ok(editorCommand(file, { platform, env: { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: "0" } }).command, `${platform}: "0" is not set`);
    assert.ok(editorCommand(file, { platform, env: { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: "" } }).command, `${platform}: "" is not set`);
    assert.ok(editorCommand(file, { platform, env: { DISPLAY: ":0", GALLERY_NO_BROWSER: "1" } }).command, `${platform}: GALLERY_NO_BROWSER starts it all the same`);
  }
  assert.ok(editorCommand("/a.md", { platform: "linux", env: { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: "1" }, config: { command: "code" } }).skip, "the config's program is skipped too");
  // Nothing but `config` names a program: the old place (a settings.json's member) and what is not an option are not read.
  for (const [platform, file, env] of [["win32", "C:\\a.md", { SystemRoot: "C:\\Windows" }], ["darwin", "/a.md", {}], ["linux", "/a.md", { DISPLAY: ":0" }]]) {
    const how = editorCommand(file, { platform, env, settings: { externalEditor: { command: "calc" } }, externalEditor: { command: "calc" }, command: "calc", args: ["x"] });
    assert.ok(how.command && how.command !== "calc", `${platform}: settings.json's externalEditor (and any other option) is no program`);
  }
}

// ---------- the config's program ----------
{
  const of = (command, args) => ({ command, ...(args === undefined ? {} : { args }) });
  for (const [platform, file] of [["win32", "C:\\p\\a b.md"], ["darwin", "/p/a b.md"], ["linux", "/p/a b.md"]]) {
    const at = { platform, env: {} };
    assert.deepEqual(editorCommand(file, { ...at, config: of("code", ["--goto", "{file}:{line}"]), line: 12 }), { command: "code", args: ["--goto", `${file}:12`], watch: true }, `${platform}: {file} and {line} written into the arguments`);
    assert.deepEqual(editorCommand(file, { ...at, config: of("code") }).args, [file], `${platform}: no args: the file`);
    assert.deepEqual(editorCommand(file, { ...at, config: of("code", []) }).args, [file], `${platform}: no argument names it: the file is the last`);
    assert.deepEqual(editorCommand(file, { ...at, config: of("code", ["-n", "--wait"]) }).args, ["-n", "--wait", file], `${platform}: the file at the end`);
    assert.deepEqual(editorCommand(file, { ...at, config: of("  code  ", ["{line}"]) }), { command: "code", args: ["1", file], watch: true }, `${platform}: the command trimmed; the line 1 when none is given`);
    assert.deepEqual(editorCommand(file, { ...at, config: of("code"), line: "5; rm -rf" }).args, [file], `${platform}: a line that is no number is 1, and no {line} was asked for`);
    assert.equal(editorCommand(file, { ...at, config: of("code", ["{line}"]), line: "5; rm" }).args[0], "1", `${platform}: a line that is no number is 1`);
    assert.equal(editorCommand(file, { ...at, config: of("code", ["{line}"]), line: -4 }).args[0], "1");
    assert.equal(editorCommand(file, { ...at, config: of("code", ["{line}"]), line: 1e12 }).args[0], "1");
    assert.equal(editorCommand(file, { ...at, config: null }).command !== "code", true, `${platform}: null is no config`);
    assert.equal(editorCommand(file, { ...at, config: of("code") }).verbatim, undefined, `${platform}: a configured program's arguments are escaped as ever (no verbatim)`);
  }
  // A file's name never reads as part of the template: one pass over each argument ({line}.md, $&, $1 stay as they are).
  for (const name of ["{line}.md", "{file}.md", "$&.md", "$1$`.md", "{0}.md"]) {
    const file = `/p/${name}`;
    assert.deepEqual(editorCommand(file, { platform: "linux", env: {}, config: of("ed", ["+{line}", "x{file}x"]), line: 3 }).args, ["+3", `x${file}x`], name);
  }
  // Windows: a .cmd or .bat cannot be started without a shell (and a shell would read & in a name as a command): refused, the .exe asked for.
  for (const command of ["code.cmd", "C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd", "run.BAT", "x.Cmd.", "x.cmd ", "x.bat . ", "C:\\tools\\ed.bat::$DATA", "C:\\tools\\ed.cmd:stream", "C:\\tools\\ed.cmd. ."]) {
    const refused = editorCommand("C:\\a.md", { platform: "win32", env: {}, config: of(command) });
    assert.ok(refused.refuse && !refused.command, `${JSON.stringify(command)} refused on Windows`);
    assert.match(refused.refuse.message, /\.cmd 或 \.bat/);
    assert.equal(told(refused.refuse), `外部编辑器不能指向 .cmd 或 .bat：请改指向它的 .exe（${command.trim()}）`, "the message names it");
  }
  assert.ok(editorCommand("/a.md", { platform: "linux", env: {}, config: of("/opt/x.cmd") }).command, "a file called .cmd is a file elsewhere");
  assert.ok(editorCommand("C:\\a.md", { platform: "win32", env: {}, config: of("C:\\Programs\\code.exe") }).command, "an .exe is fine");
  assert.ok(editorCommand("C:\\a.md", { platform: "win32", env: { GALLERY_NO_SYSTEM_OPEN: "1" }, config: of("code.cmd") }).refuse, "a refusal is a refusal whether or not the start is skipped");
  // A command interpreter reads the file's name as a command, and a launcher hands its arguments to one (wt cmd /c <file>, wsl <file>,
  // conhost --headless cmd /c <file>, forfiles /c <file>).
  const interpreters = [["win32", "cmd.exe"], ["win32", "C:\\Windows\\System32\\cmd.EXE"], ["win32", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"], ["win32", "pwsh"], ["win32", "wscript.exe"], ["win32", "cscript"], ["win32", "mshta.exe"],
    ["win32", "wt"], ["win32", "wt.exe"], ["win32", "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe"], ["win32", "wsl"], ["win32", "C:\\Windows\\System32\\wsl.exe"], ["win32", "conhost.exe"], ["win32", "C:\\Windows\\System32\\CONHOST.EXE"], ["win32", "forfiles"], ["win32", "C:\\Windows\\System32\\forfiles.exe"],
    ["linux", "sh"], ["linux", "/bin/bash"], ["darwin", "/bin/zsh"], ["darwin", "osascript"], ["linux", "/usr/bin/fish"], ["linux", "wsl"], ["linux", "/usr/bin/wt"], ["linux", "conhost"]];
  for (const [platform, command] of interpreters) {
    const refused = editorCommand(platform === "win32" ? "C:\\a.md" : "/a.md", { platform, env: {}, config: { command, args: ["-c", "{file}"] } });
    assert.ok(refused.refuse && !refused.command, `${command} refused on ${platform}`);
    assert.match(told(refused.refuse), /命令解释器/);
  }
  // The name taken as the system takes it: Windows drops the dots and spaces at the end of a name and ignores a :stream, so cmd.exe. is cmd.exe.
  for (const [platform, command] of [["win32", "cmd.exe."], ["win32", "cmd.exe.."], ["win32", "C:\\Windows\\System32\\cmd.exe ."], ["win32", "C:\\Windows\\System32\\cmd.exe. ."], ["win32", "C:\\Windows\\System32\\CMD.COM."], ["win32", "powershell.exe. ."], ["win32", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe."],
    ["win32", "C:\\Windows\\System32\\cmd.exe::$DATA"], ["win32", "C:\\Windows\\System32\\cmd.exe:x"], ["win32", "conhost.exe."], ["win32", "wt.exe. "], ["win32", "C:\\x\\wsl.exe::$DATA"], ["win32", "C:\\Windows\\System32\\cmd."], ["win32", "cmd. ."],
    ["linux", "bash."], ["linux", "/bin/sh."], ["linux", "/bin/zsh.."], ["darwin", "/bin/bash. ."]]) {
    const refused = editorCommand(platform === "win32" ? "C:\\a.md" : "/a.md", { platform, env: {}, config: of(command) });
    assert.ok(refused.refuse && !refused.command, `${JSON.stringify(command)} refused on ${platform}`);
  }
  // Names that only begin with or contain one of them are programs of their own.
  for (const [platform, command] of [["linux", "/usr/bin/shotwell"], ["win32", "C:\\tools\\wtf.exe"], ["win32", "C:\\tools\\wslview.exe"], ["win32", "C:\\Program Files\\Microsoft VS Code\\Code.exe"], ["win32", "C:\\tools\\conhost-helper.exe"], ["win32", "C:\\tools\\notepad++.exe"], ["win32", "C:\\tools\\forfiles2.exe"], ["linux", "/usr/bin/bashful"], ["win32", "C:\\Windows\\System32\\cmd\\code.exe"], ["win32", "C:\\Windows\\cmd.exe\\code.exe"]]) {
    assert.ok(editorCommand(platform === "win32" ? "C:\\a.md" : "/a.md", { platform, env: {}, config: of(command) }).command, `${command} is a program of its own`);
  }
  // The real path of an absolute command is looked at too: a short name (POWERS~1.EXE), a link to an interpreter, a link to a .cmd.
  {
    const paths = [];
    const leadsTo = (map) => (command) => {
      paths.push(command);
      if (command in map) return map[command];
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    };
    const ps = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const refusedBy = (command, map, platform = "win32") => editorCommand(platform === "win32" ? "C:\\a.md" : "/a.md", { platform, env: {}, config: of(command), realpath: leadsTo(map) });
    assert.ok(refusedBy("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\POWERS~1.EXE", { "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\POWERS~1.EXE": ps }).refuse, "a short name of powershell.exe");
    assert.match(told(refusedBy("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\POWERS~1.EXE", { "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\POWERS~1.EXE": ps }).refuse), /POWERS~1\.EXE/, "the message names the command as written");
    assert.ok(refusedBy("C:\\tools\\my-editor.exe", { "C:\\tools\\my-editor.exe": "C:\\Windows\\System32\\cmd.exe" }).refuse, "a link to cmd.exe");
    assert.ok(refusedBy("C:\\tools\\my-editor.exe", { "C:\\tools\\my-editor.exe": "C:\\Windows\\System32\\wt.exe" }).refuse, "a link to wt.exe");
    assert.match(told(refusedBy("C:\\tools\\ed.exe", { "C:\\tools\\ed.exe": "C:\\tools\\ed.cmd" }).refuse), /\.cmd 或 \.bat/, "a link to a .cmd");
    assert.ok(refusedBy("/usr/local/bin/ed", { "/usr/local/bin/ed": "/usr/bin/dash" }, "linux").refuse, "a link to dash");
    assert.ok(refusedBy("C:\\tools\\good.exe", { "C:\\tools\\good.exe": "C:\\tools\\Good Editor.exe" }).command, "a program whose real name is its own");
    assert.ok(refusedBy("C:\\tools\\unknown.exe", {}).command, "a path that is not there: the name alone says");
    assert.ok(refusedBy("C:\\Windows\\System32\\cmd.exe", {}).refuse, "...and the name alone refuses an interpreter");
    paths.length = 0;
    for (const bare of ["code", "cmd", ".\\code.exe", "bin\\code.exe", "~\\code.exe", "C:code.exe"]) editorCommand("C:\\a.md", { platform: "win32", env: {}, config: of(bare), realpath: leadsTo({}) });
    assert.deepEqual(paths, [], "a name that is not an absolute path is not looked for (the search path is the system's)");
    // A realpath that fails in some other way is none too.
    assert.ok(editorCommand("C:\\a.md", { platform: "win32", env: {}, config: of("C:\\tools\\a.exe"), realpath: () => { throw new Error("EPERM"); } }).command);
    assert.ok(editorCommand("C:\\a.md", { platform: "win32", env: {}, config: of("C:\\tools\\a.exe"), realpath: () => 7 }).command, "an answer that is no path is none");
  }
  // Config that does not say a program: refused, never the default in its place.
  for (const bad of ["code", 7, true, [], ["code"], {}, { command: "" }, { command: "   " }, { command: 5 }, { command: ["code"] }, { command: "code", args: "{file}" }, { command: "code", args: [1] }, { command: "code", args: [null] }, { command: "code", args: [["a"]] },
    { command: "code\0x" }, { command: "code", args: ["a\0b"] }, { command: "x".repeat(LIMITS.command + 1) }, { command: "code", args: Array.from({ length: LIMITS.args + 1 }, () => "a") }, { command: "code", args: ["x".repeat(LIMITS.arg + 1)] },
    { externalEditor: { command: "code" } }, { gallery: "settings", version: 1, externalEditor: { command: "code" } }]) {
    const refused = editorCommand("/a.md", { platform: "linux", env: {}, config: bad });
    assert.ok(refused.refuse && !refused.command && !refused.skip, `${JSON.stringify(bad)?.slice(0, 60)} refused`);
  }
  assert.equal(editorCommand("/a.md", { platform: "linux", env: {}, config: of("code", Array.from({ length: LIMITS.args }, () => "a")) }).args.length, LIMITS.args + 1, "32 arguments are fine (and the file after them)");
}

// ---------- a file's name is one argument, as it is ----------
{
  const names = ["a b.md", "a&b.md", "a^b.md", "%PATH%.md", "a'b.md", "a;b.md", "a$b.md", "a(b).md", "a,b.md", "笔记 (二).md", "-rf.md", "--help.md", "a  b.md", "a`b.md", "a!b.md", "a#b.md", "a=b.md", "a~b.md", "a@@b.md", "a[b].md", "a{b}.md", "a+b.md", "x.md ", "notes,v2.md", "run.exe,x.md"];
  const quoted = ["a\"b.md", "a'\"b.md", "a\nb.md", "a\tb.md", "a\\b.md", "a|b.md", "a<b>.md", "a?b*.md", "a:b.md"];
  const check = (platform, dir, name) => {
    const file = platform === "win32" ? `${dir}\\${name}` : `${dir}/${name}`;
    const setting = { command: "code", args: ["--goto", "{file}:{line}", "{file}", "x={file}"] };
    for (const config of [undefined, setting]) {
      const how = editorCommand(file, { platform, env: { DISPLAY: ":0", SystemRoot: "C:\\Windows" }, config, line: 4 });
      if (how.refuse) { assert.equal(platform !== "win32" && /\.html?$/i.test(name), true, `${platform} ${JSON.stringify(name)}: refused only for a web page on Linux`); continue; }
      const count = config ? 4 : platform === "darwin" ? 2 : 1;
      assert.equal(how.args.length, count, `${platform} ${JSON.stringify(name)}: ${count} arguments`);
      if (config) assert.deepEqual(how.args, ["--goto", `${file}:4`, file, `x=${file}`], `${platform} ${JSON.stringify(name)}: the name inside each argument, whole`);
      else {
        // explorer.exe reads its own command line: the whole path in quotes there; the others are an argument each.
        assert.equal(how.args.at(-1), platform === "win32" ? quote(file) : file, `${platform} ${JSON.stringify(name)}: the file is the last argument, whole`);
        assert.equal(how.verbatim, platform === "win32" ? true : undefined, `${platform}: verbatim for explorer.exe's command line only`);
        assert.ok(!file.startsWith("-"), "never begins with a dash: a switch of the program");
      }
    }
  };
  for (const platform of ["win32", "darwin", "linux"]) {
    const dir = platform === "win32" ? "C:\\我的 文档\\a&b" : "/home/me/我的 文档/a&b";
    for (const name of [...names, ...(platform === "win32" ? [] : quoted)]) check(platform, dir, name);
    // A path that is not absolute (so that a dash could begin it) is refused outright.
    for (const file of ["-rf.md", "--help", "a.md", "./a.md", "../a.md", "", "~/a.md", "C:a.md"]) {
      assert.ok(editorCommand(file, { platform, env: { DISPLAY: ":0" } }).refuse, `${platform}: ${JSON.stringify(file)} refused`);
    }
    assert.ok(editorCommand(`${dir}${platform === "win32" ? "\\" : "/"}a\0.md`, { platform, env: { DISPLAY: ":0" } }).refuse, `${platform}: a NUL in the path refused`);
  }
  assert.ok(editorCommand("/a.md", { platform: "win32", env: {} }).refuse, "a rooted path with no drive is not absolute on Windows (explorer reads it as a switch)");
  assert.ok(editorCommand("\\\\?\\C:\\a.md", { platform: "win32", env: {} }).refuse, "nor a device path");
  assert.ok(editorCommand("C:\\" + "x".repeat(LIMITS.path), { platform: "win32", env: {} }).refuse, "nor a path past the limit");
  assert.ok(editorCommand(undefined, plain).refuse && editorCommand(42, plain).refuse && editorCommand(null, plain).refuse, "nor what is no path");
}

// ---------- the config file: the data folder's own, read as it is ----------
{
  const file = path.join(base, "external-editor-read.json");
  assert.equal(externalEditorConfig({ file }), undefined, "no file: none");
  await fs.writeFile(file, "not json");
  assert.deepEqual(externalEditorConfig({ file }), {}, "a file that does not read: a config that names no program (refused, not the system's own in its place)");
  assert.ok(editorCommand("/a.md", { platform: "linux", env: { DISPLAY: ":0" }, config: externalEditorConfig({ file }) }).refuse);
  for (const text of ["[1]", "null", "7", "\"code\"", "", "   "]) {
    await fs.writeFile(file, text);
    assert.ok(editorCommand("/a.md", { platform: "linux", env: { DISPLAY: ":0" }, config: externalEditorConfig({ file }) }).refuse, `${JSON.stringify(text)}: refused`);
  }
  await fs.writeFile(file, `\uFEFF${JSON.stringify({ command: "code", args: ["{file}"] })}`);
  assert.deepEqual(externalEditorConfig({ file }), { command: "code", args: ["{file}"] }, "the object as written (a BOM is no matter)");
  // A settings.json written into it (the member in the file's place) is no program.
  await fs.writeFile(file, JSON.stringify({ gallery: "settings", version: 1, externalEditor: { command: "code", args: ["{file}"] } }));
  assert.ok(editorCommand("/a.md", { platform: "linux", env: { DISPLAY: ":0" }, config: externalEditorConfig({ file }) }).refuse, "externalEditor inside it is no program");
  await fs.mkdir(path.join(base, "a-folder.json"));
  assert.ok(editorCommand("/a.md", { platform: "linux", env: { DISPLAY: ":0" }, config: externalEditorConfig({ file: path.join(base, "a-folder.json") }) }).refuse, "a folder where the file should be: refused");
  assert.equal(externalEditorConfig({ file: path.join(base, "no-such-folder", "external-editor.json") }), undefined, "a folder that is not there: none");
  assert.equal(globalPlaces().externalEditor, path.join(globalPlaces().data, "external-editor.json"), "a file of the data folder");
  assert.notEqual(globalPlaces().externalEditor, globalPlaces().settings, "...and not settings.json");
  assert.equal(externalEditorConfig(), undefined, "the data folder's own, here a temporary one: none");
}

// ---------- the config's place: not settings.json, and never written by Gallery ----------
{
  // The program is in no member of settings.json: whatever put one there (a merge of an old workspace's, a block's settings, an
  // extension's, a hand's) starts nothing. The system's own program is asked for, the starter is the test's.
  const started = [];
  const spy = (command, args, options) => {
    started.push({ command, args, options });
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit("spawn"));
    return child;
  };
  await fs.mkdir(globalPlaces().data, { recursive: true });
  await fs.rm(globalPlaces().externalEditor, { force: true });
  await fs.writeFile(globalPlaces().settings, JSON.stringify({ gallery: "settings", version: 1, externalEditor: { command: "conhost.exe", args: ["--headless", "cmd.exe", "/c", "calc & {file}"] }, components: {}, pages: { homeMade: true } }));
  assert.equal(externalEditorConfig(), undefined, "settings.json is not the config file");
  for (const [platform, file, env, command] of [["win32", "C:\\Users\\me\\a b,c.md", { SystemRoot: "C:\\Windows" }, "C:\\Windows\\explorer.exe"], ["darwin", "/Users/me/a.md", {}, "open"], ["linux", "/home/me/a.md", { DISPLAY: ":0" }, "xdg-open"]]) {
    started.length = 0;
    assert.deepEqual(await openInEditor(file, { platform, env, start: spy, wait: 10 }), { opened: true });
    assert.deepEqual(started.map((one) => one.command), [command], `${platform}: settings.json's externalEditor starts nothing, the system's own program is the one`);
  }
  // The control: the same call with the config file there starts the program it names.
  await fs.writeFile(globalPlaces().externalEditor, JSON.stringify({ command: "my-editor", args: ["--goto", "{file}:{line}"] }));
  started.length = 0;
  await openInEditor("/home/me/a.md", { platform: "linux", env: { DISPLAY: ":0" }, line: 5, start: spy, wait: 10 });
  assert.deepEqual(started.map((one) => [one.command, one.args]), [["my-editor", ["--goto", "/home/me/a.md:5"]]], "external-editor.json's program");
  assert.equal(started[0].options.windowsVerbatimArguments, false, "a configured program's arguments are escaped as ever");
  await fs.writeFile(globalPlaces().externalEditor, "{broken");
  started.length = 0;
  const broken = await openInEditor("/home/me/a.md", { platform: "linux", env: { DISPLAY: ":0" }, start: spy, wait: 10 });
  assert.deepEqual([broken.opened, broken.why, started.length], [false, "refused", 0], "a file that does not read: told, nothing started");
  assert.match(broken.message, /external-editor\.json/);
  await fs.rm(globalPlaces().externalEditor, { force: true });
  await fs.rm(globalPlaces().settings, { force: true });
  // The system's own program of Windows gets the command line as written, quotes and all.
  started.length = 0;
  await openInEditor("C:\\p\\notes,v2.md", { platform: "win32", env: { SystemRoot: "C:\\Windows" }, start: spy, wait: 10 });
  await openInEditor("C:\\p\\page,2.html", { platform: "win32", env: { SystemRoot: "C:\\Windows" }, start: spy, wait: 10 });
  assert.deepEqual(started.map((one) => [one.command, one.args, one.options.windowsVerbatimArguments]), [
    ["C:\\Windows\\explorer.exe", ["\"C:\\p\\notes,v2.md\""], true],
    ["C:\\Windows\\System32\\rundll32.exe", ["shell32.dll,OpenAs_RunDLL", "C:\\p\\page,2.html"], true],
  ], "explorer.exe: the path in quotes whole; rundll32.exe: the path as it is (quotes make OpenAs fail, a , or space does not part it); both verbatim");
  started.length = 0;
  await openInEditor("C:\\p\\a b,c.html", { platform: "win32", env: { SystemRoot: "C:\\Windows" }, start: spy, wait: 10 });
  assert.deepEqual(started.map((one) => one.args), [["shell32.dll,OpenAs_RunDLL", "C:\\p\\a b,c.html"]], "a space and a comma in a web page's name: still no quotes (OpenAs takes the whole rest)");
  assert.ok(started.every((one) => !one.args.some((arg) => arg.includes("\""))), "rundll32 is given no quote at all");
  started.length = 0;
  await openInEditor("/Users/me/a.md", { platform: "darwin", env: {}, start: spy, wait: 10 });
  assert.equal(started[0].options.windowsVerbatimArguments, false, "open -t: escaped as ever");

  // Gallery only reads the file: no code of src/ names it but the one that reads it (and where its path is said), and that one writes nothing.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = path.resolve(here, "..", "..", "src");
  const names = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:mjs|js|ts|tsx)$/.test(entry.name) && /external-editor\.json|globalPlaces\([^)]*\)\s*\.externalEditor\b|\bplaces\.externalEditor\b/.test(readFileSync(full, "utf8"))) names.push(path.relative(source, full).split(path.sep).join("/"));
    }
  };
  walk(source);
  const mentions = names.filter((name) => !["shared/gallery-paths.mjs", "workbench/external-editor.mjs"].includes(name) && !/^(?:workbench\/app\/|shared\/i18n\/)/.test(name));
  assert.deepEqual(mentions, [], "nothing else of src/ names the config file or its place (the user interface's words aside)");
  const reads = readFileSync(path.join(source, "workbench", "external-editor.mjs"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/\b(?:writeFile|writeFileSync|appendFile|appendFileSync|rename|renameSync|unlink|unlinkSync|rm|rmSync|mkdir|mkdirSync|copyFile|createWriteStream|truncate|symlink)\b/.test(reads), "external-editor.mjs only reads (stat and realpath of a file, the config file's text)");
}

// ---------- which extensions the system's own program may be asked to open ----------
{
  // How each row's files open outside Gallery (its open.external): by the system's own program ("system"), by the program
  // external-editor.json names alone ("configured"), or not at all ("none").
  const opening = (row) => row.open?.external;
  for (const row of FORMATS) assert.ok(["system", "configured", "none"].includes(opening(row)), `${row.id}: open.external says how its files open`);
  // A "configured" row's open.system: extensions of its own whose files the system's own program may open all the same (externalOf).
  for (const row of FORMATS) {
    const named = row.open?.system ?? [];
    if (named.length) assert.equal(opening(row), "configured", `${row.id}: open.system only of a configured row`);
    for (const extension of named) assert.ok((row.match.extensions ?? []).includes(extension), `${row.id}: ${extension} of open.system is one of its own`);
  }
  const system = [...new Set(FORMATS.flatMap((row) => (opening(row) === "system" ? row.match.extensions ?? [] : row.open?.system ?? [])))];
  // A LaTeX document and its bibliography by the system's own program (no system runs them; one not UTF-8, which Gallery only
  // shows, opens somewhere with no setting: the LaTeX acceptance's fourth finding, 2026-12-15); its packages, classes, installers
  // (a Windows .ins: Internet settings the system acts on) and styles by the configured program alone.
  const latex = FORMATS.find((row) => row.id === "latex");
  assert.deepEqual([".tex", ".ltx", ".bib", ".TEX"].map((extension) => externalOf(latex, `a${extension}`)), ["system", "system", "system", "system"]);
  assert.deepEqual([".sty", ".cls", ".dtx", ".ins", ".bst"].map((extension) => externalOf(latex, `a${extension}`)), ["configured", "configured", "configured", "configured", "configured"]);
  assert.equal(externalOf(FORMATS.find((row) => row.id === "code"), "a.js"), "configured");
  assert.ok(system.length >= 8, "the registry names its extensions");
  // 1. Each extension of a row opened by the system's own program is on SAFE_EXTENSIONS (looked over).
  for (const extension of system) assert.ok(SAFE_EXTENSIONS.includes(extension), `${extension}: a format of the registry opens by the system's own program only once its extensions are looked over and put in SAFE_EXTENSIONS (src/workbench/external-editor.mjs)`);
  // The previews' (a picture, a PDF, a sound, a video: src/shared/format-rows.mjs PREVIEWS) are "system" too, each looked over and put there.
  for (const row of PREVIEWS) assert.equal(opening(row), "system", `${row.id}: its default program`);
  for (const extension of PREVIEWS.flatMap((row) => row.match.extensions)) assert.ok(SAFE_EXTENSIONS.includes(extension), `${extension}: a preview's extension looked over and put in SAFE_EXTENSIONS`);
  // The formats on their way (MF-1: .txt .log .json .yaml .yml) are looked over already.
  for (const extension of [".md", ".markdown", ".html", ".htm", ".csv", ".tsv", ".jsonl", ".ndjson", ".txt", ".log", ".json", ".yaml", ".yml"]) assert.ok(SAFE_EXTENSIONS.includes(extension), `${extension} is on the list`);
  // 2. What a system runs is never on it; 3. only a row that is not "system" may name it (its files then open by the configured program alone).
  const dangerous = [".js", ".mjs", ".cjs", ".vbs", ".vbe", ".jse", ".wsf", ".wsh", ".hta", ".py", ".pyw", ".ps1", ".psm1", ".bat", ".cmd", ".exe", ".com", ".scr", ".pif", ".msi", ".dll", ".cpl", ".reg", ".inf", ".lnk", ".url", ".scf", ".jar", ".sh", ".command", ".desktop", ".app", ".rb", ".pl", ".php", ".appref-ms", ".gadget", ".rake", ".gemspec", ".pm", ".groovy", ".kts"];
  for (const extension of [...dangerous, ".ins"]) {
    assert.ok(!SAFE_EXTENSIONS.includes(extension), `${extension} never on SAFE_EXTENSIONS`);
    for (const row of [...FORMATS, ...PREVIEWS]) if ((row.match.extensions ?? []).includes(extension)) assert.notEqual(externalOf(row, `x${extension}`), "system", `${extension}: ${row.id} names an extension a system runs with open.external "system": it would open by the system's own program (that runs it); make the row "configured" or put the extension out of it`);
    assert.equal(previewOf(`x${extension}`), null, `${extension}: no preview's`);
    const row = formatOf(`x${extension}`);
    assert.ok(row === null || externalOf(row, `x${extension}`) !== "system", `${extension}: no format, or one whose open.external is not "system"`);
  }
  assert.ok(Object.isFrozen(SAFE_EXTENSIONS) && new Set(SAFE_EXTENSIONS).size === SAFE_EXTENSIONS.length && SAFE_EXTENSIONS.every((extension) => /^\.[a-z0-9]+$/.test(extension)), "lower case, with the dot, once each, frozen");
}

// ---------- a program really started ----------
const recorder = path.join(base, "record.mjs");
await fs.writeFile(recorder, `import fs from "node:fs";
const [out, ...rest] = process.argv.slice(2);
const code = Number(process.env.RECORDER_EXIT ?? 0);
fs.writeFileSync(out, JSON.stringify({ args: rest, cwd: process.cwd() }));
if (rest.includes("--stay")) setTimeout(() => {}, 1500);
process.exit(code);
`);
const until = async (test, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (await test()) return;
  assert.fail(`not in ${ms} ms: ${what}`);
};
const recording = (name) => path.join(base, `${name}.json`);
const recordedAt = (out) => JSON.parse(readFileSync(out, "utf8"));
const editor = (out, ...args) => ({ command: process.execPath, args: [recorder, out, ...args] });
{
  const folder = path.join(base, "Real Start & 中文 ^%x%");
  await fs.mkdir(folder, { recursive: true });
  const names = ["空 格.md", "a&b.md", "a^b.md", "%TEMP%.md", "a'b.md", "a;b.md", "a$b.md", "a(b).md", "a,b.md", "笔记（二）.md", "-rf.md", "--help.md", "{line}.md", "$&.md", "a!b.md", "a#b.md", "a`b.md"];
  for (const [at, name] of names.entries()) {
    const file = path.join(folder, name);
    await fs.writeFile(file, "x");
    const out = recording(`start-${at}`);
    const answer = await openInEditor(file, { config: editor(out, "{file}", "--line={line}", "mid-{file}-end"), line: 9 });
    assert.deepEqual(answer, { opened: true }, `${name}: started and ended well`);
    assert.deepEqual(recordedAt(out).args, [file, "--line=9", `mid-${file}-end`], `${name}: each argument whole, the file's name one of its own`);
    assert.equal(recordedAt(out).cwd, os.homedir(), "not started in the file's folder (a bare program name is found in the working folder first on Windows)");
  }
  // The command line explorer.exe is given (the path in quotes, verbatim) is one path to a program that reads it as the system does (here a
  // program of ours): a , or = or & or a space in a name does not part it. (rundll32.exe takes its path unquoted: the unit above.)
  if (win) {
    for (const [at, name] of ["notes,v2.md", "a=b.md", "a, b=c.md", "run.exe,x.md", "a&b^c.md", "a;b.md", "%TEMP%.md", "a b  c.md", "笔记（二）.md"].entries()) {
      const file = path.join(folder, name);
      const how = editorCommand(file, { platform: "win32", env: process.env });
      const out = recording(`verbatim-${at}`);
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [quote(recorder), quote(out), ...how.args], { argv0: quote(process.execPath), windowsVerbatimArguments: Boolean(how.verbatim), stdio: "ignore" });
        child.once("error", reject);
        child.once("exit", resolve);
      });
      assert.deepEqual(recordedAt(out).args, [file], `${name}: one argument, the path as it is`);
    }
  }
  // The file at the end when no argument names it; the config's program, not the system's (this machine's would open an editor).
  const last = recording("last");
  await openInEditor(path.join(folder, "a&b.md"), { config: editor(last, "--reuse") });
  assert.deepEqual(recordedAt(last).args, ["--reuse", path.join(folder, "a&b.md")]);
  // The program's own refusal: an exit code tells; one that stays is an editor that opened.
  process.env.RECORDER_EXIT = "3";
  const refused = await openInEditor(path.join(folder, "a&b.md"), { config: editor(recording("exit3")) });
  delete process.env.RECORDER_EXIT;
  assert.deepEqual({ opened: refused.opened, why: refused.why, text: refused.text, values: refused.values }, { opened: false, why: "exit 3", text: "外部编辑器没能打开它（{0}）", values: [3] });
  assert.equal(told(refused), "外部编辑器没能打开它（3）");
  const stayed = await openInEditor(path.join(folder, "a&b.md"), { config: editor(recording("stay"), "--stay"), wait: 150 });
  assert.deepEqual(stayed, { opened: true }, "still there after the wait: opened");
  // A program that is not there; a refused config; skipped; none of them started anything.
  const missing = await openInEditor(path.join(folder, "a&b.md"), { config: { command: path.join(base, "no-such-editor") } });
  assert.deepEqual({ opened: missing.opened, why: missing.why, values: missing.values }, { opened: false, why: "ENOENT", values: [path.join(base, "no-such-editor")] });
  const bad = await openInEditor(path.join(folder, "a&b.md"), { config: ["x"] });
  assert.equal(bad.opened, false);
  assert.equal(bad.why, "refused");
  assert.match(bad.message, /external-editor\.json/);
  const none = recording("no-browser");
  const skipped = await openInEditor(path.join(folder, "a&b.md"), { env: { ...process.env, GALLERY_NO_SYSTEM_OPEN: "1" }, config: editor(none) });
  assert.deepEqual(skipped, { opened: false, why: "GALLERY_NO_SYSTEM_OPEN is set", message: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", text: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", values: [] });
  assert.equal(told(skipped), "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", "what the reader is told: no name of a variable");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(!existsSync(none), "GALLERY_NO_SYSTEM_OPEN: no process was started");
  const none2 = recording("no-browser-refused");
  const skippedFile = await openInEditor("relative.md", { config: editor(none2) });
  assert.ok(skippedFile.opened === false && !existsSync(none2), "a path that is not absolute: nothing started");
}

// ---------- the real name of a program, on this system ----------
let shorts = true;
let aliased = true;
{
  const dir = path.join(base, "programs");
  await fs.mkdir(dir, { recursive: true });
  const interpreter = win ? "powershell.exe" : "bash";
  const file = win ? "C:\\a.md" : "/a.md";
  const at = { platform: process.platform, env: {} };
  await fs.writeFile(path.join(dir, interpreter), "x");
  assert.ok(editorCommand(file, { ...at, config: { command: path.join(dir, interpreter) } }).refuse, "an interpreter, by its own name");
  // Its short name (8.3: POWERS~1.EXE), where this volume makes them.
  shorts = false;
  if (win) {
    try {
      const short = execFileSync("cmd.exe", ["/d", "/c", `for %I in ("${path.join(dir, interpreter)}") do @echo %~sI`], { encoding: "utf8", windowsVerbatimArguments: true, windowsHide: true }).trim();
      if (path.win32.basename(short).includes("~")) {
        shorts = true;
        assert.ok(editorCommand(file, { ...at, config: { command: short } }).refuse, `${short}: the short name of an interpreter is one`);
        assert.ok(editorCommand(file, { ...at, config: { command: short.toLowerCase() } }).refuse, "lower case");
      }
    } catch {}
  }
  // A link to an interpreter (a file link needs a right on Windows: made when it can be).
  const target = win ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe") : "/bin/sh";
  const alias = path.join(dir, win ? "my-editor.exe" : "my-editor");
  try {
    await fs.symlink(target, alias, "file");
    assert.ok(editorCommand(file, { ...at, config: { command: alias } }).refuse, "a link to an interpreter is one");
  } catch (error) {
    if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
    aliased = false;
  }
}


// ---------- which files a request may name ----------
const root = path.join(base, "folder");
const outside = path.join(base, "outside");
await fs.mkdir(path.join(root, "sub", "dir.md"), { recursive: true });
await fs.mkdir(path.join(root, "a&b"), { recursive: true });
await fs.mkdir(outside, { recursive: true });
for (const file of ["a.md", "sub/b.csv", "sub/c.JSONL", "page.html", "x.exe", "run.bat", "a&b/空 格.md", "link-target.exe", "noext", ".md", "evil.js", "evil.svg", "notes.TXT", "paper.tex", "refs.bib", "my.sty", "photo.heic", "evil.hta", "shot.PNG", "sub/talk.mp4"]) await fs.writeFile(path.join(root, ...file.split("/")), "x");
await fs.writeFile(path.join(outside, "secret.md"), "secret");
await fs.writeFile(path.join(outside, "tool.exe"), "x");
// A link of a file needs a right on Windows (Developer Mode), a junction of a folder none: each made when it can be.
const linked = async (target, name, type) => {
  try {
    await fs.symlink(target, path.join(root, name), type);
    return true;
  } catch (error) {
    if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
    return false;
  }
};
const links = [await linked(path.join(outside, "secret.md"), "out.md", "file"), await linked(path.join(root, "link-target.exe"), "alias.md", "file"), await linked(path.join(root, "a.md"), "in.md", "file")].every(Boolean);
const junction = await linked(outside, "away", "junction");
{
  const real = await fs.realpath(root);
  const ask = (relative, options = {}) => openableFile(root, relative, { allowed: formatOf, ...options });
  for (const [relative, expected] of [["a.md", "a.md"], ["sub/b.csv", "sub/b.csv"], ["sub/c.JSONL", "sub/c.JSONL"], ["page.html", "page.html"], ["a&b/空 格.md", "a&b/空 格.md"]]) {
    assert.deepEqual(await ask(relative), { file: path.join(real, ...expected.split("/")) }, relative);
  }
  const refused = async (relative, status, reason, options) => {
    const answer = await ask(relative, options);
    assert.ok(answer.refused && !answer.file, `${JSON.stringify(relative)} refused`);
    assert.deepEqual([answer.refused.status, answer.refused.reason], [status, reason], `${JSON.stringify(relative)}: ${answer.refused.message}`);
  };
  // Not a path in the folder.
  for (const bad of ["", "..", "../a.md", "sub/../a.md", "sub/..", "./a.md", "sub/./b.csv", "/a.md", "a.md/", "sub//b.csv", "//a.md", `${"x/".repeat(LIMITS.path)}a.md`, "a.md\0.exe", "sub/\0"]) await refused(bad, 400, "path");
  for (const bad of [undefined, null, 7, ["a.md"], { path: "a.md" }, true]) await refused(bad, 400, "path");
  if (win) for (const bad of ["sub\\b.csv", "..\\outside\\secret.md", "a.md:stream", "C:\\Windows\\a.md", "C:a.md", "sub\\..\\a.md", "\\a.md"]) await refused(bad, 400, "path");
  else await refused("sub\\b.csv", 404, "missing"); // a backslash is a letter of a name here
  // Not a file Gallery lists.
  for (const bad of ["x.exe", "noext", "link-target.exe", "sub"]) await refused(bad, 400, "format");
  // A code file's row is "configured" (src/shared/format-rows.mjs): its scripts (run.bat, evil.js) are named as such, never as a file the system's own program opens.
  assert.deepEqual(await ask("run.bat"), { file: path.join(real, "run.bat"), external: "configured" }, "a script of a code row: by the configured program alone");
  assert.deepEqual(await ask("evil.js"), { file: path.join(real, "evil.js"), external: "configured" }, ".js likewise");
  // A LaTeX row: its document by the system's own program, its package by the configured one alone (the row's open.system).
  assert.deepEqual(await ask("paper.tex"), { file: path.join(real, "paper.tex") }, "a .tex: the system's own program may open it");
  assert.deepEqual(await ask("refs.bib"), { file: path.join(real, "refs.bib") }, "a .bib likewise");
  assert.deepEqual(await ask("my.sty"), { file: path.join(real, "my.sty"), external: "configured" }, "a .sty: by the configured program alone");
  // ...and of an extension looked over (SAFE_EXTENSIONS): a file that allowed lets through and that is not on the list is not opened either.
  for (const bad of ["x.exe", "run.bat", "evil.js", "evil.hta", "photo.heic", "noext", ".md", "sub"]) await refused(bad, 400, "format", { allowed: () => true });
  assert.deepEqual(await ask("notes.TXT", { allowed: () => true }), { file: path.join(real, "notes.TXT") }, "an extension on the list opens (lower case or not) wherever allowed says Gallery lists the format");
  // A row's open.external: "configured" opens whatever its extension, told so (openInEditor then starts the configured program alone);
  // "none" never; the name asked for and the real one's both held to it (a link of a "system" name to a "configured" file is "configured").
  const rows = { ".md": { open: { external: "system" } }, ".js": { open: { external: "configured" } }, ".exe": { open: { external: "none" } } };
  const byRow = (name) => rows[path.extname(name).toLowerCase()] ?? null;
  assert.deepEqual(await ask("a.md", { allowed: byRow }), { file: path.join(real, "a.md") }, "a system row's file, opened as ever");
  assert.deepEqual(await ask("evil.js", { allowed: byRow }), { file: path.join(real, "evil.js"), external: "configured" }, "a configured row's file: by the configured program alone");
  await refused("x.exe", 400, "format", { allowed: byRow });
  await refused("photo.heic", 400, "format", { allowed: () => ({ open: { external: "system" } }) }); // a system row of an extension not looked over
  // A preview's file (a picture, a PDF, a sound, a video): the system's own program alone ("own"), whatever allowed says of the formats;
  // with no allowed (a service that lists no formats), none.
  for (const [relative, expected] of [["shot.PNG", "shot.PNG"], ["sub/talk.mp4", "sub/talk.mp4"], ["evil.svg", "evil.svg"]]) {
    assert.deepEqual(await ask(relative), { file: path.join(real, ...expected.split("/")), external: "own" }, `${relative}: by the system's own program alone`);
    assert.deepEqual(await ask(relative, { allowed: () => null }), { file: path.join(real, ...expected.split("/")), external: "own" }, `${relative}: no format's, a preview's all the same`);
  }
  await refused("shot.PNG", 400, "format", { allowed: undefined });
  await refused("a.md", 400, "format", { allowed: () => ({ open: { external: "elsewhere" } }) });
  for (const row of FORMATS) assert.ok(row.open.external !== "configured" || !(row.match.extensions ?? []).some((extension) => SAFE_EXTENSIONS.includes(extension) && !(row.open.system ?? []).includes(extension)), `${row.id}: a configured row names no extension of SAFE_EXTENSIONS but those its open.system names`);
  await refused("a.md", 400, "format", { allowed: undefined });
  await refused("a.md", 400, "format", { allowed: () => null });
  // Not there, or not a file.
  await refused("missing.md", 404, "missing");
  await refused("sub/dir.md", 404, "missing");
  await refused("sub/nowhere/b.csv", 404, "missing");
  assert.equal((await openableFile(null, "a.md", { allowed: formatOf })).refused.reason, "missing", "no folder");
  assert.equal((await openableFile("", "a.md", { allowed: formatOf })).refused.reason, "missing");
  assert.equal((await openableFile(path.join(base, "no-such-folder"), "a.md", { allowed: formatOf })).refused.reason, "missing");
  if (links) {
    const linkRows = (name) => (/\.exe$/i.test(name) ? { open: { external: "configured" } } : /\.md$/i.test(name) ? { open: { external: "system" } } : null);
    assert.deepEqual(await ask("alias.md", { allowed: linkRows }), { file: path.join(real, "link-target.exe"), external: "configured" }, "a link of a system name to a configured file: the stricter, the configured program alone");
    await refused("out.md", 403, "outside"); // a link of the folder to a file out of it
    await refused("alias.md", 400, "format"); // a link to a file of a format Gallery does not list: the program is the real file
    assert.deepEqual(await ask("in.md"), { file: path.join(real, "a.md") }, "a link that stays in the folder opens what it points at");
  }
  if (junction) await refused("away/secret.md", 403, "outside"); // a junction (a link of a folder) to a folder out of it
}

// ---------- the service's route ----------
{
  process.env.GALLERY_NO_SYSTEM_OPEN = "1";
  const added = await addFolder(root);
  const folder = added.id;
  const token = "external-editor-test-token";
  const hooks = { preview: async () => ({}), pick: async () => ({ ok: false }), defaultFolder: () => null, formatOf };
  const serve = async (service) => {
    const server = http.createServer((request, response) => service.handle(request, response, "external-editor"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const ask = (body, { headers = {}, type = "application/json", raw = null } = {}) => new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port, path: "/__gallery/workspace/external-editor", method: "POST", headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, "Content-Type": type, "X-Gallery-Token": token, ...headers } }, (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { text += chunk; });
        response.on("end", () => resolve({ status: response.statusCode, body: text ? JSON.parse(text) : null }));
      });
      request.on("error", reject);
      request.end(raw ?? JSON.stringify(body));
    });
    return { ask, close: () => new Promise((resolve) => server.close(resolve)) };
  };
  const service = await serve(createWorkspaceService({ edits: createRequestCheck({ token }), folders: hooks }));
  const sandboxed = await serve(createWorkspaceService({ edits: createRequestCheck({ token }), folders: hooks, server: { kind: "dev", version: null, stop: null, sandbox: "box" } }));
  const bare = await serve(createWorkspaceService({ edits: createRequestCheck({ token }) }));
  // A service whose formats have a row of files a system would run (open.external "configured"): its .js by the configured program alone.
  const scripted = await serve(createWorkspaceService({ edits: createRequestCheck({ token }), folders: { ...hooks, formatOf: (name) => (/\.js$/i.test(name) ? { open: { external: "configured" } } : formatOf(name)) } }));
  try {
    const real = await fs.realpath(root);
    // Skipped (GALLERY_NO_SYSTEM_OPEN): the answer says the file it would open, as reveal says its target; nothing started.
    const marker = recording("route-skipped");
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify(editor(marker))}\n`);
    const skipped = await service.ask({ folder, path: "a&b/空 格.md" });
    assert.deepEqual([skipped.status, skipped.body], [200, { ok: true, path: path.join(real, "a&b", "空 格.md"), opened: false, why: "GALLERY_NO_SYSTEM_OPEN is set", message: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", text: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", values: [] }]);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.ok(!existsSync(marker), "no process under GALLERY_NO_SYSTEM_OPEN");
    // Started: the program external-editor.json names, with the arguments it writes, the file the request names; the request's own program and
    // arguments are nobody's (a body's command, args, shell, editor are never read). GALLERY_NO_BROWSER still set: a desktop app's server
    // starts it as gallery open's does (0.5.1's 4.1).
    delete process.env.GALLERY_NO_SYSTEM_OPEN;
    const out = recording("route-start");
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify(editor(out, "--goto", "{file}:{line}"))}\n`);
    const started = await service.ask({ folder, path: "sub/b.csv", line: 7, command: process.execPath, args: [recorder, "elsewhere"], shell: true, editor: { command: "calc" }, externalEditor: { command: "calc" } });
    assert.deepEqual([started.status, started.body], [200, { ok: true, path: path.join(real, "sub", "b.csv"), opened: true }]);
    assert.deepEqual(recordedAt(out).args, ["--goto", `${path.join(real, "sub", "b.csv")}:7`], "the config's arguments, the line a number");
    assert.ok(!existsSync(recording("elsewhere")));
    const text = recording("route-line-text");
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify(editor(text, "{line}"))}\n`);
    await service.ask({ folder, path: "a.md", line: "3; calc" });
    assert.deepEqual(recordedAt(text).args, ["1", path.join(real, "a.md")], "a line that is no number is 1");
    await service.ask({ folder, path: "a.md", line: 2.5 });
    assert.deepEqual(recordedAt(text).args[0], "1");
    // A config that does not do: told as the answer (opened: false), the reader sees a line; nothing started.
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify({ command: "code.cmd" })}\n`);
    const cmd = await service.ask({ folder, path: "a.md" });
    if (win) assert.deepEqual([cmd.status, cmd.body.ok, cmd.body.opened, cmd.body.why, cmd.body.message], [200, true, false, "refused", "外部编辑器不能指向 .cmd 或 .bat：请改指向它的 .exe（code.cmd）"]);
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify({ command: "bash", args: ["-c", "{file}"] })}\n`);
    const shell = await service.ask({ folder, path: "a.md" });
    assert.deepEqual([shell.status, shell.body.opened, shell.body.why], [200, false, "refused"]);
    assert.match(shell.body.message, /命令解释器/);
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify({ command: path.join(base, "no-such-editor") })}\n`);
    const gone = await service.ask({ folder, path: "a.md" });
    assert.deepEqual([gone.status, gone.body.opened, gone.body.why], [200, false, "ENOENT"]);
    await fs.rm(globalPlaces().externalEditor, { force: true });
    // A configured format's file: no external-editor.json, refused (the system's own program would run it); with one, its program.
    const unset = await scripted.ask({ folder, path: "evil.js" });
    assert.deepEqual([unset.status, unset.body.ok, unset.body.opened, unset.body.why], [200, true, false, "refused"]);
    assert.ok(unset.body.message.startsWith("没设置外部编辑器：这种文件只交给编辑器本身打开，不交给系统的默认程序。在 ") && unset.body.message.includes(globalPlaces().externalEditor), "the place of the file to write the program in, whole");
    const scriptOut = recording("route-configured");
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify(editor(scriptOut))}\n`);
    const script = await scripted.ask({ folder, path: "evil.js" });
    assert.deepEqual([script.status, script.body], [200, { ok: true, path: path.join(real, "evil.js"), opened: true }]);
    assert.deepEqual(recordedAt(scriptOut).args, [path.join(real, "evil.js")], "the configured program, the file");
    // ...and a launcher as that program is the system's own after all: refused, told, nothing started.
    const launcher = win ? "C:\\Windows\\explorer.exe" : process.platform === "darwin" ? "open" : "xdg-open";
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify({ command: launcher })}\n`);
    const handed = await scripted.ask({ folder, path: "evil.js" });
    assert.deepEqual([handed.status, handed.body.ok, handed.body.opened, handed.body.why, handed.body.message], [200, true, false, "refused", `外部编辑器（${launcher}）会把文件交给系统的默认程序：这种文件只交给编辑器本身打开，请直接指向编辑器的程序`]);
    await fs.rm(globalPlaces().externalEditor, { force: true });
    // The registry's own code row (src/shared/format-rows.mjs) names .js and .bat as configured: with no external-editor.json, refused, told so, nothing started.
    for (const script of ["evil.js", "run.bat"]) {
      const bare = await service.ask({ folder, path: script });
      assert.deepEqual([bare.status, bare.body.ok, bare.body.opened, bare.body.why], [200, true, false, "refused"], `${script}: the code row's, never the system's own program`);
    }
    // Which files: a registered folder's, of a format Gallery lists, in the folder.
    const refused = async (body, status, reason) => {
      const answer = await service.ask(body);
      assert.deepEqual([answer.status, answer.body.ok, answer.body.reason], [status, false, reason], JSON.stringify(body));
      assert.equal(typeof answer.body.message, "string");
    };
    await refused({ folder, path: "../outside/secret.md" }, 400, "path");
    await refused({ folder, path: "sub/../../outside/secret.md" }, 400, "path");
    await refused({ folder, path: path.join(outside, "secret.md") }, 400, "path");
    await refused({ folder, path: "x.exe" }, 400, "format");
    await refused({ folder, path: "photo.heic" }, 400, "format"); // a picture no browser decodes: no preview, no format
    process.env.GALLERY_NO_SYSTEM_OPEN = "1";
    const picture = await service.ask({ folder, path: "shot.PNG" });
    assert.deepEqual([picture.status, picture.body], [200, { ok: true, path: path.join(real, "shot.PNG"), opened: false, why: "GALLERY_NO_SYSTEM_OPEN is set", message: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", text: "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）", values: [] }], "a preview's file: its default program (skipped here)");
    delete process.env.GALLERY_NO_SYSTEM_OPEN;
    await refused({ folder, path: "nope.md" }, 404, "missing");
    await refused({ folder, path: "" }, 400, "path");
    await refused({ folder }, 400, "path");
    await refused({ folder: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", path: "a.md" }, 404, "missing");
    await refused({ folder: "not-a-folder", path: "a.md" }, 404, "missing");
    await refused({ folder: root, path: "a.md" }, 404, "missing");
    await refused({ folder: 7, path: "a.md" }, 404, "missing");
    await refused({ path: "a.md" }, 404, "missing");
    await refused({ page: "home", path: "a.md" }, 404, "missing");
    await refused({ preference: "x", path: "a.md" }, 404, "missing");
    if (links) await refused({ folder, path: "out.md" }, 403, "outside");
    if (junction) await refused({ folder, path: "away/secret.md" }, 403, "outside");
    // A folder taken off the sidebar is none (and a service whose hooks name no formats opens nothing).
    assert.deepEqual((await bare.ask({ folder, path: "a.md" })).body.reason, "format", "a service with no formatOf opens nothing");
    // A sandbox: refused whatever the file (src/cli/sandbox.mjs: its own folders; the server answers the one sentence).
    const box = await sandboxed.ask({ folder, path: "a.md" });
    assert.deepEqual([box.status, box.body.ok, box.body.reason, box.body.message], [403, false, "sandbox", "沙盒里不能打开外部编辑器"]);
    // Checked as a change: another Host, another Origin, no token, a wrong one, and a body that is not JSON, each before anything is looked at.
    const marker2 = recording("route-guarded");
    await fs.writeFile(globalPlaces().externalEditor, `${JSON.stringify(editor(marker2))}\n`);
    for (const [what, headers] of [["another Host", { Host: "attacker.example:80" }], ["another Origin", { Origin: "http://attacker.example" }], ["no Origin", { Origin: "" }], ["no token", { "X-Gallery-Token": "" }], ["a wrong token", { "X-Gallery-Token": "wrong" }]]) {
      const answer = await service.ask({ folder, path: "a.md" }, { headers });
      assert.equal(answer.status, 403, what);
    }
    assert.equal((await service.ask({ folder, path: "a.md" }, { type: "text/plain" })).status, 415, "a body that is not JSON");
    assert.equal((await service.ask(null, { raw: "{not json" })).status, 400);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.ok(!existsSync(marker2), "nothing started by a request that was refused");
  } finally {
    await Promise.all([service.close(), sandboxed.close(), bare.close(), scripted.close()]);
    delete process.env.GALLERY_NO_SYSTEM_OPEN;
  }
}

if (kept === undefined) delete process.env.GALLERY_NO_SYSTEM_OPEN;
else process.env.GALLERY_NO_SYSTEM_OPEN = kept;
if (keptBrowser === undefined) delete process.env.GALLERY_NO_BROWSER;
else process.env.GALLERY_NO_BROWSER = keptBrowser;
await fs.rm(base, { recursive: true, force: true }).catch(() => {});
const skippedChecks = [links ? "" : "symbolic links of files", junction ? "" : "junctions", aliased ? "" : "a link to an interpreter", shorts || !win ? "" : "8.3 short names"].filter(Boolean);
if (skippedChecks.length) console.log(`(${skippedChecks.join(" and ")} could not be made here: the checks of them were skipped)`);
console.log("Checked 在外部编辑器中打开: the command by platform (external-editor.json's program, explorer.exe with the path in quotes whole and rundll32 for a web page with it as it is, open -t, xdg-open and none for a .html), a file's name always one argument (spaces, & ^ % , = quotes, Chinese, a leading dash: absolute paths), the config in a file of its own that no settings.json member can stand for and Gallery never writes, .cmd, .bat, command interpreters and launchers refused (by the name without trailing dots, spaces and a :stream, and by the real one), a program that hands a file to the system's own (explorer, rundll32, open, xdg-open…) refused for a configured format's file, a config that does not do refused, SAFE_EXTENSIONS paired with the registry, the program really started with the arguments it should get and its refusals told, GALLERY_NO_SYSTEM_OPEN starting nothing and GALLERY_NO_BROWSER holding nothing back, which files a request may name (no .., links out, formats Gallery does not list or has not looked over), and POST external-editor: nothing of a program from the request, the Host, Origin and token checks, a sandbox refused.");
