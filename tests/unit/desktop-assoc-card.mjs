import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

// 设置 › 文件关联 (docs/desktop.md "Opening files from the system", docs/workbench.md "Install Skill and Check for updates"; FA5 of
// the file-association plan, 0.5.2's 4.2): the main process's side of the page, desktop/main/assoc.cjs, with no Electron. What the page
// is told: whether this app is among the programs the system offers for Gallery's files (Windows: the installer's registration, read
// with `reg.exe query`; macOS: the package's own Info.plist; run from source: not), the types each named in the page's language with
// their document icon, whether there is a settings page to open, and what opens each type now (Windows: AssocQueryString in Windows
// PowerShell; macOS: NSWorkspace in osascript; and there, what opens the file of the active tab). It only reads, and the one page it
// opens is a constant. The page itself is the browser scenario `fileAssociations`, the preload's two functions `desktop/tests/window.mjs`.

const require = createRequire(import.meta.url);
const assoc = require("../../desktop/main/assoc.cjs");
const root = path.resolve(import.meta.dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// ---------- the list of types: desktop/main/file-types.json, named by language ----------
const types = assoc.readTypes();
const listed = JSON.parse(read("desktop/main/file-types.json"));
assert.deepEqual(types, listed, "readTypes is the file's own list");
assert.equal(types.length, 13, "thirteen extensions");
assert.deepEqual(assoc.typesIn(types, "zh").slice(0, 2), [{ ext: ".md", name: "Markdown 文档", icon: "markdown" }, { ext: ".markdown", name: "Markdown 文档", icon: "markdown" }], "named in Chinese, with the format's document icon");
assert.deepEqual(assoc.typesIn(types, "en").slice(0, 2), [{ ext: ".md", name: "Markdown document", icon: "markdown" }, { ext: ".markdown", name: "Markdown document", icon: "markdown" }], "named in English");
assert.deepEqual(assoc.typesIn([{ ext: ".x", names: { zh: "甲", en: "A" } }], "en"), [{ ext: ".x", name: "A", icon: "" }], "no icon named: none");
assert.deepEqual(assoc.typesIn(types, "zh-CN"), assoc.typesIn(types, "zh"), "zh-CN is Chinese");
assert.deepEqual(assoc.typesIn(types, "ZH_tw"), assoc.typesIn(types, "zh"), "any case of zh…");
for (const other of ["en", "en-US", "fr", "", undefined, null, 7, {}]) assert.deepEqual(assoc.typesIn(types, other), assoc.typesIn(types, "en"), `another language than Chinese is English: ${JSON.stringify(other)}`);
assert.deepEqual(assoc.typesIn(types, "zh").map((one) => one.ext), listed.map((one) => one.ext), "every extension, in the list's order");
// A list that is no list, a file that is not there or not JSON: nothing offered, no throw.
const bad = path.join(process.env.TEMP ?? process.env.TMPDIR ?? ".", `assoc-card-bad-${process.pid}.json`);
try {
  assert.deepEqual(assoc.readTypes(path.join(root, "desktop", "main", "nothing-here.json")), []);
  fs.writeFileSync(bad, "{ not json");
  assert.deepEqual(assoc.readTypes(bad), []);
  fs.writeFileSync(bad, JSON.stringify({ ext: ".md" }));
  assert.deepEqual(assoc.readTypes(bad), [], "an object is no list");
  fs.writeFileSync(bad, JSON.stringify([{ ext: ".md", names: { zh: "甲", en: "A" } }, { ext: "md", names: {} }, { ext: ".x y", names: {} }, { ext: ".ok" }, null, 3]));
  assert.deepEqual(assoc.readTypes(bad).map((one) => one.ext), [".md"], "an entry that is not an extension with names is left out");
} finally {
  fs.rmSync(bad, { force: true });
}

// ---------- what reg.exe prints ----------
const printed = (value, kind = "REG_SZ", name = "HeycysGallery") => `\r\nHKEY_CURRENT_USER\\Software\\RegisteredApplications\r\n    ${name}    ${kind}    ${value}\r\n\r\n`;
assert.equal(assoc.registeredValue(printed("Software\\HeycysGallery\\Capabilities")), "Software\\HeycysGallery\\Capabilities");
assert.equal(assoc.registeredValue(printed("Software\\HeycysGallery\\Capabilities", "REG_EXPAND_SZ")), "Software\\HeycysGallery\\Capabilities");
assert.equal(assoc.registeredValue(printed("Software\\HeycysGallery\\Capabilities").replace(/\r\n/g, "\n")), "Software\\HeycysGallery\\Capabilities", "either line ending");
assert.equal(assoc.registeredValue(printed("0x1", "REG_DWORD")), null, "a value that is no string is none of Gallery's");
assert.equal(assoc.registeredValue(printed("x", "REG_SZ", "OtherApp")), null, "another program's value");
assert.equal(assoc.registeredValue(printed("x", "REG_SZ", "HeycysGalleryOther")), null, "a name that only starts like Gallery's");
assert.equal(assoc.registeredValue("ERROR: The system was unable to find the specified registry key or value.\r\n"), null);
assert.equal(assoc.registeredValue(""), null);
assert.equal(assoc.registeredValue(undefined), null);
// Where the capabilities must be: the helper's own place, whatever its case; another place is not Gallery's registration.
assert.equal(assoc.namesCapabilities("Software\\HeycysGallery\\Capabilities"), true);
assert.equal(assoc.namesCapabilities("software\\heycysgallery\\capabilities\\"), true, "case and a closing backslash do not matter");
assert.equal(assoc.namesCapabilities("Software\\OtherApp\\Capabilities"), false);
assert.equal(assoc.namesCapabilities("Software\\HeycysGallery"), false);
assert.equal(assoc.namesCapabilities(null), false);
assert.equal(assoc.namesCapabilities("T\\Software\\HeycysGallery\\Capabilities", "T\\Software"), true, "a test's own key holds them somewhere else");
assert.equal(assoc.namesCapabilities("Software\\HeycysGallery\\Capabilities", "T\\Software"), false);

// ---------- asking the registry: one query, whole path, an outcome for each way it can end ----------
// (Each program of the test's answers reg.exe as `answer` says and Windows PowerShell's question of the default apps with
// `shellAnswer`: Notepad for .md, Gallery for .csv; `queries` is reg.exe's, `shells` PowerShell's.)
const queries = [];
const shells = [];
const shellAnswer = (exts) => JSON.stringify(exts.map((ext) => ({ ext, name: ext === ".md" ? "记事本" : ext === ".csv" ? "Gallery" : "", id: ext === ".csv" ? "HeycysGallery.csv" : "", exe: "", offered: true })));
const reg = (answer) => (file, args, options, done) => {
  if (/powershell\.exe$/i.test(file)) {
    shells.push({ file, args, options });
    return done(null, shellAnswer(JSON.parse(options.env.GALLERY_ASSOC_QUERY).exts));
  }
  queries.push({ file, args, options });
  answer(done);
};
const registered = reg((done) => done(null, printed("Software\\HeycysGallery\\Capabilities")));
const missing = reg((done) => done(Object.assign(new Error("Command failed"), { code: 1 }), ""));
const broken = reg((done) => done(Object.assign(new Error("spawn reg.exe ENOENT"), { code: "ENOENT" }), ""));
const timedOut = reg((done) => done(Object.assign(new Error("timed out"), { code: null, killed: true, signal: "SIGTERM" }), ""));
const elsewhere = reg((done) => done(null, printed("Software\\OtherApp\\Capabilities")));
const throws = () => { throw new Error("cannot start"); };
assert.equal(await assoc.queryRegistered({ execFile: registered, systemRoot: "C:\\Windows" }), true);
assert.equal(await assoc.queryRegistered({ execFile: missing, systemRoot: "C:\\Windows" }), false, "reg.exe's 1: not there");
assert.equal(await assoc.queryRegistered({ execFile: elsewhere, systemRoot: "C:\\Windows" }), false, "there, and naming something else");
assert.equal(await assoc.queryRegistered({ execFile: broken, systemRoot: "C:\\Windows" }), null, "no reg.exe: unknown");
assert.equal(await assoc.queryRegistered({ execFile: timedOut, systemRoot: "C:\\Windows" }), null, "no answer: unknown");
assert.equal(await assoc.queryRegistered({ execFile: throws, systemRoot: "C:\\Windows" }), null, "could not start: unknown");
for (const query of queries.slice(0, 1)) {
  assert.equal(query.file, "C:\\Windows\\System32\\reg.exe", "reg.exe by its whole path (never searched for on PATH)");
  assert.deepEqual(query.args, ["query", "HKCU\\Software\\RegisteredApplications", "/v", "HeycysGallery"], "the one key, the one value");
  assert.equal(query.options.windowsHide, true);
  assert.ok(query.options.timeout > 0 && query.options.timeout <= 10000, "it does not wait for ever");
}
for (const query of queries) assert.equal(query.args[0], "query", "only ever a query");
queries.length = 0;
assert.equal(await assoc.queryRegistered({ execFile: reg((done) => done(null, printed("T\\Software\\HeycysGallery\\Capabilities"))), root: "T\\Software", systemRoot: "D:\\Win" }), true);
assert.deepEqual(queries[0].args, ["query", "HKCU\\T\\Software\\RegisteredApplications", "/v", "HeycysGallery"], "a test's own key");
assert.equal(queries[0].file, "D:\\Win\\System32\\reg.exe", "the system folder the system says");

// ---------- what the card is told, for each system ----------
const facts = (platform, packaged, registeredNow, language = "zh") => assoc.describe({ platform, packaged, registered: registeredNow, types, language });
assert.deepEqual(Object.keys(facts("win32", true, true)).sort(), ["canOpenSettings", "defaults", "platform", "registered", "types"], "the five things the preload's answer has");
assert.deepEqual(facts("win32", true, true), { platform: "win32", registered: true, types: assoc.typesIn(types, "zh"), canOpenSettings: true, defaults: null }, "Windows, installed and registered (the default apps not asked: null)");
assert.deepEqual({ ...facts("win32", true, false), types: 0 }, { platform: "win32", registered: false, types: 0, canOpenSettings: false, defaults: null }, "Windows, installed and not registered (/NOASSOC): no page to open");
assert.deepEqual({ ...facts("win32", true, null), types: 0 }, { platform: "win32", registered: null, types: 0, canOpenSettings: true, defaults: null }, "Windows, the registry not readable: unknown, the page is offered all the same");
assert.deepEqual({ ...facts("win32", false, true), types: 0 }, { platform: "win32", registered: false, types: 0, canOpenSettings: false, defaults: null }, "Windows, run from source: not registered, whatever an install elsewhere registered");
assert.deepEqual({ ...facts("darwin", true, null), types: 0 }, { platform: "darwin", registered: true, types: 0, canOpenSettings: false, defaults: null }, "macOS, installed: Info.plist offers it, there is no page to open");
assert.deepEqual({ ...facts("darwin", false, null), types: 0 }, { platform: "darwin", registered: false, types: 0, canOpenSettings: false, defaults: null }, "macOS, run from source: not");
assert.deepEqual({ ...facts("linux", true, true), types: 0 }, { platform: "linux", registered: null, types: 0, canOpenSettings: false, defaults: null }, "another system: nothing is registered there");
assert.deepEqual(facts("win32", true, true, "en").types.slice(0, 1), [{ ext: ".md", name: "Markdown document", icon: "markdown" }], "the types in the language asked");
// What the system said of the default apps, as the page is told it: the file by its name only.
const said = { ok: true, exts: { ".md": { type: "net.daringfireball.markdown", app: { name: "Zed", gallery: false }, offered: true } }, file: { app: { name: "Gallery", gallery: true } } };
const file = assoc.fileAsked("/Users/a/笔记/a.md", { platform: "darwin", types });
assert.deepEqual(assoc.describe({ platform: "darwin", packaged: true, types, language: "zh", defaults: said, file }).defaults, { ok: true, exts: said.exts, file: { name: "a.md", ext: ".md", app: { name: "Gallery", gallery: true } } }, "macOS: the types' apps and the file's, by its name (the page is not told the path back)");
assert.equal(assoc.describe({ platform: "darwin", packaged: true, types, language: "zh", defaults: said, file: null }).defaults.file, null, "no file asked: none");
assert.deepEqual(assoc.describe({ platform: "win32", packaged: true, registered: true, types, language: "zh", defaults: { ok: false, exts: {} } }).defaults, { ok: false, exts: {}, file: null }, "not known: said so");

// ---------- the default apps: what Windows and macOS answer, read for the page ----------
const allExts = listed.map((one) => one.ext);
// Windows: AssocQueryString's answers, as WINDOWS_QUERY prints them (JSON; a byte order mark or none).
const winPrinted = JSON.stringify([
  { ext: ".md", name: "记事本", id: "AppXkv2jqn1pq8ajm0p5dhgqde7aafykkrrn", exe: "C:\\Program Files\\WindowsApps\\Notepad.exe", offered: true },
  { ext: ".markdown", name: "", id: "", exe: "", offered: false },
  { ext: ".csv", name: "Gallery", id: "HeycysGallery.csv", exe: "D:\\Program Files\\Gallery\\Gallery.exe", offered: true },
  { ext: ".json", name: "", id: "jsonfile", exe: "", offered: true },
  { ext: ".tsv", name: "Gallery", id: "Applications\\Gallery.exe", exe: "d:/program files/gallery//Gallery.EXE", offered: true },
  { ext: ".txt", name: "x".repeat(400) + "\u0007", id: "txtfile", exe: "", offered: "yes" },
  { ext: ".evil", name: "no", id: "", exe: "", offered: true },
  null, 3, { ext: 7 },
]);
let win = assoc.readWindowsAnswer(`\uFEFF${winPrinted}\r\n`, { exts: allExts, exe: "D:\\Program Files\\Gallery\\Gallery.exe" });
assert.equal(win.ok, true);
assert.deepEqual(Object.keys(win.exts).sort(), [...allExts].sort(), "each extension asked, and nothing else (.evil is not asked)");
assert.deepEqual(win.exts[".md"], { type: ".md", app: { name: "记事本", gallery: false }, offered: true }, "the name Windows shows; each extension a type of its own");
assert.deepEqual(win.exts[".markdown"], { type: ".markdown", app: null, offered: false }, "no default app");
assert.deepEqual(win.exts[".csv"].app, { name: "Gallery", gallery: true }, "a default that is one of Gallery's identifiers");
assert.deepEqual(win.exts[".json"].app, { name: "jsonfile", gallery: false }, "no name: the identifier's");
assert.deepEqual(win.exts[".tsv"].app, { name: "Gallery", gallery: true }, "a choice of this very Gallery.exe (选择其他应用): the same file whatever the case and slashes");
for (const [chosen, gallery] of [["d:/program files/gallery//GalleryOpen.EXE", true], ["D:\\elsewhere\\GalleryOpen.exe", false], ["D:\\Program Files\\Gallery\\Other.exe", false]]) {
  const answer = assoc.readWindowsAnswer(JSON.stringify([{ ext: ".tsv", name: "x", id: "Applications\\x.exe", exe: chosen, offered: true }]), { exts: allExts, exe: "D:\\Program Files\\Gallery\\Gallery.exe" });
  assert.equal(answer.exts[".tsv"].app.gallery, gallery, `a choice of ${chosen}: ${gallery ? "the launcher beside this Gallery.exe is Gallery" : "another program"}`);
}
assert.equal(win.exts[".txt"].app.name.length, 120, "a long name is cut, its control characters gone");
assert.equal(win.exts[".txt"].offered, null, "an offered that is no boolean is unknown");
assert.deepEqual(win.exts[".yaml"], { type: ".yaml", app: null, offered: null }, "one the answer does not have: nothing known");
for (const odd of ["", "not json", "{}", "null", "\"x\""]) assert.equal(assoc.readWindowsAnswer(odd, { exts: allExts }), null, `not an answer: ${JSON.stringify(odd)}`);
// macOS: the types the system files the extensions under, each type's app, a file's own.
const zed = { name: "Zed", id: "dev.zed.Zed", path: "/Applications/Zed.app" };
const macPrinted = JSON.stringify({
  exts: [
    { ext: ".md", type: "net.daringfireball.markdown", app: zed, offered: true },
    { ext: ".markdown", type: "net.daringfireball.markdown", app: zed, offered: true },
    { ext: ".csv", type: "public.comma-separated-values-text", app: { name: "Gallery", id: "com.heycys.gallery", path: "/Applications/Gallery.app" }, offered: true },
    { ext: ".json", type: "public.json", app: { name: "", id: "", path: "/Users/a/Apps/Gallery.app" }, offered: true },
    { ext: ".log", type: "", app: null, offered: null },
  ],
  file: { app: { name: "Gallery", id: "com.heycys.gallery", path: "/Applications/Gallery.app" } },
});
let mac = assoc.readMacAnswer(macPrinted, { exts: allExts, bundlePath: "/Users/a/Apps/Gallery.app", file: "/Users/a/a.md" });
assert.deepEqual(mac.exts[".md"], { type: "net.daringfireball.markdown", app: { name: "Zed", gallery: false }, offered: true }, "the system's type: .md and .markdown one type");
assert.equal(mac.exts[".markdown"].type, mac.exts[".md"].type);
assert.deepEqual(mac.exts[".csv"].app, { name: "Gallery", gallery: true }, "Gallery by its bundle identifier");
assert.deepEqual(mac.exts[".json"].app, { name: "Gallery", gallery: true }, "this very app by its place (a copy that is not in Applications)");
assert.deepEqual(mac.exts[".log"], { type: ".log", app: null, offered: null }, "no type: the extension stands for one");
assert.deepEqual(mac.file, { app: { name: "Gallery", gallery: true } }, "the file's own app");
assert.equal(assoc.readMacAnswer(macPrinted, { exts: allExts }).file, null, "no file asked: none told");
assert.equal(assoc.readMacAnswer("{\"exts\": 3}", { exts: allExts }), null);
assert.equal(assoc.readMacAnswer("execution error: -1743", { exts: allExts }), null, "osascript's error: no answer");

// The file the page asks about: macOS only, a whole path of a type of the list, nothing odd in it.
assert.deepEqual(assoc.fileAsked("/Users/a/笔记/a.md", { platform: "darwin", types }), { path: "/Users/a/笔记/a.md", name: "a.md", ext: ".md" });
assert.deepEqual(assoc.fileAsked("/Users/a/A.MarkDown", { platform: "darwin", types }), { path: "/Users/a/A.MarkDown", name: "A.MarkDown", ext: ".markdown" }, "an extension in any case");
assert.equal(assoc.fileAsked("/Users/a/a.md", { platform: "win32", types }), null, "Windows keeps no choice for one file: not asked");
assert.equal(assoc.fileAsked("/Users/a/a.md", { platform: "linux", types }), null);
for (const odd of ["a.md", "./a.md", "/Users/a/a.pdf", "/Users/a/a", "/Users/a/a\n.md", `/${"x".repeat(5000)}.md`, "", null, 7, {}]) {
  assert.equal(assoc.fileAsked(odd, { platform: "darwin", types }), null, `not asked about: ${JSON.stringify(odd)?.slice(0, 40)}`);
}

// queryDefaults: what is run, with what, and each way it can end.
const runs = [];
const program = (answer) => (file, args, options, done) => { runs.push({ file, args, options }); answer(file, args, options, done); return { stdin: { end: () => runs.at(-1).ended = true } }; };
const winAsk = program((file, args, options, done) => done(null, winPrinted));
let got = await assoc.queryDefaults({ platform: "win32", exts: allExts, execFile: winAsk, systemRoot: "C:\\Windows", exe: "D:\\Program Files\\Gallery\\Gallery.exe" });
assert.equal(got.ok, true);
assert.equal(got.exts[".csv"].app.gallery, true);
let run = runs.at(-1);
assert.equal(run.file, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "Windows PowerShell by its whole path (never searched for on PATH)");
assert.deepEqual(run.args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-EncodedCommand"]);
assert.equal(Buffer.from(run.args[3], "base64").toString("utf16le"), assoc.WINDOWS_QUERY, "the script is the constant");
assert.equal(run.args.length, 4, "nothing else on the command line");
assert.deepEqual(JSON.parse(run.options.env.GALLERY_ASSOC_QUERY), { exts: allExts, root: "Software" }, "what changes comes in through the environment");
assert.ok(run.options.windowsHide && run.options.timeout > 0 && run.options.timeout <= 30000, "hidden, and it does not wait for ever");
assert.equal(run.ended, true, "its input is closed (PowerShell waits on it otherwise)");
await assoc.queryDefaults({ platform: "win32", exts: [".md"], execFile: winAsk, root: "T\\Software", systemRoot: "D:\\Win" });
assert.equal(runs.at(-1).file, "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
assert.equal(JSON.parse(runs.at(-1).options.env.GALLERY_ASSOC_QUERY).root, "T\\Software", "a test's own key");
const macAsk = program((file, args, options, done) => done(null, macPrinted));
got = await assoc.queryDefaults({ platform: "darwin", exts: allExts, file: "/Users/a/a.md", execFile: macAsk, bundlePath: "/Applications/Gallery.app" });
assert.equal(got.ok, true);
assert.equal(got.exts[".md"].app.name, "Zed");
assert.deepEqual(got.file, { app: { name: "Gallery", gallery: true } });
run = runs.at(-1);
assert.equal(run.file, "/usr/bin/osascript", "osascript by its whole path");
assert.deepEqual(run.args.slice(0, 4), ["-l", "JavaScript", "-e", assoc.MAC_QUERY], "the script is the constant");
assert.deepEqual(JSON.parse(run.args[4]), { exts: allExts, file: "/Users/a/a.md", bundlePath: "/Applications/Gallery.app" }, "and one argument of JSON");
assert.equal(run.args.length, 5);
assert.ok(assoc.MAC_QUERY.includes("URLForApplicationToOpenContentType") && assoc.MAC_QUERY.includes("URLForApplicationToOpenURL") && assoc.MAC_QUERY.includes("typeWithFilenameExtension") && assoc.MAC_QUERY.includes(`'${assoc.BUNDLE_ID}'`), "macOS is asked for the type's app, the file's, the extension's type, by NSWorkspace and UTType");
assert.ok(!/setDefault|LSSet|setDefaultApplication/i.test(assoc.MAC_QUERY), "…and never told to set one");
for (const [name, answer] of [["it fails", (f, a, o, done) => done(Object.assign(new Error("exit 1"), { code: 1 }), "")], ["no program", (f, a, o, done) => done(Object.assign(new Error("ENOENT"), { code: "ENOENT" }), "")], ["something else", (f, a, o, done) => done(null, "Add-Type : error")]]) {
  assert.deepEqual(await assoc.queryDefaults({ platform: "win32", exts: allExts, execFile: program(answer) }), { ok: false, exts: {} }, `Windows, ${name}: not known`);
  assert.deepEqual(await assoc.queryDefaults({ platform: "darwin", exts: allExts, execFile: program(answer) }), { ok: false, exts: {}, file: null }, `macOS, ${name}: not known`);
}
assert.deepEqual(await assoc.queryDefaults({ platform: "win32", exts: allExts, execFile: () => { throw new Error("cannot start"); } }), { ok: false, exts: {} }, "could not start: not known");
assert.equal(await assoc.queryDefaults({ platform: "linux", exts: allExts, execFile: winAsk }), null, "another system: nothing to ask");
// The query only reads: no word of writing in it.
for (const word of ["SetValue", "CreateSubKey", "DeleteValue", "DeleteSubKey", "Set-ItemProperty", "New-Item", "Remove-Item", "reg.exe", "Start-Process", "Invoke-"]) {
  assert.ok(!assoc.WINDOWS_QUERY.includes(word), `the Windows query never ${word}`);
}
assert.ok(/AssocQueryStringW/.test(assoc.WINDOWS_QUERY) && /0x20 \| 0x100 \| 0x400/.test(assoc.WINDOWS_QUERY), "Windows is asked with AssocQueryString, repairing nothing (ASSOCF_NOFIXUPS)");
assert.ok(/OpenSubKey\("\$root\\Classes\\\$ext\\OpenWithProgids"\)/.test(assoc.WINDOWS_QUERY), "the one key it opens: the extension's OpenWithProgids, read only (OpenSubKey with no write flag)");

// ---------- the app's side: createAssoc ----------
const opened = [];
const logged = [];
const make = (options) => assoc.createAssoc({ typesFile: undefined, shell: { openExternal: async (uri) => { opened.push(uri); } }, log: (line) => logged.push(line), ...options });
queries.length = 0;
let app = make({ platform: "win32", packaged: true, execFile: registered });
let answer = await app.fileTypes("zh-CN");
assert.equal(answer.registered, true);
assert.equal(answer.canOpenSettings, true);
assert.equal(answer.types[0].name, "Markdown 文档", "in the language the page speaks");
assert.equal(queries.length, 1, "one query for one answer");
assert.deepEqual([answer.defaults.ok, answer.defaults.exts[".md"].app, answer.defaults.exts[".csv"].app, answer.defaults.file], [true, { name: "记事本", gallery: false }, { name: "Gallery", gallery: true }, null], "and what opens each type now; Windows is told no file");
shells.length = 0;
queries.length = 0;
const both = await Promise.all([app.fileTypes("zh"), app.fileTypes("en"), app.fileTypes("zh", "C:\\a.md")]);
assert.equal(shells.length, 1, "questions asked while one is on its way wait for its answer: PowerShell is started once");
assert.equal(queries.length, 3, "(the registry, a quick question, is asked each time)");
assert.deepEqual(both.map((one) => one.types[0].name), ["Markdown 文档", "Markdown document", "Markdown 文档"]);
await app.fileTypes("zh");
assert.equal(shells.length, 2, "a later question is asked again (the person may have changed something)");
app = make({ platform: "win32", packaged: false, execFile: registered });
queries.length = 0;
answer = await app.fileTypes("zh");
assert.deepEqual([answer.registered, answer.canOpenSettings, queries.length], [false, false, 0], "run from source: reg.exe is not even asked");
assert.equal(answer.defaults.ok, true, "…the default apps are (what opens them is the system's, whichever Gallery runs)");
const osa = [];
const macProgram = (file, args, options, done) => { osa.push({ file, args }); done(null, macPrinted); };
app = make({ platform: "darwin", packaged: true, execFile: macProgram, bundlePath: "/Applications/Gallery.app" });
queries.length = 0;
answer = await app.fileTypes("en", "/Users/a/a.md");
assert.deepEqual([answer.registered, answer.canOpenSettings, queries.length], [true, false, 0], "macOS asks the registry nothing");
assert.deepEqual([osa.length, osa[0].file, JSON.parse(osa[0].args[4]).file], [1, "/usr/bin/osascript", "/Users/a/a.md"], "…it asks osascript, with the file");
assert.deepEqual(answer.defaults.file, { name: "a.md", ext: ".md", app: { name: "Gallery", gallery: true } });
answer = await app.fileTypes("en", "/Users/a/report.pdf");
assert.equal(JSON.parse(osa[1].args[4]).file, null, "a file of no type of the list: not asked about");
assert.equal(answer.defaults.file, null);
app = make({ platform: "linux", packaged: true, execFile: () => { throw new Error("nothing is run on another system"); } });
answer = await app.fileTypes("en", "/home/a/a.md");
assert.deepEqual([answer.registered, answer.defaults], [null, null], "another system: nothing asked, nothing said");

// The one page it opens, and when.
assert.equal(assoc.SETTINGS_URI, "ms-settings:defaultapps?registeredAppUser=HeycysGallery", "the name the helper registers Gallery by");
app = make({ platform: "win32", packaged: true, execFile: registered });
assert.equal(await app.openDefaultApps(), true);
assert.deepEqual(opened.splice(0), [assoc.SETTINGS_URI], "the settings page of Gallery's, handed to the system's shell");
assert.ok(logged.splice(0).some((line) => line === `assoc: default apps ${assoc.SETTINGS_URI}`), "and said in the log");
app = make({ platform: "win32", packaged: true, execFile: registered, test: true });
assert.equal(await app.openDefaultApps(), true, "while testing: handed over, in words only");
assert.deepEqual(opened, [], "…nothing opens");
assert.ok(logged.splice(0).some((line) => line === `assoc: default apps ${assoc.SETTINGS_URI} (testing: not opened)`), "the log says what would have opened");
for (const [name, options] of [["not registered", { platform: "win32", packaged: true, execFile: missing }], ["run from source", { platform: "win32", packaged: false, execFile: registered }], ["macOS", { platform: "darwin", packaged: true, execFile: registered }], ["linux", { platform: "linux", packaged: true, execFile: registered }]]) {
  assert.equal(await make(options).openDefaultApps(), false, `${name}: no page to open`);
  assert.deepEqual(opened, [], `${name}: the shell is given nothing`);
  assert.ok(logged.splice(0).some((line) => /^assoc: default apps: nothing to open/.test(line)), `${name}: said in the log`);
}
app = make({ platform: "win32", packaged: true, execFile: broken });
assert.equal(await app.openDefaultApps(), true, "the registry not readable: the page is still opened");
assert.deepEqual(opened.splice(0), [assoc.SETTINGS_URI]);
logged.length = 0;
app = assoc.createAssoc({ platform: "win32", packaged: true, execFile: registered, shell: { openExternal: async () => { throw new Error("no handler for ms-settings"); } }, log: (line) => logged.push(line) });
assert.equal(await app.openDefaultApps(), false, "the shell refusing: false, no throw");
assert.ok(logged.some((line) => line === "assoc: default apps: no handler for ms-settings"));

// ---------- the IPC handlers: only the workbench's own frame, one string of a language ----------
const handlers = new Map();
const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
const trusted = { sender: "workbench" };
const registeredApp = assoc.registerAssoc({ ipcMain, app: { isPackaged: false }, platform: "win32", execFile: registered, trusted: (event) => event === trusted, shell: { openExternal: async (uri) => { opened.push(uri); } }, log: () => {}, test: true, env: {} });
assert.deepEqual([...handlers.keys()].sort(), ["desktop:file-types", "desktop:open-default-apps"], "two channels");
assert.deepEqual([assoc.FILE_TYPES_CHANNEL, assoc.DEFAULT_APPS_CHANNEL], ["desktop:file-types", "desktop:open-default-apps"]);
assert.equal(typeof registeredApp.fileTypes, "function");
assert.equal(await handlers.get("desktop:file-types")({ sender: "a document's frame" }, "zh"), null, "another sender: nothing");
assert.equal(await handlers.get("desktop:open-default-apps")({ sender: "a document's frame" }), false, "another sender: nothing opens");
const told = await handlers.get("desktop:file-types")(trusted, "zh");
assert.equal(told.types[0].name, "Markdown 文档");
assert.equal(told.platform, "win32", "the platform is the app's own");
for (const odd of [undefined, null, 7, {}, [], "x".repeat(1000)]) {
  const answerOdd = await handlers.get("desktop:file-types")(trusted, odd);
  assert.ok(Array.isArray(answerOdd.types) && answerOdd.types.length === 13, `an odd language (${typeof odd}) still gets the list`);
}
assert.equal(await handlers.get("desktop:open-default-apps")(trusted, "ms-settings:privacy", { uri: "file:///C:/" }), false, "an unpackaged app has nothing registered, and a page's arguments are not read");
// The file a page gives: on macOS only, a whole path of a type of the list (a document's frame is not answered at all).
const macHandlers = new Map();
osa.length = 0;
assoc.registerAssoc({ ipcMain: { handle: (channel, handler) => macHandlers.set(channel, handler) }, app: { isPackaged: true, getPath: () => "/Applications/Gallery.app/Contents/MacOS/Gallery" }, platform: "darwin", execFile: macProgram, trusted: (event) => event === trusted, shell: { openExternal: async () => {} }, log: () => {}, test: true, env: {} });
assert.equal(await macHandlers.get("desktop:file-types")({ sender: "a document's frame" }, "zh", "/Users/a/a.md"), null, "another sender: nothing, nothing asked");
assert.equal(osa.length, 0);
assert.equal((await macHandlers.get("desktop:file-types")(trusted, "zh", "/Users/a/a.md")).defaults.file.name, "a.md");
assert.equal(JSON.parse(osa[0].args[4]).bundlePath, "/Applications/Gallery.app", "this app's own bundle, from its executable");
for (const odd of [7, {}, ["/a.md"], "relative/a.md", "/Users/a/a.exe"]) {
  osa.length = 0;
  assert.equal((await macHandlers.get("desktop:file-types")(trusted, "zh", odd)).defaults.file, null, `an odd file (${JSON.stringify(odd)}) is not asked about`);
  assert.equal(JSON.parse(osa[0].args[4]).file, null);
}
assert.equal(assoc.bundleOf("/Applications/Gallery.app/Contents/MacOS/Gallery"), "/Applications/Gallery.app");
assert.equal(assoc.bundleOf("/usr/local/bin/electron"), "", "not in a bundle: none");
assert.deepEqual(opened, [], "the shell was never given anything a page said");
// An installed app on Windows, registered (a reg.exe of the test's): the sender decides, and the page's arguments still do not matter.
const handlersInstalled = new Map();
assoc.registerAssoc({ ipcMain: { handle: (channel, handler) => handlersInstalled.set(channel, handler) }, app: { isPackaged: true }, platform: "win32", execFile: registered, trusted: (event) => event === trusted, shell: { openExternal: async (uri) => { opened.push(uri); } }, log: () => {}, test: false, env: {} });
assert.equal(await handlersInstalled.get("desktop:open-default-apps")({ sender: "a document's frame" }), false, "installed and registered, asked by another frame: nothing opens");
assert.deepEqual(opened, [], "…the shell is given nothing");
assert.equal(await handlersInstalled.get("desktop:file-types")({ sender: "a document's frame" }, "zh"), null, "…and nothing is told");
assert.equal(await handlersInstalled.get("desktop:open-default-apps")(trusted, "ms-settings:privacy"), true, "asked by the workbench: opens");
assert.deepEqual(opened.splice(0), [assoc.SETTINGS_URI], "…Gallery's own page, whatever the page said");
assert.equal((await handlersInstalled.get("desktop:file-types")(trusted, "en")).registered, true);

// ---------- it only reads: nothing here writes the registry or a default ----------
const source = read("desktop/main/assoc.cjs");
for (const word of ["UserChoice", "FileExts", "reg add", "reg delete", "\"add\"", "\"delete\"", "RegSetValue", "setValue", "HKLM", "HKEY_LOCAL_MACHINE", "ftype", "defaults write", "lsregister", "duti"]) {
  assert.ok(!source.includes(word), `assoc.cjs never touches ${word}`);
}
assert.ok(!/execFileSync|spawnSync|spawn\(|\bexec\(/.test(source.replace(/\.exec\(/g, "")), "and starts nothing but reg.exe, Windows PowerShell and osascript, through execFile");
assert.equal(source.match(/\bexecFile\(/g)?.length, 2, "execFile is called in two places: reg.exe's question and ask()");
assert.ok(source.includes('path.win32.join(systemRoot, "System32", "reg.exe")') && source.includes('path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")') && source.includes('ask(execFile, "/usr/bin/osascript"'), "and ask() runs Windows PowerShell and osascript, each by its whole path");
assert.ok(!/\bassoc\s+\.\w/.test(source), "and never runs cmd's assoc (which sets a default program)");
assert.ok(/System32/.test(source) && /\bquery\b/.test(source), "reg.exe by its place in System32, to query");

// ---------- the preload and the main process agree on the channels; the name is the helper's ----------
const preload = read("desktop/preload.cjs");
assert.ok(preload.includes(`ipcRenderer.invoke("${assoc.FILE_TYPES_CHANNEL}"`) && preload.includes(`ipcRenderer.invoke("${assoc.DEFAULT_APPS_CHANNEL}")`), "the preload invokes the two channels by their names");
assert.ok(/\.\.\.fileAssociation,/.test(preload), "and puts the two functions in window.galleryDesktop");
assert.ok(Number(preload.match(/apiVersion: (\d+),/)?.[1]) >= 2, "the version 2 bridge (and every later one) retains both association calls");
assert.ok(preload.includes('ipcRenderer.invoke("desktop:skill-command")') && preload.includes('ipcRenderer.invoke("gallery:install-update", action, latest)'), "the same bridge exposes the Skill command and update action");
const main = read("desktop/main/index.cjs");
assert.ok(main.includes('require("./assoc.cjs").registerAssoc({ ipcMain, app, trusted: (event) => askedBy(event)'), "index.cjs wires them for the workbench's own frame (askedBy)");
const helper = read("desktop/nsis/gallery-installer.ps1");
assert.ok(helper.includes(`$AppKey = '${assoc.APP_KEY}'`), "APP_KEY is the name the installer's helper registers Gallery by");
assert.ok(listed.every((one) => one.progId.startsWith(`${assoc.APP_KEY}.`)), "and the start of every program identifier");
assert.ok(assoc.SETTINGS_URI.endsWith(`registeredAppUser=${assoc.APP_KEY}`));

// ---------- Windows: the real reg.exe, against a key of the test's own ----------
// Reads what the helper writes (here: reg.exe add, to HKCU\<a key of the test's own>); the person's registrations are never written.
if (process.platform === "win32") {
  const key = `GalleryAssocCardUnit-${process.pid}-${Date.now()}`;
  const regExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
  const run = (...args) => spawnSync(regExe, args, { encoding: "utf8", windowsHide: true });
  const before = run("query", "HKCU\\Software\\RegisteredApplications", "/v", "HeycysGallery");
  try {
    const here = `${key}\\Software`;
    assert.equal(await assoc.queryRegistered({ root: here }), false, "no key at all: not registered");
    assert.equal(run("add", `HKCU\\${here}\\RegisteredApplications`, "/v", "HeycysGallery", "/t", "REG_SZ", "/d", `${here}\\HeycysGallery\\Capabilities`, "/f").status, 0);
    assert.equal(await assoc.queryRegistered({ root: here }), true, "the helper's registration, read by the real reg.exe");
    assert.equal(run("add", `HKCU\\${here}\\RegisteredApplications`, "/v", "HeycysGallery", "/t", "REG_SZ", "/d", "Software\\OtherApp\\Capabilities", "/f").status, 0);
    assert.equal(await assoc.queryRegistered({ root: here }), false, "a value that names another program's capabilities");
    run("delete", `HKCU\\${here}\\RegisteredApplications`, "/v", "HeycysGallery", "/f");
    assert.equal(await assoc.queryRegistered({ root: here }), false, "the key there, the value not");
    // The real question of the default apps (Windows PowerShell, AssocQueryString), with Gallery offered for .md under the test's key.
    assert.equal(run("add", `HKCU\\${here}\\Classes\\.md\\OpenWithProgids`, "/v", "HeycysGallery.md", "/t", "REG_NONE", "/f").status, 0);
    const real = await assoc.createAssoc({ platform: "win32", packaged: true, root: here, shell: { openExternal: async () => {} }, test: true }).fileTypes("zh");
    assert.equal(real.registered, false, "createAssoc, through the real reg.exe");
    assert.equal(real.defaults.ok, true, "the real Windows PowerShell answered");
    assert.deepEqual(Object.keys(real.defaults.exts).sort(), [...allExts].sort(), "…for each extension");
    assert.deepEqual([real.defaults.exts[".md"].offered, real.defaults.exts[".csv"].offered], [true, false], "…Gallery offered where the test's key says so, and only there");
    assert.ok(Object.values(real.defaults.exts).every((one) => one.app === null || (typeof one.app.name === "string" && one.app.name.length > 0)), "…each default app named, or none");
  } finally {
    run("delete", `HKCU\\${key}`, "/f");
  }
  const after = run("query", "HKCU\\Software\\RegisteredApplications", "/v", "HeycysGallery");
  assert.deepEqual([after.status, after.stdout], [before.status, before.stdout], "the person's own registrations were only ever read");
  assert.notEqual(run("query", `HKCU\\${key}`).status, 0, "the test's key is gone");
}

console.log("desktop-assoc-card: ok");
