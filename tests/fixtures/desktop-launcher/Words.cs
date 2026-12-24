// The launcher's own reading and writing of words, asked by tests/unit/desktop-launcher.mjs: compiled together with
// desktop/launcher/GalleryOpen.cs, whose functions it calls. Each line of its input is a name and fields of base64 (UTF-16; "-" none);
// each line of its output the answer's, the same way. `parse` is Windows' own CommandLineToArgvW, what the app reads a command line with.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

internal static class Words {
  private static int Main() {
    for (string line; (line = Console.In.ReadLine()) != null;) {
      string[] parts = line.Split(' ');
      List<string> given = new List<string>();
      for (int at = 1; at < parts.Length; at++) given.Add(parts[at] == "-" ? null : Encoding.Unicode.GetString(Convert.FromBase64String(parts[at])));
      Console.Out.WriteLine(Say(Answer(parts[0], given)));
    }
    return 0;
  }

  private static string[] Answer(string what, List<string> given) {
    switch (what) {
      case "files": return GalleryOpen.FilesOf(given.ToArray());
      case "line": return new string[] { GalleryOpen.CommandLine(given[0], given.GetRange(1, given.Count - 1).ToArray()) };
      case "message": return new string[] { GalleryOpen.Message(given[0], given[1]) };
      case "tail": return new string[] { GalleryOpen.TailOf(given[0]) };
      case "data": return One(GalleryOpen.UserData(given[0], given[1], given[2], given[3]));
      case "parse": return Parse(given[0]);
      default: throw new ArgumentException(what);
    }
  }

  private static string[] One(string text) { return text == null ? null : new string[] { text }; }
  private static string Say(string[] texts) {
    if (texts == null) return "null";
    StringBuilder said = new StringBuilder("=");
    foreach (string text in texts) said.Append(' ').Append(text.Length == 0 ? "" : Convert.ToBase64String(Encoding.Unicode.GetBytes(text)));
    return said.ToString();
  }

  private static string[] Parse(string line) {
    int count;
    IntPtr words = CommandLineToArgvW(line, out count);
    string[] all = new string[count];
    for (int at = 0; at < count; at++) all[at] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(words, at * IntPtr.Size));
    LocalFree(words);
    return all;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CommandLineToArgvW(string line, out int count);
  [DllImport("kernel32.dll")] private static extern IntPtr LocalFree(IntPtr memory);
}
