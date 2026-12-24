import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { JSDOM } from "jsdom";
import { argvOf, autostartName, borrowedHome, createStartup, inTemporaryFolder, launchedBy, startupAvailable, startupNode } from "../../src/shared/startup.mjs";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-startup-"));
// The login item is never the real one here: a fake registry that answers for one value name, the test's own (GALLERY_AUTOSTART_NAME,
// which only a name of GalleryTest... is taken for), so that the data folders below, in the system's temporary folder, are not what the
// product's guard turns away (it turns away the real names there: the second half of this file).
const TEST = "GalleryTest-unit";
const testEnv = { GALLERY_AUTOSTART_NAME: TEST };
let registered = null, calls = [], denied = false;
const run = async (program, args) => {
  assert.equal(program, "reg.exe"); calls.push(args);
  assert.equal(args[args.indexOf("/v") + 1], TEST, "every registry command is about the test's own value name");
  if (args[0] === "query") {
    if (registered === null) throw Object.assign(new Error("not found"), { code: 1 });
    return { stdout: `    ${TEST}    REG_SZ    ${registered}\r\n` };
  }
  if (denied) throw new Error("access denied");
  if (args[0] === "add") registered = args[args.indexOf("/d") + 1];
  else if (args[0] === "delete") registered = null;
  else throw Error("unexpected registry operation");
  return { stdout: "" };
};
async function guardAndNames() {
  const cli = path.join(root, "fake gallery.mjs");
  // ---------- which name is a test's: GALLERY_AUTOSTART_NAME, only GalleryTest + 1 to 40 of [A-Za-z0-9._-] ----------
  const accepted = ["GalleryTest-1", "GalleryTestX", "GalleryTest.a_b-C9", "GalleryTest-" + "x".repeat(39), "GalleryTest-1234abcd"];
  const refused = [undefined, "", "GalleryTest", "HeycysGallery", "com.heycys.gallery", "galleryTest-1", "gallerytest-1", "GalleryTest-" + "x".repeat(40), "GalleryTest-a b", "GalleryTest-a\\b", "GalleryTest-a/b", "GalleryTest-中", "GalleryTest-a\n", " GalleryTest-1", "GalleryTest-1 ", "XGalleryTest-1", "GalleryTest-\u0000", 5, null, {}];
  for (const name of accepted) assert.equal(autostartName({ GALLERY_AUTOSTART_NAME: name }), name, `${name} is a test's name`);
  for (const name of refused) assert.equal(autostartName({ GALLERY_AUTOSTART_NAME: name }), null, `${JSON.stringify(name)} is not`);
  assert.equal(autostartName({}), null);

  // ---------- inTemporaryFolder: real paths, not prefixes, not case ----------
  const temporary = path.join(root, "tmp"), sibling = path.join(root, "tmp2"), elsewhere = path.join(root, "elsewhere");
  for (const folder of [temporary, sibling, elsewhere]) await fs.mkdir(path.join(folder, "real"), { recursive: true });
  assert.equal(inTemporaryFolder(path.join(temporary, "a", "b", "c"), temporary), true, "a folder that is not there yet, under it");
  assert.equal(inTemporaryFolder(temporary, temporary), true, "the temporary folder itself");
  assert.equal(inTemporaryFolder(path.join(sibling, "data"), temporary), false, "tmp2 is not inside tmp: a prefix of the name is not a parent");
  assert.equal(inTemporaryFolder(path.join(elsewhere, "data"), temporary), false);
  assert.equal(inTemporaryFolder(path.join(temporary, "..", "tmp2", "x"), temporary), false, "dots resolved");
  assert.equal(inTemporaryFolder(path.join(root, "x"), path.dirname(root)), true, "the real temporary folder holds the root of this test");
  assert.equal(inTemporaryFolder(path.join(os.tmpdir(), "anything"), os.tmpdir()), true);
  if (process.platform === "win32") assert.equal(inTemporaryFolder(path.join(temporary, "Data").toUpperCase(), temporary.toLowerCase()), true, "Windows paths are the same whatever their case");
  // A way into the temporary folder through a junction or a link from outside it is still the temporary folder.
  const via = path.join(elsewhere, "via-link");
  await fs.symlink(path.join(temporary, "real"), via, "junction");
  assert.equal(inTemporaryFolder(path.join(via, "data"), temporary), true, "a junction/link into the temporary folder: its real path counts");
  assert.equal(inTemporaryFolder(path.join(temporary, "real"), path.join(via)), true, "and the temporary folder reached through one");
  assert.equal(inTemporaryFolder(path.join(elsewhere, "real", "data"), temporary), false);

  // ---------- borrowedHome: the environment's home against the account's own ----------
  const account = path.join(elsewhere, "real");
  assert.equal(borrowedHome({ home: account, account }), null, "the account's own home");
  assert.equal(borrowedHome({ home: path.join(elsewhere, "real", "h"), account }), path.join(elsewhere, "real", "h"), "a folder inside it is another");
  assert.equal(borrowedHome({ home: account, account: null }), null, "the system names none");
  if (process.platform === "win32") assert.equal(borrowedHome({ home: account.toUpperCase(), account }), null, "whatever its case");
  assert.ok(os.userInfo().homedir, "the system names the account's home whatever the environment says");
  const { stdout: said } = await promisify(execFile)(process.execPath, ["-e", "import(process.argv[1]).then(m => console.log(m.borrowedHome()))", new URL("../../src/shared/startup.mjs", import.meta.url).href],
    { env: { ...process.env, USERPROFILE: account, HOME: account } });
  assert.equal(said.trim(), account, "a process given another home by its environment has a borrowed one");

  // ---------- the real names, turned away from the temporary folder: a registry that must never be asked ----------
  const forbidden = async (program, args) => { throw new Error("the registry was asked: " + program + " " + args.join(" ")); };
  const warnings = [];
  const seen = (platform, extra = {}) => ({ platform, home: path.join(root, `guard-home-${platform}`), workspace: path.join(root, "文档"), cli, available: true, run: forbidden, borrowed: null, warn: line => warnings.push(line), env: {}, ...extra });
  for (const platform of ["win32", "darwin"]) {
    const home = path.join(root, `guard-home-${platform}`), data = path.join(root, `guard data ${platform}`);
    // The default names with the data folder in the system's temporary folder (os.tmpdir(), the real one: root is made in it).
    const guarded = createStartup(seen(platform, { data }));
    assert.deepEqual(await guarded.status(), { supported: true, available: false, enabled: false, requested: true }, `${platform}: not available, and says so`);
    warnings.length = 0;
    assert.deepEqual(await guarded.sync(), { supported: true, available: false, enabled: false, requested: true });
    await guarded.sync();
    assert.equal(warnings.length, 1, `${platform}: one warning line, not one for each start`);
    assert.match(warnings[0], /temporary/i, "the warning says why");
    assert.ok(warnings[0].includes(data), "and names the folder");
    assert.equal(await fs.stat(data).catch(() => null), null, `${platform}: no data folder, no launcher script made`);
    assert.equal(await fs.stat(path.join(home, "Library")).catch(() => null), null, `${platform}: no LaunchAgent made`);
    await assert.rejects(guarded.set(true), /temporary/i, `${platform}: enable is refused with the reason`);
    await assert.rejects(guarded.set(false), /temporary/i);
    assert.equal(JSON.stringify(await guarded.unregister()), JSON.stringify({ removed: false, supported: true, available: false, enabled: false, requested: true }), `${platform}: unregister takes nothing away and asks nothing`);
    assert.equal(await fs.stat(path.join(data, "startup.json")).catch(() => null), null, "the choice is not written either");
    // A launcher in the temporary folder is as dead as a data folder there: the same turning away, though the data folder is elsewhere.
    const launcherThere = createStartup(seen(platform, { data: path.join(elsewhere, `data-${platform}`), temporary: sibling, cli: path.join(sibling, "gallery.mjs") }));
    assert.equal((await launcherThere.status()).available, false, `${platform}: a launcher in the temporary folder`);
    // A name that is not a test's is the real one: the guard stays.
    for (const name of ["HeycysGallery", "Evil", "GalleryTest", "com.heycys.gallery"]) {
      const named = createStartup(seen(platform, { data, env: { GALLERY_AUTOSTART_NAME: name } }));
      assert.equal((await named.sync()).available, false, `${platform}: ${name} is no test's name: the guard stays`);
      await assert.rejects(named.set(true), /temporary/i);
    }
    // Nothing of the temporary folder: no guard, and the real names are the ones written (a registry that answers, never the real one).
    const wrote = [];
    let held = null;
    const answers = async (program, args) => {
      wrote.push(args.slice());
      if (args[0] === "query") { if (held === null) throw Object.assign(new Error("not found"), { code: 1 }); return { stdout: `    HeycysGallery    REG_SZ    ${held}\r\n` }; }
      if (args[0] === "add") held = args[args.indexOf("/d") + 1]; else held = null;
      return { stdout: "" };
    };
    const outside = path.join(sibling, `outside-${platform}`);
    const real = createStartup(seen(platform, { data: path.join(outside, "data"), home: path.join(outside, "home"), temporary, cli: path.join(elsewhere, "gallery.mjs"), run: answers }));
    assert.equal((await real.sync()).enabled, true, `${platform}: outside the temporary folder the real names register`);
    // The same folders with a home that is not the signed-in account's: a trial, wherever it is kept. The item is not read, let alone changed.
    warnings.length = 0;
    const lent = path.join(outside, "home");
    const trial = createStartup(seen(platform, { data: path.join(outside, "trial"), home: lent, temporary, cli: path.join(elsewhere, "gallery.mjs"), borrowed: lent }));
    assert.deepEqual(await trial.sync(), { supported: true, available: false, enabled: false, requested: true }, `${platform}: with a borrowed home nothing is registered`);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes(lent) && /home folder/.test(warnings[0]), "the warning says which home");
    await assert.rejects(trial.set(true), /home folder/);
    assert.equal((await trial.unregister()).removed, false);
    assert.equal(await fs.stat(path.join(outside, "trial")).catch(() => null), null, "no launcher script is written");
    if (platform === "win32") {
      assert.ok(wrote.every(args => args[args.indexOf("/v") + 1] === "HeycysGallery"), "on the real value name");
      assert.ok(wrote.some(args => args[0] === "add"));
      assert.equal((await real.unregister()).removed, true);
      assert.equal(held, null);
    } else {
      const label = path.join(outside, "home", "Library", "LaunchAgents", "com.heycys.gallery.plist");
      assert.ok((await fs.readFile(label, "utf8")).includes("<key>Label</key><string>com.heycys.gallery</string>"), "on the real label and file name");
      assert.equal((await real.unregister()).removed, true);
      assert.equal(await fs.stat(label).catch(() => null), null);
    }
    // Through a junction from outside into the temporary folder it is the temporary folder: turned away.
    const throughLink = createStartup(seen(platform, { data: path.join(via, `data-${platform}`), temporary, cli: path.join(elsewhere, "gallery.mjs") }));
    assert.equal((await throughLink.sync()).available, false, `${platform}: data reached through a link into the temporary folder`);
    // A registered item is not touched by a guarded Gallery: not changed, not removed, and the registry is not even read.
    const existing = path.join(home, "Library", "LaunchAgents", "com.heycys.gallery.plist");
    if (platform === "darwin") {
      await fs.mkdir(path.dirname(existing), { recursive: true });
      await fs.writeFile(existing, "somebody else's");
      const later = createStartup(seen(platform, { data }));
      await later.sync(); await later.unregister();
      assert.equal(await fs.readFile(existing, "utf8"), "somebody else's", "a registered LaunchAgent is left as it is");
    }
  }

  // ---------- the test's own name: the guard does not turn it away, and every place that reads or writes the item uses it ----------
  for (const platform of ["win32", "darwin"]) {
    const name = "GalleryTest-" + platform, data = path.join(root, `named data ${platform}`), home = path.join(root, `named home ${platform}`);
    const commands = [];
    let held = null;
    const fake = async (program, args) => {
      commands.push(args.slice());
      assert.equal(args[args.indexOf("/v") + 1], name, "the registry is asked about the test's name alone");
      if (args[0] === "query") { if (held === null) throw Object.assign(new Error("not found"), { code: 1 }); return { stdout: `    ${name}    REG_SZ    ${held}\r\n` }; }
      if (args[0] === "add") held = args[args.indexOf("/d") + 1]; else held = null;
      return { stdout: "" };
    };
    const named = createStartup({ platform, home, data, workspace: path.join(root, "文档"), cli, available: true, run: fake, warn: line => assert.fail("no warning for a test's name: " + line), env: { GALLERY_AUTOSTART_NAME: name } });
    assert.equal((await named.sync()).enabled, true, `${platform}: a test's name registers although the data folder is in the temporary folder`);
    const plistFile = path.join(home, "Library", "LaunchAgents", `${name}.plist`);
    if (platform === "win32") {
      assert.ok(held !== null && commands.some(args => args[0] === "add"));
      assert.match(await fs.readFile(path.join(data, "startup.js"), "utf8"), new RegExp(`"GALLERY_AUTOSTART_NAME"\\) = "${name}"`), "the launcher hands the name on: what it starts reads and writes the same item");
    } else {
      const text = await fs.readFile(plistFile, "utf8");
      assert.match(text, new RegExp(`<key>Label</key><string>${name}</string>`), "the label is the test's name, the file named after it");
      assert.match(text, new RegExp(`<key>GALLERY_AUTOSTART_NAME</key><string>${name}</string>`));
      assert.equal(await fs.stat(path.join(home, "Library", "LaunchAgents", "com.heycys.gallery.plist")).catch(() => null), null, "no file of the real name");
    }
    assert.equal((await named.status()).enabled, true);
    assert.equal((await named.unregister()).removed, true, `${platform}: unregister (the uninstaller's) finds and takes away the test's item`);
    assert.equal((await named.status()).enabled, false);
    assert.equal(platform === "win32" ? held : await fs.stat(plistFile).catch(() => null), null);
    await named.set(true); await named.set(false);
    assert.equal(platform === "win32" ? held : await fs.stat(plistFile).catch(() => null), null, `${platform}: set(false) took it away`);
  }
}

try {
  const home = path.join(root, "用户 & home"), data = path.join(home, "startup data");
  const cli = path.join(root, "fake gallery.mjs"), result = path.join(root, "launched.json");
  await fs.writeFile(cli, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(result)}, JSON.stringify({args:process.argv.slice(2),data:process.env.GALLERY_DATA_DIR,noBrowser:process.env.GALLERY_NO_BROWSER}));`);
  const options = { home, data, workspace: path.join(home, "文档"), cli, platform: "win32", available: true, run, env: testEnv };
  let manager = createStartup(options);
  assert.deepEqual(await manager.status(), { supported: true, available: true, enabled: false, requested: true });
  assert.equal((await manager.sync()).enabled, true, "first installed start enables login startup");
  assert.match(registered, /wscript\.exe/);
  assert.match(registered, /\/\/B/);
  calls = []; await manager.sync();
  assert.ok(calls.every(args => args[0] === "query"), "same registration is not rewritten on each start");
  const script = await fs.readFile(path.join(data, "startup.js"), "utf8");
  assert.doesNotMatch(script, /[^\x00-\x7f]/, "WSH source is code-page independent");
  if (process.platform === "win32") {
    await promisify(execFile)(path.join(process.env.SystemRoot, "System32", "wscript.exe"), ["//B", "//Nologo", path.join(data, "startup.js")], { windowsHide: true, timeout: 5000 });
    for (let end = Date.now() + 5000; !await fs.stat(result).catch(() => null) && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 25));
    assert.deepEqual(JSON.parse(await fs.readFile(result, "utf8")), { args: ["startup", "run"], data, noBrowser: "1" }, "real WSH launcher preserves Chinese/spaced paths and opens no browser");
  }
  await manager.set(false);
  manager = createStartup(options);
  assert.equal((await manager.sync()).enabled, false, "disabled choice survives a new process/update");
  assert.equal(registered, null);
  denied = true;
  await assert.rejects(manager.set(true), /access denied/);
  assert.equal((await manager.status()).enabled, false, "failed installation is never reported enabled");
  denied = false;
  assert.equal((await manager.sync()).enabled, true, "failed operation can be retried");
  await manager.set(false);

  const macOptions = { ...options, platform: "darwin", data: path.join(home, "mac-data"), workspace: "/Users/a & b/<docs>", run: () => { throw Error("no shell needed"); } };
  const mac = createStartup({ ...macOptions, node: "/usr/local/bin/node" });
  await mac.sync();
  const plist = path.join(home, "Library", "LaunchAgents", `${TEST}.plist`);
  const dom = new JSDOM(await fs.readFile(plist, "utf8"), { contentType: "text/xml" });
  const doc = dom.window.document;
  assert.equal(doc.querySelector("parsererror"), null);
  const values = [...doc.querySelectorAll("key")];
  assert.equal(values.find(node => node.textContent === "Label").nextElementSibling.textContent, TEST, "the LaunchAgent's label is the test's name");
  assert.equal(values.find(node => node.textContent === "RunAtLoad").nextElementSibling.tagName, "true");
  assert.equal(values.find(node => node.textContent === "AbandonProcessGroup").nextElementSibling.tagName, "true");
  assert.equal(values.find(node => node.textContent === "GALLERY_DEFAULT_WORKSPACE").nextElementSibling.textContent, "/Users/a & b/<docs>");
  assert.deepEqual([...values.find(node => node.textContent === "ProgramArguments").nextElementSibling.children].map(node => node.textContent), ["/usr/local/bin/node", cli, "startup", "run"]);
  dom.window.close();
  if (process.platform !== "win32") {
    const prefix = await fs.realpath(root);
    const node = path.join(prefix, "Cellar/node/22.13.0/bin/node"), link = path.join(prefix, "bin/node");
    await fs.mkdir(path.dirname(node), { recursive: true });
    await fs.mkdir(path.dirname(link), { recursive: true });
    await fs.writeFile(node, "");
    await fs.symlink(node, link);
    await createStartup({ ...macOptions, node }).sync();
    assert.ok((await fs.readFile(plist, "utf8")).includes(`<string>${link}</string>`), "keep the stable Node link across upgrades");
    await createStartup({ ...macOptions, node: node.replace("22.13.0", "22.14.0") }).sync();
    assert.ok((await fs.readFile(plist, "utf8")).includes("22.14.0/bin/node"), "ignore a link to a different Node");
  }
  await mac.set(false);
  assert.equal(await fs.stat(plist).catch(() => null), null);
  await mac.sync();
  assert.equal(await fs.stat(plist).catch(() => null), null);
  const source = createStartup({ ...options, data: path.join(root, "source"), available: false });
  await source.sync();
  assert.equal(await fs.stat(path.join(root, "source")).catch(() => null), null, "source/test startup writes nothing");
  await assert.rejects(source.set(true), /installed Gallery/);

  // ---------- the desktop app beside the npm package: one login item ----------
  // Who may register: an installed release that is the desktop app's or a global npm install; never a checkout, npx or
  // GALLERY_NO_AUTOSTART=1. The desktop app's item runs its own Node (resources/node) when it is there.
  const npmRoot = path.join(root, "npm prefix", "node_modules", "@heycys", "gallery");
  assert.deepEqual([
    startupAvailable({ release: true, distribution: "desktop", root: path.join(root, "Gallery", "resources", "gallery"), env: {} }),
    startupAvailable({ release: true, distribution: "npm", root: npmRoot, env: {} }),
    startupAvailable({ release: true, distribution: "npx", root: path.join(root, "_npx", "ab12", "node_modules", "@heycys", "gallery"), env: {} }),
    startupAvailable({ release: false, distribution: "dev", root, env: {} }),
    startupAvailable({ release: true, distribution: "npm", root: path.join(root, "release", "npm"), env: {} }),
    startupAvailable({ release: true, distribution: "desktop", root: path.join(root, "Gallery", "resources", "gallery"), env: { GALLERY_NO_AUTOSTART: "1" } }),
    startupAvailable({ release: true, distribution: "npm", root: npmRoot, env: { GALLERY_NO_AUTOSTART: "1" } }),
  ], [true, true, false, false, false, false, false], "who may register the login item");
  // A desktop app installed in a folder with spaces, Chinese and an ampersand (a Windows user's name may hold them), its release
  // marked "distribution": "desktop", its own Node beside it; the npm package's launcher elsewhere.
  const desktopAt = async (folder) => {
    const resources = path.join(folder, "resources");
    const cli = path.join(resources, "gallery", "bin", "gallery.mjs"), node = path.join(resources, "node", "node.exe");
    await fs.mkdir(path.dirname(cli), { recursive: true });
    await fs.mkdir(path.dirname(node), { recursive: true });
    await fs.writeFile(path.join(resources, "gallery", "release.json"), JSON.stringify({ version: "0.5.0", distribution: "desktop" }));
    await fs.writeFile(cli, "");
    await fs.writeFile(node, "");
    return { folder, cli, node, root: path.join(resources, "gallery") };
  };
  const desktop = await desktopAt(path.join(root, "Programs", "Gallery 桌面 & 版"));
  assert.equal(startupNode({ distribution: "desktop", root: desktop.root, platform: "win32", execPath: "C:\\other\\node.exe" }), desktop.node, "the desktop app's item runs its own Node");
  assert.equal(startupNode({ distribution: "desktop", root: path.join(root, "nowhere", "gallery"), platform: "win32", execPath: "C:\\other\\node.exe" }), "C:\\other\\node.exe", "no Node beside it: the one running");
  assert.equal(startupNode({ distribution: "npm", root: desktop.root, platform: "win32", execPath: "C:\\other\\node.exe" }), "C:\\other\\node.exe", "npm's runs the Node it runs on");
  const npmCli = path.join(npmRoot, "bin", "gallery.mjs"), npmNode = path.join(root, "npm prefix", "node.exe");
  // A command line as the item quotes it, read back (argvOf): spaces, Chinese, quotes and backslashes before a quote and at the end.
  assert.deepEqual(argvOf('"C:\\a b\\中文\\node.exe" "D:\\x\\\\" "say \\"hi\\"" plain'), ["C:\\a b\\中文\\node.exe", "D:\\x\\", 'say "hi"', "plain"]);
  for (const platform of ["win32", "darwin"]) {
    registered = null;
    const shared = { home: path.join(root, `home-${platform}`), data: path.join(root, `shared data ${platform}`), workspace: path.join(root, "文档"), platform, run, available: true, env: testEnv };
    const plistFile = path.join(shared.home, "Library", "LaunchAgents", `${TEST}.plist`);
    const item = async () => platform === "win32"
      ? (registered === null ? null : launchedBy({ script: await fs.readFile(argvOf(registered).at(-1), "utf8") }))
      : launchedBy({ plist: await fs.readFile(plistFile, "utf8").catch(() => null) });
    const ofDesktop = createStartup({ ...shared, distribution: "desktop", node: desktop.node, cli: desktop.cli });
    const ofNpm = createStartup({ ...shared, distribution: "npm", node: npmNode, cli: npmCli });
    // Rule 1: the desktop app's service writes the item to run its own Node and launcher, over the npm package's.
    assert.equal((await ofNpm.sync()).enabled, true);
    assert.deepEqual(await item(), { node: npmNode, cli: npmCli }, `${platform}: npm's item first`);
    assert.equal((await ofDesktop.sync()).enabled, true);
    assert.deepEqual(await item(), { node: desktop.node, cli: desktop.cli }, `${platform}: the desktop app's service makes the item its own`);
    // Rule 2: the npm package's service leaves an item that runs an installed desktop app as it is, and says it on.
    calls = [];
    const before = platform === "win32" ? await fs.readFile(path.join(shared.data, "startup.js"), "utf8") : await fs.readFile(plistFile, "utf8");
    assert.equal((await ofNpm.sync()).enabled, true, `${platform}: npm's service says the desktop app's item on`);
    assert.ok(calls.every((args) => args[0] === "query"), `${platform}: npm's service writes nothing over the desktop app's item`);
    assert.equal(platform === "win32" ? await fs.readFile(path.join(shared.data, "startup.js"), "utf8") : await fs.readFile(plistFile, "utf8"), before, `${platform}: the item untouched`);
    assert.deepEqual(await item(), { node: desktop.node, cli: desktop.cli });
    // The npm package's unregister leaves the desktop app's item (it runs another Gallery).
    assert.equal((await ofNpm.unregister()).removed, false, `${platform}: npm's unregister leaves the desktop app's item`);
    assert.deepEqual(await item(), { node: desktop.node, cli: desktop.cli });
    // Rule 3: the desktop app's uninstaller (gallery startup unregister) takes away its item, the user's choice kept; no service
    // writes it back until the npm package's next start, which registers its own.
    const unregistered = await ofDesktop.unregister();
    assert.deepEqual([unregistered.removed, unregistered.enabled, unregistered.requested], [true, false, true], `${platform}: the uninstaller takes the item away, the choice kept`);
    assert.equal(await item(), null);
    assert.equal(JSON.parse(await fs.readFile(path.join(shared.data, "startup.json"), "utf8").catch(() => "{}")).enabled ?? true, true, `${platform}: startup.json keeps the user's choice`);
    assert.deepEqual([(await ofDesktop.unregister()).removed], [false], "nothing to take away twice");
    assert.equal((await ofNpm.sync()).enabled, true);
    assert.deepEqual(await item(), { node: npmNode, cli: npmCli }, `${platform}: npm's next service registers its own`);
    assert.equal((await ofDesktop.unregister()).removed, false, `${platform}: the desktop app's uninstaller leaves npm's item`);
    assert.deepEqual(await item(), { node: npmNode, cli: npmCli });
    // A desktop app that is gone (uninstalled without its uninstaller: macOS's drag to the bin, a deleted folder): its item is
    // nobody's, and the npm package's next service makes it its own.
    await ofDesktop.sync();
    const gone = await desktopAt(path.join(root, `gone-${platform}`));
    const ofGone = createStartup({ ...shared, distribution: "desktop", node: gone.node, cli: gone.cli });
    await ofGone.sync();
    assert.deepEqual(await item(), { node: gone.node, cli: gone.cli });
    await fs.rm(gone.folder, { recursive: true });
    await ofNpm.sync();
    assert.deepEqual(await item(), { node: npmNode, cli: npmCli }, `${platform}: an item of a desktop app no longer there is taken over`);
    // Nor is a release only marked so taken for the desktop app (no Node beside it).
    const half = await desktopAt(path.join(root, `half-${platform}`));
    await createStartup({ ...shared, distribution: "desktop", node: half.node, cli: half.cli }).sync();
    await fs.rm(half.node);
    await ofNpm.sync();
    assert.deepEqual(await item(), { node: npmNode, cli: npmCli }, `${platform}: a desktop app without its Node is no desktop app`);
    // Disabled: the choice is everyone's; the desktop app's service registers nothing either.
    await ofNpm.set(false);
    assert.equal(await item(), null);
    assert.equal((await ofDesktop.sync()).enabled, false, `${platform}: disabled for the desktop app too`);
    assert.equal(await item(), null);
  }
  await guardAndNames();
  console.log("Checked login startup: Windows registration lifecycle and real hidden WSH launch, macOS plist semantics, persisted disable, errors and source isolation; one item beside the desktop app (its service writes its own, the npm package's leaves an installed desktop app's, the uninstaller's unregister takes its own away). macOS login itself requires a Mac. The names: only GalleryTest... is taken for a test's own (a login item and a LaunchAgent label), the real ones turned away from a data folder or launcher in the system's temporary folder and from a home that is not the signed-in account's (a registry that is never asked, a warning, no file), and from nowhere else.");
} finally { await fs.rm(root, { recursive: true, force: true }); }
