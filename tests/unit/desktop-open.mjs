import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { FORMATS } from "../../src/formats/registry.mjs";
import { PREVIEWS } from "../../src/shared/format-rows.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The desktop app opening a file (docs/desktop.md "Opening a file"), the parts
// that need no Electron: desktop/main/open.cjs's checks of a path before anything reads it (a network or device path refused by its
// text, a format Gallery opens, links followed one at a time with each target checked first, a regular file), its extensions held
// to src/formats/registry.mjs's, the opener (which files it runs `gallery open` for, with GALLERY_NO_START, and what it says of the
// others); rules.cjs filesIn keeping a command line's network path unread; and macOS's 安装 gallery 命令… (command.cjs: the state of
// /usr/local/bin/gallery, the osascript it runs, its outcome), which runs only on a Mac. The window itself is desktop/tests/open.mjs's.

const require = createRequire(import.meta.url);
const open = require("../../desktop/main/open.cjs");
const rules = require("../../desktop/main/rules.cjs");
const command = require("../../desktop/main/command.cjs");
const { WORDS } = require("../../desktop/main/words.cjs");
const temporary = removedAtExit(await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-desktop-open-"))));
const windows = process.platform === "win32";

// ---------- the extensions: those of the registry's rows the app opens, and the previews' ----------
// open.cjs is CommonJS (it cannot import the rows): its list written out, held here to the rows whose open.desktop is true, the formats'
// (FORMATS) and the previews' (PREVIEWS: a picture, a PDF, a sound, a video, only looked at: docs/folders.md "Previews").
const opened = [...FORMATS, ...PREVIEWS].filter((format) => format.open.desktop === true).flatMap((format) => format.match.extensions ?? []);
assert.deepEqual([...open.EXTENSIONS].sort(), [...new Set(opened)].sort(), "open.cjs opens what the rows of open.desktop name, the formats' and the previews'");
assert.ok(PREVIEWS.every((row) => typeof row.open.desktop === "boolean"), "every preview says whether the app opens its files");
// The files the system offers Gallery for (open.associate: desktop/main/file-types.json, tests/unit/desktop-assoc.mjs) are all among them: a file the
// system hands the app is a file the app opens.
const associated = [...FORMATS, ...PREVIEWS].filter((format) => format.open.associate === true).flatMap((format) => format.match.extensions ?? []);
assert.ok(associated.length > 0 && associated.every((extension) => open.EXTENSIONS.includes(extension)), "every extension the system offers Gallery for is one the app opens");
assert.ok([...FORMATS, ...PREVIEWS].filter((format) => format.open.associate === true).every((format) => format.open.desktop === true), "and every row offered says the app opens its files");
for (const file of ["C:\\a\\shot.PNG", "C:\\a\\paper.pdf", "C:\\a\\clip.mp4", "C:\\a\\song.mp3"]) assert.equal(open.pathRefusal(file, "win32"), null, `${file}: a preview's file opens`);
assert.equal(open.pathRefusal("C:\\a\\photo.heic", "win32"), "format", "a picture no browser decodes is no preview");
assert.ok([".html", ".htm", ".md", ".csv", ".json"].every((extension) => open.EXTENSIONS.includes(extension)), "pages among them");
assert.ok(FORMATS.every((format) => typeof format.open.desktop === "boolean"), "every row says whether the app opens its files");
// The whole file names of those rows (a code file's Dockerfile, .gitignore), lower case: held to the rows likewise.
assert.deepEqual([...open.NAMES].sort(), FORMATS.filter((format) => format.open.desktop).flatMap((format) => (format.match.names ?? []).map((name) => name.toLowerCase())).sort(), "open.cjs opens what the rows' whole names say");
assert.ok([".ts", ".py", ".sh", ".ps1", ".css"].every((extension) => open.EXTENSIONS.includes(extension)), "code files among them (they are shown as their text, and run nothing)");
assert.ok([".tex", ".ltx", ".sty", ".cls", ".dtx", ".ins", ".bib", ".bst"].every((extension) => open.EXTENSIONS.includes(extension)), "LaTeX sources among them (edited as their text)");
// The common extensions of languages the code row already coloured (H2 `code-ext-more`): the app opens them too, and the whole names of
// the Ruby tools, in any case.
assert.ok([".cc", ".cxx", ".hh", ".hxx", ".kts", ".psd1", ".pm", ".groovy", ".properties", ".rake", ".gemspec"].every((extension) => open.EXTENSIONS.includes(extension)), "the code files of H2 among them");
assert.ok(["gemfile", "rakefile"].every((name) => open.NAMES.includes(name)), "the Ruby tools' whole names (lower case)");
assert.ok(![".aux", ".bbl", ".toc", ".synctex"].some((extension) => open.EXTENSIONS.includes(extension)), "what a compile writes: none of them");

// ---------- a path's text alone ----------
const win = (file) => open.pathRefusal(file, "win32");
assert.equal(win("C:\\Users\\me\\notes.md"), null);
assert.equal(win("D:/data/x.CSV"), null, "forward slashes, the extension in any case");
assert.equal(win("\\\\server\\share\\a.md"), "network");
assert.equal(win("//server/share/a.md"), "network");
assert.equal(win("\\\\.\\C:\\a.md"), "device");
assert.equal(win("\\\\?\\C:\\a.md"), "device");
assert.equal(win("\\\\?\\UNC\\server\\share\\a.md"), "device");
assert.equal(win("\\??\\C:\\a.md"), "device");
assert.equal(win("//./pipe/x.md"), "device");
assert.equal(win("C:\\a\\NUL"), "device");
assert.equal(win("C:\\a\\con.md"), "device", "a reserved name with an extension");
assert.equal(win("C:\\a\\COM1.txt"), "device");
assert.equal(win("C:\\a\\lpt9 .md"), "device", "trailing spaces and dots are dropped by Windows");
assert.equal(win("C:\\a\\x.md:secret"), "device", "an alternate data stream");
assert.equal(win("C:\\a\\console.md"), null, "a name that only starts like one");
assert.equal(win("notes.md"), "path", "relative");
assert.equal(win("\\a\\notes.md"), "path", "no drive");
assert.equal(win("C:notes.md"), "path", "a drive's current folder");
assert.equal(win("C:\\a\\b?.md"), "path");
assert.equal(win("C:\\a\\x.exe"), "format");
assert.equal(win("C:\\a\\src\\app.TS"), null, "a code file, the extension in any case");
assert.equal(win("C:\\a\\run.ps1"), null, "a script is shown as its text");
assert.equal(win("C:\\a\\Dockerfile"), null, "a whole name");
for (const file of ["C:\\a\\engine.cc", "C:\\a\\ENGINE.CXX", "C:\\a\\x.hh", "C:\\a\\x.hxx", "C:\\a\\build.gradle.kts", "C:\\a\\mod.psd1", "C:\\a\\Foo.pm", "C:\\a\\x.groovy", "C:\\a\\app.properties", "C:\\a\\tasks.rake", "C:\\a\\x.gemspec", "C:\\a\\Gemfile", "C:\\a\\GEMFILE", "C:\\a\\Rakefile"]) assert.equal(win(file), null, `${file}: a code file, shown as its text`);
for (const file of ["C:\\a\\Gemfile.lock", "C:\\a\\Rakefile.bak", "C:\\a\\gem"]) assert.equal(win(file), "format", `${file}: a name that only starts like one`);
assert.equal(win("C:\\a\\.gitignore"), null, "a dot name");
assert.equal(win("C:\\a\\Dockerfile.bak"), "format", "a name that only starts like one");
assert.equal(win("C:\\a\\gitignore"), "format");
assert.equal(win("C:\\a\\x.lnk"), "format", "a shortcut is not followed");
assert.equal(win("C:\\a\\x.md."), "format");
assert.equal(win("C:\\a\\noext"), "format");
assert.equal(win(""), "path");
assert.equal(win(undefined), "path");
assert.equal(win("C:\\a\\x\u0000.md"), "path");
assert.equal(win(`C:\\${"a".repeat(5000)}.md`), "path");
assert.equal(win("C:\\a\\~fp-abcdefghijklmnopqrstuvwxyz/x.md"), "path", "what gallery open reads as a folder's address");
const posix = (file) => open.pathRefusal(file, "darwin");
assert.equal(posix("/Users/me/notes.md"), null);
assert.equal(posix("notes.md"), "path");
assert.equal(posix("/Users/me/x.app"), "format");
assert.equal(posix("/Users/me/src/main.rs"), null, "a code file");
assert.equal(posix("/Users/me/Makefile"), null, "a whole name");
assert.equal(posix("/Volumes/share/a.yaml"), null, "a mounted share is the person's own, as a mapped drive");

// ---------- the disk: what is there ----------
const local = (...parts) => path.join(temporary, ...parts);
await fs.mkdir(local("folder.md"), { recursive: true });
await fs.mkdir(local("real", "inner"), { recursive: true });
await fs.writeFile(local("real", "inner", "doc.md"), "# a\n");
await fs.writeFile(local("real", "page.HTML"), "<p>a</p>\n");
await fs.writeFile(local("real", "tool.exe"), "MZ");
const check = (file) => open.checkFile(file);
assert.deepEqual(check(local("real", "inner", "doc.md")), { file: local("real", "inner", "doc.md") });
assert.deepEqual(check(local("real", "page.HTML")), { file: local("real", "page.HTML") });
assert.deepEqual(check(local("missing.md")), { refused: "missing" });
assert.deepEqual(check(local("nowhere", "missing.md")), { refused: "missing" });
assert.deepEqual(check(local("real", "page.HTML", "x.md")), { refused: "missing" }, "a file taken for a folder");
assert.deepEqual(check(local("folder.md")), { refused: "folder" });
assert.deepEqual(check(local("real", "tool.exe")), { refused: "format" });
// A junction (Windows, no privilege needed) or a symbolic link to a folder: followed to the real path.
await fs.symlink(local("real"), local("joined"), "junction");
assert.deepEqual(check(local("joined", "inner", "doc.md")), { file: local("real", "inner", "doc.md") }, "through a link to a folder: the real path");
// A link to a file (Windows: a symbolic link needs the privilege or developer mode; skipped without).
let fileLinks = true;
try {
  await fs.symlink(local("real", "inner", "doc.md"), local("linked.md"), "file");
  await fs.symlink(local("real", "tool.exe"), local("tool.md"), "file");
  await fs.symlink("loop-b.md", local("loop-a.md"), "file");
  await fs.symlink("loop-a.md", local("loop-b.md"), "file");
} catch (error) {
  if (error.code !== "EPERM") throw error;
  fileLinks = false;
}
if (fileLinks) {
  assert.deepEqual(check(local("linked.md")), { file: local("real", "inner", "doc.md") }, "a link to a file: its target");
  assert.deepEqual(check(local("tool.md")), { refused: "format" }, "a link named .md to a program: by the real name");
  assert.deepEqual(check(local("loop-a.md")), { refused: "links" }, "links in a loop");
}
// Links whose targets are a network or a device path: refused before the disk is asked of the target (lstat and readlink of a test's).
const fake = (links) => ({
  platform: "win32",
  lstat: (file) => {
    if (/^[\\/]{2}/.test(file)) throw new Error(`the disk was asked of ${file}`);
    const link = links[file.toLowerCase()];
    return { isSymbolicLink: () => Boolean(link), isDirectory: () => !link && !/\.\w+$/.test(file), isFile: () => !link && /\.\w+$/.test(file) };
  },
  readlink: (file) => links[file.toLowerCase()],
});
const throughLinks = (file, links) => open.checkFile(file, fake(links));
assert.deepEqual(throughLinks("C:\\docs\\a.md", {}), { file: "C:\\docs\\a.md" }, "the fake disk itself");
assert.deepEqual(throughLinks("C:\\docs\\a.md", { "c:\\docs\\a.md": "\\\\attacker\\share\\a.md" }), { refused: "network" }, "a link to a share");
assert.deepEqual(throughLinks("C:\\docs\\a.md", { "c:\\docs": "\\\\?\\UNC\\attacker\\share" }), { refused: "device" }, "a folder linked to \\\\?\\UNC");
assert.deepEqual(throughLinks("C:\\docs\\a.md", { "c:\\docs": "//attacker/share" }), { refused: "network" });
assert.deepEqual(throughLinks("C:\\docs\\a.md", { "c:\\docs\\a.md": "\\\\.\\pipe\\x" }), { refused: "device" });
assert.deepEqual(throughLinks("C:\\docs\\a.md", { "c:\\docs\\a.md": "..\\other\\b.md" }), { file: "C:\\other\\b.md" }, "a relative link");
assert.deepEqual(throughLinks("C:\\docs\\a.md", { "c:\\docs\\a.md": "D:\\x\\NUL" }), { refused: "device" });

// ---------- the opener ----------
const ran = [];
const shown = [];
const told = [];
const logged = [];
const origin = "http://127.0.0.1:13190";
const opener = open.createOpener({
  server: {
    ensure: async () => ({ ok: true, address: `${origin}/` }),
    run: async (args, options) => {
      ran.push({ args, env: options?.env });
      const file = args[1];
      if (file.endsWith("refused.md")) return { code: 1, stdout: `${JSON.stringify({ ok: false, reason: "refused", message: "the server said no" })}\n`, stderr: "" };
      if (file.endsWith("elsewhere.md")) return { code: 0, stdout: `${JSON.stringify({ ok: true, address: "http://127.0.0.1:9999/#~x/y" })}\n`, stderr: "" };
      return { code: 0, stdout: `notes\n${JSON.stringify({ ok: true, address: `${origin}/#~fp-x/${path.basename(file)}`, format: "markdown" })}\n`, stderr: "" };
    },
  },
  serverOrigin: () => origin,
  show: (address, target, { first } = {}) => shown.push({ address, target, first }),
  tell: (lines, target) => told.push({ lines, target }),
  words: WORDS.en,
  log: (line) => logged.push(line),
  check: (file) => (file.endsWith(".exe") ? { refused: "format" } : file.includes("missing") ? { refused: "missing" } : { file }),
});
const window = { id: 1 };
await opener.open(["C:\\a\\one.md", "C:\\a\\two.md", "C:\\a\\one.md", "C:\\a\\x.exe", "C:\\a\\missing.md", "C:\\a\\refused.md", "C:\\a\\elsewhere.md", 42], { window, how: "drop" });
assert.deepEqual(ran.map(({ args }) => args), ["one", "two", "refused", "elsewhere"].map((name) => ["open", `C:\\a\\${name}.md`, "--no-browser", "--json"]), "gallery open for each file once, in order; none for a refused path");
assert.ok(ran.every(({ env }) => env?.GALLERY_NO_START === "1"), "never starting a server (GALLERY_NO_START)");
assert.deepEqual(shown, [{ address: `${origin}/#~fp-x/one.md`, target: window, first: true }, { address: `${origin}/#~fp-x/two.md`, target: window, first: false }], "all in the window they came to, the first said (index.cjs: tabs there, or the others each in a window of its own)");
assert.equal(told.length, 1, "one message");
assert.equal(told[0].target, window);
assert.deepEqual(told[0].lines, [
  "C:\\a\\x.exe: Gallery does not open this kind of file (it opens .html, .md, .csv, .jsonl, .txt, .json, .yaml and the like)",
  "C:\\a\\missing.md: no such file",
  "C:\\a\\refused.md: the server said no",
  "C:\\a\\elsewhere.md: the address is not the window's server's (http://127.0.0.1:9999)",
]);
ran.length = 0;
told.length = 0;
await opener.open(Array.from({ length: open.MOST + 3 }, (_, index) => `C:\\a\\${index}.md`), { how: "second start" });
assert.equal(ran.length, open.MOST, `at most ${open.MOST} at once`);
assert.match(told[0].lines.at(-1), new RegExp(`^3 more files were not opened: ${open.MOST} at most at once$`));
assert.equal(open.MOST, 20, "20 at once (Explorer asks the person first from 15 on)");
// The file id gallery open --json gives, handed to the window's show with the batch's `find` (the system's files: index.cjs showAddress).
{
  const seen = [];
  const withIds = open.createOpener({
    server: { ensure: async () => ({ ok: true }), run: async (args) => ({ code: 0, stdout: `${JSON.stringify({ ok: true, address: `${origin}/#~fp-x/${path.basename(args[1])}`, fileId: args[1].endsWith("a.md") ? "a".repeat(26) : 7 })}\n` }) },
    serverOrigin: () => origin, show: (address, target, options) => seen.push({ address, target, ...options }), tell: () => {}, words: WORDS.en, log: () => {}, check: (file) => ({ file }),
  });
  await withIds.open(["C:\\a\\a.md", "C:\\a\\b.md"], { how: "second start", find: true });
  assert.deepEqual(seen.map(({ fileId, find, first, how }) => [fileId, find, first, how]), [["a".repeat(26), true, true, "second start"], [null, true, false, "second start"]], "the file id when it is one, find and the way it came handed on (0.5.2: the small window goes by it)");
  seen.length = 0;
  await withIds.open(["C:\\a\\a.md"], { window, how: "drop" });
  assert.deepEqual(seen.map(({ target, find, how }) => [target, find, how]), [[window, false, "drop"]], "a drop: its window, nothing looked for");
  seen.length = 0;
  await withIds.open(["C:\\a\\a.md"], { how: "Finder", find: true });
  assert.deepEqual(seen.map(({ how }) => how), ["Finder"], "Finder's");
}
// 0.5.4: the server asked itself first (server.cjs ask), the command run only where it gives no answer of the command's: its line of
// JSON (200) and its refusal (409) taken as the command's own; a server with no such route, a refused request, an odd or no answer:
// the command, as before.
{
  const route = "/__gallery/workspace/open-file";
  const asked = [];
  const commands = [];
  const seen = [];
  const lines = [];
  const logged = [];
  const answers = {
    "ok.md": { status: 200, answer: { ok: true, address: `${origin}/#~fp-x/ok`, format: "markdown", fileId: "b".repeat(26) } },
    "picture.png": { status: 200, answer: { ok: true, address: `${origin}/#~fp-x?file=picture.png`, format: null, preview: "image" } },
    "refused.md": { status: 409, answer: { ok: false, reason: "refused", message: "the server said no" } },
    "elsewhere.md": { status: 200, answer: { ok: true, address: "http://127.0.0.1:9999/#~x/y" } },
    "no-route.md": { status: 404, answer: { ok: false, reason: "missing" } },
    "token.md": { status: 403, answer: { ok: false, reason: "token" } },
    "broken.md": { status: 500, answer: null },
    "odd.md": { status: 200, answer: { ok: true } },
    "words.md": { status: 409, answer: { ok: false, reason: "busy" } },
    "silent.md": null,
  };
  const direct = open.createOpener({
    server: {
      ensure: async () => ({ ok: true }),
      ask: async (at, body) => { asked.push([at, body]); return answers[path.win32.basename(body.path)]; },
      run: async (args, options) => { commands.push([path.win32.basename(args[1]), options?.env?.GALLERY_NO_START]); return { code: 0, stdout: `${JSON.stringify({ ok: true, address: `${origin}/#~fp-x/by-command` })}\n` }; },
    },
    serverOrigin: () => origin, show: (address, _target, { fileId }) => seen.push([address.slice(origin.length), fileId]), tell: (said) => lines.push(...said), words: WORDS.en, log: (line) => logged.push(line), check: (file) => ({ file }),
  });
  const files = Object.keys(answers).map((name) => `C:\\a\\${name}`);
  await direct.open(files, { how: "second start", find: true });
  assert.deepEqual(asked, files.map((file) => [route, { path: file }]), "each file's path asked of the server, in order, and nothing else");
  assert.deepEqual(commands, ["no-route.md", "token.md", "broken.md", "odd.md", "words.md", "silent.md"].map((name) => [name, "1"]), "the command only where the server gave no answer of the command's, and starting none");
  assert.deepEqual(seen, [["/#~fp-x/ok", "b".repeat(26)], ["/#~fp-x?file=picture.png", null], ...Array(6).fill(["/#~fp-x/by-command", null])]);
  assert.deepEqual(lines, ["C:\\a\\refused.md: the server said no", "C:\\a\\elsewhere.md: the address is not the window's server's (http://127.0.0.1:9999)"], "a refusal is said as the command's");
  assert.equal(logged.filter((line) => /did not open .* itself \((?:404|403|500|200|409|no answer)\): gallery open asked/.test(line)).length, 6, logged.join(" | "));
}
// `more`: files of the burst left out already (createBurst), said with the batch's; a batch of none but them says them alone.
ran.length = 0;
told.length = 0;
await opener.open(["C:\\a\\one.md"], { how: "second start", more: 4 });
assert.deepEqual([ran.length, told[0]?.lines], [1, ["4 more files were not opened: 20 at most at once"]]);
ran.length = 0;
told.length = 0;
await opener.open([], { how: "second start", more: 2 });
assert.deepEqual([ran.length, told[0]?.lines], [0, ["2 more files were not opened: 20 at most at once"]]);

// ---------- a burst: the system's files gathered into batches (createBurst, on a clock of the test's) ----------
function clock() {
  let now = 0;
  let next = 1;
  const due = new Map();
  return {
    now: () => now,
    timers: { setTimeout: (run, ms) => { const id = next++; due.set(id, { at: now + Math.max(0, ms), run }); return id; }, clearTimeout: (id) => due.delete(id) },
    // To `at`: every timer due by then run in turn, at its own time.
    to(at) {
      for (;;) {
        const [id, timer] = [...due.entries()].filter(([, each]) => each.at <= at).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (!id) break;
        due.delete(id);
        now = timer.at;
        timer.run();
      }
      now = at;
    },
    pending: () => due.size,
  };
}
{
  const time = clock();
  const batches = [];
  const burst = open.createBurst({ open: (files, options) => batches.push({ at: time.now(), files, ...options }), timers: time.timers, now: time.now });
  // Three within 250 ms of one another: the first at once (0.5.4), the others one batch, 250 ms after the last, in their order.
  burst.add(["a.md"], "second start");
  time.to(100);
  burst.add(["b.md"], "second start");
  time.to(200);
  burst.add(["c.md", "", 7], "second start");
  time.to(449);
  assert.deepEqual(batches, [{ at: 0, files: ["a.md"], how: "second start", more: 0 }], "the first file waits for none; the rest not yet: the burst goes on");
  time.to(450);
  assert.deepEqual(batches.slice(1), [{ at: 450, files: ["b.md", "c.md"], how: "second start", more: 0 }], "one batch, in order");
  assert.equal(time.pending(), 0, "no timer left once the burst ended");
  // One alone: opened at once, and nothing after it; one more just after the burst ended is a first again.
  batches.length = 0;
  time.to(600);
  burst.add(["alone.md"], "Finder");
  assert.deepEqual(batches, [{ at: 600, files: ["alone.md"], how: "Finder", more: 0 }]);
  time.to(850);
  assert.deepEqual([batches.length, time.pending()], [1, 0], "no batch of none after it");
  burst.add(["next.md"], "second start");
  assert.deepEqual(batches[1], { at: 850, files: ["next.md"], how: "second start", more: 0 });
  time.to(999);
  // A burst that goes on: its first at once, then a batch no later than 1 s after its own first file, the last once quiet.
  batches.length = 0;
  for (let at = 1400; at <= 2800; at += 200) {
    time.to(at);
    burst.add([`${at}.md`], "Finder");
  }
  time.to(4000);
  assert.deepEqual(batches.map(({ at, files, how }) => [at, files, how]), [[1400, ["1400.md"], "Finder"], [2600, ["1600.md", "1800.md", "2000.md", "2200.md", "2400.md"], "Finder"], [3050, ["2600.md", "2800.md"], "Finder"]], JSON.stringify(batches));
  // 25 at once (one second start's command line): 20 opened, 5 said.
  batches.length = 0;
  time.to(5000);
  burst.add(Array.from({ length: 25 }, (_, index) => `${index}.md`));
  time.to(6000);
  assert.deepEqual(batches.map(({ at, files, more }) => [at, files.length, files[19], more]), [[5000, 20, "19.md", 0], [5250, 0, undefined, 5]]);
  // At most 20 of a burst in all, its batches together: the rest said once, as it ends (a batch of none).
  batches.length = 0;
  for (let at = 7000; at <= 8800; at += 200) {
    time.to(at);
    burst.add([`${at}-1.md`, `${at}-2.md`, `${at}-3.md`]);
  }
  time.to(12_000);
  assert.deepEqual(batches.map(({ at, files, more }) => [at, files.length, more]), [[7000, 3, 0], [8200, 15, 0], [9050, 2, 10]], JSON.stringify(batches.map(({ at, files, more }) => [at, files.length, more])));
  // A burst after: 20 again.
  batches.length = 0;
  burst.add(["again.md"]);
  time.to(13_000);
  assert.deepEqual(batches.map(({ files, more }) => [files, more]), [[["again.md"], 0]]);
  assert.equal(burst.waiting(), 0);
}
// A server that does not answer: each file said, nothing run.
ran.length = 0;
told.length = 0;
const stopped = open.createOpener({
  server: { ensure: async () => ({ ok: false, message: "no" }), run: async (args) => { ran.push(args); return { code: 0, stdout: "" }; } },
  serverOrigin: () => null, show: () => assert.fail("nothing shown"), tell: (lines) => told.push(lines), words: WORDS.zh, log: () => {}, check: (file) => ({ file }),
});
await stopped.open(["C:\\a\\x.md"], {});
assert.equal(ran.length, 0);
assert.deepEqual(told, [["C:\\a\\x.md：后台服务没有在运行（文件 › 启动后台服务）"]]);
// The words of every refusal, both languages.
for (const words of Object.values(WORDS)) for (const reason of ["path", "network", "device", "format", "missing", "folder", "kind", "links", "server", "refused"]) {
  assert.match(words[`why${reason[0].toUpperCase()}${reason.slice(1)}`], /\{file\}/, `${words.lang} ${reason}`);
}

// ---------- a command line's network path: kept as written, never looked at ----------
assert.deepEqual(rules.filesIn(["Gallery.exe", "\\\\server\\share\\a.md", "//server/b.md", "\\\\.\\COM1", "\\??\\C:\\c.md", "NUL"], { cwd: temporary, platform: "win32" }),
  ["\\\\server\\share\\a.md", "//server/b.md", "\\\\.\\COM1", "\\??\\C:\\c.md", "NUL"], "network and device paths are handed on unread, for opening to refuse");
if (windows) assert.deepEqual(rules.filesIn(["Gallery.exe", local("real", "inner", "doc.md"), local("missing.md")], { cwd: temporary }), [local("real", "inner", "doc.md")], "the rest as before");
// `--` (the installer's command, "Gallery.exe" -- "%1"): what comes after it a file's, one starting with "-" too; before it switches as ever.
await fs.writeFile(local("-dash.md"), "# -\n");
assert.deepEqual(rules.filesIn(["Gallery.exe", "--allow-file-access", "-dash.md", "--", local("-dash.md"), local("real", "inner", "doc.md"), local("missing.md")], { cwd: temporary }),
  [local("-dash.md"), local("real", "inner", "doc.md")], "after --: every word a file's");
assert.deepEqual(rules.filesIn(["Gallery.exe", "-dash.md"], { cwd: temporary }), [], "before it (or with none) a word with - is a switch");
assert.deepEqual(rules.filesIn(["Gallery.exe", "--", "--", "-dash.md"], { cwd: temporary }), [local("-dash.md")], "a second -- is no file");
assert.deepEqual(rules.filesIn(["electron.exe", "desktop", "--", "-dash.md"], { cwd: temporary, defaultApp: true }), [local("-dash.md")], "the app's folder first (a checkout)");
if (windows) assert.deepEqual(rules.filesIn(["Gallery.exe", "--", "\\\\server\\share\\a.md", "NUL"], { cwd: temporary, platform: "win32" }), ["\\\\server\\share\\a.md", "NUL"], "a network path after -- unread as ever");

// ---------- macOS: 安装 gallery 命令… ----------
const bin = "/Applications/Gallery.app/Contents/Resources/bin/gallery";
assert.equal(command.LINK, "/usr/local/bin/gallery");
assert.equal(command.commandState({ bin, readlink: () => bin, exists: () => true }), "ours");
assert.equal(command.commandState({ bin, readlink: () => "../../../Applications/Gallery.app/Contents/Resources/bin/gallery", exists: () => true }), "ours", "a relative link to it");
assert.equal(command.commandState({ bin, readlink: () => "../lib/node_modules/@heycys/gallery/bin/gallery.mjs", exists: () => true }), "other", "npm's");
assert.equal(command.commandState({ bin, readlink: () => { throw Object.assign(new Error("EINVAL"), { code: "EINVAL" }); }, exists: () => true }), "other", "a file of its own");
assert.equal(command.commandState({ bin, readlink: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); }, exists: () => false }), "none");
assert.equal(command.shellWord("/Applications/It's Gallery.app/x"), "'/Applications/It'\\''s Gallery.app/x'");
const args = command.installArguments({ bin: '/Applications/A "b" \\ c.app/bin/gallery' });
assert.equal(args[0], "-e");
assert.equal(args[1], `do shell script "mkdir -p '/usr/local/bin' && ln -s '/Applications/A \\"b\\" \\\\ c.app/bin/gallery' '/usr/local/bin/gallery'" with administrator privileges`, "no -f: never over another's");
assert.deepEqual(command.installOutcome(null, ""), { ok: true });
assert.deepEqual(command.installOutcome(new Error("1"), "0:43: execution error: User canceled. (-128)\n"), { canceled: true });
assert.deepEqual(command.installOutcome(new Error("1"), "ln: /usr/local/bin/gallery: File exists\n"), { failed: "ln: /usr/local/bin/gallery: File exists" });
const said = [];
const runs = [];
const install = (options) => command.installCommand({ bin, packaged: true, words: WORDS.zh, tell: (line) => said.push(line), log: () => {}, exists: () => true, ...options });
assert.equal(await install({ packaged: false }), "not-installed-app");
assert.equal(await install({ exists: (file) => file !== bin }), "missing");
assert.equal(await install({ readlink: () => bin }), "ours");
assert.equal(await install({ readlink: () => "/opt/homebrew/bin/gallery" }), "other");
const none = { readlink: () => { throw new Error("ENOENT"); }, exists: (file) => file === bin };
assert.equal(await install({ ...none, run: (program, list, done) => { runs.push([program, ...list]); done(null, "", ""); } }), "installed");
assert.deepEqual(runs, [["/usr/bin/osascript", ...command.installArguments({ bin })]]);
assert.equal(await install({ ...none, run: (_program, _list, done) => done(new Error("1"), "", "execution error: User canceled. (-128)") }), "canceled");
assert.equal(await install({ ...none, run: (_program, _list, done) => done(new Error("1"), "", "boom") }), "failed");
assert.equal(await install({ ...none, testing: true, run: () => { throw new Error("osascript run while testing"); } }), "testing", "testing: no password dialog");
assert.deepEqual(said, [WORDS.zh.commandOnlyInstalled, WORDS.zh.commandMissing.replace("{file}", bin), WORDS.zh.commandOurs, WORDS.zh.commandOther.replace("{file}", command.LINK), WORDS.zh.commandInstalled, WORDS.zh.commandFailed.replace("{message}", "boom")], "the cancelled one says nothing");
