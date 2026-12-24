import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import YAML from "yaml";
import { buildLauncher, compilerPath, LAUNCHER } from "../../desktop/scripts/build-launcher.mjs";
import { FORMATS, PREVIEWS, formatOf } from "../../src/shared/format-rows.mjs";
import { TYPE_ICONS, TYPE_NAMES, associatedExtensions, fileTypes, macAssociations, progIdOf, readTypes, renderMac, renderTypes, TYPES_FILE } from "../../desktop/scripts/file-types.mjs";

// The files the system offers Gallery for (docs/desktop.md "Opening files from the system"): what the rows of the format registry say
// of it (`open.associate`), and the three copies of that the desktop project cannot import them for, held to the rows and so to one
// another: desktop/main/file-types.json (what the main process and the installer read), electron-builder.yml's mac.fileAssociations
// (Info.plist's CFBundleDocumentTypes) and the program identifiers the installer adds to the system's registry (`HeycysGallery.<ext>`),
// each type with its document icon (desktop/build/doc-icons: the .icns Info.plist names, the .ico each identifier's DefaultIcon names).
// That part only reads files, on any system. On Windows the installer's helper (gallery-installer.ps1 AssocAdd, AssocRemove) is then run, on
// a key of the test's own under HKCU: the person's registrations are read, never written.

const require = createRequire(import.meta.url);
const open = require("../../desktop/main/open.cjs");
const root = path.resolve(import.meta.dirname, "..", "..");
const rows = [...FORMATS, ...PREVIEWS];
const dotted = (extension) => (extension.startsWith(".") ? extension : `.${extension}`);

// ---------- every row says it, and says it in line with the rest of the row ----------
// A row that does not (the one a later stage adds: a workbook, a new preview) is stopped here, so that "should the system offer Gallery
// for it" is a decision made by the person adding the format and never by default.
for (const row of rows) {
  assert.equal(typeof row.open?.associate, "boolean", `${row.id}: open.associate is a boolean (true: the system's lists offer Gallery for its files)`);
  if (row.open.associate) {
    assert.equal(row.open.desktop, true, `${row.id}: a file the system hands Gallery is a file the app opens (associate needs desktop)`);
    assert.equal(row.open.external, "system", `${row.id}: only a format that is the system's own kind of file is offered (a configured one, a file a system would run, never)`);
    assert.ok((row.match.extensions ?? []).length > 0, `${row.id}: offered by its extensions (a whole name is no extension of the system's)`);
    assert.ok(!row.match.layout, `${row.id}: a folder of an old document is no file of the system's`);
  }
}
// What was decided of the rows there are (D1 of the plan): the formats Gallery shows and edits as themselves, no code file, no preview.
const offered = (id) => rows.find((row) => row.id === id).open.associate;
for (const id of ["markdown", "gallery-html", "web-html", "csv", "jsonl", "text", "json", "yaml"]) assert.equal(offered(id), true, `${id} is offered to the system`);
for (const id of ["code", "gallery-legacy", ...PREVIEWS.map((row) => row.id)]) assert.equal(offered(id), false, `${id} is not: the system's own program does it better, or what it is no file's`);
assert.ok(PREVIEWS.every((row) => row.open.associate === false), "no preview (a picture, a PDF, a sound, a video) is offered");
assert.ok(FORMATS.filter((row) => row.group === "code").every((row) => row.open.associate === false), "no code file is offered");

// ---------- the list: what the rows offer, each extension once ----------
const extensions = associatedExtensions();
assert.ok(extensions.length > 0 && new Set(extensions).size === extensions.length, "the extensions offered are each there once");
assert.deepEqual(extensions, [...new Set(rows.filter((row) => row.open.associate).flatMap((row) => row.match.extensions))], "in the rows' order");
for (const extension of extensions) {
  assert.match(extension, /^\.[a-z0-9]+$/, `${extension}: a lower case extension with its dot`);
  assert.ok(open.EXTENSIONS.includes(extension), `${extension}: the app opens it (desktop/main/open.cjs EXTENSIONS)`);
  const ours = formatOf(`a${extension}`);
  assert.ok(ours ? ours.open.associate : rows.some((row) => row.open.associate && row.match.extensions?.includes(extension)), `${extension}: its format is offered`);
}
// A file a system would run is never offered for Gallery to be opened by double click, whatever rows later say.
const RUNNABLE = [".exe", ".com", ".scr", ".msi", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".wsf", ".js", ".mjs", ".cjs", ".jar", ".lnk", ".url", ".reg", ".sh", ".bash", ".zsh", ".py", ".pyw", ".rb", ".pl", ".php", ".app", ".command", ".dll", ".sys"];
for (const extension of RUNNABLE) assert.ok(!extensions.includes(extension), `${extension}: a file the system runs is never one Gallery is offered for`);

// ---------- desktop/main/file-types.json ----------
const types = JSON.parse(readTypes());
assert.ok(Array.isArray(types), "the file is a list");
assert.deepEqual(types, fileTypes(), "desktop/main/file-types.json is what the rows make (node desktop/scripts/file-types.mjs --write)");
assert.equal(readTypes(), renderTypes(), "and is written the way the script writes it");
assert.deepEqual(types.map((type) => type.ext), extensions, "its extensions are the rows' offered ones, in their order");
assert.ok(fs.existsSync(TYPES_FILE) && path.relative(root, TYPES_FILE).replaceAll("\\", "/") === "desktop/main/file-types.json", "in desktop/main, which the app carries in its asar");
const progIds = new Set();
for (const type of types) {
  assert.deepEqual(Object.keys(type), ["ext", "progId", "icon", "names"], `${type.ext}: an extension, a program identifier, its document icon, the names`);
  assert.equal(type.icon, TYPE_ICONS[type.ext], `${type.ext}: the icon is the script's`);
  assert.match(type.icon, /^[a-z0-9-]{1,32}$/, `${type.ext}: an icon's name the installer's helper takes`);
  for (const kind of ["ico", "icns"]) {
    const file = path.join(root, "desktop", "build", "doc-icons", `${type.icon}.${kind}`);
    assert.ok(fs.existsSync(file) && fs.statSync(file).size > 1000, `${type.ext}: desktop/build/doc-icons/${type.icon}.${kind} is there (node desktop/scripts/make-doc-icons.mjs)`);
  }
  assert.equal(type.progId, `HeycysGallery.${type.ext.slice(1)}`, `${type.ext}: HeycysGallery. and the extension without its dot, the identifier the person's choice is kept by: never renamed`);
  assert.equal(type.progId, progIdOf(type.ext));
  assert.match(type.progId, /^HeycysGallery\.[a-z0-9]+$/, `${type.ext}: an identifier of letters and digits (a registry key's name, a public name: the account's name only as the public tree allows it)`);
  assert.ok(!progIds.has(type.progId), `${type.ext}: its identifier is its own`);
  progIds.add(type.progId);
  assert.ok(typeof type.names.zh === "string" && type.names.zh && typeof type.names.en === "string" && type.names.en, `${type.ext}: named in Chinese and in English`);
  assert.deepEqual(Object.keys(type.names), ["zh", "en"]);
  assert.deepEqual(type.names, TYPE_NAMES[type.ext], `${type.ext}: the name is the script's`);
}
assert.ok(Object.keys(TYPE_NAMES).every((extension) => extensions.includes(extension)), "no name of an extension that is not offered (the table is as long as the list)");
assert.ok(Object.keys(TYPE_ICONS).every((extension) => extensions.includes(extension)), "no icon of an extension that is not offered");
const icons = [...new Set(types.map((type) => type.icon))];
assert.deepEqual([...icons].sort(), ["csv", "html", "json", "jsonl", "log", "markdown", "tsv", "txt", "yaml"], "nine document icons, one a format (the extensions of one format share it)");
assert.deepEqual(fs.readdirSync(path.join(root, "desktop", "build", "doc-icons")).filter((name) => /\.(ico|icns)$/.test(name)).sort(), icons.flatMap((icon) => [`${icon}.icns`, `${icon}.ico`]).sort(), "and nothing else in desktop/build/doc-icons");
// Each .ico: the sizes Explorer asks for, 16 to 256; each .icns: the sizes Finder asks for, 16 to 1024.
for (const icon of icons) {
  const ico = fs.readFileSync(path.join(root, "desktop", "build", "doc-icons", `${icon}.ico`));
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2)], [0, 1], `${icon}.ico: an icon file`);
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, at) => ico[6 + at * 16] || 256);
  assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256], `${icon}.ico: 16 to 256`);
  const icns = fs.readFileSync(path.join(root, "desktop", "build", "doc-icons", `${icon}.icns`));
  assert.equal(icns.toString("ascii", 0, 4), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length, `${icon}.icns: whole`);
  const chunks = [];
  for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) chunks.push(icns.toString("ascii", at, at + 4));
  assert.deepEqual(chunks, ["icp4", "icp5", "icp6", "ic07", "ic08", "ic09", "ic10", "ic11", "ic12", "ic13", "ic14"], `${icon}.icns: 16 to 1024, and the Retina sizes`);
}

// ---------- the script itself ----------
assert.throws(() => fileTypes([{ id: "x", match: { extensions: [".zzz"] }, open: { associate: true } }]), /\.zzz.*no name in TYPE_NAMES/, "an extension offered with no name stops the script");
assert.deepEqual(fileTypes([{ id: "a", match: { extensions: [".md"] }, open: { associate: true } }, { id: "b", match: { extensions: [".md", ".csv"] }, open: { associate: true } }, { id: "c", match: { extensions: [".json"] }, open: { associate: false } }]).map((type) => type.ext), [".md", ".csv"], "two rows of one extension make one entry; a row that does not offer none");
assert.equal(progIdOf(".md"), "HeycysGallery.md");
assert.equal(progIdOf(".ndjson"), "HeycysGallery.ndjson");

// ---------- electron-builder.yml ----------
const builder = YAML.parse(fs.readFileSync(path.join(root, "desktop", "electron-builder.yml"), "utf8"));
for (const place of [["(the top)", builder], ["win", builder.win], ["nsis", builder.nsis]]) {
  assert.ok(place[1] && !("fileAssociations" in place[1]), `${place[0]}: no fileAssociations of electron-builder's (its installer would write each extension's default program, and delete and write it again at every update: Windows's registration is Gallery's own)`);
}
assert.ok(Array.isArray(builder.mac.fileAssociations) && builder.mac.fileAssociations.length > 0, "mac has fileAssociations");
for (const each of builder.mac.fileAssociations) {
  assert.ok(Array.isArray(each.ext) && each.ext.length > 0 && each.ext.every((extension) => typeof extension === "string" && !extension.startsWith(".")), "an array of extensions without their dots");
  assert.ok(typeof each.name === "string" && each.name, `${each.ext}: named`);
  assert.equal(each.role, "Editor", `${each.ext}: an editor (what the system's own lists offer)`);
  assert.equal(each.rank, "Alternate", `${each.ext}: only a candidate, never the program the system makes the default by itself`);
  assert.deepEqual(Object.keys(each).sort(), ["ext", "icon", "name", "rank", "role"], `${each.ext}: no UTI, no mime type (the extension alone declares it); its document icon`);
  assert.equal(each.icon, `doc-icons/${TYPE_ICONS[dotted(each.ext[0])]}`, `${each.ext}: the icon of its format, build/doc-icons/<name>.icns (electron-builder adds .icns and looks in build/)`);
  assert.ok(fs.existsSync(path.join(root, "desktop", "build", `${each.icon}.icns`)), `${each.ext}: desktop/build/${each.icon}.icns is there`);
}
const mac = builder.mac.fileAssociations.flatMap((each) => each.ext.map(dotted));
assert.deepEqual([...mac].sort(), [...extensions].sort(), "the macOS declaration names exactly the extensions of the list");
assert.equal(new Set(mac).size, mac.length, "each once");
assert.deepEqual(builder.mac.fileAssociations, macAssociations(), "and is what the script makes of the list (node desktop/scripts/file-types.mjs --mac)");
assert.ok(fs.readFileSync(path.join(root, "desktop", "electron-builder.yml"), "utf8").replace(/\r\n/g, "\n").includes(renderMac()), "written the way the script writes it");
for (const each of builder.mac.fileAssociations) {
  const names = new Set(each.ext.map((extension) => TYPE_NAMES[dotted(extension)].en));
  assert.deepEqual([...names], [each.name], `${each.ext}: the English name of its extensions`);
}

// What the installer carries beside the app for Windows: the .ico files of desktop/build/doc-icons, in resources\doc-icons (the
// place the helper's DefaultIcon names). macOS's .icns are electron-builder's to copy into the app's Resources (mac.fileAssociations).
assert.deepEqual(builder.win.extraResources, [{ from: "build/doc-icons", to: "doc-icons", filter: ["*.ico"] }], "win: the .ico files, in resources/doc-icons");
assert.ok(!(builder.extraResources ?? []).some((each) => /doc-icons/.test(each.from ?? each)), "not at the top: a Mac does not carry the Windows icons");

// ---------- the three agree ----------
assert.deepEqual(new Set(types.map((type) => type.ext)), new Set(mac), "the file and the macOS declaration name the same extensions");

// ---------- the installer's helper: what it may say at all (any system) ----------
// The registration is the helper's (AssocAdd, AssocRemove of desktop/nsis/gallery-installer.ps1); nothing in it may name the
// record Explorer keeps of the person's own choice, the machine's half of the registry or the merged view.
const helper = path.join(root, "desktop", "nsis", "gallery-installer.ps1");
const helperText = fs.readFileSync(helper, "utf8");
for (const word of ["FileExts", "UserChoice", "LocalMachine", "ClassesRoot", "HKLM:", "HKCR:", "Registry::"]) assert.ok(!helperText.includes(word), `the helper never names ${word}`);
assert.ok(!/\breg(\.exe)?\s+(add|delete|import)\b/i.test(helperText), "the helper writes through .NET's registry, never reg.exe");
assert.ok(helperText.includes("'AssocAdd', 'AssocRemove'"), "AssocAdd and AssocRemove are actions of the helper");

// ---------- the installer's helper on a registry of its own (Windows) ----------
// Every run below has GALLERY_INSTALLER_CLASSES_KEY: HKCU\Software\GalleryAssocUnit-<process>-<time> stands for HKCU\Software, and is
// deleted at the end (an exception, ^C) and, when a run was ended hard, by the next one an hour on. The person's real registrations
// (each extension's key under HKCU\Software\Classes, RegisteredApplications, HeycysGallery, any HeycysGallery.<ext> identifier) are
// read before and after, and must be exactly as they were.
if (process.platform !== "win32") console.log("desktop-assoc: the installer helper's registry part skipped (not Windows)");
else await (async () => {
  const { spawnSync } = await import("node:child_process");
  const os = await import("node:os");
  const UNIT = "GalleryAssocUnit";
  const unitKey = `Software\\${UNIT}-${process.pid}-${Date.now()}`;
  const powershell = (script, env = {}) => {
    const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });
    assert.equal(run.status, 0, `PowerShell: ${run.stderr}`);
    return run.stdout.trim();
  };
  // A key some part of which refuses writing (`lock` below), as one a security program or a policy guards does: the rule is taken back
  // before the key can be deleted (reg.exe is refused), a key left by a run ended hard among them.
  const UNLOCK = `function Unlock([string]$name) {
  $rights = [Security.AccessControl.RegistryRights]'ChangePermissions, ReadPermissions, QueryValues, EnumerateSubKeys'
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($name, [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, $rights)
  if (-not $key) { return }
  try {
    $acl = $key.GetAccessControl('Access')
    $denied = @($acl.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.AccessControlType -eq 'Deny' })
    foreach ($rule in $denied) { [void]$acl.RemoveAccessRule($rule) }
    if ($denied.Count) { $key.SetAccessControl($acl) }
    $subs = $key.GetSubKeyNames()
  } finally { $key.Close() }
  foreach ($sub in $subs) { Unlock ($name + '\\' + $sub) }
}`;
  const removeKey = (name) => {
    if (spawnSync("reg", ["delete", `HKCU\\${name}`, "/f"], { windowsHide: true, stdio: "ignore" }).status === 0) return;
    if (spawnSync("reg", ["query", `HKCU\\${name}`], { windowsHide: true, stdio: "ignore" }).status !== 0) return;
    powershell(`${UNLOCK}\nUnlock $env:GALLERY_UNIT_KEY; [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($env:GALLERY_UNIT_KEY)`, { GALLERY_UNIT_KEY: name });
  };
  // A run ended hard left its key: one an hour old is the next run's to delete.
  for (const line of (spawnSync("reg", ["query", "HKCU\\Software"], { encoding: "utf8", windowsHide: true }).stdout || "").split(/\r?\n/)) {
    const left = new RegExp(`\\\\(${UNIT}-\\d+-(\\d+))\\s*$`).exec(line.trim());
    if (left && Date.now() - Number(left[2]) > 3600_000) removeKey(`Software\\${left[1]}`);
  }
  const cleanUp = () => removeKey(unitKey);
  process.on("exit", cleanUp);
  process.on("SIGINT", () => process.exit(130));

  // A key's tree: { "<path below it>": { "<value>": [kind, data] } } (a REG_NONE's bytes as base64), or null when it is not there.
  const DUMP = `$hkcu = [Microsoft.Win32.Registry]::CurrentUser
function Dump($key, [string]$path, $out) {
  $values = [ordered]@{}
  foreach ($n in $key.GetValueNames()) {
    $data = $key.GetValue($n, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($data -is [byte[]]) { $data = [Convert]::ToBase64String($data) }
    $values[$n] = @($key.GetValueKind($n).ToString(), [string]$data)
  }
  $out[$path] = $values
  foreach ($s in $key.GetSubKeyNames()) { $sub = $key.OpenSubKey($s); try { Dump $sub $(if ($path) { $path + '\\' + $s } else { $s }) $out } finally { $sub.Close() } }
}
function Tree([string]$name) { $key = $hkcu.OpenSubKey($name); if (-not $key) { return $null }; $out = [ordered]@{}; try { Dump $key '' $out } finally { $key.Close() }; return $out }`;
  const tree = (name) => JSON.parse(powershell(`${DUMP}\n$t = Tree $env:GALLERY_UNIT_KEY; if ($null -eq $t) { 'null' } else { $t | ConvertTo-Json -Depth 6 -Compress }`, { GALLERY_UNIT_KEY: name }));
  const unitTree = () => tree(unitKey);
  // The person's own, read only: each listed extension's key, RegisteredApplications, HeycysGallery, the HeycysGallery.<ext> identifiers.
  const real = () => JSON.parse(powershell(`${DUMP}
$o = [ordered]@{}
foreach ($e in ($env:GALLERY_UNIT_EXTS -split ' ')) { $o["Classes\\$e"] = Tree ("Software\\Classes\\" + $e) }
$o['RegisteredApplications'] = Tree 'Software\\RegisteredApplications'
$o['HeycysGallery'] = Tree 'Software\\HeycysGallery'
$c = $hkcu.OpenSubKey('Software\\Classes'); $o['identifiers'] = @($c.GetSubKeyNames() | Where-Object { $_ -like 'HeycysGallery*' }); $c.Close()
$o | ConvertTo-Json -Depth 8 -Compress`, { GALLERY_UNIT_EXTS: types.map((type) => type.ext).join(" ") }));
  // Values put under the unit's key: [path, name, kind ("String" | "None"), data].
  const seed = (entries) => powershell(`$hkcu = [Microsoft.Win32.Registry]::CurrentUser
foreach ($e in (ConvertFrom-Json -InputObject $env:GALLERY_UNIT_SEED)) {
  $k = $hkcu.CreateSubKey($e[0])
  try { if ($e[2] -eq 'None') { $k.SetValue([string]$e[1], [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None) } else { $k.SetValue([string]$e[1], [string]$e[3], [Microsoft.Win32.RegistryValueKind]::String) } } finally { $k.Close() }
}`, { GALLERY_UNIT_SEED: JSON.stringify(entries.map(([where, ...rest]) => [`${unitKey}\\${where}`, ...rest])) });
  // Keys under the unit's made to refuse writing (no value set, no key made in them): [path, with what is below it]. `unlock` takes
  // every such rule back.
  const lock = (entries) => powershell(`$me = [Security.Principal.WindowsIdentity]::GetCurrent().User
foreach ($e in (ConvertFrom-Json -InputObject $env:GALLERY_UNIT_LOCK)) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($e[0], [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [Security.AccessControl.RegistryRights]'ChangePermissions, ReadPermissions')
  try {
    $acl = $key.GetAccessControl('Access')
    $acl.AddAccessRule((New-Object Security.AccessControl.RegistryAccessRule($me, 'SetValue, CreateSubKey', $(if ($e[1]) { 'ContainerInherit' } else { 'None' }), 'None', 'Deny')))
    $key.SetAccessControl($acl)
  } finally { $key.Close() }
}`, { GALLERY_UNIT_LOCK: JSON.stringify(entries.map(([where, below]) => [`${unitKey}\\${where}`, below])) });
  const unlock = () => powershell(`${UNLOCK}\nUnlock $env:GALLERY_UNIT_KEY`, { GALLERY_UNIT_KEY: unitKey });
  const helperRun = (action, env) => {
    const clean = { ...process.env };
    for (const name of ["GALLERY_EXE", "GALLERY_ASSOC_TYPES", "GALLERY_INSTALLER_LANG", "GALLERY_INSTALLER_CLASSES_KEY"]) delete clean[name];
    const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, "-Action", action], { env: { ...clean, ...env, GALLERY_INSTALLER_CLASSES_KEY: unitKey }, encoding: "utf8", windowsHide: true });
    return { status: run.status, said: `${run.stdout}${run.stderr}`.trim() };
  };

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-assoc-unit-"));
  const before = real();
  try {
    // Two installs of the app: a folder with spaces and Chinese in its name, and another (the one an update moves to).
    const exeA = path.join(scratch, "装 的 Gallery", "Gallery.exe");
    const exeB = path.join(scratch, "other place", "Gallery.exe");
    for (const exe of [exeA, exeB]) { fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, "MZ"); }
    // B is installed as the installer installs it, the document icons in resources\doc-icons beside it; A has none (an older package):
    // its types show the app's icon.
    const iconsB = path.join(path.dirname(exeB), "resources", "doc-icons");
    fs.mkdirSync(iconsB, { recursive: true });
    for (const icon of new Set(types.map((type) => type.icon))) fs.copyFileSync(path.join(root, "desktop", "build", "doc-icons", `${icon}.ico`), path.join(iconsB, `${icon}.ico`));
    const iconOf = (type, exe) => {
      const file = path.join(path.dirname(exe), "resources", "doc-icons", `${type.icon}.ico`);
      return type.icon && fs.existsSync(file) ? `"${file}",0` : `"${exe}",0`;
    };
    const list = path.join(scratch, "file-types.json");
    fs.copyFileSync(TYPES_FILE, list);
    const writeList = (name, value) => { const file = path.join(scratch, name); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); return file; };
    const DESCRIPTION = { zh: "查看和编辑 Markdown、网页、表格和数据文件", en: "View and edit Markdown, web pages, tables and data files" };
    const capabilities = `${unitKey}\\HeycysGallery\\Capabilities`;
    /** What AssocAdd leaves under the root for `list` in `language`, the app at `exe`; `runs` is what a file's command names (the launcher beside it, once there). */
    const expected = (list, language, exe, runs = exe) => {
      const tree = { "": {}, Classes: {}, HeycysGallery: {}, RegisteredApplications: { HeycysGallery: ["String", capabilities] } };
      tree["HeycysGallery\\Capabilities"] = { ApplicationName: ["String", "Gallery"], ApplicationDescription: ["String", DESCRIPTION[language]], ApplicationIcon: ["String", `${exe},0`] };
      tree["HeycysGallery\\Capabilities\\FileAssociations"] = Object.fromEntries(list.map((type) => [type.ext, ["String", type.progId]]));
      for (const type of list) {
        const name = type.names[language];
        tree[`Classes\\${type.ext}`] = {};
        tree[`Classes\\${type.ext}\\OpenWithProgids`] = { [type.progId]: ["None", ""] };
        tree[`Classes\\${type.progId}`] = { "": ["String", name], FriendlyTypeName: ["String", name], AppUserModelID: ["String", "com.heycys.gallery"] };
        tree[`Classes\\${type.progId}\\DefaultIcon`] = { "": ["String", iconOf(type, exe)] };
        tree[`Classes\\${type.progId}\\shell`] = {};
        tree[`Classes\\${type.progId}\\shell\\open`] = {};
        tree[`Classes\\${type.progId}\\shell\\open\\command`] = { "": ["String", `"${runs}" -- "%1"`] };
        tree[`Classes\\${type.progId}\\Application`] = { ApplicationName: ["String", "Gallery"], ApplicationDescription: ["String", DESCRIPTION[language]], ApplicationIcon: ["String", `${exe},0`], AppUserModelId: ["String", "com.heycys.gallery"] };
      }
      return tree;
    };

    // ---- refused, nothing written: no executable, not a whole path, not there, a %; no list, a list the build would not make ----
    const refusals = [
      ["AssocAdd", { GALLERY_ASSOC_TYPES: list }, /no executable given/],
      ["AssocAdd", { GALLERY_EXE: "Gallery.exe", GALLERY_ASSOC_TYPES: list }, /not a whole path/],
      ["AssocAdd", { GALLERY_EXE: path.join(scratch, "nowhere", "Gallery.exe"), GALLERY_ASSOC_TYPES: list }, /not there/],
      ["AssocAdd", { GALLERY_EXE: path.join(scratch, "a%1b", "Gallery.exe"), GALLERY_ASSOC_TYPES: list }, /without %/],
      ["AssocAdd", { GALLERY_EXE: path.join(scratch, "装 的 Gallery", "Gallery.txt"), GALLERY_ASSOC_TYPES: list }, /\.exe/],
      ["AssocAdd", { GALLERY_EXE: exeA }, /no list of file types given/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: path.join(scratch, "none.json") }, /is not there/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("broken.json", "[{") }, /cannot be read/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("empty.json", []) }, /1 to 100/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("progid.json", types.map((type) => (type.ext === ".md" ? { ...type, progId: "Other.md" } : type))) }, /\.md: its identifier is not HeycysGallery\.md/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("ext.json", [...types, { ext: "..\\x", progId: "HeycysGallery.\\x", names: { zh: "x", en: "x" } }]) }, /not an extension/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("upper.json", [{ ext: ".MD", progId: "HeycysGallery.MD", names: { zh: "x", en: "x" } }]) }, /not an extension/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("twice.json", [...types, types[0]]) }, /twice/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("names.json", types.map((type, at) => (at === 2 ? { ...type, names: { zh: "", en: "x" } } : type))) }, /no name/],
      ["AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: writeList("icon.json", types.map((type, at) => (at === 3 ? { ...type, icon: "..\\..\\x" } : type))) }, /\.htm: not the name of a document icon/],
      ["AssocRemove", {}, /no executable given/],
      ["AssocCommands", {}, /no executable given/],
      ["AssocCommands", { GALLERY_EXE: path.join(scratch, "nowhere", "Gallery.exe") }, /not there/],
    ];
    for (const [action, env, said] of refusals) {
      const run = helperRun(action, env);
      assert.equal(run.status, 2, `${action} ${JSON.stringify(env)}: refused with exit 2 (${run.status}: ${run.said})`);
      assert.match(run.said, said, `${action}: says why`);
    }
    assert.equal(unitTree(), null, "a refused run writes nothing at all (not even the root key)");

    // ---- W1: a first install, Chinese: candidates only ----
    let run = helperRun("AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: list, GALLERY_INSTALLER_LANG: "zh" });
    assert.equal(run.status, 0, run.said);
    assert.match(run.said, /^associations: Gallery offered for 13 types \(\.md \.markdown .*\.yml\), zh names/m);
    assert.match(run.said, /^associations: \.md: no .*markdown\.ico, the app's icon instead$/m, "an install without the document icons: said, and the app's icon");
    assert.deepEqual(unitTree(), expected(types, "zh", exeA), "W1: under the root exactly the identifiers, OpenWithProgids' names, Capabilities and RegisteredApplications; no extension's default value, nothing else");

    // ---- W3: again (an update), over what others put there and a mark of the person's choice: nothing deleted and made again ----
    seed([
      ["Classes\\HeycysGallery.md", "GalleryUnitMark", "String", "kept"], // stands for what a key that is never made again keeps
      ["Classes\\.md", "", "String", "OtherApp.md"], // the extension's default program: another program's, never Gallery's to write
      ["Classes\\.md\\OpenWithProgids", "Other.Markdown", "None"],
      ["Classes\\OtherApp.md", "", "String", "Another program's document"],
    ]);
    run = helperRun("AssocAdd", { GALLERY_EXE: exeB, GALLERY_ASSOC_TYPES: list, GALLERY_INSTALLER_LANG: "en" });
    assert.equal(run.status, 0, run.said);
    {
      const want = expected(types, "en", exeB);
      want["Classes\\HeycysGallery.md"].GalleryUnitMark = ["String", "kept"];
      want["Classes\\.md"] = { "": ["String", "OtherApp.md"] };
      want["Classes\\.md\\OpenWithProgids"]["Other.Markdown"] = ["None", ""];
      want["Classes\\OtherApp.md"] = { "": ["String", "Another program's document"] };
      assert.deepEqual(unitTree(), want, "W3: the mark is still there (keys only had values set), the command and the icons run the new place, the names are English, the others' values are as they were");
    }

    // ---- W3: a list with two types fewer: only Gallery's own of those two go ----
    seed([
      ["Classes\\.log\\OpenWithProgids", "Other.Log", "None"],
      ["Classes\\.yml", "", "String", "HeycysGallery.yml"], // a default value naming Gallery's identifier would point at nothing once it goes
    ]);
    const fewer = types.filter((type) => type.ext !== ".log" && type.ext !== ".yml");
    run = helperRun("AssocAdd", { GALLERY_EXE: exeB, GALLERY_ASSOC_TYPES: writeList("fewer.json", fewer), GALLERY_INSTALLER_LANG: "en" });
    assert.equal(run.status, 0, run.said);
    assert.match(run.said, /\.log is no longer offered/);
    assert.match(run.said, /\.yml is no longer offered/);
    {
      const want = expected(fewer, "en", exeB);
      want["Classes\\HeycysGallery.md"].GalleryUnitMark = ["String", "kept"];
      want["Classes\\.md"] = { "": ["String", "OtherApp.md"] };
      want["Classes\\.md\\OpenWithProgids"]["Other.Markdown"] = ["None", ""];
      want["Classes\\OtherApp.md"] = { "": ["String", "Another program's document"] };
      want["Classes\\.log"] = {};
      want["Classes\\.log\\OpenWithProgids"] = { "Other.Log": ["None", ""] };
      want["Classes\\.yml"] = {};
      want["Classes\\.yml\\OpenWithProgids"] = {};
      assert.deepEqual(unitTree(), want, "W3: .log and .yml lost Gallery's name and identifier, and .yml its default value that named it; another program's name under .log and the empty OpenWithProgids keys are left");
    }

    // ---- W4: uninstall: only Gallery's own go ----
    run = helperRun("AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: list, GALLERY_INSTALLER_LANG: "zh" });
    assert.equal(run.status, 0, run.said);
    const others = [
      ["Classes\\.md\\OpenWithProgids", "HeycysGalleryOther", "None"], // not HeycysGallery. (with the dot): not Gallery's
      ["Classes\\.csv", "", "String", "HeycysGallery.csv"],
      ["Classes\\.txt", "", "String", "txtfile"],
      ["Classes\\HeycysGallery.zzz\\shell\\open\\command", "", "String", "\"x\" \"%1\""], // an identifier of Gallery's the list no longer names
      ["Classes\\Applications\\Gallery.exe\\shell\\open\\command", "", "String", "\"D:\\elsewhere\\Gallery.exe\" \"%1\""],
      ["RegisteredApplications", "OtherApp", "String", "Software\\OtherApp\\Capabilities"],
    ];
    seed(others);
    run = helperRun("AssocRemove", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: list });
    assert.equal(run.status, 0, run.said);
    assert.match(run.said, /runs another program/);
    {
      const left = unitTree();
      const paths = Object.keys(left);
      assert.ok(!paths.some((where) => /HeycysGallery/i.test(where)), `W4: no key of Gallery's is left (${paths.filter((where) => /HeycysGallery/i.test(where)).join(", ")})`);
      const names = Object.values(left).flatMap((values) => Object.keys(values));
      assert.deepEqual(names.filter((name) => /^HeycysGallery/i.test(name)), ["HeycysGalleryOther"], "W4: no value of Gallery's is left (one only like it in name is)");
      assert.ok(!Object.values(left).flatMap((values) => Object.values(values)).some(([, data]) => /^HeycysGallery\./i.test(data)), "W4: no value names an identifier of Gallery's (.csv's default value that did is gone)");
      assert.deepEqual(left["Classes\\.md"], { "": ["String", "OtherApp.md"] }, "W4: another program's default value is as it was");
      assert.deepEqual(left["Classes\\.md\\OpenWithProgids"], { "Other.Markdown": ["None", ""], HeycysGalleryOther: ["None", ""] }, "W4: other programs' names in .md's OpenWithProgids are as they were");
      assert.deepEqual(left["Classes\\.txt"], { "": ["String", "txtfile"] });
      assert.deepEqual(left["Classes\\.csv"], {}, "W4: .csv's default value named Gallery's identifier: gone");
      assert.deepEqual(left["Classes\\OtherApp.md"], { "": ["String", "Another program's document"] });
      assert.deepEqual(left["Classes\\Applications\\Gallery.exe\\shell\\open\\command"], { "": ["String", "\"D:\\elsewhere\\Gallery.exe\" \"%1\""] }, "W4: Applications\\Gallery.exe that runs another Gallery.exe is left");
      assert.deepEqual(left.RegisteredApplications, { OtherApp: ["String", "Software\\OtherApp\\Capabilities"] }, "W4: RegisteredApplications keeps the others' values");
      for (const type of types) assert.deepEqual(left[`Classes\\${type.ext}\\OpenWithProgids`] ?? {}, type.ext === ".md" ? left["Classes\\.md\\OpenWithProgids"] : type.ext === ".log" ? { "Other.Log": ["None", ""] } : {}, `W4: ${type.ext}'s OpenWithProgids holds only others' names (the key itself is left)`);
    }

    // ---- W4 again: the record alone (no list), an Applications\Gallery.exe that runs this very executable, a RegisteredApplications
    // value and a key under HeycysGallery that are not Gallery's ----
    removeKey(unitKey);
    run = helperRun("AssocAdd", { GALLERY_EXE: exeB, GALLERY_ASSOC_TYPES: list, GALLERY_INSTALLER_LANG: "en" });
    assert.equal(run.status, 0, run.said);
    seed([
      ["Classes\\Applications\\Gallery.exe\\shell\\open\\command", "", "String", `"${exeB.toUpperCase()}" "%1"`],
      ["HeycysGallery\\Elsewhere", "kept", "String", "yes"],
    ]);
    run = helperRun("AssocRemove", { GALLERY_EXE: exeB, GALLERY_ASSOC_TYPES: path.join(scratch, "gone.json") });
    assert.equal(run.status, 0, run.said);
    assert.match(run.said, /the record alone says what to take away/);
    {
      const left = unitTree();
      assert.ok(!Object.keys(left).some((where) => /HeycysGallery\.|Capabilities|Applications\\Gallery\.exe/i.test(where)),`the record alone takes every extension's name and identifier away, and Applications\\Gallery.exe that ran this executable (whatever its case): ${Object.keys(left).join(", ")}`);
      assert.ok(!Object.values(left).flatMap((values) => Object.keys(values)).some((name) => /^HeycysGallery/i.test(name)), "no value of Gallery's is left");
      assert.deepEqual(left.HeycysGallery, {}, "HeycysGallery, with something else in it, is left without its Capabilities");
      assert.deepEqual(left["HeycysGallery\\Elsewhere"], { kept: ["String", "yes"] });
      assert.deepEqual(left.RegisteredApplications, {}, "RegisteredApplications' HeycysGallery, which named this Capabilities, is gone");
    }
    removeKey(unitKey);
    run = helperRun("AssocAdd", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: list, GALLERY_INSTALLER_LANG: "zh" });
    seed([["RegisteredApplications", "HeycysGallery", "String", "Software\\Somewhere\\Capabilities"]]);
    run = helperRun("AssocRemove", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: list });
    assert.equal(run.status, 0, run.said);
    assert.deepEqual(unitTree().RegisteredApplications, { HeycysGallery: ["String", "Software\\Somewhere\\Capabilities"] }, "a RegisteredApplications value of that name that names another place is left");
    assert.equal(unitTree().HeycysGallery, undefined, "HeycysGallery with nothing else in it is gone");

    // ---- two installs side by side (one for every user, one for this person): the registrations are the last one's that registered,
    // and the other's uninstall leaves them ----
    const add = (exe, types = list) => helperRun("AssocAdd", { GALLERY_EXE: exe, GALLERY_ASSOC_TYPES: types, GALLERY_INSTALLER_LANG: "en" });
    const remove = (exe) => helperRun("AssocRemove", { GALLERY_EXE: exe, GALLERY_ASSOC_TYPES: list });
    /** What is left of `list`'s registrations once they are taken away: the extensions' keys, with nothing in them. */
    const emptied = (list) => ({ "": {}, Classes: {}, RegisteredApplications: {}, ...Object.fromEntries(list.flatMap((type) => [[`Classes\\${type.ext}`, {}], [`Classes\\${type.ext}\\OpenWithProgids`, {}]])) });
    removeKey(unitKey);
    for (const exe of [exeA, exeB]) assert.equal((run = add(exe)).status, 0, run.said);
    seed([
      ["Classes\\.csv", "", "String", "HeycysGallery.csv"], // the person's choice of the Gallery that stays
      ["Classes\\Applications\\Gallery.exe\\shell\\open\\command", "", "String", `"${exeA}" "%1"`],
    ]);
    run = remove(exeA);
    assert.equal(run.status, 0, run.said);
    {
      const want = expected(types, "en", exeB);
      want["Classes\\.csv"] = { "": ["String", "HeycysGallery.csv"] };
      want["Classes\\Applications"] = {};
      assert.deepEqual(unitTree(), want, "two installs: uninstalling the one that is not registered takes nothing of the other's away (its identifiers, names, Capabilities, RegisteredApplications, the default value that names one), only Applications\\Gallery.exe that ran itself");
      assert.match(run.said, /13 identifiers of another install that is still there/, "and it says so");
    }
    // The very same executable, its path written another way (its case, a .., a short name): this install's, not another's.
    run = remove(path.dirname(exeB).toUpperCase() + "\\..\\other place\\Gallery.exe");
    assert.equal(run.status, 0, run.said);
    assert.deepEqual(unitTree(), { ...emptied(types), "Classes\\Applications": {} }, "the executable registered, named another way, is this install's: everything goes");
    // Registrations that run an executable which is gone (an update to another folder with /NOASSOC, say) are nobody's: taken away.
    removeKey(unitKey);
    const exeC = path.join(scratch, "gone", "Gallery.exe");
    fs.mkdirSync(path.dirname(exeC)); fs.writeFileSync(exeC, "MZ");
    assert.equal((run = add(exeC)).status, 0, run.said);
    fs.rmSync(path.dirname(exeC), { recursive: true });
    run = remove(exeA);
    assert.equal(run.status, 0, run.said);
    assert.deepEqual(unitTree(), emptied(types), "registrations that run an executable which is not there any more go with this install");

    // ---- keys that refuse writing (a security program's, a policy's): the one thing is skipped and said, the rest is done, exit 1 ----
    removeKey(unitKey);
    seed([["Classes\\.html", "PerceivedType", "String", "text"]]);
    lock([["Classes\\.html", true]]);
    run = add(exeA, writeList("html.json", types.filter((type) => type.ext === ".html")));
    assert.equal(run.status, 1, `a list none of whose types could be registered: exit 1 (${run.status}: ${run.said})`);
    assert.deepEqual(unitTree(), { "": {}, Classes: {}, "Classes\\.html": { PerceivedType: ["String", "text"] } }, "no type registered: no Capabilities, no RegisteredApplications, and not the half of .html that could be written");
    run = add(exeA);
    assert.equal(run.status, 1, `a first install with .html's key locked: exit 1 (${run.status}: ${run.said})`);
    assert.match(run.said, /^\.html: /m, "it says which and why");
    assert.match(run.said, /could not be done: \.html$/m, "and that it is all that could not be done");
    const noHtml = types.filter((type) => type.ext !== ".html");
    assert.deepEqual(unitTree(), { ...expected(noHtml, "en", exeA), "Classes\\.html": { PerceivedType: ["String", "text"] } }, "a first install with .html's key locked: the other twelve are registered, with Capabilities (that name those twelve) and RegisteredApplications; .html is left without a half registration");
    unlock();
    assert.equal((run = add(exeA)).status, 0, run.said);
    lock([["Classes\\.html", true]]);
    run = add(exeB);
    assert.equal(run.status, 0, `an update with .html's key locked and Gallery's name in it already: nothing to write there, exit 0 (${run.status}: ${run.said})`);
    {
      const want = expected(types, "en", exeB);
      want["Classes\\.html"] = { PerceivedType: ["String", "text"] };
      assert.deepEqual(unitTree(), want, "every identifier, .html's too, runs the new place");
    }
    // Uninstalled: .html's key and below, .csv's identifier and Capabilities locked; .txt's key alone (its OpenWithProgids can be written).
    lock([["Classes\\HeycysGallery.csv", true], ["HeycysGallery", true], ["Classes\\.txt", false]]);
    const csvKeys = Object.fromEntries(Object.entries(unitTree()).filter(([where]) => /^(Classes\\HeycysGallery\.csv|HeycysGallery)(\\|$)/.test(where)));
    run = remove(exeB);
    assert.equal(run.status, 1, `an uninstall with keys locked: exit 1 (${run.status}: ${run.said})`);
    assert.match(run.said, /could not be done: \.html, HeycysGallery\.csv, HeycysGallery\\Capabilities$/m, "it says what is left");
    {
      const want = { ...emptied(types), ...csvKeys };
      want["Classes\\.html"] = { PerceivedType: ["String", "text"] };
      want["Classes\\.html\\OpenWithProgids"] = { "HeycysGallery.html": ["None", ""] };
      assert.deepEqual(unitTree(), want, "an uninstall with keys locked: what is locked is left, and everything else of Gallery's is gone (twelve identifiers, twelve names, RegisteredApplications)");
    }
    unlock();
    run = remove(exeB);
    assert.equal(run.status, 0, run.said);
    assert.deepEqual(unitTree(), { ...emptied(types), "Classes\\.html": { PerceivedType: ["String", "text"] } }, "with the keys unlocked, a second run takes the rest away");

    // A type of two installs' that could not be moved from one to the other: the uninstall of the one leaves it the other's.
    removeKey(unitKey);
    assert.equal((run = add(exeB)).status, 0, run.said);
    lock([["Classes\\HeycysGallery.csv", true]]);
    run = add(exeA);
    assert.equal(run.status, 1, run.said);
    assert.match(run.said, /could not be done: \.csv$/m);
    unlock();
    const csv = types.filter((type) => type.ext === ".csv");
    {
      const want = expected(types, "en", exeA);
      for (const [where, values] of Object.entries(expected(csv, "en", exeB))) if (where.startsWith("Classes\\HeycysGallery.csv")) want[where] = values;
      assert.deepEqual(unitTree(), want, "the identifier that could not be written is as it was, and the record still names it");
    }
    run = remove(exeA);
    assert.equal(run.status, 0, run.said);
    assert.deepEqual(unitTree(), { ...emptied(types), ...expected(csv, "en", exeB) }, "the uninstall of A takes its twelve away; .csv, which runs B, stays with the Capabilities that name it (the icon B's)");

    // A type the list no longer has whose key is locked: still offered, still in the record, taken away by the next update that can.
    removeKey(unitKey);
    assert.equal((run = add(exeA)).status, 0, run.said);
    const noLog = types.filter((type) => type.ext !== ".log");
    lock([["Classes\\.log", true]]);
    run = add(exeA, writeList("no-log.json", noLog));
    assert.equal(run.status, 1, run.said);
    assert.match(run.said, /could not be done: \.log$/m);
    assert.deepEqual(unitTree(), expected(types, "en", exeA), "a type that could not be taken away is left whole, its record too");
    unlock();
    run = add(exeA, path.join(scratch, "no-log.json"));
    assert.equal(run.status, 0, run.said);
    assert.deepEqual(unitTree(), { ...expected(noLog, "en", exeA), "Classes\\.log": {}, "Classes\\.log\\OpenWithProgids": {} }, "and goes with the next update");

    // ---- the launcher (GalleryOpen.exe beside Gallery.exe, docs/desktop.md "The launcher"): what a file's command runs once it is there ----
    const openerOf = (exe) => path.join(path.dirname(exe), LAUNCHER);
    const commands = (exe) => helperRun("AssocCommands", { GALLERY_EXE: exe });
    removeKey(unitKey);
    // One that does not run on this machine (another program that ends with its own code, a file that is no program) is not registered.
    for (const [put, said] of [[(to) => fs.copyFileSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "where.exe"), to), /GalleryOpen\.exe does not run here \(exit \d+\): files are opened by the app itself/], [(to) => fs.writeFileSync(to, "not a program"), /GalleryOpen\.exe does not run here: .+: files are opened by the app itself/]]) {
      put(openerOf(exeA));
      run = add(exeA);
      assert.equal(run.status, 0, run.said);
      assert.match(run.said, said, "it says why");
      assert.deepEqual(unitTree(), expected(types, "en", exeA), "a launcher that does not run here: the files open with Gallery.exe itself, as before there was one");
    }
    fs.rmSync(openerOf(exeA));
    if (!compilerPath()) console.log("desktop-assoc: the commands of the launcher skipped (no .NET Framework 4 compiler here)");
    else {
      const built = path.join(scratch, LAUNCHER);
      buildLauncher({ out: built, version: "0.0.1" });
      // An update from a version without it: the commands are the launcher's, and nothing else changed (what the person chose stays).
      removeKey(unitKey);
      assert.equal((run = add(exeA)).status, 0, run.said);
      const theirs = [
        ["Classes\\HeycysGallery.md", "GalleryUnitMark", "String", "kept"],
        ["Classes\\.md", "", "String", "HeycysGallery.md"],
        ["Classes\\Applications\\Gallery.exe\\shell\\open\\command", "", "String", `"${exeA}" "%1"`], // picked by hand in an older version
      ];
      seed(theirs);
      const chosen = (want) => {
        want["Classes\\HeycysGallery.md"].GalleryUnitMark = ["String", "kept"];
        want["Classes\\.md"] = { "": ["String", "HeycysGallery.md"] };
        for (const below of ["", "\\Gallery.exe", "\\Gallery.exe\\shell", "\\Gallery.exe\\shell\\open"]) want[`Classes\\Applications${below}`] = {};
        want["Classes\\Applications\\Gallery.exe\\shell\\open\\command"] = { "": ["String", `"${exeA}" "%1"`] };
        return want;
      };
      fs.copyFileSync(built, openerOf(exeA));
      run = add(exeA);
      assert.equal(run.status, 0, run.said);
      assert.match(run.said, /en names, run by .*GalleryOpen\.exe$/m);
      const updated = chosen(expected(types, "en", exeA, openerOf(exeA)));
      assert.deepEqual(unitTree(), updated, "an update that brings the launcher: every command runs it, the icons and the app's name are Gallery's as before, the person's choice and mark are kept");
      run = commands(exeA);
      assert.deepEqual([run.status, unitTree()], [0, updated], "the commands asked for again with the launcher there: nothing to change");
      assert.match(run.said, /0 of 13 commands set again/);
      // The launcher gone: the app has the commands set back to itself; another install asking changes nothing.
      fs.rmSync(openerOf(exeA));
      run = commands(exeB);
      assert.deepEqual([run.status, unitTree()], [0, updated], "another install's commands are not this one's to set");
      run = commands(exeA);
      assert.equal(run.status, 0, run.said);
      assert.match(run.said, /13 of 13 commands set again, run by .*\\Gallery\.exe$/m);
      assert.deepEqual(unitTree(), chosen(expected(types, "en", exeA)), "the launcher gone: the commands run Gallery.exe again, everything else as it was");
      fs.copyFileSync(built, openerOf(exeA));
      run = commands(exeA);
      assert.deepEqual([run.status, unitTree()], [0, updated], "and the launcher back: they run it again");
      // Two installs, the one that stays registered by its launcher: the uninstall of the other leaves it whole.
      fs.copyFileSync(built, openerOf(exeB));
      removeKey(unitKey);
      assert.equal((run = add(exeB)).status, 0, run.said);
      seed([[`Classes\\Applications\\${LAUNCHER}\\shell\\open\\command`, "", "String", `"${openerOf(exeB)}" "%1"`]]);
      const kept = unitTree();
      run = remove(exeA);
      assert.deepEqual([run.status, unitTree()], [0, kept], "the other install's launcher is the other install's: nothing of it goes");
      assert.match(run.said, /13 identifiers of another install that is still there/);
      assert.match(run.said, /Applications\\GalleryOpen\.exe runs another program/);
      // A type that cannot be moved from B to A, then A uninstalled: .csv stays B's, by B's launcher, the icon B's app.
      removeKey(unitKey);
      assert.equal((run = add(exeB)).status, 0, run.said);
      lock([["Classes\\HeycysGallery.csv", true]]);
      assert.equal((run = add(exeA)).status, 1, run.said);
      unlock();
      run = remove(exeA);
      assert.equal(run.status, 0, run.said);
      assert.deepEqual(unitTree(), { ...emptied(types), ...expected(csv, "en", exeB, openerOf(exeB)) }, "an identifier kept for the other install: its Capabilities name that install's app, not its launcher");
      // Uninstalled, with the launcher there or already gone: everything goes, an entry made by picking either program by hand too.
      for (const gone of [false, true]) {
        removeKey(unitKey);
        fs.copyFileSync(built, openerOf(exeA));
        assert.equal((run = add(exeA)).status, 0, run.said);
        seed(["Gallery.exe", LAUNCHER].map((file) => [`Classes\\Applications\\${file}\\shell\\open\\command`, "", "String", `"${path.join(path.dirname(exeA), file)}" "%1"`]));
        if (gone) fs.rmSync(openerOf(exeA));
        run = remove(exeA);
        assert.equal(run.status, 0, run.said);
        assert.deepEqual(unitTree(), { ...emptied(types), "Classes\\Applications": {} }, `uninstalled${gone ? ", the launcher gone before" : ""}: nothing of either program is left`);
      }
      for (const exe of [exeA, exeB]) fs.rmSync(openerOf(exe), { force: true });
    }
    removeKey(unitKey);
    run = commands(exeA);
    assert.deepEqual([run.status, unitTree()], [0, null], "nothing registered: AssocCommands registers nothing");

    // ---- nothing registered: AssocRemove changes nothing ----
    removeKey(unitKey);
    run = helperRun("AssocRemove", { GALLERY_EXE: exeA, GALLERY_ASSOC_TYPES: list });
    assert.equal(run.status, 0, run.said);
    assert.equal(unitTree(), null, "with nothing registered, AssocRemove makes nothing");
  } finally {
    cleanUp();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  assert.equal(unitTree(), null, "the unit's key is gone");
  assert.deepEqual(real(), before, "the person's own registrations (each extension's key under HKCU\\Software\\Classes, RegisteredApplications, HeycysGallery, the identifiers) are exactly as they were");
})();

console.log("desktop-assoc: ok");
