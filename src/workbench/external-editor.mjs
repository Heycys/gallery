import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { externalOf, previewOf } from "../shared/format-rows.mjs";
import { folderKey } from "../shared/folders.mjs";
import { globalPlaces } from "../shared/gallery-paths.mjs";
import { said } from "../shared/i18n/index.mjs";

// 在外部编辑器中打开 (docs/folders.md "Open in an external editor"): the
// file of a local folder's row opened in the program the reader chose, the way ./reveal.mjs shows it in the file manager.
//
//   which program   the one external-editor.json of the data folder names ({ "command", "args" }, args with `{file}` and `{line}`; the
//                   file at the end when no argument has `{file}`), else the system's own for the file. A file of its own, not a member
//                   of settings.json: Gallery only reads it, never writes it, and no migration, import or merge touches it (settings.json
//                   has many writers, and a program to start is not something to put where any one of them could write it). Never one a
//                   request names: that file alone is read (externalEditorConfig), a request says which file, never which program or
//                   with what arguments (the line is a number, written into the arguments as digits).
//   how it starts   spawn, no shell, the file always one argument of its own whatever its name holds (spaces, & ^ % " ' ; $,
//                   Chinese, a leading -: the path is absolute, so it never begins with -, and no program reads it as a switch).
//                   A command that is a .cmd or .bat on Windows is refused (Node does not start one without a shell, and with a shell a
//                   name's & would be a command), so is a command interpreter or a launcher that hands its arguments to one anywhere
//                   (cmd, powershell, sh, bash, wt, wsl, conhost, forfiles…) for the same reason: the file's name would be read as a
//                   command. The name is taken without the trailing dots and spaces and the :stream Windows ignores (cmd.exe. is
//                   cmd.exe), and the real name of the program too where the path is absolute and there (a short name POWERS~1.EXE,
//                   a link).
//   which files     openableFile: of a registered folder (by its id), a relative path with no ".", ".." or "\" (":" on Windows), its
//                   real path still in the folder's (a link out is refused), a regular file of a format Gallery shows (an .exe, .lnk or
//                   .bat of a folder is never started this way: the system's own program for those is to run them), opened as its
//                   format's row says (src/shared/format-rows.mjs `open.external`): "system", the system's own program may be asked,
//                   and only for an extension of SAFE_EXTENSIONS, the list looked over of what that program may be asked to open (a
//                   format added later is not opened until it has been looked over and put there: tests/unit/external-editor.mjs pairs
//                   them); "configured", only the program external-editor.json names (a file a system would run: a script, a
//                   program's source, a LaTeX package), never the system's own, whatever the platform (a row's open.system names
//                   the extensions of it opened as "system" all the same: a LaTeX document and its bibliography, externalOf; a
//                   configured file with no config is refused saying where external-editor.json goes and a line of it): so not a
//                   launcher that hands a file to it
//                   either (explorer, rundll32, pcalua, open, xdg-open, gio, wslview, cygstart and their kind: LAUNCHERS, by the name
//                   as written and the real one, as an interpreter is); "none", never. A file of a preview's kind (a picture, a PDF, a
//                   sound, a video: src/shared/format-rows.mjs PREVIEWS, docs/folders.md "Previews") is "own": the system's own program
//                   alone, for an extension of SAFE_EXTENSIONS, never the program external-editor.json names (用默认程序打开: an editor
//                   of text is no program to show a picture; the plan's D13). A file and the file a link of it leads to are
//                   both held to it, the stricter of the two taken ("configured", then "own", then "system").
//   Windows         no config: explorer.exe "<file>" (the default program; where there is none the system asks which to use); a .html
//                   or .htm through rundll32 shell32.dll,OpenAs_RunDLL <file> (the system asks which program, a browser is not the
//                   answer to "edit"). Both are given the command line as it is (windowsVerbatimArguments, as ./reveal.mjs does), and
//                   they differ: explorer.exe reads its own command line, in which a , or = outside quotes parts it (notes,v2.md,
//                   a=b.md would open something else), so the path goes in quotes; rundll32 hands everything after the entry point to
//                   OpenAs as one string, and quotes make it fail (tried by hand on Windows 11, 2026-12-10: with the path in quotes
//                   OpenWith.exe never started and no dialog came, silently; without them it started, for plain.html and for
//                   "a b,c.html" alike: spaces and commas do not part the path). A file name on Windows has no quote in it.
//   macOS           no config: open -t <file> (the default text editor); a preview's file ("own") open <file> (its default program).
//   Linux           no config: xdg-open <file>; a .html is not opened (it would be a browser): 没设置外部编辑器.
//   skipped         GALLERY_NO_BROWSER (the tests'), and Linux with no display where the system's own program is to open it.

const set = (value) => !["", "0", undefined].includes(value);

/** The most of a command's length, how many arguments it has, and the length of one. */
export const LIMITS = Object.freeze({ command: 1024, args: 32, arg: 2048, path: 4096 });
/** How long openInEditor waits for a program to end by itself before it takes it as opened (a program that stays is an editor). */
export const WATCH_MS = 1500;
/**
 * The extensions the system's own program may be asked to open (no external-editor.json): each looked over, a text or a table the
 * reader's editor opens and that no system runs (never a script, a program, a shortcut: .js .vbs .wsf .hta .py .ps1 .bat .cmd .exe
 * .lnk .url .scf and their kind; a LaTeX document and bibliography, .tex .ltx .bib, yes: on a machine with a TeX distribution its
 * editor opens them, which compiles nothing until asked; a .sty, .cls, .dtx, .ins or .bst no). openableFile refuses the others for a row whose open.external is "system", so a format added to
 * the registry that way opens here after, and only after, its extensions are put in this list; a format of files a system would run
 * is a row of "configured" (the program external-editor.json names alone) and never put here: tests/unit/external-editor.mjs checks
 * every extension of a "system" row is in it, none of those is, and only a row that is not "system" may name one of them. The
 * previews' (a picture, a PDF, a sound, a video: src/shared/format-rows.mjs PREVIEWS) after them, each looked over too: its default
 * program shows it (an .svg a browser, which runs what a file of its own may run, as it does when the reader opens it from the file
 * manager); the test pairs them as it pairs the formats'. An Excel workbook's .xlsx and .xlsm (docs/folders.md "Excel workbooks"):
 * the system's program for them is Excel, WPS or Numbers; an .xlsm's macros are that program's to hold back (Excel's own macro
 * security asks first by default), the reader's own click handing it over, never Gallery running anything of it.
 */
export const SAFE_EXTENSIONS = Object.freeze([".md", ".markdown", ".html", ".htm", ".csv", ".tsv", ".jsonl", ".ndjson", ".xlsx", ".xlsm", ".txt", ".log", ".json", ".yaml", ".yml", ".tex", ".ltx", ".bib",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp", ".pdf", ".mp3", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".flac", ".mp4", ".m4v", ".webm", ".mov", ".ogv", ".mkv"]);
const SAFE = new Set(SAFE_EXTENSIONS);
// The extension of a file name as src/formats/registry.mjs extensionOf takes it (this system does not import that one): ".md", "" for none.
const extensionOfName = (name) => {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
};

// Programs that read their argument as a command, or hand theirs to one: the file's name would be one (cmd /c <file>, bash -c <file>,
// wt cmd /c <file>, wsl <file>, conhost cmd /c <file>, forfiles /c <file>).
const INTERPRETERS = new Set(["cmd", "powershell", "pwsh", "wscript", "cscript", "mshta", "wt", "wsl", "conhost", "forfiles", "sh", "bash", "zsh", "dash", "ksh", "csh", "tcsh", "fish", "osascript"]);
// Programs that hand a file to the system's own program for it (explorer <file>, rundll32 url.dll,FileProtocolHandler <file>, pcalua -a
// <file>, open <file>, open -a Terminal <file>, xdg-open, gio open, wslview, cygstart…), or run it: as the configured program of a
// configured format's file (a script) they would be the system's own program after all, which runs it. Refused there alone, whatever
// their arguments (what they hand it to is the system's to say, or a flag's); a "system" format's file is the system's own program's anyway.
const LAUNCHERS = new Set(["explorer", "rundll32", "pcalua", "start", "cygstart", "wslview", "open", "xdg-open", "gio", "gvfs-open", "kde-open", "kde-open5", "kioclient", "kioclient5", "gnome-open", "exo-open", "mimeopen", "mimeo", "handlr", "run-mailcap", "see", "dex"]);
const WINDOWS_SCRIPT = /\.(?:bat|cmd)[. ]*$/i;
const WEB_PAGE = /\.html?$/i;
// A line of external-editor.json, as the refusal of a configured format's file with none shows it (docs/manual.zh-CN.md's 外部编辑器).
const EXAMPLES = Object.freeze({
  win32: '{ "command": "C:\\\\Program Files\\\\Microsoft VS Code\\\\Code.exe" }',
  darwin: '{ "command": "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" }',
  linux: '{ "command": "/usr/bin/code" }',
});
// What a program reads in place of one that is not there: an empty answer is the config of a file that does not read (command: none).
const BROKEN = Object.freeze({});

/**
 * The content of the data folder's external-editor.json as it is written: { command, args } to be looked at by editorCommand;
 * undefined for no file; an empty object for one that does not read or is not an object (editorCommand refuses it: the reader meant a
 * program and wrote it wrong, and the system's own is not what they asked for). Read each time, never written by Gallery.
 */
export function externalEditorConfig({ file = globalPlaces().externalEditor } = {}) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return error.code === "ENOENT" || error.code === "ENOTDIR" ? undefined : BROKEN;
  }
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ""));
    return value && typeof value === "object" && !Array.isArray(value) ? value : BROKEN;
  } catch {
    return BROKEN;
  }
}

// Each refusal says itself with a literal template (tests/unit/i18n.mjs finds them by it).
const badConfig = () => ({ refuse: said("外部编辑器的设置不对：external-editor.json 要写成 { \"command\": 程序, \"args\": [\"{file}\"] }") });

// A path of the system's own kind, as a program takes it: absolute, so that no program reads it as a switch (it never begins with -).
const absolute = (platform, file) => (platform === "win32" ? /^(?:[A-Za-z]:[\\/]|\\\\[^\\/?.])/.test(file) : file.startsWith("/"));
const lineOf = (line) => (Number.isInteger(line) && line >= 1 && line <= 10_000_000 ? line : 1);
// The last part of a command's path; on Windows without a :stream (cmd.exe::$DATA is cmd.exe).
const leaf = (platform, command) => {
  const name = (platform === "win32" ? path.win32 : path.posix).basename(command);
  return platform === "win32" ? name.split(":")[0] : name;
};
// The name of a program as the system knows it: lower case, without .exe or .com, and without the dots and spaces Windows takes off the end of a name.
const baseName = (platform, command) => leaf(platform, command).replace(/[. ]+$/, "").replace(/\.(?:exe|com)$/i, "").replace(/[. ]+$/, "").toLowerCase();
// The real path of an absolute command that is there (its long name for a short one, what a link leads to); none for a command that is not.
const realOf = (platform, command, realpath) => {
  if (!absolute(platform, command)) return [];
  try {
    const real = realpath(command);
    return typeof real === "string" && real ? [real] : [];
  } catch {
    return [];
  }
};

// The command of the config's { command, args } for `file`.
function configured(value, file, { platform, line, realpath, external }) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return badConfig();
  const command = typeof value.command === "string" ? value.command.trim() : "";
  if (!command) return badConfig();
  if (command.length > LIMITS.command || command.includes("\0")) return badConfig();
  const written = value.args === undefined || value.args === null ? ["{file}"] : value.args;
  if (!Array.isArray(written) || written.length > LIMITS.args || written.some((arg) => typeof arg !== "string" || arg.length > LIMITS.arg || arg.includes("\0"))) return badConfig();
  // The name it is written with and the real one of the program it leads to: both looked at.
  const names = [command, ...realOf(platform, command, realpath)];
  if (platform === "win32" && names.some((name) => WINDOWS_SCRIPT.test(leaf(platform, name)))) return { refuse: said("外部编辑器不能指向 .cmd 或 .bat：请改指向它的 .exe（{0}）", command) };
  if (names.some((name) => INTERPRETERS.has(baseName(platform, name)))) return { refuse: said("外部编辑器不能是命令解释器（{0}），文件名里的符号会被当成命令：请直接指向编辑器的程序", command) };
  if (external === "configured" && names.some((name) => LAUNCHERS.has(baseName(platform, name)))) return { refuse: said("外部编辑器（{0}）会把文件交给系统的默认程序：这种文件只交给编辑器本身打开，请直接指向编辑器的程序", command) };
  // One pass over each argument, `{file}` and `{line}` written where they stand: a file named "{line}.md" stays as it is.
  const fill = (arg) => arg.replace(/\{(file|line)\}/g, (_, name) => (name === "file" ? file : String(line)));
  const args = written.map(fill);
  if (!written.some((arg) => arg.includes("{file}"))) args.push(file);
  return { command, args, watch: true };
}

/**
 * The program that opens `file` (an absolute path) and its arguments: { command, args, watch, verbatim? } to start, { skip } for what is
 * left alone (GALLERY_NO_BROWSER, Linux with no display), { refuse } (said(): a message and its parts) for a config that does not do
 * and a file that cannot be opened by this way. `external`: how its format opens (openableFile's): "configured" refuses the
 * system's own program, only the config's starts it, and not a launcher that hands the file to the system's own (LAUNCHERS); "own"
 * (a preview's file: a picture, a PDF, a sound, a video) the system's own program alone, whatever the config says. `config` is the content of external-editor.json (externalEditorConfig's: undefined or
 * null for none; nothing else is a program: not a `settings` of settings.json, nor anything of a request); `watch` says the program's exit
 * code means something (a refusal of its own: not Windows' explorer.exe and rundll32.exe, which end at once either way); `verbatim` that the
 * arguments are the command line as written, quotes and all (`windowsVerbatimArguments`). `realpath` is the real path of a program
 * (fs.realpathSync.native): the tests' where a link or a short name cannot be made. Never a command from anywhere else than `config`.
 */
export function editorCommand(file, { platform = process.platform, env = process.env, config = undefined, line = 1, realpath = realpathSync.native, external = "system", configFile = undefined } = {}) {
  if (typeof file !== "string" || file.length > LIMITS.path || file.includes("\0") || !absolute(platform, file)) return { refuse: said("这个路径不能用外部编辑器打开") };
  if (external !== "system" && external !== "configured" && external !== "own") return { refuse: said("这种文件不用外部编辑器打开") };
  let how;
  if (config !== undefined && config !== null && external !== "own") how = configured(config, file, { platform, line: lineOf(line), realpath, external });
  // A file a system would run (a script, a program's source): never handed to the system's own program, which would run it. What
  // to do said whole (the LaTeX acceptance's fourth finding, 2026-12-15: a .sty not UTF-8, only shown, was to be edited outside and
  // the words said where no further): the file's place and a line to write in it.
  else if (external === "configured") return { refuse: said("没设置外部编辑器：这种文件只交给编辑器本身打开，不交给系统的默认程序。在 {0} 里写上编辑器的程序，例如 {1}", configFile ?? globalPlaces().externalEditor, EXAMPLES[platform] ?? EXAMPLES.linux) };
  else if (platform === "win32") {
    // A file name on Windows has no quote; explorer's path goes in quotes whole, so one would end them (rundll32's has none, and is refused too).
    if (file.includes("\"")) return { refuse: said("这个路径不能用外部编辑器打开") };
    const system = env.SystemRoot || env.windir || "C:\\Windows";
    how = WEB_PAGE.test(file)
      ? { command: path.win32.join(system, "System32", "rundll32.exe"), args: ["shell32.dll,OpenAs_RunDLL", file], watch: false, verbatim: true }
      : { command: path.win32.join(system, "explorer.exe"), args: [`"${file}"`], watch: false, verbatim: true };
  } else if (platform === "darwin") how = { command: "open", args: external === "own" ? [file] : ["-t", file], watch: true };
  else if (WEB_PAGE.test(file)) how = { refuse: said("没设置外部编辑器：.html 不交给浏览器打开") };
  else if (!env.DISPLAY && !env.WAYLAND_DISPLAY) how = { skip: "no display here (neither DISPLAY nor WAYLAND_DISPLAY is set)" };
  else how = { command: "xdg-open", args: [file], watch: true };
  if (how.refuse || how.skip) return how;
  if (set(env.GALLERY_NO_BROWSER)) return { skip: "GALLERY_NO_BROWSER is set" };
  return how;
}

/**
 * Open `file` (an absolute path) in the external editor: { opened: true }, or { opened: false, why, message?, text?, values? } (why a
 * code, message what the reader is told: said()'s). Never waited for beyond `wait` (WATCH_MS): a program that is still there then is an editor
 * that opened, one that ended with a code of its own refused. `options` are editorCommand's, and `config` the external-editor.json's
 * content (undefined: the data folder's own file is read; null: none), `start` the process starter (the tests'), `wait` how long a program
 * may stay before it counts as opened.
 */
export function openInEditor(file, { platform = process.platform, env = process.env, line = 1, config = undefined, realpath = undefined, start = spawn, wait = WATCH_MS, external = "system" } = {}) {
  const how = editorCommand(file, { platform, env, line, realpath, external, config: config === undefined ? externalEditorConfig() : config });
  if (how.skip) return Promise.resolve({ opened: false, why: how.skip });
  if (how.refuse) return Promise.resolve({ opened: false, why: "refused", ...how.refuse });
  return new Promise((resolve) => {
    let child;
    let ended = false;
    const end = (answer) => {
      if (!ended) resolve(answer);
      ended = true;
    };
    const failed = (error) => end(error.code === "ENOENT"
      ? { opened: false, why: "ENOENT", ...said("找不到外部编辑器的程序：{0}", how.command) }
      : { opened: false, why: error.code ?? error.message, ...said("没能启动外部编辑器：{0}", error.code ?? error.message) });
    try {
      // Not in the folder of the file: a bare program name is looked for in the working folder first on Windows, and a folder of a project is not
      // somewhere to find a program in.
      // windowsVerbatimArguments: explorer.exe and rundll32.exe get the command line written (explorer's path in quotes, rundll32's not: the header), as reveal.mjs does.
      child = start(how.command, how.args, { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: Boolean(how.verbatim), cwd: os.homedir() });
    } catch (error) {
      return failed(error);
    }
    child.once("error", failed);
    child.once("spawn", () => {
      if (!how.watch) {
        child.unref();
        return end({ opened: true });
      }
      // Held (not unref'd) while it is waited for, so that its exit is heard; let go of then, an editor that stays is no concern of this process.
      const timer = setTimeout(() => {
        child.unref();
        end({ opened: true });
      }, wait);
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        end(code === 0 ? { opened: true } : { opened: false, why: `exit ${code ?? signal}`, ...said("外部编辑器没能打开它（{0}）", code ?? signal) });
      });
    });
  });
}

// How a file named `name` may be opened outside Gallery: "system", "configured", "own", or null for not at all. A preview's file (a
// picture, a PDF, a sound, a video: src/shared/format-rows.mjs previewOf, never a format's) "own", the system's own program alone, for an
// extension of SAFE_EXTENSIONS. `allowed(name)` gives its format's row (the registry's formatOf: a truthy answer that is no row, a test's,
// counts as "system"); a row's open.external of "system" (or an extension its open.system names: externalOf) counts only for an
// extension of SAFE_EXTENSIONS (one not looked over yet: null), "configured" whatever its extension. With no `allowed` (a service that
// lists no formats) nothing opens, a preview's file neither.
const openingOf = (allowed, name) => {
  if (typeof allowed !== "function") return null;
  const preview = previewOf(name);
  if (preview) return preview.open?.external === "system" && SAFE.has(extensionOfName(name)) ? "own" : null;
  const row = allowed(name);
  if (!row) return null;
  const external = typeof row === "object" && row.open ? externalOf(row, name) : "system";
  if (external === "configured") return "configured";
  return external === "system" && SAFE.has(extensionOfName(name)) ? "system" : null;
};

/**
 * The file `relative` (a path in the folder, posix, no ".", ".." or empty part, and no "\\" or ":" on Windows) of the folder at `root`:
 * { file: its real path } to open by the system's own program or the configured one, { file, external: "configured" } to open by the
 * configured one alone (openInEditor's `external`), { file, external: "own" } (a preview's file) by the system's own alone, or
 * { refused: { status, reason, message } }. Real, in the folder's own real path (a
 * link out is refused), a regular file, and of a format `allowed` (a file name: its row, the registry's formatOf) knows: the files
 * Gallery lists, never a program of the folder; opened as its row's open.external says (openingOf: "system" for an extension of
 * SAFE_EXTENSIONS alone, a format of the registry not looked over yet not opened; "configured"; "none" never), the name asked for and
 * the real one's both, the stricter taken. `platform` is the system's.
 */
export async function openableFile(root, relative, { allowed, platform = process.platform } = {}) {
  const no = (status, reason, message) => ({ refused: { status, reason, message } });
  if (typeof root !== "string" || !root) return no(404, "missing", "找不到这个文件夹");
  if (typeof relative !== "string" || !relative || relative.length > LIMITS.path || relative.includes("\0")) return no(400, "path", "这个路径不对");
  const parts = relative.split("/");
  const windows = platform === "win32";
  if (parts.some((part) => !part || part === "." || part === ".." || (windows && /[\\:]/.test(part)))) return no(400, "path", "这个路径不对");
  const asked = openingOf(allowed, parts.at(-1));
  if (!asked) return no(400, "format", "这种文件不用外部编辑器打开");
  let real;
  let top;
  try {
    [real, top] = [await fs.realpath(path.join(root, ...parts)), await fs.realpath(root)];
    if (!(await fs.stat(real)).isFile()) return no(404, "missing", "找不到这个文件");
  } catch {
    return no(404, "missing", "找不到这个文件");
  }
  const [inner, outer] = [folderKey(real, platform), folderKey(top, platform)];
  if (!inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep)) return no(403, "outside", "这个文件在文件夹的外面，不能打开");
  const really = openingOf(allowed, path.basename(real));
  if (!really) return no(400, "format", "这种文件不用外部编辑器打开");
  if (asked === "configured" || really === "configured") return { file: real, external: "configured" };
  return asked === "own" || really === "own" ? { file: real, external: "own" } : { file: real };
}

/**
 * A preview grant's file (src/server/preview-grants.mjs: a picture, a PDF, a sound or a video opened by its path in no registered
 * folder) to open by the system's own program for it (用默认程序打开): { file: its real path, external: "own" } (openInEditor's), or
 * { refused: { status, reason, message } }. Absolute, a regular file, of a preview's kind by the name asked for and by its real one,
 * and of an extension of SAFE_EXTENSIONS (the list looked over): never the program external-editor.json names, never a file of any
 * other kind (a program, a script, a shortcut the system would run). The grant has held the path to its one file first.
 */
export async function openablePreview(file, { platform = process.platform } = {}) {
  const no = (status, reason, message) => ({ refused: { status, reason, message } });
  if (typeof file !== "string" || !file || file.length > LIMITS.path || file.includes("\0") || !absolute(platform, file)) return no(400, "path", "这个路径不对");
  const own = (name) => openingOf(() => null, name) === "own";
  if (!own(path.basename(file))) return no(400, "format", "这种文件不用外部编辑器打开");
  let real;
  try {
    real = await fs.realpath(file);
    if (!(await fs.stat(real)).isFile()) return no(404, "missing", "找不到这个文件");
  } catch {
    return no(404, "missing", "找不到这个文件");
  }
  if (!own(path.basename(real))) return no(400, "format", "这种文件不用外部编辑器打开");
  return { file: real, external: "own" };
}
