import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UNSAID, lookAt } from "../shared/there.mjs";
import { moveNoReplace } from "./document-writes.mjs";

// The system's recycle bin (3p; the user's choice: a delete in a real file tree goes to the system's recycle bin first, with
// no confirmation box, the references it breaks told at the foot and an undo; a confirmation only where the bin is not available,
// a network drive for one). What Gallery's delete of a file or folder of a registered folder puts it in, where the system's own
// file manager shows it and puts it back; Gallery's own trash (<data>/folders/<id>/trash/) only where there is none, after the
// reader said so (./document-lifecycle.mjs remove).
//
//   systemTrash({ platform, env, home, run, shell }) -> { kind, available(target, o?), put(target), putMany(targets, o?),
//                   restore(handle, to?), warm() }
//     shell         Windows: the resident PowerShell its questions go to (residentShell; the server's one by default, tree-place:
//                   a PowerShell of its own each took about 1.4 s, 1.26 s of it its start and the helper loaded); null for none
//     run           how a PowerShell of its own is started (file, args, options) -> { error, stdout, stderr }: execFile's, where
//                   the resident could not start; the tests' own, counting what is started and answering for it, never the real
//                   bin (given one, no resident unless `shell` is given too)
//     kind          "windows" (the Recycle Bin), "freedesktop" (Linux: the home trash of the freedesktop.org spec), "mac"
//                   (~/.Trash), "folder" (GALLERY_SYSTEM_TRASH=<a folder>: a bin of that folder, the tests', never the real
//                   one), "off" (GALLERY_SYSTEM_TRASH=off, or a system Gallery knows no bin of)
//     available(t)  -> { ok: true } | { ok: false, reason }: whether `t` (absolute) goes to the bin and never away for good, every
//                   check failing closed (one that cannot tell says no: "check"). Reasons (REASONS): network, drive (removable,
//                   a CD, a subst or mapped letter), policy (NoRecycleFiles), nuke (the volume's NukeOnDelete), size (past the
//                   volume's MaxCapacity), cloud (a file only in the cloud: OneDrive's placeholders), long (a path in a folder
//                   too long for the bin), check (could not tell: no volume, no bin settings of it, a size not read whole),
//                   missing, shell (PowerShell did not answer), off. `{ volume: true }`: the checks of its place alone (its volume,
//                   the policy, the volume's bin: CheckVolume), nothing it holds read (a batch's plan of a column's root)
//     put(t)        -> { ok: true, handle } | { ok: true, handle: null, lost: true } | { ok: false, reason }: `t` in the bin;
//                   `handle` (plain JSON: { kind, original, stored, info?, identity }) what restore needs (`identity`: its
//                   item's inode, size and time as it went in, S3-4; none read: no handle). Windows (the review's H1): the
//                   checks above, then the shell's own IFileOperation (a C# helper compiled once by PowerShell's Add-Type, kept in
//                   the temp folder by the hash of its source) with FOFX_RECYCLEONDELETE and a progress sink whose PreDeleteItem
//                   refuses (E_ABORT) any item the system would not recycle (its flags without TSF_DELETE_RECYCLE_IF_POSSIBLE):
//                   the system itself never deletes one for good, whatever the checks missed (refused: { ok: false, reason:
//                   "refused" }, nothing deleted); its PostDeleteItem names the item in the bin ($R…, its $I beside). An item gone
//                   that the bin does not show (`lost`) is said as such, never as one in the bin
//     restore(h, to) -> { ok: true } | { ok: false, reason: "gone" | "taken" }: the item put back at `to` (gone: none at its
//                   name in the bin, or another item: the bin emptied since and another of the name put in it; its original
//                   path by default), never over anything there (./document-writes.mjs moveNoReplace: a file by a hard link and
//                   its old name taken away, a folder by a rename no system lets replace one): its $R out of the bin, its $I
//                   removed, as Explorer's 还原 does
//     putMany(ts, { cancelled?, each? }) -> [put's answer of each, or { ok: false, cancelled: true }] (trash-many): several put
//                   in the bin at once, each answered by itself. Windows: by the resident one at a time (`cancelled()` before
//                   each, `each` as each is answered); with none, PUT_MANY_MOST of them a PowerShell (WINDOWS_PUT_MANY:
//                   their paths in a UTF-8 JSON file of its own, GALLERY_TRASH_LIST its path, never a command line), each
//                   checked and recycled as put does, its answer a line of its own as it is done (one not told, PowerShell
//                   stopped or gone half way: `shell`, which the lifecycle's UNSURE asks only while the item is as it was);
//                   the folder bins one at a time. `cancelled()` asked before each PowerShell (a folder bin's: each item),
//                   those after it { ok: false, cancelled: true }; `each(index, answer)` awaited as each answer is known
//                   (a folder bin's at once, Windows' once its PowerShell ended)
//     warm()        -> whether the resident is ready: started (or kept) for a delete about to come; false elsewhere
// The freedesktop and mac bins take an item of the home's volume alone (a rename); Finder's 放回原处 does not know an item Gallery
// put in ~/.Trash (Finder keeps that in its own records): it is there, put back by Gallery's 撤销 or by hand.

/** Why an item does not go to the bin (available's and put's `reason`), each said in its own words by the workbench. */
export const REASONS = Object.freeze(["network", "drive", "policy", "nuke", "size", "cloud", "long", "refused", "check", "missing", "shell", "off"]);
/**
 * The items one PowerShell puts in the Windows bin at most (putMany, trash-many; D12 of the batch plan): its start is 0.6–0.7 s
 * on this machine before the helper loads, so a batch of N items starts ⌈N/16⌉ of them; between two a batch can be stopped.
 */
export const PUT_MANY_MOST = 16;

const POWERSHELL = "powershell.exe";
const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The helper the Windows bin goes through, C# 5 (Windows PowerShell 5.1's compiler): Check(path) says whether the bin takes it,
// failing closed; Recycle(path) puts it there through IFileOperation, refusing in PreDeleteItem what would be deleted for good.
const HELPER = String.raw`
using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace GalleryRecycle {
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  [ComImport, Guid("04B0F1A7-9490-44BC-96E1-4296A31252E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileOperationProgressSink {
    [PreserveSig] int StartOperations();
    [PreserveSig] int FinishOperations(int hrResult);
    [PreserveSig] int PreRenameItem(uint dwFlags, IShellItem psiItem, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostRenameItem(uint dwFlags, IShellItem psiItem, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, int hrRename, IShellItem psiNewlyCreated);
    [PreserveSig] int PreMoveItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostMoveItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, int hrMove, IShellItem psiNewlyCreated);
    [PreserveSig] int PreCopyItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostCopyItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, int hrCopy, IShellItem psiNewlyCreated);
    [PreserveSig] int PreDeleteItem(uint dwFlags, IShellItem psiItem);
    [PreserveSig] int PostDeleteItem(uint dwFlags, IShellItem psiItem, int hrDelete, IShellItem psiNewlyCreated);
    [PreserveSig] int PreNewItem(uint dwFlags, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostNewItem(uint dwFlags, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, [MarshalAs(UnmanagedType.LPWStr)] string pszTemplateName, uint dwFileAttributes, int hrNew, IShellItem psiNewItem);
    [PreserveSig] int UpdateProgress(uint iWorkTotal, uint iWorkSoFar);
    [PreserveSig] int ResetTimer();
    [PreserveSig] int PauseTimer();
    [PreserveSig] int ResumeTimer();
  }

  [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileOperation {
    void Advise(IFileOperationProgressSink pfops, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOperationFlags(uint dwOperationFlags);
    void SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)] string pszMessage);
    void SetProgressDialog([MarshalAs(UnmanagedType.IUnknown)] object popd);
    void SetProperties([MarshalAs(UnmanagedType.IUnknown)] object pproparray);
    void SetOwnerWindow(IntPtr hwndOwner);
    void ApplyPropertiesToItem(IShellItem psiItem);
    void ApplyPropertiesToItems([MarshalAs(UnmanagedType.IUnknown)] object punkItems);
    void RenameItem(IShellItem psiItem, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, IFileOperationProgressSink pfopsItem);
    void RenameItems([MarshalAs(UnmanagedType.IUnknown)] object pUnkItems, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    void MoveItem(IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, IFileOperationProgressSink pfopsItem);
    void MoveItems([MarshalAs(UnmanagedType.IUnknown)] object punkItems, IShellItem psiDestinationFolder);
    void CopyItem(IShellItem psiItem, IShellItem psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszCopyName, IFileOperationProgressSink pfopsItem);
    void CopyItems([MarshalAs(UnmanagedType.IUnknown)] object punkItems, IShellItem psiDestinationFolder);
    void DeleteItem(IShellItem psiItem, IFileOperationProgressSink pfopsItem);
    void DeleteItems([MarshalAs(UnmanagedType.IUnknown)] object punkItems);
    void NewItem(IShellItem psiDestinationFolder, uint dwFileAttributes, [MarshalAs(UnmanagedType.LPWStr)] string pszName, [MarshalAs(UnmanagedType.LPWStr)] string pszTemplateName, IFileOperationProgressSink pfopsItem);
    void PerformOperations();
    [return: MarshalAs(UnmanagedType.Bool)] bool GetAnyOperationsAborted();
  }

  [ComVisible(true)]
  public class Sink : IFileOperationProgressSink {
    public bool Refused;
    public bool Deleted;
    public int Result;
    public string Stored;
    public int StartOperations() { return 0; }
    public int FinishOperations(int hrResult) { return 0; }
    public int PreRenameItem(uint dwFlags, IShellItem psiItem, string pszNewName) { return 0; }
    public int PostRenameItem(uint dwFlags, IShellItem psiItem, string pszNewName, int hrRename, IShellItem psiNewlyCreated) { return 0; }
    public int PreMoveItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, string pszNewName) { return 0; }
    public int PostMoveItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, string pszNewName, int hrMove, IShellItem psiNewlyCreated) { return 0; }
    public int PreCopyItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, string pszNewName) { return 0; }
    public int PostCopyItem(uint dwFlags, IShellItem psiItem, IShellItem psiDestinationFolder, string pszNewName, int hrCopy, IShellItem psiNewlyCreated) { return 0; }
    // TSF_DELETE_RECYCLE_IF_POSSIBLE (0x80) absent: the system would delete this item for good. Refused (E_ABORT): nothing deleted.
    public int PreDeleteItem(uint dwFlags, IShellItem psiItem) {
      if ((dwFlags & 0x80) == 0) { Refused = true; return unchecked((int)0x80004004); }
      return 0;
    }
    public int PostDeleteItem(uint dwFlags, IShellItem psiItem, int hrDelete, IShellItem psiNewlyCreated) {
      Result = hrDelete;
      Deleted = hrDelete >= 0;
      if (psiNewlyCreated != null) {
        try { string name; psiNewlyCreated.GetDisplayName(0x80058000, out name); Stored = name; } catch (Exception) { }
      }
      return 0;
    }
    public int PreNewItem(uint dwFlags, IShellItem psiDestinationFolder, string pszNewName) { return 0; }
    public int PostNewItem(uint dwFlags, IShellItem psiDestinationFolder, string pszNewName, string pszTemplateName, uint dwFileAttributes, int hrNew, IShellItem psiNewItem) { return 0; }
    public int UpdateProgress(uint iWorkTotal, uint iWorkSoFar) { return 0; }
    public int ResetTimer() { return 0; }
    public int PauseTimer() { return 0; }
    public int ResumeTimer() { return 0; }
  }

  public static class Recycler {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [In] ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetVolumePathNameW(string lpszFileName, System.Text.StringBuilder lpszVolumePathName, int cchBufferLength);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetVolumeNameForVolumeMountPointW(string lpszVolumeMountPoint, System.Text.StringBuilder lpszVolumeName, int cchBufferLength);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern uint GetDriveTypeW(string lpRootPathName);

    const int RecycleRoom = 80; // X:\$Recycle.Bin\<a SID>\$R…: what a path in a folder put in the bin is longer by, at most

    static bool Policy(RegistryKey hive) {
      using (RegistryKey key = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer")) {
        if (key == null) return false;
        object value = key.GetValue("NoRecycleFiles");
        return value is int && (int)value == 1;
      }
    }

    // The bytes of path (a folder's files, every one; a reparse point not followed), its longest path below it, and whether one of
    // its files is only in the cloud. False where any of it cannot be read.
    static bool Measure(string path, ref long size, ref int longest, ref bool cloud) {
      try {
        FileAttributes attributes = File.GetAttributes(path);
        const int cloudy = 0x400000 | 0x40000 | 0x1000; // RECALL_ON_DATA_ACCESS, RECALL_ON_OPEN, OFFLINE
        if (((int)attributes & cloudy) != 0) cloud = true;
        if ((attributes & FileAttributes.Directory) == 0) { size += new FileInfo(path).Length; return true; }
        if ((attributes & FileAttributes.ReparsePoint) != 0) return true;
        foreach (string child in Directory.GetFileSystemEntries(path)) {
          if (child.Length > longest) longest = child.Length;
          if (!Measure(child, ref size, ref longest, ref cloud)) return false;
        }
        return true;
      } catch (Exception) {
        return false;
      }
    }

    // "ok", or why not (a REASONS word).
    public static string Check(string path) {
      long capacity;
      string place = Volume(path, out capacity);
      if (place != "ok") return place;
      long size = 0; int longest = path.Length; bool cloud = false;
      if (!Measure(path, ref size, ref longest, ref cloud)) return "check";
      if (cloud) return "cloud";
      if (size >= capacity) return "size";
      if (Directory.Exists(path) && longest - path.Length + RecycleRoom >= 260) return "long";
      return "ok";
    }

    // Check's of the place alone (its volume, the policy, the volume's bin settings), none of what it holds read (tree-place: a
    // batch's plan asks it of a column's root, which Check would read whole).
    public static string CheckVolume(string path) {
      long capacity;
      return Volume(path, out capacity);
    }

    static string Volume(string path, out long capacity) {
      capacity = 0;
      if (!File.Exists(path) && !Directory.Exists(path)) return "missing";
      if (path.StartsWith(@"\\")) return "network";
      System.Text.StringBuilder root = new System.Text.StringBuilder(1024);
      if (!GetVolumePathNameW(path, root, root.Capacity)) return "check";
      uint type = GetDriveTypeW(root.ToString());
      if (type == 4) return "network";
      if (type != 3) return "drive";
      System.Text.StringBuilder volume = new System.Text.StringBuilder(1024);
      if (!GetVolumeNameForVolumeMountPointW(root.ToString(), volume, volume.Capacity)) return "drive";
      if (Policy(Registry.CurrentUser) || Policy(Registry.LocalMachine)) return "policy";
      string name = volume.ToString();
      int open = name.IndexOf("{"), close = name.IndexOf("}");
      if (open < 0 || close < open) return "check";
      string guid = name.Substring(open, close - open + 1);
      using (RegistryKey bucket = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\" + guid)) {
        if (bucket == null) return "check";
        object nuke = bucket.GetValue("NukeOnDelete");
        if (nuke is int && (int)nuke == 1) return "nuke";
        object max = bucket.GetValue("MaxCapacity");
        if (!(max is int)) return "check";
        capacity = (long)(int)max * 1024L * 1024L;
      }
      return "ok";
    }

    // "ok|<the item in the bin>" (its path, or none: not told), "refused" (the system would have deleted it for good: nothing
    // deleted), "error|<what>".
    public static string Recycle(string path) {
      Guid shellItem = typeof(IShellItem).GUID;
      IShellItem item;
      SHCreateItemFromParsingName(path, IntPtr.Zero, ref shellItem, out item);
      IFileOperation operation = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));
      Sink sink = new Sink();
      // FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE: no window, no
      // question, the bin; a refusal of the sink's stops it.
      operation.SetOperationFlags(0x40 | 0x10 | 0x4 | 0x400 | 0x80000 | 0x100000);
      operation.DeleteItem(item, sink);
      try {
        operation.PerformOperations();
      } catch (COMException error) {
        if (sink.Refused) return "refused";
        return "error|" + error.Message;
      }
      if (sink.Refused) return "refused";
      if (operation.GetAnyOperationsAborted()) return "error|aborted";
      if (!sink.Deleted) return "error|" + sink.Result;
      return "ok|" + (sink.Stored ?? "");
    }
  }
}
`;
const HELPER_HASH = createHash("sha256").update(HELPER).digest("hex").slice(0, 12);

// The helper loaded into the script: compiled once (by the hash of its source) into the temp folder, then loaded from there.
const LOAD_HELPER = String.raw`
$dll = Join-Path ([System.IO.Path]::GetTempPath()) ('gallery-recycle-' + $env:GALLERY_TRASH_HELPER + '.dll')
if (-not (Test-Path -LiteralPath $dll)) {
  $made = Join-Path ([System.IO.Path]::GetTempPath()) ('gallery-recycle-' + $env:GALLERY_TRASH_HELPER + '-' + $PID + '.dll')
  Add-Type -TypeDefinition ([System.IO.File]::ReadAllText($env:GALLERY_TRASH_SOURCE)) -OutputAssembly $made -OutputType Library
  try { Move-Item -LiteralPath $made -Destination $dll -ErrorAction Stop } catch { Remove-Item -LiteralPath $made -ErrorAction SilentlyContinue }
}
Add-Type -Path $dll
`;

const WINDOWS_CHECK = String.raw`
$ErrorActionPreference = 'Stop'
$o = @{ ok = $false }
try {
${LOAD_HELPER}
  if ($env:GALLERY_TRASH_VOLUME -eq '1') { $r = [GalleryRecycle.Recycler]::CheckVolume($env:GALLERY_TRASH_TARGET) }
  else { $r = [GalleryRecycle.Recycler]::Check($env:GALLERY_TRASH_TARGET) }
  if ($r -eq 'ok') { $o.ok = $true } else { $o.reason = $r }
} catch { $o.reason = 'check'; $o.message = "$($_.Exception.Message)" }
return ($o | ConvertTo-Json -Compress)
`;

// The checks, then IFileOperation; the item in the bin by what PostDeleteItem names, else its $I file found among the newest of
// the user's bin folder on its volume (the original path in it: version 2, a UTF-16 path after its length at byte 24).
const WINDOWS_PUT = String.raw`
$ErrorActionPreference = 'Stop'
$t = $env:GALLERY_TRASH_TARGET
$o = @{ ok = $false }
try {
${LOAD_HELPER}
  $r = [GalleryRecycle.Recycler]::Check($t)
  if ($r -ne 'ok') { $o.reason = $r; return ($o | ConvertTo-Json -Compress) }
  $since = (Get-Date).ToUniversalTime().AddSeconds(-5)
  $done = [GalleryRecycle.Recycler]::Recycle($t)
  if ($done -eq 'refused') { $o.reason = 'refused'; return ($o | ConvertTo-Json -Compress) }
  if ($done.StartsWith('error|')) { $o.reason = 'put'; $o.message = $done.Substring(6); return ($o | ConvertTo-Json -Compress) }
  if (Test-Path -LiteralPath $t) { $o.reason = 'still'; return ($o | ConvertTo-Json -Compress) }
  $o.ok = $true
  $stored = $done.Substring(3)
  if ($stored -and (Test-Path -LiteralPath $stored)) {
    $o.stored = $stored
    $info = Join-Path (Split-Path -Parent $stored) ('$I' + (Split-Path -Leaf $stored).Substring(2))
    if (Test-Path -LiteralPath $info) { $o.info = $info }
    return ($o | ConvertTo-Json -Compress)
  }
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $bin = Join-Path ([System.IO.Path]::GetPathRoot($t)) ('$Recycle.Bin\' + $sid)
  $candidates = Get-ChildItem -LiteralPath $bin -Force -Filter '$I*' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTimeUtc -ge $since } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 50
  foreach ($c in $candidates) {
    $b = [System.IO.File]::ReadAllBytes($c.FullName)
    if ($b.Length -lt 28) { continue }
    $version = [BitConverter]::ToInt64($b, 0)
    if ($version -eq 2) { $n = [BitConverter]::ToInt32($b, 24); $p = [System.Text.Encoding]::Unicode.GetString($b, 28, [Math]::Max(0, ($n - 1) * 2)) }
    else { $p = [System.Text.Encoding]::Unicode.GetString($b, 24, [Math]::Min(520, $b.Length - 24)).TrimEnd([char]0) }
    if ($p -ieq $t) {
      $o.info = $c.FullName
      $o.stored = Join-Path $c.DirectoryName ('$R' + $c.Name.Substring(2))
      break
    }
  }
} catch { $o.reason = 'put'; $o.message = "$($_.Exception.Message)" }
return ($o | ConvertTo-Json -Compress)
`;

// Several items checked and put in the bin by one PowerShell (putMany, trash-many): their paths read from the UTF-8 JSON file
// GALLERY_TRASH_LIST names (never a command line), each done as WINDOWS_PUT does one, Recycle() only past its Check(), and its
// answer written as a line of its own the moment it is known ({ i, ok, reason?, message?, stored?, info? }), so that a PowerShell
// stopped half way (its time up) still tells those it did. One item's error is that item's alone; the helper not loaded is
// every item's (a line { i: -1 }), nothing done.
const WINDOWS_PUT_MANY = String.raw`
$ErrorActionPreference = 'Stop'
$say = { param($o) [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
try {
  # Windows PowerShell 5.1's ConvertFrom-Json gives a JSON array as one object (never enumerated down a pipeline): its items
  # taken one by one by foreach, each a path.
  $parsed = ConvertFrom-Json -InputObject ([System.IO.File]::ReadAllText($env:GALLERY_TRASH_LIST, [System.Text.Encoding]::UTF8))
  $list = New-Object System.Collections.Generic.List[string]
  foreach ($each in $parsed) { $list.Add([string]$each) }
${LOAD_HELPER}
} catch { & $say @{ i = -1; ok = $false; reason = 'put'; message = "$($_.Exception.Message)" }; return }
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
for ($i = 0; $i -lt $list.Count; $i++) {
  $t = [string]$list[$i]
  $o = @{ i = $i; ok = $false }
  try {
    $r = [GalleryRecycle.Recycler]::Check($t)
    if ($r -ne 'ok') { $o.reason = $r; & $say $o; continue }
    $since = (Get-Date).ToUniversalTime().AddSeconds(-5)
    $done = [GalleryRecycle.Recycler]::Recycle($t)
    if ($done -eq 'refused') { $o.reason = 'refused'; & $say $o; continue }
    if ($done.StartsWith('error|')) { $o.reason = 'put'; $o.message = $done.Substring(6); & $say $o; continue }
    if (Test-Path -LiteralPath $t) { $o.reason = 'still'; & $say $o; continue }
    $o.ok = $true
    $stored = $done.Substring(3)
    if ($stored -and (Test-Path -LiteralPath $stored)) {
      $o.stored = $stored
      $info = Join-Path (Split-Path -Parent $stored) ('$I' + (Split-Path -Leaf $stored).Substring(2))
      if (Test-Path -LiteralPath $info) { $o.info = $info }
      & $say $o; continue
    }
    $bin = Join-Path ([System.IO.Path]::GetPathRoot($t)) ('$Recycle.Bin\' + $sid)
    $candidates = Get-ChildItem -LiteralPath $bin -Force -Filter '$I*' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTimeUtc -ge $since } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 50
    foreach ($c in $candidates) {
      $b = [System.IO.File]::ReadAllBytes($c.FullName)
      if ($b.Length -lt 28) { continue }
      $version = [BitConverter]::ToInt64($b, 0)
      if ($version -eq 2) { $n = [BitConverter]::ToInt32($b, 24); $p = [System.Text.Encoding]::Unicode.GetString($b, 28, [Math]::Max(0, ($n - 1) * 2)) }
      else { $p = [System.Text.Encoding]::Unicode.GetString($b, 24, [Math]::Min(520, $b.Length - 24)).TrimEnd([char]0) }
      if ($p -ieq $t) {
        $o.info = $c.FullName
        $o.stored = Join-Path $c.DirectoryName ('$R' + $c.Name.Substring(2))
        break
      }
    }
  } catch {
    # Past Recycle() (ok): in the bin, its place told or not (none: lost), as WINDOWS_PUT answers it; before it, put.
    if (-not $o.ok) { $o.reason = 'put'; $o.message = "$($_.Exception.Message)" }
  }
  & $say $o
}
`;

// The resident PowerShell's script (residentShell below): the helper loaded once, `{ ready }` said, then each line of its stdin a
// question { id, op, path } (ASCII alone: the rest \u-escaped by the asker), answered by a line of its own on its stdout { id, ok,
// … } as WINDOWS_CHECK ("check", "volume") and WINDOWS_PUT_MANY's one item ("put") answer, Recycle() only past its Check(). Its
// stdin read to the end: closed (Gallery's process gone, or its idle time up), it ends.
const WINDOWS_SERVE = String.raw`
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$out.AutoFlush = $true
$in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$say = { param($o) $out.WriteLine(($o | ConvertTo-Json -Compress)) }
try {
${LOAD_HELPER}
} catch { & $say @{ ready = $false; message = "$($_.Exception.Message)" }; return }
& $say @{ ready = $true }
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
while ($true) {
  $line = $in.ReadLine()
  if ($null -eq $line) { break }
  try { $q = ConvertFrom-Json -InputObject $line } catch { continue }
  $t = [string]$q.path
  $o = @{ id = $q.id; ok = $false }
  if ($q.op -eq 'check' -or $q.op -eq 'volume') {
    try {
      if ($q.op -eq 'volume') { $r = [GalleryRecycle.Recycler]::CheckVolume($t) } else { $r = [GalleryRecycle.Recycler]::Check($t) }
      if ($r -eq 'ok') { $o.ok = $true } else { $o.reason = $r }
    } catch { $o.reason = 'check'; $o.message = "$($_.Exception.Message)" }
    & $say $o
    continue
  }
  if ($q.op -ne 'put') { $o.reason = 'put'; $o.message = 'not a question'; & $say $o; continue }
  try {
    $r = [GalleryRecycle.Recycler]::Check($t)
    if ($r -ne 'ok') { $o.reason = $r; & $say $o; continue }
    $since = (Get-Date).ToUniversalTime().AddSeconds(-5)
    $done = [GalleryRecycle.Recycler]::Recycle($t)
    if ($done -eq 'refused') { $o.reason = 'refused'; & $say $o; continue }
    if ($done.StartsWith('error|')) { $o.reason = 'put'; $o.message = $done.Substring(6); & $say $o; continue }
    if (Test-Path -LiteralPath $t) { $o.reason = 'still'; & $say $o; continue }
    $o.ok = $true
    $stored = $done.Substring(3)
    if ($stored -and (Test-Path -LiteralPath $stored)) {
      $o.stored = $stored
      $info = Join-Path (Split-Path -Parent $stored) ('$I' + (Split-Path -Leaf $stored).Substring(2))
      if (Test-Path -LiteralPath $info) { $o.info = $info }
      & $say $o; continue
    }
    $bin = Join-Path ([System.IO.Path]::GetPathRoot($t)) ('$Recycle.Bin\' + $sid)
    $candidates = Get-ChildItem -LiteralPath $bin -Force -Filter '$I*' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTimeUtc -ge $since } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 50
    foreach ($c in $candidates) {
      $b = [System.IO.File]::ReadAllBytes($c.FullName)
      if ($b.Length -lt 28) { continue }
      $version = [BitConverter]::ToInt64($b, 0)
      if ($version -eq 2) { $n = [BitConverter]::ToInt32($b, 24); $p = [System.Text.Encoding]::Unicode.GetString($b, 28, [Math]::Max(0, ($n - 1) * 2)) }
      else { $p = [System.Text.Encoding]::Unicode.GetString($b, 24, [Math]::Min(520, $b.Length - 24)).TrimEnd([char]0) }
      if ($p -ieq $t) {
        $o.info = $c.FullName
        $o.stored = Join-Path $c.DirectoryName ('$R' + $c.Name.Substring(2))
        break
      }
    }
  } catch {
    # Past Recycle() (ok): in the bin, its place told or not (none: lost), as WINDOWS_PUT answers it; before it, put.
    if (-not $o.ok) { $o.reason = 'put'; $o.message = "$($_.Exception.Message)" }
  }
  & $say $o
}
`;

/**
 * How long the resident PowerShell is kept with nothing asked, the most its start may take (the helper compiled the first time: a
 * few seconds), and how long one that did not start is passed over (each ask then a PowerShell of its own, as before it).
 */
export const RESIDENT = Object.freeze({ idle: 5 * 60_000, start: 60_000, retry: 10 * 60_000 });

const spawnRun = (file, args, options) => spawn(file, args, options);

/**
 * One PowerShell kept for the bin's questions (tree-place, the user's 2026-12-17 item 36: 放进回收站有明显的延迟): measured on this
 * machine a put by a PowerShell of its own takes about 1.4 s, 0.86 s of it the start and 0.4 s the helper loaded, its Check() 10 ms
 * and IFileOperation about 0.15 s. Started at the first question (or warm()), the helper loaded once (WINDOWS_SERVE), its questions
 * asked one at a time, each its own line in and its own line back; ended (its stdin closed: it reads to the end) after `idle` with
 * nothing asked, and when Gallery's process ends (the system closes the pipe; none of its handles keeps Node's loop alive).
 * `ask(op, target, { timeout })` -> its answer, or null where it could not start (nothing asked: the caller asks a PowerShell of its
 * own, and does so for `retry`); one that stops, or does not answer within `timeout`, is stopped and the question answered
 * { ok: false, reason: "shell" } (put's UNSURE: the lifecycle asks only while the item is as it was), the next question starting
 * another. `start(file, args, options)` how it is started (spawn's; the tests' own). `starts()` how many were started.
 */
export function residentShell({ start = spawnRun, idle = RESIDENT.idle, ready: readyFor = RESIDENT.start, retry = RESIDENT.retry } = {}) {
  let shell = null; // { child, ready (a promise), waiting: Map(id -> resolve), alive, lines }
  let failedUntil = 0;
  let queue = Promise.resolve();
  let idleTimer = null;
  let counter = 0;
  let started = 0;

  const stop = (own, message) => {
    if (!own.alive) return;
    own.alive = false;
    if (shell === own) shell = null;
    try { own.child.kill(); } catch {}
    for (const resolve of own.waiting.values()) resolve({ ok: false, reason: "shell", message });
    own.waiting.clear();
    own.fail?.(new Error(message));
  };

  async function launch() {
    const stem = path.join(os.tmpdir(), `gallery-trash-${process.pid}-${randomBytes(4).toString("hex")}`);
    const script = `${stem}.ps1`;
    const source = `${stem}.cs`;
    await fs.writeFile(script, `﻿[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\nfunction Invoke-GalleryTrash {\n${WINDOWS_SERVE}\n}\nInvoke-GalleryTrash\n`);
    await fs.writeFile(source, HELPER);
    const tidy = () => { fs.rm(script, { force: true }).catch(() => {}); fs.rm(source, { force: true }).catch(() => {}); };
    let child;
    try {
      child = start(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", script], { env: { ...process.env, GALLERY_TRASH_HELPER: HELPER_HASH, GALLERY_TRASH_SOURCE: source }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      tidy();
      throw error;
    }
    started++;
    const own = { child, waiting: new Map(), alive: true, rest: "", fail: null };
    // None of it keeps Node's loop alive: a question waiting keeps it by its own timer.
    for (const each of [child, child.stdin, child.stdout, child.stderr]) each?.unref?.();
    own.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => stop(own, "PowerShell did not start in time"), readyFor);
      own.fail = (error) => { clearTimeout(timer); reject(error); };
      own.ok = () => { clearTimeout(timer); own.fail = null; resolve(own); };
    });
    own.ready.catch(() => {}).finally(tidy);
    child.stdout?.setEncoding?.("utf8");
    child.stdout?.on("data", (chunk) => {
      const lines = (own.rest + chunk).split(/\r?\n/);
      own.rest = lines.pop() ?? "";
      for (const line of lines) {
        let answer;
        try { answer = JSON.parse(line.trim()); } catch { continue; } // a warning of PowerShell's, never an answer
        if (!answer || typeof answer !== "object") continue;
        if ("ready" in answer && !("id" in answer)) {
          if (answer.ready === true) own.ok?.();
          else stop(own, `PowerShell: ${String(answer.message ?? "the helper did not load").slice(0, 400)}`);
          continue;
        }
        const resolve = own.waiting.get(answer.id);
        if (!resolve) continue;
        own.waiting.delete(answer.id);
        const { id, ...rest } = answer;
        resolve(rest);
      }
    });
    child.stderr?.on("data", () => {});
    child.stdin?.on("error", () => stop(own, "PowerShell stopped"));
    child.on("error", (error) => stop(own, `PowerShell: ${error.message}`));
    child.on("exit", () => stop(own, "PowerShell stopped"));
    return own;
  }

  async function ensure() {
    if (shell?.alive) return shell.ready;
    shell = await launch();
    return shell.ready;
  }

  // With nothing asked for `idle`: its stdin closed (it reads to the end and ends), and stopped if it has not ended a moment later.
  function rest(own) {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!own.alive || own.waiting.size) return;
      if (shell === own) shell = null;
      try { own.child.stdin.end(); } catch {}
      setTimeout(() => stop(own, "PowerShell ended"), 5000).unref?.();
    }, idle);
    idleTimer.unref?.();
  }

  async function askNow(op, target, timeout) {
    clearTimeout(idleTimer);
    if (Date.now() < failedUntil) return null;
    let own;
    try {
      own = await ensure();
    } catch {
      failedUntil = Date.now() + retry;
      return null;
    }
    const id = ++counter;
    const line = JSON.stringify({ id, op, path: target }).replace(/[\u007f-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const answer = await new Promise((resolve) => {
      const timer = setTimeout(() => { own.waiting.delete(id); resolve({ ok: false, reason: "shell", message: "PowerShell did not answer in time" }); stop(own, "PowerShell did not answer in time"); }, timeout);
      own.waiting.set(id, (value) => { clearTimeout(timer); resolve(value); });
      try {
        own.child.stdin.write(`${line}\n`);
      } catch {
        stop(own, "PowerShell stopped");
      }
    });
    if (own.alive) rest(own);
    return answer;
  }

  return {
    /** Its answer of `op` ("check", "volume", "put") of `target`, or null (it could not start: nothing asked). */
    ask(op, target, { timeout = 120_000 } = {}) {
      const run = queue.then(() => askNow(op, target, timeout));
      queue = run.catch(() => {});
      return run;
    },
    /** Started (or kept) for the questions about to come: whether it is ready. Never throws. */
    warm() {
      const run = queue.then(async () => {
        if (Date.now() < failedUntil) return false;
        try {
          const own = await ensure();
          rest(own);
          return true;
        } catch {
          failedUntil = Date.now() + retry;
          return false;
        }
      });
      queue = run.catch(() => {});
      return run;
    },
    /** Whether a question now would go to it (not passed over since one did not start). */
    usable: () => Date.now() >= failedUntil,
    starts: () => started,
    /** Ended now (the tests'). */
    close() {
      clearTimeout(idleTimer);
      if (shell) stop(shell, "PowerShell ended");
    },
  };
}

// The server's one (systemTrash's by default): every bin of the process asks the same PowerShell.
let shared = null;
const sharedShell = () => (shared ??= residentShell());

// How PowerShell is started by default: execFile, answering { error, stdout, stderr } (its output so far too when it was stopped).
const execRun = (file, args, options) => new Promise((resolve) => {
  execFile(file, args, options, (error, stdout, stderr) => resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }));
});

// A PowerShell script (a function's body: `return` gives its answer) run from a file of its own with `env` in its environment
// (GALLERY_TRASH_TARGET, GALLERY_TRASH_LIST: never in a command line), the helper's source in a file beside it, by `run`:
// { error, stdout, stderr }.
async function runScript(body, env, { timeout = 120_000, run = execRun } = {}) {
  const stem = path.join(os.tmpdir(), `gallery-trash-${process.pid}-${randomBytes(4).toString("hex")}`);
  const script = `${stem}.ps1`;
  const source = `${stem}.cs`;
  await fs.writeFile(script, `\ufeff[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\nfunction Invoke-GalleryTrash {\n${body}\n}\nInvoke-GalleryTrash\n`);
  await fs.writeFile(source, HELPER);
  try {
    return await run(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", script], { env: { ...process.env, ...env, GALLERY_TRASH_HELPER: HELPER_HASH, GALLERY_TRASH_SOURCE: source }, windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 });
  } finally {
    await fs.rm(script, { force: true }).catch(() => {});
    await fs.rm(source, { force: true }).catch(() => {});
  }
}

// One item's script (WINDOWS_CHECK, WINDOWS_PUT) run with `target` (GALLERY_TRASH_TARGET; `volume`: WINDOWS_CHECK's of its place
// alone, GALLERY_TRASH_VOLUME): its last line's JSON, or an error.
async function powershell(body, target, { timeout = 120_000, run = execRun, volume = false } = {}) {
  const { error, stdout, stderr } = await runScript(body, { GALLERY_TRASH_TARGET: target, ...(volume ? { GALLERY_TRASH_VOLUME: "1" } : {}) }, { timeout, run });
  const last = String(stdout).trim().split(/\r?\n/).pop() ?? "";
  try {
    return JSON.parse(last);
  } catch {
    throw Object.assign(new Error(`PowerShell: ${String(stderr || error?.message || stdout).trim().slice(0, 400)}`), { code: "SHELL" });
  }
}

// `targets` (PUT_MANY_MOST at most) by one PowerShell (WINDOWS_PUT_MANY), their paths in a list file of its own beside its
// script: each one's line, by its index ({ i, ok, \u2026 }); one not told (PowerShell stopped, its time up, its output cut) none.
async function powershellMany(targets, { run = execRun } = {}) {
  const list = path.join(os.tmpdir(), `gallery-trash-${process.pid}-${randomBytes(4).toString("hex")}.json`);
  await fs.writeFile(list, JSON.stringify(targets), "utf8");
  try {
    // As long as one item's put may take (its compile the first time, a folder's size read whole), and a minute more for each other.
    const { error, stdout, stderr } = await runScript(WINDOWS_PUT_MANY, { GALLERY_TRASH_LIST: list }, { timeout: 120_000 + 60_000 * Math.max(0, targets.length - 1), run });
    const told = new Map();
    let failed = null;
    for (const line of String(stdout).split(/\r?\n/)) {
      let answer;
      try {
        answer = JSON.parse(line.trim());
      } catch {
        continue;
      }
      if (!answer || typeof answer !== "object" || !Number.isInteger(answer.i)) continue;
      if (answer.i === -1) failed = answer;
      else if (answer.i >= 0 && answer.i < targets.length && !told.has(answer.i)) told.set(answer.i, answer);
    }
    return { told, failed, said: told.size < targets.length && !failed ? String(stderr || error?.message || "").trim().slice(0, 400) : "" };
  } finally {
    await fs.rm(list, { force: true }).catch(() => {});
  }
}

// `targets` put one at a time by `put` (a folder bin's putMany, and the lifecycle's for a bin with none): `cancelled()` asked
// before each, `each(index, answer)` awaited after each; a put that throws answered `put` (UNSURE: asked only while the item is
// as it was).
export async function putEach(put, targets, { cancelled = () => false, each = async () => {} } = {}) {
  const answers = [];
  for (let at = 0; at < targets.length; at++) {
    const answer = cancelled() ? { ok: false, cancelled: true } : await put(targets[at]).catch((error) => ({ ok: false, reason: "put", message: error.message }));
    answers.push(answer);
    await each(at, answer);
  }
  return answers;
}

// (what the disk does not say now may be there: a name not free, an item the bin itself says of)
const exists = async (target) => (await lookAt(target)) !== null;
const sameDevice = async (a, b) => {
  const [x, y] = await Promise.all([fs.stat(a).catch(() => null), fs.stat(b).catch(() => null)]);
  return Boolean(x && y && x.dev === y.dev);
};
// A move tried again briefly while Windows finds the item held (an indexer, the watcher), never over anything there.
async function move(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await moveNoReplace(from, to);
    } catch (error) {
      if (attempt >= 9 || !BUSY.has(error.code)) throw error;
      await pause(40 * (attempt + 1));
    }
  }
}
// What the item in the bin is (S3-4 of the cross check): its kind, volume and inode, a file's size and time to the ns, taken as
// it is put there; a name of the bin given again (a folder bin's free name once the bin was emptied, a $R… by chance) is
// another item's, never this one's. Null for none.
async function identityOf(stored) {
  const stat = await fs.lstat(stored, { bigint: true }).catch(() => null);
  if (!stat) return null;
  const folder = stat.isDirectory();
  return { kind: folder ? "d" : stat.isSymbolicLink() ? "l" : "f", dev: String(stat.dev), ino: String(stat.ino), size: folder ? "0" : String(stat.size), time: folder ? "0" : String(stat.mtimeNs) };
}
const sameIdentity = (a, b) => Boolean(a && b) && ["kind", "dev", "ino", "size", "time"].every((key) => a[key] === b[key]);
// `handle` with the identity of its item (null where the bin's item cannot be read: no 撤销 then, the bin still has it).
const withIdentity = async (handle) => {
  const identity = await identityOf(handle.stored);
  return identity ? { ...handle, identity } : null;
};
// The item at `handle.stored` put back at `to`: "gone" (none there, or another item at its name: the bin emptied since and
// another put in it, S3-4), "unsaid" (the disk does not say now what is there: asked again later), "taken" (something at `to`: never written over) or done.
async function putBack(handle, to) {
  if (handle?.stored && (await lookAt(handle.stored)) === UNSAID) return { ok: false, reason: "unsaid" };
  if (!handle?.stored || !sameIdentity(handle.identity, await identityOf(handle.stored))) return { ok: false, reason: "gone" };
  await fs.mkdir(path.dirname(to), { recursive: true });
  try {
    await move(handle.stored, to);
  } catch (error) {
    if (error.code === "EEXIST") return { ok: false, reason: "taken" };
    throw error;
  }
  if (handle.info) await fs.rm(handle.info, { force: true }).catch(() => {});
  return { ok: true };
}
// A name of `name` free in folder `dir` (`name`, then `name.2`… before its extension).
async function freeIn(dir, name) {
  const extension = path.extname(name);
  const stem = name.slice(0, name.length - extension.length);
  for (let count = 1; ; count++) {
    const candidate = count === 1 ? name : `${stem}.${count}${extension}`;
    if (!(await exists(path.join(dir, candidate)))) return candidate;
  }
}

// A bin that is a folder: `files/` holding the items, `info/` what each was (freedesktop's .trashinfo, or a JSON of the tests'
// folder bin), an item only of the folder's own volume (a rename: never a copy).
function folderBin(kind, dir, { infoOf, home = null }) {
  const files = path.join(dir, kind === "mac" ? "" : "files");
  const infos = kind === "mac" ? null : path.join(dir, "info");
  return {
    kind,
    async available(target) {
      if (!(await exists(target))) return { ok: false, reason: "missing" };
      await fs.mkdir(files, { recursive: true }).catch(() => {});
      if (!(await exists(files))) return { ok: false, reason: "check" };
      if (!(await sameDevice(path.dirname(target), files))) return { ok: false, reason: "drive" };
      return { ok: true };
    },
    async put(target) {
      const ready = await this.available(target);
      if (!ready.ok) return ready;
      const name = await freeIn(files, path.basename(target));
      const stored = path.join(files, name);
      let info = null;
      if (infos) {
        await fs.mkdir(infos, { recursive: true });
        info = path.join(infos, `${name}${kind === "freedesktop" ? ".trashinfo" : ".json"}`);
        await fs.writeFile(info, infoOf(target, name), { flag: "wx" });
      }
      try {
        await move(target, stored);
      } catch (error) {
        if (info) await fs.rm(info, { force: true }).catch(() => {});
        return { ok: false, reason: error.code === "EXDEV" ? "drive" : "put", message: error.message };
      }
      return { ok: true, handle: await withIdentity({ kind, original: target, stored, ...(info ? { info } : {}), ...(home ? { home } : {}) }) };
    },
    // One at a time (a rename each: nothing to gain by more at once), each answered as it is done.
    putMany(targets, options) {
      return putEach((target) => this.put(target), targets, options);
    },
    restore: (handle, to = handle?.original) => putBack(handle, to),
    warm: async () => false,
  };
}

// freedesktop.org's trash: Path= the item's absolute path %-escaped as a URL path is, DeletionDate= its local time.
const trashInfo = (target) => {
  const date = new Date();
  const pad = (number) => String(number).padStart(2, "0");
  const local = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `[Trash Info]\nPath=${encodeURI(target).replace(/[?#]/g, encodeURIComponent)}\nDeletionDate=${local}\n`;
};

/**
 * The system's recycle bin (above). `env` GALLERY_SYSTEM_TRASH: "off", or a folder (a bin of the tests'). Windows: `shell` the
 * resident PowerShell its questions go to (residentShell: the server's one by default; null with none), and `run` the executor of
 * a PowerShell of its own each, where the resident could not start (and the tests' executor: given one, no resident by default).
 */
export function systemTrash({ platform = process.platform, env = process.env, home = os.homedir(), run = null, shell: given = undefined } = {}) {
  const asked = env.GALLERY_SYSTEM_TRASH;
  if (asked === "off") return offBin("off");
  if (asked) return folderBin("folder", path.resolve(asked), { infoOf: (target, name) => JSON.stringify({ original: target, name, at: new Date().toISOString(), id: randomBytes(4).toString("hex") }) });
  if (platform === "win32") {
    const shell = given !== undefined ? given : run ? null : sharedShell();
    run ??= execRun;
    // What a PowerShell said of `target` (WINDOWS_PUT's, or a line of WINDOWS_PUT_MANY's or the resident's) as put answers it.
    const answerOf = async (target, answer) => {
      if (!answer?.ok) return { ok: false, reason: answer?.reason ?? "put", ...(answer?.message ? { message: answer.message } : {}) };
      if (!answer.stored) return { ok: true, handle: null, lost: true };
      return { ok: true, handle: await withIdentity({ kind: "windows", original: target, stored: answer.stored, ...(answer.info ? { info: answer.info } : {}) }) };
    };
    // A PowerShell of its own (WINDOWS_PUT): the checks and IFileOperation in one, a refusal deletes nothing.
    const putAlone = async (target) => {
      let answer;
      try {
        answer = await powershell(WINDOWS_PUT, target, { run });
      } catch (error) {
        return { ok: false, reason: "shell", message: error.message };
      }
      return answerOf(target, answer);
    };
    // The resident's answer of a put (its checks and IFileOperation as WINDOWS_PUT's), or a PowerShell of its own where it could not start.
    const putOne = async (target) => {
      const told = shell ? await shell.ask("put", target) : null;
      return told ? answerOf(target, told) : putAlone(target);
    };
    return {
      kind: "windows",
      // `volume`: the checks of its place alone (CheckVolume: its volume, the policy, the volume's bin), nothing it holds read: a
      // batch's plan asks it of a column's root, whether that place has a bin at all (each item's own checks are its put's).
      async available(target, { volume = false } = {}) {
        if (!(await exists(target))) return { ok: false, reason: "missing" };
        try {
          const answer = (shell ? await shell.ask(volume ? "volume" : "check", target) : null) ?? (await powershell(WINDOWS_CHECK, target, { run, volume }));
          return answer?.ok ? { ok: true } : { ok: false, reason: answer?.reason ?? "check", ...(answer?.message ? { message: answer.message } : {}) };
        } catch (error) {
          return { ok: false, reason: "shell", message: error.message };
        }
      },
      async put(target) {
        if (!(await exists(target))) return { ok: false, reason: "missing" };
        return putOne(target);
      },
      // The resident: one at a time, `cancelled()` asked before each, `each(index, answer)` as each is answered. With none (or one
      // that could not start): PUT_MANY_MOST at a time by one PowerShell (WINDOWS_PUT_MANY), each answered by its own line: one not
      // told (PowerShell stopped half way, its time up) `shell`, the lifecycle's UNSURE (asked only while the item is as it was).
      // `cancelled()` asked before each PowerShell: the one started is never cut short (an IFileOperation done is not taken back).
      async putMany(targets, { cancelled = () => false, each = async () => {} } = {}) {
        if (shell && targets.length && (await shell.warm())) {
          return putEach(async (target) => ((await exists(target)) ? putOne(target) : { ok: false, reason: "missing" }), targets, { cancelled, each });
        }
        const answers = new Array(targets.length);
        for (let at = 0; at < targets.length; at += PUT_MANY_MOST) {
          const chunk = targets.slice(at, at + PUT_MANY_MOST).map((target, offset) => ({ target, index: at + offset }));
          if (cancelled()) {
            for (const { index } of chunk) answers[index] = { ok: false, cancelled: true };
          } else {
            const asked = [];
            for (const one of chunk) {
              if (await exists(one.target)) asked.push(one);
              else answers[one.index] = { ok: false, reason: "missing" };
            }
            if (asked.length) {
              let got;
              try {
                got = await powershellMany(asked.map(({ target }) => target), { run });
              } catch (error) {
                got = { told: new Map(), failed: { reason: "shell", message: error.message }, said: "" };
              }
              for (let offset = 0; offset < asked.length; offset++) {
                const { target, index } = asked[offset];
                const told = got.told.get(offset);
                answers[index] = told ? await answerOf(target, told)
                  : { ok: false, reason: got.failed?.reason ?? "shell", message: got.failed?.message || got.said || "PowerShell did not tell what it did with it" };
              }
            }
          }
          for (const { index } of chunk) await each(index, answers[index]);
        }
        return answers;
      },
      restore: (handle, to = handle?.original) => putBack(handle, to),
      // The resident started (or kept) for a delete about to come (the sidebar's menu of a row, its choosing several opened).
      warm: () => (shell ? shell.warm() : Promise.resolve(false)),
    };
  }
  if (platform === "linux") {
    const dir = path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "Trash");
    return folderBin("freedesktop", dir, { infoOf: trashInfo });
  }
  if (platform === "darwin") return folderBin("mac", path.join(home, ".Trash"), { infoOf: () => "" });
  return offBin("off");
}

function offBin(kind) {
  return {
    kind,
    available: async () => ({ ok: false, reason: "off" }),
    put: async () => ({ ok: false, reason: "off" }),
    putMany: (targets, options) => putEach(async () => ({ ok: false, reason: "off" }), targets, options),
    restore: async () => ({ ok: false, reason: "gone" }),
    warm: async () => false,
  };
}

/** The Windows helper's source and its hash (the tests' and a probe's: it is compiled where PowerShell runs). */
export const windowsHelper = Object.freeze({ source: HELPER, hash: HELPER_HASH });
