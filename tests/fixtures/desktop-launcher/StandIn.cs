// A stand-in of Gallery.exe for tests/unit/desktop-launcher.mjs (the launcher only ever speaks to, or starts, the Gallery.exe beside it).
// Run by the launcher, it writes how it was run, a line of base64 fields, to the file GALLERY_STANDIN_RECORD: its command line, the
// folder it runs in, GALLERY_DATA_DIR. Run with `serve <title> <record> <how>` it is the running app instead: a message-only window of
// Chromium's class with that title, which writes each WM_COPYDATA's bytes to the record and answers as `how` says: take (1), refuse (0,
// an app that is quitting), hang (nothing for ten seconds). It says READY once the window is there and ends when its input does.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class StandIn {
  private static string record, how;
  private static Procedure kept; // the window's procedure, never collected

  private static int Main(string[] words) {
    if (words.Length != 4 || words[0] != "serve") {
      string file = Environment.GetEnvironmentVariable("GALLERY_STANDIN_RECORD");
      if (!string.IsNullOrEmpty(file)) Say(file, Base64(Environment.CommandLine) + " " + Base64(Environment.CurrentDirectory) + " " + Base64(Environment.GetEnvironmentVariable("GALLERY_DATA_DIR") ?? ""));
      return 0;
    }
    record = words[2];
    how = words[3];
    kept = Answer;
    WindowClass type = new WindowClass();
    type.size = Marshal.SizeOf(typeof(WindowClass));
    type.procedure = Marshal.GetFunctionPointerForDelegate(kept);
    type.name = "Chrome_MessageWindow";
    if (RegisterClassExW(ref type) == 0) return 2;
    if (CreateWindowExW(0, type.name, words[1], 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero) == IntPtr.Zero) return 3;
    Thread end = new Thread(delegate () { Console.In.ReadToEnd(); Environment.Exit(0); });
    end.IsBackground = true;
    end.Start();
    Console.Out.WriteLine("READY");
    Console.Out.Flush();
    Msg message;
    while (GetMessageW(out message, IntPtr.Zero, 0, 0) > 0) DispatchMessageW(ref message);
    return 0;
  }

  private static IntPtr Answer(IntPtr window, uint message, IntPtr wide, IntPtr data) {
    if (message != 0x4a) return DefWindowProcW(window, message, wide, data);
    if (how == "hang") Thread.Sleep(10000);
    CopyData sent = (CopyData)Marshal.PtrToStructure(data, typeof(CopyData));
    byte[] bytes = new byte[sent.bytes];
    Marshal.Copy(sent.text, bytes, 0, bytes.Length);
    Say(record, Convert.ToBase64String(bytes));
    return new IntPtr(how == "refuse" ? 0 : 1);
  }

  private static string Base64(string text) { return Convert.ToBase64String(Encoding.Unicode.GetBytes(text)); }
  private static void Say(string file, string line) { File.AppendAllText(file, line + "\n"); }

  private delegate IntPtr Procedure(IntPtr window, uint message, IntPtr wide, IntPtr data);
  [StructLayout(LayoutKind.Sequential)]
  private struct CopyData { public IntPtr kind; public int bytes; public IntPtr text; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct WindowClass { public int size, style; public IntPtr procedure; public int classExtra, windowExtra; public IntPtr instance, icon, cursor, background; public string menu, name; public IntPtr smallIcon; }
  [StructLayout(LayoutKind.Sequential)]
  private struct Msg { public IntPtr window; public uint message; public IntPtr wide, data; public uint time; public int x, y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern ushort RegisterClassExW(ref WindowClass type);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateWindowExW(int extra, string type, string title, int style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr given);
  [DllImport("user32.dll")] private static extern IntPtr DefWindowProcW(IntPtr window, uint message, IntPtr wide, IntPtr data);
  [DllImport("user32.dll")] private static extern int GetMessageW(out Msg message, IntPtr window, uint from, uint to);
  [DllImport("user32.dll")] private static extern IntPtr DispatchMessageW(ref Msg message);
}
