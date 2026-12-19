import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

// 设置 › 默认打开方式… (docs/desktop.md "Opening files from the system", docs/workbench.md "Install Skill and Check for updates"; FA5 of
// the file-association plan): the main process's side of the card, desktop/main/assoc.cjs, with no Electron. What the card is told:
// whether this app is among the programs the system offers for Gallery's files (Windows: the installer's registration, read with
// `reg.exe query`; macOS: the package's own Info.plist; run from source: not), the types each named in the card's language, and
// whether there is a settings page to open. It only reads, and the one page it opens is a constant. The page of the card is the browser
// scenario `fileAssocCard`, the preload's two functions are `desktop/tests/window.mjs`.

const require = createRequire(import.meta.url);
const assoc = require("../../desktop/main/assoc.cjs");
const root = path.resolve(import.meta.dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// ---------- the list of types: desktop/main/file-types.json, named by language ----------
const types = assoc.readTypes();
const listed = JSON.parse(read("desktop/main/file-types.json"));
assert.deepEqual(types, listed, "readTypes is the file's own list");
assert.equal(types.length, 13, "thirteen extensions");
assert.deepEqual(assoc.typesIn(types, "zh").slice(0, 2), [{ ext: ".md", name: "Markdown 文档" }, { ext: ".markdown", name: "Markdown 文档" }], "named in Chinese");
assert.deepEqual(assoc.typesIn(types, "en").slice(0, 2), [{ ext: ".md", name: "Markdown document" }, { ext: ".markdown", name: "Markdown document" }], "named in English");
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
const queries = [];
const reg = (answer) => (file, args, options, done) => {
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
assert.deepEqual(Object.keys(facts("win32", true, true)).sort(), ["canOpenSettings", "platform", "registered", "types"], "the four things the preload's answer has");
assert.deepEqual(facts("win32", true, true), { platform: "win32", registered: true, types: assoc.typesIn(types, "zh"), canOpenSettings: true }, "Windows, installed and registered");
assert.deepEqual({ ...facts("win32", true, false), types: 0 }, { platform: "win32", registered: false, types: 0, canOpenSettings: false }, "Windows, installed and not registered (/NOASSOC): no page to open");
assert.deepEqual({ ...facts("win32", true, null), types: 0 }, { platform: "win32", registered: null, types: 0, canOpenSettings: true }, "Windows, the registry not readable: unknown, the page is offered all the same");
assert.deepEqual({ ...facts("win32", false, true), types: 0 }, { platform: "win32", registered: false, types: 0, canOpenSettings: false }, "Windows, run from source: not registered, whatever an install elsewhere registered");
assert.deepEqual({ ...facts("darwin", true, null), types: 0 }, { platform: "darwin", registered: true, types: 0, canOpenSettings: false }, "macOS, installed: Info.plist offers it, there is no page to open");
assert.deepEqual({ ...facts("darwin", false, null), types: 0 }, { platform: "darwin", registered: false, types: 0, canOpenSettings: false }, "macOS, run from source: not");
assert.deepEqual({ ...facts("linux", true, true), types: 0 }, { platform: "linux", registered: null, types: 0, canOpenSettings: false }, "another system: nothing is registered there");
assert.deepEqual(facts("win32", true, true, "en").types.slice(0, 1), [{ ext: ".md", name: "Markdown document" }], "the types in the language asked");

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
app = make({ platform: "win32", packaged: false, execFile: registered });
queries.length = 0;
answer = await app.fileTypes("zh");
assert.deepEqual([answer.registered, answer.canOpenSettings, queries.length], [false, false, 0], "run from source: reg.exe is not even asked");
app = make({ platform: "darwin", packaged: true, execFile: registered });
queries.length = 0;
answer = await app.fileTypes("en");
assert.deepEqual([answer.registered, answer.canOpenSettings, queries.length], [true, false, 0], "macOS asks the registry nothing");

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
const registeredApp = assoc.registerAssoc({ ipcMain, app: { isPackaged: false }, trusted: (event) => event === trusted, shell: { openExternal: async (uri) => { opened.push(uri); } }, log: () => {}, test: true, env: {} });
assert.deepEqual([...handlers.keys()].sort(), ["desktop:file-types", "desktop:open-default-apps"], "two channels");
assert.deepEqual([assoc.FILE_TYPES_CHANNEL, assoc.DEFAULT_APPS_CHANNEL], ["desktop:file-types", "desktop:open-default-apps"]);
assert.equal(typeof registeredApp.fileTypes, "function");
assert.equal(await handlers.get("desktop:file-types")({ sender: "a document's frame" }, "zh"), null, "another sender: nothing");
assert.equal(await handlers.get("desktop:open-default-apps")({ sender: "a document's frame" }), false, "another sender: nothing opens");
const told = await handlers.get("desktop:file-types")(trusted, "zh");
assert.equal(told.types[0].name, "Markdown 文档");
assert.equal(told.platform, process.platform, "the platform is the app's own");
for (const odd of [undefined, null, 7, {}, [], "x".repeat(1000)]) {
  const answerOdd = await handlers.get("desktop:file-types")(trusted, odd);
  assert.ok(Array.isArray(answerOdd.types) && answerOdd.types.length === 13, `an odd language (${typeof odd}) still gets the list`);
}
assert.equal(await handlers.get("desktop:open-default-apps")(trusted, "ms-settings:privacy", { uri: "file:///C:/" }), false, "an unpackaged app has nothing registered, and a page's arguments are not read");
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
assert.ok(!/execFileSync|spawnSync|spawn\(|\bexec\(/.test(source.replace(/\.exec\(/g, "")), "and starts nothing but reg.exe, through execFile");
assert.ok(!/\bassoc\s+\.\w/.test(source), "and never runs cmd's assoc (which sets a default program)");
assert.ok(/System32/.test(source) && /\bquery\b/.test(source), "reg.exe by its place in System32, to query");

// ---------- the preload and the main process agree on the channels; the name is the helper's ----------
const preload = read("desktop/preload.cjs");
assert.ok(preload.includes(`ipcRenderer.invoke("${assoc.FILE_TYPES_CHANNEL}"`) && preload.includes(`ipcRenderer.invoke("${assoc.DEFAULT_APPS_CHANNEL}")`), "the preload invokes the two channels by their names");
assert.ok(/\.\.\.fileAssociation,/.test(preload), "and puts the two functions in window.galleryDesktop");
assert.ok(/apiVersion: 2,/.test(preload), "the version 2 bridge retains both association calls");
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
    const real = await assoc.createAssoc({ platform: "win32", packaged: true, root: here, shell: { openExternal: async () => {} }, test: true }).fileTypes("zh");
    assert.equal(real.registered, false, "createAssoc, through the real reg.exe");
  } finally {
    run("delete", `HKCU\\${key}`, "/f");
  }
  const after = run("query", "HKCU\\Software\\RegisteredApplications", "/v", "HeycysGallery");
  assert.deepEqual([after.status, after.stdout], [before.status, before.stdout], "the person's own registrations were only ever read");
  assert.notEqual(run("query", `HKCU\\${key}`).status, 0, "the test's key is gone");
}

console.log("desktop-assoc-card: ok");
