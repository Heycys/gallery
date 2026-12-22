import path from "node:path";

// What a program Gallery starts on the reader's behalf may not be (src/workbench/external-editor.mjs, the program 在外部编辑器中打开
// starts; src/server/agents/programs.mjs, the command line tool a note is sent to an Agent's session with): never one whose
// arguments a command interpreter reads, for a file's name or a note's words would be a command there. One list and one test for both,
// so that the two never drift apart.
//
//   a script     a .cmd or .bat on Windows: Node starts none without a shell, and with a shell a name's & is a command. The name is
//                taken without the trailing dots and spaces and the :stream Windows ignores (x.cmd. is x.cmd).
//   interpreter  a command interpreter, or a launcher that hands its arguments to one (cmd, powershell, sh, bash, wt, wsl, conhost,
//                forfiles, osascript…): `cmd /c <file>`, `bash -c <words>`, `wt cmd /c <file>` would run what they are given.
// Both by the name a program is written with and by the real one of what that path leads to (a short name POWERS~1.EXE, a link): the
// caller gives the names (`programNames`).

/** Programs that read their argument as a command, or hand theirs to one. */
export const INTERPRETERS = Object.freeze(new Set(["cmd", "powershell", "pwsh", "wscript", "cscript", "mshta", "wt", "wsl", "conhost", "forfiles", "sh", "bash", "zsh", "dash", "ksh", "csh", "tcsh", "fish", "osascript"]));
const WINDOWS_SCRIPT = /\.(?:bat|cmd)[. ]*$/i;

/** Whether `file` is absolute on `platform` (so that no program reads it as a switch: it never begins with -). */
export const absoluteOn = (platform, file) => (platform === "win32" ? /^(?:[A-Za-z]:[\\/]|\\\\[^\\/?.])/.test(file) : file.startsWith("/"));
/** The last part of a command's path; on Windows without a :stream (cmd.exe::$DATA is cmd.exe). */
export const leafOf = (platform, command) => {
  const name = (platform === "win32" ? path.win32 : path.posix).basename(command);
  return platform === "win32" ? name.split(":")[0] : name;
};
/** The name of a program as the system knows it: lower case, without .exe or .com, and without the dots and spaces Windows takes off the end. */
export const programBaseName = (platform, command) => leafOf(platform, command).replace(/[. ]+$/, "").replace(/\.(?:exe|com)$/i, "").replace(/[. ]+$/, "").toLowerCase();

/** The name `command` is written with and, for an absolute one that is there, the real path it leads to (`realpath`: fs.realpathSync.native). */
export function programNames(platform, command, realpath) {
  const names = [command];
  if (absoluteOn(platform, command)) {
    try {
      const real = realpath(command);
      if (typeof real === "string" && real) names.push(real);
    } catch {}
  }
  return names;
}

/** Whether one of `names` (programNames') is a .cmd or .bat on Windows. */
export const isWindowsScript = (platform, names) => platform === "win32" && names.some((name) => WINDOWS_SCRIPT.test(leafOf(platform, name)));
/** Whether one of `names` is a command interpreter or a launcher that hands its arguments to one. */
export const isInterpreter = (platform, names) => names.some((name) => INTERPRETERS.has(programBaseName(platform, name)));

/** Why a program of `names` may not be started: "script", "interpreter", or null for none. */
export const programRefusal = (platform, names) => (isWindowsScript(platform, names) ? "script" : isInterpreter(platform, names) ? "interpreter" : null);
