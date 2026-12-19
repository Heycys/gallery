import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { rmdirSync, unlinkSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// 选择文件夹 of 添加文件夹… (stage 3c: the
// system's own dialog, opened by the server, since a page learns no path of a folder it is given): the server, on this computer,
// opens the system's dialog for choosing a folder and answers the path chosen. Nothing is read or written of the folder.
//
//   pickFolder({ title, start })  -> { ok: true, path } | { ok: false, reason: "cancel" | "none" | "busy" | "failed", message? }
//     Windows   the shell's own dialog (IFileOpenDialog with FOS_PICKFOLDERS, the one Explorer's own programs show; a C# helper
//               built once on demand with the system compiler, PowerShell as a fallback). An invisible owner keeps it over the
//               browser whose page asked (a program in the background may not take the foreground). Set the helper thread's
//               DPI context before creating either window. A shell error leaves the card open for a path typed by hand.
//     macOS     osascript's choose folder.
//     Linux     zenity --file-selection --directory, else kdialog --getexistingdirectory; neither: "none".
//   One at a time ("busy" while one is open); "cancel" when the reader closed it with no folder.
//   GALLERY_FOLDER_PICKER (the tests'): an absolute path, answered as the folder chosen with no dialog; "cancel" or "none", that
//   answer. Never set otherwise.

const HELPER = String.raw`
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace GalleryPick {
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
  }

  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  public class FileOpenDialog {}

  public static class Picker {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem ppv);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    static readonly IntPtr PerMonitorV2 = new IntPtr(-4), PerMonitor = new IntPtr(-3);

    const uint FOS_NOCHANGEDIR = 0x8, FOS_PICKFOLDERS = 0x20, FOS_FORCEFILESYSTEM = 0x40, FOS_PATHMUSTEXIST = 0x800;
    const uint SIGDN_FILESYSPATH = 0x80058000;
    const int CANCELLED = unchecked((int)0x800704C7);

    // Use the same STA dialog on both paths. A GUI executable has no console but has our redirected stdout pipe.
    [STAThread]
    public static void Main() {
      string answer;
      try {
        answer = Pick(Environment.GetEnvironmentVariable("GALLERY_PICK_TITLE"), Environment.GetEnvironmentVariable("GALLERY_PICK_START"));
      } catch (Exception error) {
        answer = "error|" + error.GetType().Name;
      }
      var bytes = System.Text.Encoding.UTF8.GetBytes(answer);
      using (var stream = Console.OpenStandardOutput()) stream.Write(bytes, 0, bytes.Length);
    }

    // "ok|<path>", "cancel", or "error|<message>"
    public static string Pick(string title, string start) {
      // PowerShell can be DPI-unaware. Use the monitor's scale for the shell controls and the owner, including
      // when moving the dialog between monitors. Only this STA thread changes, and only for the dialog's lifetime.
      IntPtr previous = IntPtr.Zero;
      try {
        previous = SetThreadDpiAwarenessContext(PerMonitorV2);
        if (previous == IntPtr.Zero) previous = SetThreadDpiAwarenessContext(PerMonitor);
      } catch (EntryPointNotFoundException) {} // Earlier Windows versions still have the Explorer picker.
      try {
        return PickFolder(title, start);
      } catch (COMException error) {
        return "error|" + error.ErrorCode.ToString("X8");
      } finally {
        if (previous != IntPtr.Zero) SetThreadDpiAwarenessContext(previous);
      }
    }

    static string PickFolder(string title, string start) {
      Application.EnableVisualStyles();
      using (var owner = new Form()) {
        owner.FormBorderStyle = FormBorderStyle.None;
        owner.ShowInTaskbar = false;
        owner.StartPosition = FormStartPosition.CenterScreen;
        owner.Size = new Size(1, 1);
        owner.Opacity = 0;
        owner.TopMost = true;
        owner.Show();
        owner.Activate();
        SetForegroundWindow(owner.Handle);
        var dialog = (IFileDialog)new FileOpenDialog();
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR);
        if (!String.IsNullOrEmpty(title)) dialog.SetTitle(title);
        if (!String.IsNullOrEmpty(start)) {
          try {
            IShellItem folder;
            SHCreateItemFromParsingName(start, IntPtr.Zero, typeof(IShellItem).GUID, out folder);
            dialog.SetFolder(folder);
          } catch {} // A start folder can vanish before the shell resolves it.
        }
        int shown = dialog.Show(owner.Handle);
        if (shown == CANCELLED) return "cancel";
        if (shown != 0) return "error|" + shown.ToString("X8");
        IShellItem item;
        dialog.GetResult(out item);
        string chosen;
        item.GetDisplayName(SIGDN_FILESYSPATH, out chosen);
        return "ok|" + chosen;
      }
    }
  }
}
`;

// The command's output and its exit code, never thrown.
const run = (file, args, options = {}) => new Promise((resolve) => {
  const done = (error, stdout, stderr) => resolve({
    code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
    missing: error?.code === "ENOENT",
    notStarted: error?.syscall?.startsWith("spawn "),
    stdout: String(stdout ?? ""),
    stderr: String(stderr ?? ""),
  });
  try {
    execFile(file, args, { windowsHide: true, maxBuffer: 1024 * 1024, ...options }, done);
  } catch (error) {
    done(error);
  }
});

// A private copy for this server only. Do not trust or launch a previous run's program from a shared temp directory.
// Nothing runs while the dialog is closed. The first request builds it, subsequent requests start the dialog directly.
let picker;
const system = process.env.SystemRoot || process.env.windir || "C:\\Windows";
const checksum = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");

async function makePicker() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-pick-"));
  const file = path.join(dir, "GalleryPick.exe");
  const source = path.join(dir, "GalleryPick.cs");
  const clean = () => {
    try { unlinkSync(file); } catch {}
    try { unlinkSync(source); } catch {}
    try { rmdirSync(dir); } catch {}
  };
  process.once("exit", clean);
  try {
    await fs.writeFile(source, HELPER, { flag: "wx" });
    for (const runtime of ["Framework64", "Framework"]) {
      const compiler = path.join(system, "Microsoft.NET", runtime, "v4.0.30319", "csc.exe");
      const made = await run(compiler, ["/nologo", "/noconfig", "/target:winexe", "/reference:System.dll,System.Drawing.dll,System.Windows.Forms.dll", "/out:GalleryPick.exe", "GalleryPick.cs"], { cwd: dir, timeout: 8000 });
      if (made.missing) continue;
      if (made.code !== 0) break;
      const hash = await checksum(file);
      await fs.unlink(source);
      return { dir, file, hash };
    }
  } catch {
    // A restricted installation may not provide the compiler or allow executables in the temporary directory.
  }
  process.off("exit", clean);
  clean();
  return null;
}

// PowerShell is only needed when the direct helper could not be built or started. Load the same source in memory.
// Neither the title nor the starting path is part of the command.
const FALLBACK = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition $env:GALLERY_PICK_SOURCE -ReferencedAssemblies System.Windows.Forms, System.Drawing
[GalleryPick.Picker]::Pick($env:GALLERY_PICK_TITLE, $env:GALLERY_PICK_START)
`;

// Opening the Add folder card can pay the one-off compile cost while the user reads it. Preparing
// neither launches the dialog nor reads a path. A click during preparation joins the same build.
const windowsHelper = () => (picker ??= makePicker().catch(() => null));

export async function prepareFolderPicker({ platform = process.platform, env = process.env } = {}) {
  if (platform === "win32" && !env.GALLERY_FOLDER_PICKER) await windowsHelper();
}

async function windowsPick(title, start) {
  const env = { ...process.env, GALLERY_PICK_TITLE: title, GALLERY_PICK_START: start };
  const helper = await windowsHelper();
  let answer;
  if (helper && (await checksum(helper.file).catch(() => null)) === helper.hash) {
    answer = await run(helper.file, [], { cwd: helper.dir, env });
  }
  // Never open a second dialog after the user has interacted with one, even on cancellation or a shell error.
  if (!answer || answer.notStarted) {
    picker = Promise.resolve(null);
    const shell = path.join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    answer = await run(shell, ["-NoProfile", "-NonInteractive", "-STA", "-Command", FALLBACK], { env: { ...env, GALLERY_PICK_SOURCE: HELPER } });
  }
  if (answer.missing) return { ok: false, reason: "none" };
  const result = answer.stdout.replace(/^\uFEFF|\r?\n$/g, "");
  if (answer.code === 0 && result === "cancel") return { ok: false, reason: "cancel" };
  if (answer.code === 0 && result.startsWith("ok|") && path.win32.isAbsolute(result.slice(3))) return { ok: true, path: result.slice(3) };
  return { ok: false, reason: "failed", message: (answer.stderr || result).trim().slice(0, 300) };
}

async function macPick(title, start) {
  const prompt = String(title ?? "").replace(/[\\"]/g, "");
  const from = start ? ` default location (POSIX file "${String(start).replace(/[\\"]/g, "")}")` : "";
  const answer = await run("osascript", ["-e", `POSIX path of (choose folder with prompt "${prompt}"${from})`]);
  if (answer.missing) return { ok: false, reason: "none" };
  if (answer.code !== 0) return /-128/.test(answer.stderr) ? { ok: false, reason: "cancel" } : { ok: false, reason: "failed", message: answer.stderr.trim().slice(0, 300) };
  return { ok: true, path: answer.stdout.trim().replace(/(.)\/$/, "$1") };
}

async function linuxPick(title, start) {
  const zenity = await run("zenity", ["--file-selection", "--directory", `--title=${title}`, ...(start ? [`--filename=${start.endsWith("/") ? start : `${start}/`}`] : [])]);
  if (!zenity.missing) return zenity.code === 0 ? { ok: true, path: zenity.stdout.trim() } : zenity.code === 1 ? { ok: false, reason: "cancel" } : { ok: false, reason: "failed", message: zenity.stderr.trim().slice(0, 300) };
  const kdialog = await run("kdialog", ["--getexistingdirectory", start || os.homedir(), "--title", title]);
  if (!kdialog.missing) return kdialog.code === 0 ? { ok: true, path: kdialog.stdout.trim() } : kdialog.code === 1 ? { ok: false, reason: "cancel" } : { ok: false, reason: "failed", message: kdialog.stderr.trim().slice(0, 300) };
  return { ok: false, reason: "none" };
}

// The optional initial folder is a hint. A disconnected drive can leave stat pending long
// after a click. Use the shell's own default in that case, just as for a vanished folder.
async function initialFolder(start, platform) {
  if (!start || !path.isAbsolute(start)) return "";
  const folder = fs.stat(start).then((stat) => stat.isDirectory() ? start : "", () => "");
  if (platform !== "win32") return folder;
  let timer;
  try {
    return await Promise.race([folder, new Promise((resolve) => { timer = setTimeout(resolve, 180, ""); })]);
  } finally {
    clearTimeout(timer);
  }
}

let open = false;

/** The system's dialog for choosing a folder (above): `title` its title, `start` the folder it opens on (a path that is a folder, else none). */
export async function pickFolder({ title = "", start = "", env = process.env, platform = process.platform } = {}) {
  const asked = env.GALLERY_FOLDER_PICKER;
  if (asked) {
    if (asked === "cancel" || asked === "none") return { ok: false, reason: asked };
    return path.isAbsolute(asked) ? { ok: true, path: asked } : { ok: false, reason: "none" };
  }
  if (open) return { ok: false, reason: "busy" };
  open = true;
  try {
    const from = await initialFolder(start, platform);
    const words = String(title ?? "").replaceAll("\0", "").slice(0, 120);
    if (platform === "win32") return await windowsPick(words, from);
    if (platform === "darwin") return await macPick(words, from);
    if (platform === "linux") return await linuxPick(words, from);
    return { ok: false, reason: "none" };
  } finally {
    open = false;
  }
}
