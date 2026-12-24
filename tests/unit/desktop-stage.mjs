import "./workspace-env.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ICNS_CHUNKS, ICO_SIZES, smallCut, writeIcns, writeIco } from "../../desktop/scripts/make-icons.mjs";
import { checkRelease, markDesktop, nodeTarget, parseShasums, sha256Of, stage, stageBin, stageLauncher, stageNode, verifyArchive } from "../../desktop/scripts/stage.mjs";

// The desktop app's staging (desktop/scripts/stage.mjs, docs/desktop.md): what the installer carries is release/npm of the very version
// the installer is named after, its release.json marked "distribution": "desktop", the official Node checked against the SHA-256
// desktop/package.json pins and against nodejs.org's own SHASUMS256.txt, the commands with `gallery` executable and, for Windows, the
// launcher compiled and seen to run. The download, the unpacking and the compiler are the tests' stand-ins (the launcher itself is
// desktop-launcher.mjs's); nothing here reaches the network or the real desktop/stage/.

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-stage-"));
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const throwsWith = (action, pattern, said) => assert.throws(action, (error) => pattern.test(error.message), said);
const root = path.resolve(import.meta.dirname, "..", "..");

try {
  // ---------- the real files agree with one another ----------
  {
    const rootPackage = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const desktopPackage = JSON.parse(fs.readFileSync(path.join(root, "desktop", "package.json"), "utf8"));
    assert.equal(desktopPackage.version, rootPackage.version, "desktop/package.json has the version of the root package.json (they are raised together: the installer is named after it)");
    assert.match(desktopPackage.galleryDesktop.node, /^24\.\d+\.\d+$/, "the Node the installer carries is a version of the line Electron 45 carries (24)");
    // The archives' SHA-256, pinned beside the version (from the signed SHASUMS256.txt of that version): one for each platform built, and
    // none for another version (a version raised without its pins stops the build; pins left of an older version are a mistake).
    const pins = desktopPackage.galleryDesktop.nodeSha256 ?? {};
    const archives = [["win32", "x64"], ["darwin", "arm64"], ["darwin", "x64"]].map(([platform, arch]) => nodeTarget(platform, arch, desktopPackage.galleryDesktop.node).archive);
    assert.deepEqual(Object.keys(pins).sort(), [...archives].sort(), "desktop/package.json pins the SHA-256 of exactly the three archives of galleryDesktop.node");
    for (const archive of archives) assert.match(pins[archive], /^[0-9a-f]{64}$/, `${archive}: a SHA-256 in lower case`);
    assert.equal(new Set(Object.values(pins)).size, 3, "three different hashes");
    assert.ok(desktopPackage.devDependencies["electron-builder"].startsWith("26."), "electron-builder is 26.x (27 asks for signed update manifests)");
    const builder = fs.readFileSync(path.join(root, "desktop", "electron-builder.yml"), "utf8");
    for (const wanted of ["runAsNode: false", "enableNodeOptionsEnvironmentVariable: false", "enableNodeCliInspectArguments: false", "enableEmbeddedAsarIntegrityValidation: true", "onlyLoadAppFromAsar: true", "grantFileProtocolExtraPrivileges: false", "from: stage/gallery", "from: stage/node", "from: stage/bin", "oneClick: false", "perMachine: false", "deleteAppDataOnUninstall: false", "allowToChangeInstallationDirectory: true", "Gallery-Setup-${version}-${arch}.${ext}"]) {
      assert.ok(builder.includes(wanted), `desktop/electron-builder.yml says ${wanted}`);
    }
    const ignored = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    for (const folder of ["/desktop/node_modules/", "/desktop/stage/", "/desktop/dist/"]) assert.ok(ignored.includes(`${folder}\n`), `.gitignore leaves out ${folder}`);
    assert.match(fs.readFileSync(path.join(root, "notes", "public-repo", "tree.mjs"), "utf8"), /export const PUBLIC = \[[^\]]*"desktop"/, "the public export names desktop/");
    assert.ok(rootPackage.scripts["desktop:build"].includes("desktop/scripts/stage.mjs") && rootPackage.scripts["desktop:install"].includes("--prefix desktop"), "the two root scripts");
    assert.ok(!/^\s*- from: bin\s*$/m.test(builder), "desktop/bin is carried as stage.mjs copies it (stage/bin), not straight from the checkout");
  }

  // ---------- checkRelease ----------
  {
    const good = { release: { version: "1.2.3" }, bundle: { version: "1.2.3" }, root: { version: "1.2.3" }, desktop: { version: "1.2.3" }, files: ["bin/gallery.mjs", "dist/cli.mjs", "dist/server.mjs", "web/index.html", "x"] };
    assert.equal(checkRelease(good), "1.2.3");
    throwsWith(() => checkRelease({ ...good, release: null }), /release\/npm is not built: run `npm run release:build`/, "not built");
    throwsWith(() => checkRelease({ ...good, files: ["bin/gallery.mjs"] }), /has no dist\/cli\.mjs/, "half built");
    throwsWith(() => checkRelease({ ...good, desktop: { version: "1.2.2" } }), /desktop\/package\.json 1\.2\.2/, "the desktop's own version behind");
    throwsWith(() => checkRelease({ ...good, release: { version: "1.2.2" } }), /release\/npm\/release\.json 1\.2\.2.*run `npm run release:build` again/, "a build of an older version");
    throwsWith(() => checkRelease({ ...good, bundle: { version: "9.9.9" } }), /release\/npm\/package\.json 9\.9\.9/, "the package's");
    throwsWith(() => checkRelease({ ...good, release: { version: "1.2.3", distribution: "npm" } }), /already says "distribution": "npm"/, "marked as something else already");
    assert.equal(checkRelease({ ...good, release: { version: "1.2.3", distribution: "desktop" } }), "1.2.3", "marked desktop already: fine (a rerun)");
  }

  // ---------- markDesktop ----------
  {
    const text = `${JSON.stringify({ name: "@heycys/gallery", version: "1.2.3", built: "2026-12-14T00:00:00.000Z", stamps: { editor: "abc", kit: { ui: "def" } } }, null, 2)}\n`;
    const marked = markDesktop(text);
    assert.deepEqual(Object.keys(JSON.parse(marked)), ["name", "version", "distribution", "built", "stamps"], "the line is beside the version");
    assert.equal(JSON.parse(marked).distribution, "desktop");
    assert.deepEqual({ ...JSON.parse(marked), distribution: undefined }, { ...JSON.parse(text), distribution: undefined }, "nothing else changed");
    assert.ok(marked.endsWith("}\n") && marked.includes('\n  "distribution": "desktop",\n'), "written as release.json is: two spaces, a final newline");
    assert.equal(markDesktop(marked), marked, "marking twice is marking once");
    assert.equal(JSON.parse(markDesktop(JSON.stringify({ built: "x" }))).distribution, "desktop", "no version to be beside: at the end");
  }

  // ---------- nodeTarget, parseShasums, verifyArchive ----------
  {
    const windows = nodeTarget("win32", "x64", "24.24.0");
    assert.deepEqual([windows.archive, windows.folder, windows.executable, windows.keep], ["node-v24.24.0-win-x64.zip", "node-v24.24.0-win-x64", "node.exe", ["node.exe", "LICENSE"]]);
    assert.equal(windows.url, "https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip");
    assert.equal(windows.sums, "https://nodejs.org/dist/v24.24.0/SHASUMS256.txt");
    const mac = nodeTarget("darwin", "arm64", "24.24.0");
    assert.deepEqual([mac.archive, mac.executable, mac.keep], ["node-v24.24.0-darwin-arm64.tar.gz", "bin/node", ["bin/node", "LICENSE"]]);
    assert.equal(nodeTarget("darwin", "x64", "24.24.0").archive, "node-v24.24.0-darwin-x64.tar.gz");
    assert.equal(windows.sha256, null, "no pins given: none");
    assert.equal(nodeTarget("win32", "x64", "24.24.0", { "node-v24.24.0-win-x64.zip": "AB".repeat(32), "node-v24.24.0-darwin-x64.tar.gz": "c".repeat(64) }).sha256, "ab".repeat(32), "the pin of its own archive, in lower case");
    assert.equal(nodeTarget("win32", "x64", "24.25.0", { "node-v24.24.0-win-x64.zip": "a".repeat(64) }).sha256, null, "a pin of another version is not taken");
    throwsWith(() => nodeTarget("linux", "x64", "24.24.0"), /Windows and macOS/, "no Linux build");
    throwsWith(() => nodeTarget("win32", "ia32", "24.24.0"), /x64 and arm64/, "no 32-bit build");

    const hashes = { "node-v24.24.0-win-x64.zip": "a".repeat(64), "node-v24.24.0-darwin-arm64.tar.gz": "B".repeat(64) };
    const sums = parseShasums(`${hashes["node-v24.24.0-win-x64.zip"]}  node-v24.24.0-win-x64.zip\r\n${hashes["node-v24.24.0-darwin-arm64.tar.gz"]} *node-v24.24.0-darwin-arm64.tar.gz\nnot a line\n12345  short.txt\n`);
    assert.deepEqual([...sums.keys()], ["node-v24.24.0-win-x64.zip", "node-v24.24.0-darwin-arm64.tar.gz"], "two lines, the others ignored (CRLF and a star before the name allowed)");
    assert.equal(sums.get("node-v24.24.0-darwin-arm64.tar.gz"), "b".repeat(64), "lower case");

    const file = path.join(temporary, "archive.bin");
    fs.writeFileSync(file, "bytes of an archive");
    assert.equal(sha256Of(file), sha("bytes of an archive"));
    assert.equal(verifyArchive(file, "archive.bin", new Map([["archive.bin", sha("bytes of an archive")]])), sha("bytes of an archive"));
    throwsWith(() => verifyArchive(file, "archive.bin", new Map([["archive.bin", sha("other")]])), /does not match SHASUMS256\.txt: expected [0-9a-f]{64}, got [0-9a-f]{64}/, "another hash");
    throwsWith(() => verifyArchive(file, "archive.bin", new Map()), /no line for archive\.bin/, "no line");
  }

  // ---------- stageNode: the download checked, kept, taken again when it fails ----------
  {
    const good = Buffer.from("a real archive's bytes");
    const target = nodeTarget("win32", "x64", "24.24.0", { "node-v24.24.0-win-x64.zip": sha(good) });
    const sumsText = `${sha(good)}  ${target.archive}\n${"0".repeat(64)}  something-else.zip\n`;
    let downloads = [];
    let archive = good;
    const download = (url, to) => {
      downloads.push(url);
      fs.writeFileSync(to, url.endsWith("SHASUMS256.txt") ? sumsText : archive);
    };
    const extract = (file, into) => {
      assert.ok(fs.readFileSync(file).equals(good), "only an archive that was checked is extracted");
      fs.mkdirSync(path.join(into, target.folder), { recursive: true });
      for (const name of ["node.exe", "LICENSE", "npm.cmd", "README.md"]) fs.writeFileSync(path.join(into, target.folder, name), `${name} of the archive`);
    };
    const stageFolder = path.join(temporary, "stage-node");
    const staged = stageNode({ target, stage: stageFolder, download, extract });
    assert.deepEqual(downloads, [target.sums, target.url], "the list of hashes first, then the archive");
    assert.equal(staged.sha256, sha(good));
    assert.deepEqual(fs.readdirSync(path.join(stageFolder, "node")).sort(), ["LICENSE", "node.exe"], "the executable and its licence, nothing else of the archive (no npm)");
    assert.deepEqual(fs.readdirSync(path.join(stageFolder, ".cache")).sort(), [`SHASUMS256-24.24.0.txt`, target.archive].sort(), "the cache holds the two downloads, no folder left from unpacking");

    downloads = [];
    stageNode({ target, stage: stageFolder, download, extract });
    assert.deepEqual(downloads, [], "a second time: nothing downloaded (the cache is checked and used)");

    fs.appendFileSync(path.join(stageFolder, ".cache", target.archive), "garbage after a half download");
    downloads = [];
    stageNode({ target, stage: stageFolder, download, extract });
    assert.deepEqual(downloads, [target.url], "a cached archive that fails its check is downloaded again");

    downloads = [];
    stageNode({ target, stage: stageFolder, download, extract, refresh: true });
    assert.deepEqual(downloads, [target.sums, target.url], "--refresh takes both again");

    archive = Buffer.from("not what nodejs.org lists");
    fs.rmSync(path.join(stageFolder, ".cache", target.archive));
    throwsWith(() => stageNode({ target, stage: stageFolder, download, extract: () => assert.fail("a download that fails its check is not extracted") }), /does not match SHASUMS256\.txt/, "a download that is not the listed one");
    assert.ok(!fs.existsSync(path.join(stageFolder, ".cache", target.archive)), "and it is deleted");

    fs.writeFileSync(path.join(stageFolder, ".cache", "SHASUMS256-24.24.0.txt"), `${"0".repeat(64)}  something-else.zip\n`);
    throwsWith(() => stageNode({ target, stage: stageFolder, download, extract }), /does not list node-v24\.24\.0-win-x64\.zip/, "a version that nodejs.org has no such archive for");

    // The pin: none is refused before anything is downloaded; a list (and an archive) that agree with each other but not with the pin are
    // refused before the archive is downloaded, and the list is not kept.
    downloads = [];
    throwsWith(() => stageNode({ target: { ...target, sha256: null }, stage: stageFolder, download, extract }), /pins no SHA-256 for node-v24\.24\.0-win-x64\.zip/, "no pin");
    assert.deepEqual(downloads, [], "and nothing was downloaded");
    const other = Buffer.from("an archive somebody put in its place");
    archive = other;
    fs.rmSync(path.join(stageFolder, ".cache"), { recursive: true, force: true });
    const swapped = (url, to) => {
      downloads.push(url);
      fs.writeFileSync(to, url.endsWith("SHASUMS256.txt") ? `${sha(other)}  ${target.archive}\n` : other);
    };
    throwsWith(() => stageNode({ target, stage: stageFolder, download: swapped, extract: () => assert.fail("not extracted") }), /gives [0-9a-f]{64} for node-v24\.24\.0-win-x64\.zip, but desktop\/package\.json pins [0-9a-f]{64}/, "the list and the archive swapped together");
    assert.deepEqual(downloads, [target.sums], "only the list was downloaded, not the archive");
    assert.ok(!fs.existsSync(path.join(stageFolder, ".cache", "SHASUMS256-24.24.0.txt")), "and the list that disagrees is not kept");
    archive = good;
  }

  // ---------- stageBin: the commands, `gallery` executable whatever the checkout's mode ----------
  {
    const desktopFolder = path.join(temporary, "bin-desktop");
    fs.mkdirSync(path.join(desktopFolder, "bin"), { recursive: true });
    for (const name of ["gallery", "gallery.cmd", "gallery.ps1"]) fs.writeFileSync(path.join(desktopFolder, "bin", name), `${name}\n`);
    fs.chmodSync(path.join(desktopFolder, "bin", "gallery"), 0o644); // as a checkout that lost the mode has it
    const stageFolder = path.join(temporary, "bin-stage");
    fs.mkdirSync(path.join(stageFolder, "bin"), { recursive: true });
    fs.writeFileSync(path.join(stageFolder, "bin", "stale"), "left from before");
    const staged = stageBin({ desktopDirectory: desktopFolder, stageDirectory: stageFolder });
    assert.deepEqual(staged.names, ["gallery", "gallery.cmd", "gallery.ps1"]);
    assert.deepEqual(fs.readdirSync(path.join(stageFolder, "bin")).sort(), ["gallery", "gallery.cmd", "gallery.ps1"], "the three commands, nothing left from before");
    assert.equal(fs.readFileSync(path.join(stageFolder, "bin", "gallery"), "utf8"), "gallery\n", "copied as it is");
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(path.join(stageFolder, "bin", "gallery")).mode & 0o777, 0o755, "gallery is executable (0755) though the checkout's was not");
      assert.equal(fs.statSync(path.join(stageFolder, "bin", "gallery.cmd")).mode & 0o777, 0o644, "the Windows commands are not");
    }
    fs.rmSync(path.join(desktopFolder, "bin", "gallery"));
    throwsWith(() => stageBin({ desktopDirectory: desktopFolder, stageDirectory: stageFolder }), /desktop\/bin has no gallery/, "no gallery command: stopped");
    // The real desktop/bin is what the installer carries.
    assert.deepEqual(stageBin({ stageDirectory: path.join(temporary, "real-bin-stage") }).names, ["gallery", "gallery.cmd", "gallery.ps1"], "desktop/bin holds the three commands");
  }

  // ---------- stageLauncher: compiled for a Windows build only, and never staged without having run ----------
  {
    const stageFolder = path.join(temporary, "launcher-stage");
    const file = path.join(stageFolder, "launcher", "GalleryOpen.exe");
    const asked = [];
    const compile = (options) => { asked.push(options); fs.mkdirSync(path.dirname(options.out), { recursive: true }); fs.writeFileSync(options.out, "MZ"); return { out: options.out, bytes: 2 }; };
    const options = { stageDirectory: stageFolder, desktopDirectory: "D", version: "2.0.0", company: "C", compile, runs: () => true };
    assert.deepEqual(stageLauncher({ platform: "win32", ...options }), { out: file, bytes: 2 });
    assert.deepEqual(asked, [{ out: file, version: "2.0.0", company: "C", desktopDirectory: "D" }], "compiled into the stage, with the version and the name of whose it is");
    throwsWith(() => stageLauncher({ platform: "win32", ...options, runs: () => false }), /does not run on this machine/, "one that does not run stops the build");
    assert.equal(stageLauncher({ platform: "darwin", ...options }), null, "a Mac build has none");
    assert.ok(!fs.existsSync(path.dirname(file)) && asked.length === 2, "…and one a Windows build left is taken away");
  }

  // ---------- stage: a tree of the shape release:build makes ----------
  {
    const fake = path.join(temporary, "tree");
    const npm = path.join(fake, "release", "npm");
    const files = { "bin/gallery.mjs": "#!/usr/bin/env node\n", "dist/cli.mjs": "export {}", "dist/server.mjs": "export {}", "web/index.html": "<!doctype html>", "skill/SKILL.md": "# skill" };
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(npm, name)), { recursive: true });
      fs.writeFileSync(path.join(npm, name), text);
    }
    const releaseText = `${JSON.stringify({ name: "@heycys/gallery", version: "2.0.0", built: new Date(Date.now() - 1800_000).toISOString(), stamps: { editor: "x" } }, null, 2)}\n`;
    fs.writeFileSync(path.join(npm, "release.json"), releaseText);
    fs.writeFileSync(path.join(npm, "package.json"), JSON.stringify({ name: "@heycys/gallery", version: "2.0.0" }));
    fs.writeFileSync(path.join(fake, "package.json"), JSON.stringify({ name: "@heycys/gallery", version: "2.0.0" }));
    fs.mkdirSync(path.join(fake, "src"), { recursive: true });
    fs.writeFileSync(path.join(fake, "src", "old.mjs"), "");
    fs.utimesSync(path.join(fake, "src", "old.mjs"), new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
    const desktopFolder = path.join(fake, "desktop");
    fs.mkdirSync(desktopFolder, { recursive: true });
    const archive = Buffer.from("zip");
    const desktopPackage = (version) => fs.writeFileSync(path.join(desktopFolder, "package.json"), JSON.stringify({ name: "gallery-desktop", version, galleryDesktop: { node: "24.24.0", nodeSha256: { "node-v24.24.0-win-x64.zip": sha(archive) } } }));
    desktopPackage("2.0.0");
    fs.mkdirSync(path.join(desktopFolder, "bin"), { recursive: true });
    for (const name of ["gallery", "gallery.cmd", "gallery.ps1"]) fs.writeFileSync(path.join(desktopFolder, "bin", name), name);

    const download = (url, to) => fs.writeFileSync(to, url.endsWith("SHASUMS256.txt") ? `${sha(archive)}  node-v24.24.0-win-x64.zip\n${sha(archive)}  node-v24.24.0-darwin-arm64.tar.gz\n` : archive);
    const extract = (file, into) => {
      const folder = path.join(into, "node-v24.24.0-win-x64");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "node.exe"), "MZ");
      fs.writeFileSync(path.join(folder, "LICENSE"), "licence");
    };
    const launcher = { compile: ({ out }) => { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, "MZ"); return { out, bytes: 2 }; }, runs: () => true };
    const said = [];
    const result = stage({ platform: "win32", arch: "x64", root: fake, desktopDirectory: desktopFolder, log: (line) => said.push(line), download, extract, launcher });
    assert.deepEqual([result.version, result.platform, result.arch], ["2.0.0", "win32", "x64"]);
    const staged = path.join(desktopFolder, "stage");
    for (const name of Object.keys(files)) assert.equal(fs.readFileSync(path.join(staged, "gallery", name), "utf8"), files[name], `${name} is copied as it is`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(staged, "gallery", "release.json"), "utf8")).distribution, "desktop", "the staged release.json is marked");
    assert.equal(fs.readFileSync(path.join(npm, "release.json"), "utf8"), releaseText, "release/npm itself is not changed (the npm package is built from it)");
    assert.deepEqual(fs.readdirSync(path.join(staged, "node")).sort(), ["LICENSE", "node.exe"]);
    assert.deepEqual(fs.readdirSync(path.join(staged, "bin")).sort(), ["gallery", "gallery.cmd", "gallery.ps1"], "the commands are staged");
    assert.ok(said.some((line) => /^bin: gallery, gallery\.cmd, gallery\.ps1 copied to desktop\/stage\/bin, gallery executable$/.test(line)), "and said so");
    assert.deepEqual(fs.readdirSync(path.join(staged, "launcher")), ["GalleryOpen.exe"], "the launcher is staged");
    assert.ok(said.some((line) => /^launcher: GalleryOpen\.exe compiled and run once/.test(line)), "and said so");
    const record = JSON.parse(fs.readFileSync(path.join(staged, "stage.json"), "utf8"));
    assert.deepEqual([record.version, record.distribution, record.platform, record.node.version, record.node.sha256], ["2.0.0", "desktop", "win32", "24.24.0", sha(archive)]);
    assert.ok(!said.some((line) => /^warning/.test(line)), "src/ is older than the build: no warning");

    // a rerun replaces what was staged (a file the build no longer has is not left)
    fs.writeFileSync(path.join(staged, "gallery", "stale.txt"), "left over");
    stage({ platform: "win32", arch: "x64", root: fake, desktopDirectory: desktopFolder, log: () => {}, download, extract, launcher });
    assert.ok(!fs.existsSync(path.join(staged, "gallery", "stale.txt")), "a rerun starts the package afresh");

    // src/ newer than the build: said, not refused
    fs.writeFileSync(path.join(fake, "src", "newer.mjs"), "");
    const warned = [];
    stage({ platform: "win32", arch: "x64", root: fake, desktopDirectory: desktopFolder, log: (line) => warned.push(line), download, extract, launcher });
    assert.ok(warned.some((line) => /^warning: src\/ has files newer than release\/npm/.test(line)), "src/ newer than the build: a warning");

    // the desktop version behind: stops before anything is staged
    fs.rmSync(staged, { recursive: true });
    desktopPackage("1.9.0");
    throwsWith(() => stage({ platform: "win32", arch: "x64", root: fake, desktopDirectory: desktopFolder, log: () => {}, download, extract, launcher }), /desktop\/package\.json 1\.9\.0/, "versions apart");
    assert.ok(!fs.existsSync(staged), "nothing staged when the versions differ");
  }

  // ---------- the installer's files (D6): the NSIS steps, the helper script, the icons, the macOS entitlements ----------
  {
    const builder = fs.readFileSync(path.join(root, "desktop", "electron-builder.yml"), "utf8");
    for (const wanted of ["include: nsis/installer.nsh", "from: nsis/gallery-installer.ps1", "to: installer/gallery-installer.ps1", "from: main/file-types.json", "to: installer/file-types.json", "hardenedRuntime: true", "entitlements: build/entitlements.mac.plist", "entitlementsInherit: build/entitlements.mac.plist", "- Contents/Resources/node/bin/node"]) {
      assert.ok(builder.includes(wanted), `desktop/electron-builder.yml says ${wanted}`);
    }
    const nsh = fs.readFileSync(path.join(root, "desktop", "nsis", "installer.nsh"), "utf8");
    for (const macro of ["customCheckAppRunning", "customInstall", "customUnInstall"]) assert.match(nsh, new RegExp(`^!macro ${macro}$`, "m"), `installer.nsh defines ${macro}`);
    assert.ok(nsh.includes('"NOPATH"') && nsh.includes('"NOSHORTCUTS"'), "the two switches /NOPATH and /NOSHORTCUTS");
    assert.match(nsh, /\$\{IfNot\} \$\{isUpdated\}[\s\S]*startup unregister[\s\S]*PathRemove/, "the login item and the PATH are taken away only when the uninstall is not an update");
    assert.ok(nsh.includes('resources\\node\\node.exe" "$INSTDIR\\resources\\gallery\\bin\\gallery.mjs" startup unregister'), "the login item goes by the app's own command, never by deleting the registry value");
    assert.ok(!/HeycysGallery|reg delete|DeleteRegValue/i.test(nsh.replace(/^\s*#.*$/gm, "")), "the installer script never names or deletes the login item's registry value itself (the command, which reads what the item runs, does)");
    // The file types (docs/desktop.md "The installer"): registered by the helper only, never by a registry instruction of the script's own
    // (electron-builder's APP_ASSOCIATE writes an extension's default program), skipped by /NOASSOC, taken away only when not an update.
    const code = nsh.replace(/^\s*#.*$/gm, "");
    assert.ok(nsh.includes('"NOASSOC"'), "the switch /NOASSOC");
    assert.ok(!/WriteReg|DeleteReg|APP_ASSOCIATE|APP_UNASSOCIATE|fileAssociations/i.test(code), "the installer script writes and deletes no registry value itself, and uses none of electron-builder's file association macros");
    const install = /^!macro customInstall$([\s\S]*?)^!macroend$/m.exec(nsh)?.[1] ?? "";
    const uninstall = /^!macro customUnInstall$([\s\S]*?)^!macroend$/m.exec(nsh)?.[1] ?? "";
    assert.match(install, /TestParameter\} \$R9 "NOASSOC"\s*\$\{If\} \$R9 != "true"[\s\S]*GALLERY_EXE", w "\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}"[\s\S]*GALLERY_ASSOC_TYPES", w "\$PLUGINSDIR\\file-types\.json"[\s\S]*\$LANGUAGE == 2052[\s\S]*galleryHelperRun "AssocAdd"[\s\S]*galleryAssocChanged/, "customInstall: AssocAdd with the executable, the list the installer carries and its language, unless /NOASSOC; the system told after");
    const uncommented = (text) => text.replace(/^\s*#.*$/gm, "");
    assert.ok(!uncommented(install).includes("AssocRemove") && !uncommented(uninstall).includes("AssocAdd"), "the installer only adds, the uninstaller only takes away");
    assert.match(uninstall, /\$\{IfNot\} \$\{isUpdated\}[\s\S]*TestParameter\} \$R9 "NOASSOC"[\s\S]*galleryHelperRun "AssocRemove"[\s\S]*galleryAssocChanged[\s\S]*\$\{EndIf\}\s*\$\{EndIf\}\s*!endif/, "customUnInstall: AssocRemove only when the uninstall is not an update (the person's choice of Gallery stays across one), unless /NOASSOC");
    assert.match(nsh, /File "\/oname=\$PLUGINSDIR\\file-types\.json" "\$\{GALLERY_NSIS_DIR\}\\\.\.\\main\\file-types\.json"/, "the installer carries main/file-types.json");
    assert.match(nsh, /CopyFiles \/SILENT "\$INSTDIR\\resources\\installer\\file-types\.json" "\$PLUGINSDIR\\file-types\.json"/, "the uninstaller copies the installed list out before the files go");
    assert.match(nsh, /!macro galleryAssocChanged\s*ReadEnvStr \$R9 GALLERY_INSTALLER_CLASSES_KEY\s*\$\{If\} \$R9 == ""\s*System::Call 'shell32::SHChangeNotify\(i 0x08000000, i 0x1000, p 0, p 0\)'/, "the system is told (SHCNE_ASSOCCHANGED), unless a test keeps the registrations in a key of its own");
    const helper = fs.readFileSync(path.join(root, "desktop", "nsis", "gallery-installer.ps1"), "utf8");
    assert.ok(/^[\x00-\x7f]*$/.test(helper), "the helper script is ASCII (Windows PowerShell 5.1 reads a script without a BOM as the system code page)");
    for (const action of ["Find", "Stop", "PathAdd", "PathRemove", "AssocAdd", "AssocRemove"]) assert.ok(helper.includes(`'${action}'`), `the helper has the action ${action}`);
    assert.ok(helper.includes("GALLERY_INSTALLER_CLASSES_KEY") && helper.includes("[Microsoft.Win32.RegistryValueKind]::None"), "the helper's registrations: under a test's own key when it says so; OpenWithProgids' names as REG_NONE");
    assert.ok(helper.includes("DoNotExpandEnvironmentNames") && helper.includes("GetValueKind"), "the PATH is read unexpanded and written back with its type");
    const plist = fs.readFileSync(path.join(root, "desktop", "build", "entitlements.mac.plist"), "utf8");
    for (const key of ["com.apple.security.cs.allow-jit", "com.apple.security.cs.allow-unsigned-executable-memory"]) assert.ok(plist.includes(`<key>${key}</key>\n  <true/>`), `entitlements: ${key}`);

    // the icons, as the build folder holds them
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const dimensions = (bytes) => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    const ico = fs.readFileSync(path.join(root, "desktop", "build", "icon.ico"));
    assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, ICO_SIZES.length], "icon.ico: an icon file of nine images");
    const sizes = [];
    for (let at = 0; at < ico.readUInt16LE(4); at += 1) {
      const entry = 6 + at * 16;
      const size = ico[entry] || 256;
      const data = ico.subarray(ico.readUInt32LE(entry + 12), ico.readUInt32LE(entry + 12) + ico.readUInt32LE(entry + 8));
      sizes.push(size);
      assert.equal(ico[entry + 1] || 256, size, `icon.ico ${size}: square`);
      if (size === 256) assert.ok(data.subarray(0, 8).equals(png) && dimensions(data).join() === "256,256", "icon.ico 256 is a PNG of 256 x 256");
      else assert.deepEqual([data.readUInt32LE(0), data.readInt32LE(4), data.readInt32LE(8), data.readUInt16LE(14)], [40, size, size * 2, 32], `icon.ico ${size} is a 32-bit bitmap`);
    }
    assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256], "icon.ico has 16, 20, 24, 32, 40, 48, 64, 128 and 256");
    const icns = fs.readFileSync(path.join(root, "desktop", "build", "icon.icns"));
    assert.equal(icns.subarray(0, 4).toString(), "icns");
    assert.equal(icns.readUInt32BE(4), icns.length, "icon.icns: its length is its own");
    const chunks = [];
    for (let at = 8; at < icns.length;) {
      const type = icns.subarray(at, at + 4).toString("ascii");
      const length = icns.readUInt32BE(at + 4);
      const data = icns.subarray(at + 8, at + length);
      assert.ok(data.subarray(0, 8).equals(png), `icon.icns ${type} is a PNG`);
      chunks.push([type, dimensions(data)[0]]);
      assert.equal(dimensions(data)[0], dimensions(data)[1]);
      at += length;
    }
    assert.deepEqual(chunks, ICNS_CHUNKS, "icon.icns holds the chunks from 16 to 1024 (retina ones included) at the sizes their names say");
    const big = fs.readFileSync(path.join(root, "desktop", "build", "icon.png"));
    assert.ok(big.subarray(0, 8).equals(png) && dimensions(big).join() === "512,512", "icon.png is 512 x 512");
    const svg = fs.readFileSync(path.join(root, "desktop", "build", "icon.svg"), "utf8");
    assert.match(svg, /viewBox="0 0 512 512"/);
    const small = smallCut(svg);
    assert.ok(small.includes('<g transform="translate(256 256) scale(1.18) translate(-256 -256)"><path fill-rule="evenodd"') && small.length > svg.length, "smallCut puts the mark in a group scaled about the middle");
    assert.equal(smallCut(small.replace(/<g [^>]*>(<path[^>]*>)<\/g>/, "$1")), small, "smallCut of the original again is the same");
    assert.throws(() => smallCut('<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>'), /no mark/, "an SVG without the mark");
    assert.throws(() => smallCut("<svg><path fill-rule=\"evenodd\" d=\"M0 0\"/></svg>"), /no viewBox/, "an SVG without a viewBox");

    // the writers, on pictures of their own
    const fake = [16, 256].map((size) => ({ size, png: Buffer.concat([png, Buffer.alloc(40)]), rgba: Buffer.alloc(size * size * 4, 255) }));
    const made = writeIco(fake);
    assert.deepEqual([made.readUInt16LE(4), made[6], made[22]], [2, 16, 0], "writeIco: two images, 16 then 256 (0 is 256)");
    assert.equal(made.length, 6 + 32 + (40 + 16 * 16 * 4 + 4 * 16) + (png.length + 40), "writeIco: a bitmap of 16 is its header, its pixels and its mask");
    const madeIcns = writeIcns([["ic07", Buffer.alloc(10)], ["ic08", Buffer.alloc(20)]]);
    assert.deepEqual([madeIcns.subarray(0, 4).toString(), madeIcns.readUInt32BE(4), madeIcns.subarray(8, 12).toString(), madeIcns.readUInt32BE(12)], ["icns", 8 + 18 + 28, "ic07", 18], "writeIcns: the file and each chunk say their length with their header");
  }

  // ---------- the helper script, on a PATH of its own (Windows; a scratch key under HKCU\Software, taken away after) ----------
  if (process.platform === "win32") {
    const helper = path.join(root, "desktop", "nsis", "gallery-installer.ps1");
    const key = `Software\\GalleryDesktopStageTest-${process.pid}`;
    const run = (action, extra = {}) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, "-Action", action], { env: { ...process.env, GALLERY_INSTALLER_ENV_KEY: key, ...extra }, encoding: "utf8", windowsHide: true });
    const value = () => {
      const output = spawnSync("reg", ["query", `HKCU\\${key}`, "/v", "Path"], { encoding: "utf8", windowsHide: true });
      const match = output.status === 0 ? /Path\s+(REG_\w+)\s*(.*)/.exec(output.stdout) : null;
      return match ? [match[1], match[2].trim()] : null;
    };
    try {
      assert.equal(run("PathAdd", { GALLERY_BIN_DIR: "C:\\Gallery Test\\resources\\bin" }).status, 0);
      assert.deepEqual(value(), ["REG_EXPAND_SZ", "C:\\Gallery Test\\resources\\bin"], "no PATH yet: it is made, as an expandable string");
      spawnSync("reg", ["add", `HKCU\\${key}`, "/v", "Path", "/t", "REG_SZ", "/d", "%USERPROFILE%\\x;C:\\gallery test\\resources\\bin\;D:\\y;", "/f"], { windowsHide: true, stdio: "ignore" });
      assert.match(run("PathAdd", { GALLERY_BIN_DIR: "C:\\Gallery Test\\resources\\bin" }).stdout, /already/);
      assert.deepEqual(value(), ["REG_SZ", "%USERPROFILE%\\x;C:\\gallery test\\resources\\bin\;D:\\y;"], "the folder is there (another case, a closing \\): nothing is written; the type and the %VARIABLES% stay");
      assert.equal(run("PathRemove", { GALLERY_BIN_DIR: "C:\\Gallery Test\\resources\\bin" }).status, 0);
      assert.deepEqual(value(), ["REG_SZ", "%USERPROFILE%\\x;D:\\y;"], "removed whatever its case; the others are as they were");
      assert.match(run("PathRemove", { GALLERY_BIN_DIR: "C:\\Gallery Test\\resources\\bin" }).stdout, /has no/);
      assert.equal(run("PathAdd", {}).status, 2, "no folder named: refused");
      const nothing = run("Stop", { GALLERY_INSTDIR: path.join(temporary, "no-install-here") });
      assert.equal(nothing.status, 0, "Stop on a folder nothing runs from: done");
      assert.equal(run("Find", { GALLERY_INSTDIR: path.join(temporary, "no-install-here") }).status, 0, "Find on a folder nothing runs from: 0");
    } finally {
      spawnSync("reg", ["delete", `HKCU\\${key}`, "/f"], { windowsHide: true, stdio: "ignore" });
    }
  }
  console.log("desktop-stage ok");
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
