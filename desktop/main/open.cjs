"use strict";
// Opening a file in a Gallery window (docs/desktop.md "Opening a file"). A file
// comes four ways: 文件 › 打开文件… (the system's open dialog), a second start's command line (Explorer's 打开方式, a terminal's
// `Gallery.exe <file>`; the first app takes it: index.cjs second-instance), macOS's open-file (Finder), a file dropped on the
// workbench (the preload sends the dropped files' paths: desktop:drop-files). Each path is checked here before anything is read of it,
// then opened as `gallery open <file>` opens it, by the server that runs: POST /__gallery/workspace/open-file, the command's own logic
// and its very line of JSON (src/server/open-file.mjs: a registered folder's file by its folder, any other by itself), so that no
// process is started for it (a command took 0.8 to 2 s here, 0.3 to 0.4 of it Node starting); a server with no such route (a Gallery
// older than 0.5.4) or an answer that is not that line: the command itself, as before. The window shows the address either gives. What
// is not opened is said, one line each, in one message.
//
// The checks (checkFile; pure but for the disk it reads, so that tests/unit/desktop-open.mjs holds them):
//   - a path on this machine's disks: on Windows a drive's (C:\…); a network path (\\server\share, //server) and a device path
//     (\\.\, \\?\, \??\, CON, NUL, COM1…, an alternate data stream x.md:name) refused before the disk is asked anything, so that no
//     path makes Windows reach a server (and give it the person's sign-in); elsewhere an absolute path;
//   - a format Gallery opens (EXTENSIONS and NAMES: the extensions and the whole file names (a Dockerfile, a .gitignore) of the format
//     registry's rows whose open.desktop is true, a page's .html and .htm, a LaTeX source's and a code file's among them, and those
//     of the previews' rows, a picture's, a PDF's, a sound's, a video's, only looked at: src/shared/format-rows.mjs FORMATS and
//     PREVIEWS, which this CommonJS module cannot import; the unit test holds them equal). A code file is shown as its text and runs nothing;
//     the system's own program is never asked to open one (src/workbench/external-editor.mjs);
//   - links (symbolic links, junctions) followed one part at a time, each target read and checked as above before it is followed (a
//     link to a network or device path refused, more than 32 links refused), the file opened by the path it really has (as the
//     command does: galleryFileNamed takes the real path);
//   - what is there a regular file (a folder, a device, a pipe refused; a missing one said).
// A drive letter mapped to a network share is the person's own: opened as Explorer opens it.
//
// No command the app runs after Electron is ready starts a server (docs/desktop.md "The quit that never ended"): the server is first
// found or started cleanly (server.ensure), then asked; `gallery open <file>`, where it is still run, runs with GALLERY_NO_START=1
// (src/cli/server-process.mjs serverFor: the server that answers, none started or replaced).
const fs = require("node:fs");
const path = require("node:path");

/** The extensions of the files Gallery opens: those of the format registry's rows that the app opens (open.desktop), then the previews' (a picture, a PDF, a sound, a video), written here and held to them by tests/unit/desktop-open.mjs. */
const EXTENSIONS = Object.freeze([".html", ".htm", ".md", ".markdown", ".csv", ".tsv", ".jsonl", ".ndjson", ".xlsx", ".xlsm", ".txt", ".log", ".json", ".yaml", ".yml", ".tex", ".ltx", ".sty", ".cls", ".dtx", ".ins", ".bib", ".bst", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".py", ".pyw", ".rb", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".sh", ".bash", ".zsh", ".ps1", ".psm1", ".bat", ".cmd", ".sql", ".css", ".scss", ".less", ".xml", ".toml", ".ini", ".cfg", ".conf", ".gradle", ".lua", ".r", ".pl",
  ".cc", ".cxx", ".hh", ".hxx", ".kts", ".psd1", ".pm", ".groovy", ".properties", ".rake", ".gemspec",
  ...[".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp", ".pdf", ".mp3", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".flac", ".mp4", ".m4v", ".webm", ".mov", ".ogv", ".mkv"]]);
/** The whole file names of the same rows (lower case): a file with no extension, or a dot name, of a code file's kind. */
const NAMES = Object.freeze(["dockerfile", "makefile", "license", ".gitignore", ".gitattributes", ".editorconfig", ".npmrc", ".nvmrc", "gemfile", "rakefile"]);
/** Files opened at once (a drop, a command line, the files the system hands over in one burst: createBurst): the rest are said and not
 * opened. Explorer asks the person first from 15 files on (确定要打开这些文件吗), so that what they confirmed is opened; a few hundred,
 * chosen by mistake, are not. */
const MOST = 20;
/** A burst of files from the system (createBurst): a batch closed once BURST_QUIET ms pass with no file more, or BURST_LONGEST ms after its first. */
const BURST_QUIET = 250;
const BURST_LONGEST = 1000;
const LINKS = 32;
/** The server's own open of a file by its path (src/server/projects.mjs openFile). */
const OPEN_ROUTE = "/__gallery/workspace/open-file";
const LONGEST_PATH = 4096;

// A network path (\\server\share, //server/share, \??\UNC\…), a device's (\\.\, \\?\, \??\) or another odd one, by its text alone.
const DEVICE = /^(?:[\\/]{2}[.?][\\/]|\\\?\?\\)/;
const NETWORK = /^[\\/]{2}/;
const RESERVED = /^(?:con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$|clock\$) *(?:\..*)?$/i;

/**
 * Why the path `file` is not one to open, by its text alone (nothing read): "path" (not a whole path on this machine's disks),
 * "network", "device", "format" (not a format Gallery opens), or null. `platform`: process.platform's.
 */
function pathRefusal(file, platform = process.platform) {
  if (typeof file !== "string" || !file || file.length > LONGEST_PATH || /[\0\r\n]/.test(file)) return "path";
  if (platform === "win32") {
    if (DEVICE.test(file)) return "device";
    if (NETWORK.test(file)) return "network";
    if (!/^[a-z]:[\\/]/i.test(file)) return "path";
    const rest = file.slice(2);
    if (rest.includes(":")) return "device"; // an alternate data stream (x.md:name)
    if (/[<>"|?*]/.test(rest)) return "path";
    if (rest.split(/[\\/]/).some((part) => RESERVED.test(part.replace(/[. ]+$/, "")))) return "device";
  } else if (!file.startsWith("/")) return "path";
  // A word gallery open reads as a local folder's address (~fp-<id>/…: src/cli/gallery-file.mjs pathOfWord) is no file's path here.
  if (/~fp-[a-z2-7]{26}\//.test(file)) return "path";
  return EXTENSIONS.includes(path.extname(file).toLowerCase()) || NAMES.includes(file.split(/[\\/]/).pop().toLowerCase()) ? null : "format";
}

/**
 * The file `file` names, checked (above): { file: its real path } or { refused: "path" | "network" | "device" | "format" | "missing" |
 * "folder" | "kind" (not a regular file) | "links" }. `platform`, `lstat`, `readlink`: the machine's (a test's).
 */
function checkFile(file, { platform = process.platform, lstat = fs.lstatSync, readlink = fs.readlinkSync } = {}) {
  const shape = pathRefusal(file, platform);
  if (shape) return { refused: shape };
  const paths = platform === "win32" ? path.win32 : path.posix;
  let whole = paths.resolve(file);
  let root = paths.parse(whole).root;
  let parts = whole.slice(root.length).split(/[\\/]+/).filter(Boolean);
  let current = root;
  let links = 0;
  let stat = null;
  while (parts.length) {
    const next = paths.join(current, parts.shift());
    try {
      stat = lstat(next);
    } catch (error) {
      return { refused: error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : "path" };
    }
    if (!stat.isSymbolicLink()) {
      if (parts.length && !stat.isDirectory()) return { refused: "missing" };
      current = next;
      continue;
    }
    if (++links > LINKS) return { refused: "links" };
    let target;
    try {
      target = String(readlink(next));
    } catch {
      return { refused: "path" };
    }
    // The link's target as it is written, checked before the disk is asked anything of it.
    if (platform === "win32" && (DEVICE.test(target) || NETWORK.test(target))) return { refused: DEVICE.test(target) ? "device" : "network" };
    whole = paths.resolve(paths.dirname(next), target);
    const odd = pathRefusal(paths.join(whole, "x.html"), platform);
    if (odd && odd !== "format") return { refused: odd };
    root = paths.parse(whole).root;
    parts = [...whole.slice(root.length).split(/[\\/]+/).filter(Boolean), ...parts];
    current = root;
    stat = null;
  }
  if (!stat) return { refused: "path" };
  if (stat.isDirectory()) return { refused: "folder" };
  if (!stat.isFile()) return { refused: "kind" };
  // The real path's own name decides its format (a link named x.md to a program is no Markdown file).
  const real = pathRefusal(current, platform);
  return real ? { refused: real } : { file: current };
}

/**
 * The opener: `server` (server.cjs's: ensure, ask, run), `serverOrigin()`, `show(address, window, { first, fileId, find, how })` (the window
 * that shows the address a file opened at, `first` the first of the batch, `how` the way it came, which decides for the system's files
 * whether they go to the small window: index.cjs, windows.cjs routeOf), `tell(lines, window)` (says what was not opened), `words`, `log`.
 * open(paths, { window, how }): each path checked and opened, in turn, one batch after another.
 */
function createOpener({ server, serverOrigin, show, tell, words, log, platform = process.platform, check = (file) => checkFile(file, { platform }) }) {
  const { openAnswer, originOf } = require("./rules.cjs");
  let queue = Promise.resolve();
  const said = (file, reason, message = "") => {
    const key = `why${reason[0].toUpperCase()}${reason.slice(1)}`;
    return (words[key] ?? words.whyRefused).replace("{file}", () => file).replace("{message}", () => message);
  };

  // The server's own answer to the file's path (above): the command's line of JSON, or null for anything else (no such route, a
  // refusal of the request itself, no answer in time): the command is run then.
  async function askedDirectly(file) {
    const asked = await server.ask?.(OPEN_ROUTE, { path: file });
    const { status, answer } = asked ?? {};
    if (status === 200 && answer?.ok === true && typeof answer.address === "string") return answer;
    if (status === 409 && answer?.ok === false && typeof answer.reason === "string" && typeof answer.message === "string") return answer;
    if (server.ask) log(`open: the server did not open ${file} itself (${status ?? "no answer"}): gallery open asked`);
    return null;
  }
  async function openOne(file) {
    const running = await server.ensure();
    if (!running.ok) return { ok: false, reason: "server", message: running.message };
    const answer = (await askedDirectly(file)) ?? (await askedOfCommand(file));
    if (!answer.ok) return { ok: false, reason: answer.reason === "ports" ? "server" : "refused", message: String(answer.message ?? answer.reason ?? "").slice(0, 300) };
    if (typeof answer.address !== "string" || !serverOrigin() || originOf(answer.address) !== serverOrigin()) {
      return { ok: false, reason: "refused", message: `the address is not the window's server's (${originOf(answer.address) ?? "none"})` };
    }
    // Its file id (gallery open --json's fileId), so that the window holding it already is the one it goes to (index.cjs showAddress).
    return { ok: true, address: answer.address, format: answer.format ?? null, fileId: typeof answer.fileId === "string" ? answer.fileId : null };
  }
  // `gallery open <file> --no-browser --json`: its line, or a refusal of its last words.
  async function askedOfCommand(file) {
    const run = await server.run(["open", file, "--no-browser", "--json"], { env: { GALLERY_NO_START: "1" } });
    const answer = openAnswer(run.stdout);
    return answer ?? { ok: false, reason: "refused", message: (run.stderr || run.stdout || `exit ${run.code}`).trim().split(/\r?\n/)[0].slice(0, 300) };
  }

  // `more`: files of the same burst past MOST that createBurst already left out, said here with the others; `find`: a file the system
  // handed over, shown in the window that holds it already where one does (index.cjs showAddress).
  async function openAll(paths, { window = null, how = "open", more = 0, find = false } = {}) {
    const asked = (Array.isArray(paths) ? paths : []).filter((each) => typeof each === "string");
    const lines = [];
    const files = [];
    for (const each of asked.slice(0, MOST)) {
      const checked = check(each);
      if (checked.refused) {
        log(`open (${how}): not opened: ${each}: ${checked.refused}`);
        lines.push(said(each, checked.refused));
      } else if (!files.includes(checked.file)) files.push(checked.file);
    }
    const over = Math.max(0, asked.length - MOST) + (Number.isInteger(more) && more > 0 ? more : 0);
    if (over) {
      log(`open (${how}): ${over} more file(s) not opened (at most ${MOST} at once)`);
      lines.push(words.notOpenedMore.replace("{count}", String(over)).replace("{most}", String(MOST)));
    }
    let first = true;
    for (const file of files) {
      const t = Date.now();
      const opened = await openOne(file);
      if (!opened.ok) {
        log(`open (${how}): not opened: ${file}: ${opened.reason}: ${opened.message}`);
        lines.push(said(file, opened.reason, opened.message));
        continue;
      }
      log(`open (${how}): ${file} opened (${opened.format ?? "?"}) in ${Date.now() - t} ms`);
      // All in the window they came to (the one dropped on, else the one in front): as tabs where its page opens addresses as tabs
      // (TB8), else the first as the window's address and each other in a window of its own (index.cjs showAddress).
      show(opened.address, window, { first, fileId: opened.fileId, find, how });
      first = false;
    }
    if (lines.length) tell(lines, window);
  }

  return {
    open(paths, options) {
      const run = queue.then(() => openAll(paths, options));
      queue = run.catch((error) => log("open: failed:", error));
      return run;
    },
  };
}

/**
 * The files the system hands the app one at a time gathered into batches (docs/desktop.md "Opening a file"): Explorer's files chosen
 * and opened start one Gallery.exe each, which hand their files to the first app one second start at a time; Finder's are one
 * open-file each. `add(files, how)` takes them. The first to come, no burst under way, are handed to `open(files, { how, more })` at
 * once: most often there is no other, and the person waits for that one (until 0.5.4 it waited `quiet` ms for others). Those that
 * follow are gathered: a batch is handed on once `quiet` ms pass with no file more, or `longest` ms after its first, whichever comes
 * first, in the order they came (the opener opens one batch after another: createOpener). The files that keep coming with less than
 * `quiet` ms between them are one burst, the first and the batches after it, at most `most` of them in all: the rest are not
 * opened, and said once the burst has ended (`more` of the last batch, which may then hold no file).
 * `timers` and `now`: the machine's (a test's).
 */
function createBurst({ open, quiet = BURST_QUIET, longest = BURST_LONGEST, most = MOST, timers = { setTimeout, clearTimeout }, now = () => Date.now() }) {
  let batch = []; // the files of the batch, in the order they came
  let how = null; // the way the batch's first came ("second start", "Finder")
  let first = null; // when the batch's first came
  let last = null; // when the burst's last file came
  let taken = 0; // files of the burst taken (opened, or in the batch)
  let over = 0; // files of the burst past `most`: said as it ends
  let timer = null;

  function schedule() {
    timers.clearTimeout(timer);
    const at = batch.length ? Math.min(last + quiet, first + longest) : last + quiet;
    timer = timers.setTimeout(fire, Math.max(0, at - now()));
    timer?.unref?.();
  }
  function fire() {
    timer = null;
    const ended = now() - last >= quiet;
    const files = batch;
    const said = ended ? over : 0;
    const way = how ?? "second start";
    batch = [];
    how = null;
    first = null;
    if (ended) {
      last = null;
      taken = 0;
      over = 0;
    } else schedule();
    if (files.length || said) open(files, { how: way, more: said });
  }
  return {
    add(files, way = "second start") {
      const given = (Array.isArray(files) ? files : []).filter((each) => typeof each === "string" && each);
      if (!given.length) return;
      const at = now();
      const starts = last === null; // no burst under way: these are its first, opened now
      for (const file of given) {
        if (taken < most) {
          batch.push(file);
          taken += 1;
        } else over += 1;
      }
      if (batch.length && first === null) {
        first = at;
        how = way;
      }
      last = at;
      if (starts) {
        const files = batch;
        batch = [];
        how = null;
        first = null;
        open(files, { how: way, more: 0 });
      }
      schedule();
    },
    /** How many files wait for their batch. */
    waiting: () => batch.length,
  };
}

module.exports = { checkFile, pathRefusal, createOpener, createBurst, EXTENSIONS, NAMES, MOST, BURST_QUIET, BURST_LONGEST };
