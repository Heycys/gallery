// GalleryOpen.exe: what Windows runs when a file is opened with Gallery (docs/desktop.md "The launcher"; the installer's helper
// registers "<install folder>\GalleryOpen.exe" -- "%1"). A second Gallery.exe would hand the file to the Gallery that runs as well, but
// it is a whole Electron started to say one sentence; this is a few kilobytes on the .NET Framework every Windows 10 and 11 has.
//
// It does one thing: gives the files to the Gallery of its own install folder that runs on the same data folder, the way a second
// Gallery.exe does (Chromium's own message, below), so that the app sees an ordinary second start. Whatever does not go exactly so
// (nothing runs, no answer in time, the window is another program's, words it does not know, an error of its own) starts Gallery.exe
// with the very words this was given: a file a person opened is never lost, and never given to another program.
//
// It reads four environment variables (where the data folder is) and asks the system for one window and one process. It opens no file,
// writes nothing, reaches no network and does not stay. desktop/scripts/build-launcher.mjs compiles it with the compiler Windows carries
// (C# 5: no newer syntax); tests/unit/desktop-launcher.mjs runs every way below on a stand-in of Gallery.exe.
//
// The message (Chromium's chrome_process_finder.cc and process_singleton_win.cc, Electron's patch over them, read at Electron 45.7.0):
// the running app has a message-only window of the class Chrome_MessageWindow whose title is its userData folder (paths.cjs appFiles:
// <data folder>\desktop). WM_COPYDATA carries UTF-16 text, each part ended by a NUL:
//     START <NUL> the working folder <NUL> the command line <NUL> [the additional data, base64 <NUL>] <NUL>
// and is answered 1 once taken, 0 by an app that is quitting. Without additional data the app reads the command line itself (index.cjs
// second-instance: `additional?.argv`, else `argv`). A message the app cannot read is answered 1 too, and is lost: Electron is raised only
// with desktop/tests/launcher.mjs run on it (the unit holds the version this was read at).
using System;
using System.Runtime.InteropServices;
using System.Text;

internal static class GalleryOpen {
  internal const string App = "Gallery.exe";
  internal const string WindowClass = "Chrome_MessageWindow";
  /// How long the running app is waited for: about what starting a second Gallery.exe costs, which then waits for it anyway.
  internal const uint Patience = 1500;
  /// `GalleryOpen.exe --gallery-open-check` does nothing and ends with this code: the build and the installer see that it can run here.
  internal const string CheckWord = "--gallery-open-check";
  internal const int CheckCode = 64;

  private static int Main(string[] words) {
    if (words.Length == 1 && words[0] == CheckWord) return CheckCode;
    string app = null;
    try {
      app = Beside(OwnProgram(), App);
      if (HandOver(app, words)) return 0;
    } catch (Exception) { }
    return Start(app);
  }

  // ---- the files, given to the app that runs ----------------------------------------------------------------------------------------

  /// Whether the files `words` name were taken by the Gallery (`app`, this install's) that runs on this data folder.
  private static bool HandOver(string app, string[] words) {
    string[] files = FilesOf(words);
    if (files == null) return false;
    string cwd = Environment.CurrentDirectory;
    string title = UserData(Variable("GALLERY_DATA_DIR"), Variable("LOCALAPPDATA"), Variable("USERPROFILE"), cwd);
    if (title == null) return false;
    IntPtr window = IntPtr.Zero;
    for (int seen = 0; seen < 64; seen++) {
      window = FindWindowExW(HWND_MESSAGE, window, WindowClass, title);
      if (window == IntPtr.Zero) return false;
      uint process;
      if (GetWindowThreadProcessId(window, out process) == 0 || process == 0) continue;
      // Only the Gallery.exe beside this one: a window of the same name can be anybody's.
      if (!SameProgram(ProgramOf(process), app)) continue;
      AllowSetForegroundWindow(process); // the click's right to bring a window forward, passed on
      return Tell(window, Message(cwd, CommandLine(app, files)));
    }
    return false;
  }

  /// The files of the words this takes: those after a leading `--` (the registered command), or all of them when none could be a switch
  /// (a program found by hand in Windows' "Choose another app" is run as "<exe>" "%1"). null: not for this to say, Gallery.exe reads them.
  internal static string[] FilesOf(string[] words) {
    bool ended = words.Length > 0 && words[0] == "--";
    int from = ended ? 1 : 0;
    if (words.Length == from) return null;
    string[] files = new string[words.Length - from];
    for (int at = from; at < words.Length; at++) {
      string word = words[at];
      if (word.Length == 0 || (!ended && (word[0] == '-' || word[0] == '/'))) return null;
      // A quote is in no path (the line was cut otherwise than the shell meant it); the app reads the line with the spaces at a word's ends
      // taken away; C:file is taken from a folder only the program itself knows.
      if (word.IndexOf('"') >= 0 || char.IsWhiteSpace(word[0]) || char.IsWhiteSpace(word[word.Length - 1])) return null;
      if (word.Length > 1 && word[1] == ':' && (word.Length == 2 || !IsSlash(word[2]))) return null;
      files[at - from] = word;
    }
    return files;
  }

  /// "<the app>" -- "<file>"…: what a second start of the app on these files would have as its command line.
  internal static string CommandLine(string app, string[] files) {
    StringBuilder line = new StringBuilder(Quote(app)).Append(" --");
    foreach (string file in files) line.Append(' ').Append(Quote(file));
    return line.ToString();
  }

  /// The word in quotes, read back whole by CommandLineToArgvW: a quote in it escaped, the backslashes before one, and before the closing one, doubled.
  internal static string Quote(string word) {
    StringBuilder quoted = new StringBuilder(word.Length + 2).Append('"');
    int slashes = 0;
    foreach (char each in word) {
      if (each == '\\') { slashes++; continue; }
      if (each == '"') quoted.Append('\\', slashes * 2 + 1); else quoted.Append('\\', slashes);
      slashes = 0;
      quoted.Append(each);
    }
    return quoted.Append('\\', slashes * 2).Append('"').ToString();
  }

  internal static string Message(string cwd, string commandLine) {
    return "START\0" + cwd + "\0" + commandLine + "\0";
  }

  /// Whether the app answered that it took the message (false: it did not answer in time, it hangs, it ended, it is quitting).
  private static bool Tell(IntPtr window, string message) {
    CopyData data = new CopyData();
    data.bytes = (message.Length + 1) * 2; // with the NUL that ends the text
    data.text = Marshal.StringToHGlobalUni(message);
    IntPtr answer;
    return SendMessageTimeoutW(window, WM_COPYDATA, IntPtr.Zero, ref data, SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT, Patience, out answer) != IntPtr.Zero
      && answer != IntPtr.Zero;
  }

  // ---- where the running app's window says it is ----------------------------------------------------------------------------------------

  /// <data folder>\desktop as desktop/main/paths.cjs writes it (path.resolve and path.join of Node's, held to them by the unit), or null.
  internal static string UserData(string given, string local, string home, string cwd) {
    string data;
    if (given != null) data = Whole(given, cwd);
    else {
      if (local == null) {
        if (home == null) return null;
        local = Join(home, "AppData\\Local");
      }
      data = Whole(local, cwd);
      if (data != null) data = Join(data, "gallery");
    }
    return data == null ? null : Join(data, "desktop");
  }

  /// path.resolve(cwd, name) of Node's on Windows; null for C:name (the folder of a drive is the program's own).
  internal static string Whole(string name, string cwd) {
    string text = name.Replace('/', '\\');
    if (text.Length > 1 && text[1] == ':' && char.IsLetter(text[0])) {
      if (text.Length == 2 || text[2] != '\\') return null;
      return Clean(text.Substring(0, 3), text.Substring(3));
    }
    if (text.StartsWith("\\\\", StringComparison.Ordinal)) {
      string[] parts = text.Substring(2).Split(new char[] { '\\' }, 3);
      if (parts.Length < 2 || parts[0].Length == 0 || parts[1].Length == 0) return null;
      return Clean("\\\\" + parts[0] + "\\" + parts[1] + "\\", parts.Length > 2 ? parts[2] : "");
    }
    if (cwd == null || cwd.Length < 3 || cwd[1] != ':') return null;
    if (text.StartsWith("\\", StringComparison.Ordinal)) return Clean(cwd.Substring(0, 2) + "\\", text);
    return Whole(Join(cwd, text), null);
  }

  /// `root` and what of `rest` is left once "." and ".." and doubled backslashes are read.
  private static string Clean(string root, string rest) {
    string[] kept = new string[rest.Length + 1];
    int count = 0;
    foreach (string part in rest.Split('\\')) {
      if (part.Length == 0 || part == ".") continue;
      if (part == "..") { if (count > 0) count--; continue; }
      kept[count++] = part;
    }
    return root + string.Join("\\", kept, 0, count);
  }

  private static string Join(string folder, string name) {
    return folder.EndsWith("\\", StringComparison.Ordinal) ? folder + name : folder + "\\" + name;
  }

  private static bool IsSlash(char each) { return each == '\\' || each == '/'; }

  private static string Variable(string name) {
    string value = Environment.GetEnvironmentVariable(name);
    return string.IsNullOrEmpty(value) ? null : value;
  }

  // ---- programs -----------------------------------------------------------------------------------------------------------------------

  private static string OwnProgram() {
    StringBuilder text = new StringBuilder(32768);
    uint length = GetModuleFileNameW(IntPtr.Zero, text, (uint)text.Capacity);
    if (length == 0 || length >= text.Capacity) throw new InvalidOperationException();
    return text.ToString();
  }

  private static string Beside(string program, string name) {
    return program.Substring(0, program.LastIndexOf('\\') + 1) + name;
  }

  private static string ProgramOf(uint process) {
    IntPtr handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process);
    if (handle == IntPtr.Zero) return null;
    try {
      StringBuilder text = new StringBuilder(32768);
      uint length = (uint)text.Capacity;
      return QueryFullProcessImageNameW(handle, 0, text, ref length) ? text.ToString() : null;
    } finally { CloseHandle(handle); }
  }

  /// Are the two one file? The same name, or the same file of the disk under two (a short name, a junction, a mapped drive).
  private static bool SameProgram(string a, string b) {
    if (a == null || b == null) return false;
    if (string.Equals(a, b, StringComparison.OrdinalIgnoreCase)) return true;
    FileInformation one, other;
    return Identity(a, out one) && Identity(b, out other) && one.volume == other.volume && one.indexHigh == other.indexHigh && one.indexLow == other.indexLow;
  }

  private static bool Identity(string file, out FileInformation information) {
    information = new FileInformation();
    IntPtr handle = CreateFileW(file, 0, 7, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero); // no access asked: only what the file is
    if (handle == new IntPtr(-1)) return false;
    try { return GetFileInformationByHandle(handle, out information); } finally { CloseHandle(handle); }
  }

  // ---- else: Gallery.exe, as if it had been run itself --------------------------------------------------------------------------------

  /// What follows the program in a command line, as it was written (a quoted part may hold spaces).
  internal static string TailOf(string line) {
    bool quoted = false;
    int at = 0;
    for (; at < line.Length && (quoted || (line[at] != ' ' && line[at] != '\t')); at++) if (line[at] == '"') quoted = !quoted;
    while (at < line.Length && (line[at] == ' ' || line[at] == '\t')) at++;
    return line.Substring(at);
  }

  private static int Start(string app) {
    try {
      string tail = TailOf(Environment.CommandLine);
      StringBuilder line = new StringBuilder(Quote(app));
      if (tail.Length > 0) line.Append(' ').Append(tail);
      StartupInfo own, start = new StartupInfo();
      start.size = Marshal.SizeOf(typeof(StartupInfo));
      GetStartupInfoW(out own);
      start.flags = own.flags & STARTF_USESHOWWINDOW;
      start.showWindow = own.showWindow;
      ProcessInformation started;
      if (CreateProcessW(app, line, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref start, out started)) {
        AllowSetForegroundWindow(started.processId);
        CloseHandle(started.thread);
        CloseHandle(started.process);
        return 0;
      }
    } catch (Exception) { }
    // Gallery.exe is gone or may not run: the one time a person is told anything (never while testing).
    if (Variable("GALLERY_DESKTOP_TEST") != "1") {
      bool chinese = (GetUserDefaultUILanguage() & 0x3ff) == 4;
      MessageBoxW(IntPtr.Zero, (chinese ? "没能启动 Gallery，请重新安装。\n\n" : "Gallery could not be started. Install it again.\n\n") + app, "Gallery", MB_ICONERROR | MB_SETFOREGROUND);
    }
    return 1;
  }

  // ---- Windows ----------------------------------------------------------------------------------------------------------------------------
  private static readonly IntPtr HWND_MESSAGE = new IntPtr(-3);
  private const uint WM_COPYDATA = 0x4a, SMTO_ABORTIFHUNG = 0x2, SMTO_ERRORONEXIT = 0x20;
  private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, OPEN_EXISTING = 3, MB_ICONERROR = 0x10, MB_SETFOREGROUND = 0x10000;
  private const int STARTF_USESHOWWINDOW = 1;

  [StructLayout(LayoutKind.Sequential)]
  private struct CopyData { public IntPtr kind; public int bytes; public IntPtr text; }
  [StructLayout(LayoutKind.Sequential, Pack = 4)] // three FILETIMEs, each two 32-bit halves
  private struct FileInformation {
    public uint attributes; public long created, accessed, written;
    public uint volume, sizeHigh, sizeLow, links, indexHigh, indexLow;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct StartupInfo {
    public int size; public IntPtr reserved, desktop, title;
    public int x, y, width, height, columns, rows, fill, flags; public short showWindow, reservedSize;
    public IntPtr reservedBytes, input, output, error;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct ProcessInformation { public IntPtr process, thread; public uint processId, threadId; }

  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint process);
  [DllImport("user32.dll")] private static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr wide, ref CopyData data, uint flags, uint wait, out IntPtr answer);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int MessageBoxW(IntPtr owner, string text, string title, uint kind);
  [DllImport("kernel32.dll")] private static extern ushort GetUserDefaultUILanguage();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern uint GetModuleFileNameW(IntPtr module, StringBuilder text, uint size);
  [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder text, ref uint size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateFileW(string file, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll")] private static extern bool GetFileInformationByHandle(IntPtr file, out FileInformation information);
  [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] private static extern void GetStartupInfoW(out StartupInfo information);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool CreateProcessW(string program, StringBuilder line, IntPtr processSecurity, IntPtr threadSecurity, bool inherit, uint flags, IntPtr environment, string folder, ref StartupInfo start, out ProcessInformation started);
}
