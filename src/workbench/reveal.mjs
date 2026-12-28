import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { folderKey } from "../shared/folders.mjs";
import { said } from "../shared/i18n/index.mjs";

// 在文件夹中显示 (docs/folders.md "Show in the file manager"): the system's file manager opened at a file or folder, it
// selected (Windows' explorer /select, macOS' open -R; Linux's xdg-open opens the folder it is in). Always the reader's own
// click: never started by anything else. 打开本地文件夹 (a folder's column, a folder's row; `inside`) opens it inside the folder instead,
// what it holds showing: only ever a folder (folderToOpen), given to the file manager with a separator at its end, so that no file, a
// program of the same name beside it either, answers to the path.
//
//   what stops it   GALLERY_NO_SYSTEM_OPEN (the tests', and any environment with no one at the screen: no file manager, no
//                   editor, no browser is started; ./external-editor.mjs and src/cli/browser-open.mjs read it too), and Linux
//                   with no display (neither DISPLAY nor WAYLAND_DISPLAY). Not GALLERY_NO_BROWSER: that one says no browser is
//                   opened by itself (the desktop app starts its server with it, the login item and an extension's SDK theirs),
//                   and a reveal is the reader's click, so a server answers it the same whoever started the server (0.5.1's
//                   右键「在文件夹中显示」 said "GALLERY_NO_BROWSER is set" in the desktop app and worked beside gallery open's).
//   what it says    { opened: true } once the program started (the request taken is the answer's ok, the program started its
//                   opened; whether the file manager then selected it no process says). open and xdg-open are waited for up to
//                   WATCH_MS: one that ended with a code other than 0 did not open it; explorer.exe ends at once whatever it
//                   did (its exit code is 1 when it opened the window too) and is not waited for. { opened: false, why, message,
//                   text, values }: `why` the code (for the logs and the tests), the rest said() in the reader's words, which
//                   is all the workbench shows (never `why`: the sidebar showed "GALLERY_NO_BROWSER is set" in 0.5.1).

const set = (value) => !["", "0", undefined].includes(value);

/** How long reveal waits for open or xdg-open to end by itself before it takes the file manager as opened. */
export const WATCH_MS = 1500;
/** What a service set to start no program of the system says (said(); ./external-editor.mjs says it too). */
export const systemOpenOff = () => said("这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）");

/**
 * How the file manager is opened at `target` (an absolute path; `inside`: a folder's, folderToOpen's, opened with what it holds showing)
 * on this system: { command, args, verbatim?, watch } to start, or { skip, message, text, values } (skip: why, the rest said()) for
 * nothing to start. `platform` and `env`: the tests'.
 */
export function revealCommand(target, { platform = process.platform, env = process.env, inside = false } = {}) {
  if (set(env.GALLERY_NO_SYSTEM_OPEN)) return { skip: "GALLERY_NO_SYSTEM_OPEN is set", ...systemOpenOff() };
  const within = (separator) => `${target.replace(platform === "win32" ? /[\\/]+$/ : /\/+$/, "")}${separator}`;
  if (platform === "win32") return { command: path.join(env.SystemRoot || env.windir || "C:\\Windows", "explorer.exe"), args: [inside ? `"${within("\\")}"` : `/select,"${target}"`], verbatim: true, watch: false };
  if (platform === "darwin") return { command: "open", args: inside && !PACKAGE.test(target) ? ["-a", "Finder", within("/")] : ["-R", target], watch: true };
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return { skip: "no display here (neither DISPLAY nor WAYLAND_DISPLAY is set)", ...said("这台电脑没有图形界面，打不开文件管理器") };
  return { command: "xdg-open", args: [inside ? within("/") : path.dirname(target)], watch: true };
}
// A folder macOS may take for one thing, an app or a document (.app, .rtfd, .photoslibrary, …: a name with an extension of letters): opening
// it runs the app or its program, so it is shown selected instead.
const PACKAGE = /\.[^./]*[a-z][^./]*\/*$/i;

/**
 * The folder 打开本地文件夹 opens: `relative` (posix, "" the root itself) of the registered folder at `root`, its path; null where that is no
 * folder, not there, or, by a link, out of the root. Its real path but on Windows, where a mapped drive's would be another name.
 */
export async function folderToOpen(root, relative = "", { platform = process.platform } = {}) {
  const parts = relative.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === ".." || (platform === "win32" && /[\\:]/.test(part)))) return null;
  const target = path.join(root, ...parts);
  try {
    const [top, real] = [await fs.realpath(root), await fs.realpath(target)];
    const [outer, inner] = [folderKey(top, platform), folderKey(real, platform)];
    if (inner !== outer && !inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep)) return null;
    return (await fs.stat(real)).isDirectory() ? (platform === "win32" ? target : real) : null;
  } catch {
    return null;
  }
}

/**
 * Open the file manager at `target`: { opened: true }, or { opened: false, why, message, text, values }. Never waited for beyond
 * `wait` (WATCH_MS). `options`: revealCommand's, and `start` the process starter (the tests', which record what would start).
 */
export function reveal(target, { platform = process.platform, env = process.env, start = spawn, wait = WATCH_MS, inside = false } = {}) {
  const how = revealCommand(target, { platform, env, inside });
  if (how.skip) {
    const { skip, ...words } = how;
    return Promise.resolve({ opened: false, why: skip, ...words });
  }
  return new Promise((resolve) => {
    let child;
    let ended = false;
    const end = (answer) => {
      if (!ended) resolve(answer);
      ended = true;
    };
    const failed = (error) => end(error.code === "ENOENT"
      ? { opened: false, why: "ENOENT", ...said("找不到文件管理器：{0}", how.command) }
      : { opened: false, why: error.code ?? error.message, ...said("文件管理器没有启动（{0}）", error.code ?? error.message) });
    try {
      child = start(how.command, how.args, { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: Boolean(how.verbatim) });
    } catch (error) {
      return failed(error);
    }
    child.once("error", failed);
    child.once("spawn", () => {
      if (!how.watch) {
        child.unref();
        return end({ opened: true });
      }
      const timer = setTimeout(() => {
        child.unref();
        end({ opened: true });
      }, wait);
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        end(code === 0 ? { opened: true } : { opened: false, why: `exit ${code ?? signal}`, ...said("文件管理器没能打开它（{0}）", code ?? signal) });
      });
    });
  });
}
