// Usage: npm run test:release
// The npm package as a user gets it (docs/testing.md, "Release smoke test"): built (npm run
// release:build), packed (npm pack), installed globally into a prefix of its own under the OS temp
// folder (npm install -g with that prefix and an npm cache of its own: nothing goes into the user's
// global folder or npm cache, nothing is fetched when every dependency is bundled), then run there from
// a folder of its own, on folders of its own (no workspace: GALLERY_DEFAULT_WORKSPACE names 我的文档, never made before the first
// command) and a port of 4241-4260, or of GALLERY_TEST_PORTS when set
// (GALLERY_PORT), the agents' homes, the update cache, the data folder and the asset folder of its own, with npm's registry's
// check off (GALLERY_NO_UPDATE_CHECK) but once: --version (and its check of a registry of its own, dist/update-fetch.mjs), a new
// user's first start (我的文档 made, every command on it), then list (我的文档 made), new <file> (its server started, Gallery's
// two block packs installed, 柔光风格 off), a document written as an Agent writes one (skills/gallery/references/example-report.html,
// the starter's head metas kept), check, export (its pictures lighter, --original-images), read (its default view, Markdown and
// outline, the file left as it is), duplicate <file> (5a-C), list, skill install --dir (the skill the package carries), open --no-browser, folder add of a
// second folder and a document in it, the server's routes, a page told of its document's change, set <file> told on the
// workbench's stream, the workbench and the document in Chrome or Edge (puppeteer, the repository's), a word typed in the page
// saved to its .html and one in the other folder's to its own, a custom block started, checked, listed and shown (gallery block,
// and gallery component, its other name), one of Gallery's own added from the package's packs/, their instances in a document,
// served and exported, a custom page with a card of Gallery's note (page new, add right after block add, a picture of its own
// served, page try, page check), the acceptance checks of an Agent doing what the user can (parity-acceptance.mjs: look, export
// formats, pages, packs, notes, status, revert, history and the --json of the lists), stop. The old workspaces' commands, gone in
// 0.5.0 (init, workspaces, link, copy, column, trash, and --workspace): each one line saying what to do instead, exit 1,
// nothing written. Since 0.5.5: move (a link to the file follows), search, settings, and a workbook made, written and read (new, cells, read --looks). Since 5a-C2 and 5a-E: export <file> --allow-images … --embeds-as-links (<name>-web.html), qa <file> (a line
// pointing to check, exit 1), import <file> --to <folder> (Markdown, Word, PDF) and into 我的文档, block try <file>. Since the media viewers' P5a, the PDF reader
// the package carries, in a frame of its chart sandbox, drawing two PDFs (pdf-reader-smoke.mjs). The installed package's files are listed with their hashes before
// and compared after: nothing is written there (on macOS and Linux it is also made read-only for the run). It prints what npm
// packed and installed, what the package depends on (npm ls --all) and how long the commands took.
// Exit 0 when everything held; else the first failure, the temporary folder kept to look at.
import assert from "node:assert/strict";
import { extensionsAcceptance } from './extensions-acceptance.mjs';
import { parityAcceptance } from './parity-acceptance.mjs';
import { sandboxSmoke } from './sandbox-smoke.mjs';
import { restartSmoke } from './restart-smoke.mjs';
import { pdfReaderSmoke } from './pdf-reader-smoke.mjs';
import { promisify } from "node:util";
import { execFile, execSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { AGENT_VARIABLES } from "../../src/cli/agent-skill.mjs";
import { createZip } from "../../src/transfer/zip.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { TEXT_LANGUAGE_NAMES } from "../../src/shared/surface-languages.mjs";
import { sweepStaleTemp } from "../sweep-temp.mjs";

const repository = path.resolve(import.meta.dirname, "..", "..");
// No process this starts keeps Node's compile cache (the release build's Vite: module.enableCompileCache(), an entry of about
// 14 MB a build in os.tmpdir()/node-compile-cache, never taken away; docs/testing.md "Temporary folders").
process.env.NODE_DISABLE_COMPILE_CACHE ||= "1";
sweepStaleTemp(); // what earlier runs left in the temporary folder (browser profiles and installs of killed runs)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-smoke-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;
// A PNG `width` × `height` of stripes, as a screenshot of text is (well over the 16 KB an export leaves as it is).
const widePng = (width, height) => {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      const ink = ((x >> 2) * 7 + (y >> 3) * 13) % 11 < 4;
      raw[at] = ink ? 40 : 250 - (x % 200);
      raw[at + 1] = ink ? 40 : 240 - (y % 180);
      raw[at + 2] = ink ? 47 : 230;
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([head, Buffer.from(type), data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
};
const times = [];
const timed = (what, ms) => times.push([what, ms]);
let server = null; // { pid } of the server started, stopped in the end whatever happened
let browser = null;

const until = async (test, what, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return;
  throw new Error(`not in ${ms} ms: ${what}`);
};
const free = (port) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once("error", () => resolve(false));
  probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
});

try {
  // ---------- build, pack, install ----------
  // GALLERY_SMOKE_REUSE=<a folder an earlier run kept>: its install taken as it is (no build, no pack, no install), for a
  // maintainer changing this test alone; never in a release's gate, which builds what it publishes.
  const reused = process.env.GALLERY_SMOKE_REUSE ? path.resolve(process.env.GALLERY_SMOKE_REUSE) : null;
  let packed;
  let prefix;
  if (reused) {
    prefix = path.join(reused, "prefix");
    const own = JSON.parse(fs.readFileSync(path.join(prefix, ...(process.platform === "win32" ? [] : ["lib"]), "node_modules", "@heycys", "gallery", "package.json"), "utf8"));
    packed = { name: own.name, version: own.version, filename: "(reused)", size: 0, unpackedSize: 0, entryCount: 0 };
    console.log(`GALLERY_SMOKE_REUSE: the install in ${prefix} (${own.version}), nothing built`);
  } else {
    const build = spawnSync(process.execPath, [path.join(repository, "src", "cli", "release-build.mjs")], { cwd: repository, encoding: "utf8" });
    assert.equal(build.status, 0, `release:build failed:\n${build.stdout}\n${build.stderr}`);
    process.stdout.write(build.stdout.split("\n").filter((line) => /^(release\/npm|npm pack)/.test(line)).map((line) => `${line}\n`).join(""));
    packed = JSON.parse(execSync(`npm pack --json --ignore-scripts --pack-destination "${temp}"`, { cwd: path.join(repository, "release", "npm"), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0];
    const tarball = path.join(temp, packed.filename);
    prefix = path.join(temp, "prefix");
    const installStarted = Date.now();
    execSync(`npm install -g --prefix "${prefix}" --cache "${path.join(temp, "npm-cache")}" --no-audit --no-fund --loglevel=error "${tarball}"`, { cwd: temp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    timed("npm install -g (the tarball)", Date.now() - installStarted);
  }
  const windows = process.platform === "win32";
  const installed = windows ? path.join(prefix, "node_modules", "@heycys", "gallery") : path.join(prefix, "lib", "node_modules", "@heycys", "gallery");
  const shim = windows ? path.join(prefix, "gallery.cmd") : path.join(prefix, "bin", "gallery");
  const bin = path.join(installed, "bin", "gallery.mjs");
  assert.ok(fs.existsSync(bin) && fs.existsSync(shim), `installed at ${installed}, its command at ${shim}`);
  const dependencies = reused ? "(reused)" : execSync(`npm ls -g --all --prefix "${prefix}"`, { cwd: temp, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

  // The package's files and their hashes, to see that nothing writes there; read-only where it can be.
  const filesOf = (directory) => fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name)).sort()
    .map((file) => `${path.relative(directory, file)} ${createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`);
  const before = filesOf(installed);
  const footprint = fs.readdirSync(prefix, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).reduce((sum, entry) => sum + fs.statSync(path.join(entry.parentPath, entry.name)).size, 0);
  if (!windows) execSync(`chmod -R a-w "${installed}"`);

  // ---------- the commands ----------
  // 我的文档 (the default folder) of the commands after the new user's first start: not there until the first command makes it.
  const mine = path.join(temp, "mine");
  const cwd = path.join(temp, "elsewhere"); // a folder of no package: nothing resolves the repository's node_modules
  fs.mkdirSync(cwd);
  // The ports of GALLERY_TEST_PORTS ("4270-4316") when set, as the unit and browser tests take theirs
  // (another run of the tests may hold 4241-4260).
  const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4241, 4260]).slice(1).map(Number);
  let port = null;
  for (let candidate = low; candidate <= high && port === null; candidate++) if (await free(candidate)) port = candidate;
  assert.ok(port, `a free port in ${low}-${high}`);
  // No command reads this user's skills or update cache, or asks npm (what gallery --version says after
  // the version): the agents' homes and the cache are the test's, the registry's check off but once, below, and nothing installed is
  // looked for outside them (GALLERY_INSTALLS_HOME: src/cli/skill-record.mjs installsHome).
  const env = {
    ...process.env, GALLERY_LANGUAGE: "zh", GALLERY_NO_AUTOSTART: "1", GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_PORT: String(port), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_AGENTS: "fake",
    GALLERY_NO_WELCOME: "1", // a page it opens meets no welcome tour (src/shared/welcome.mjs)
    GALLERY_INSTALLS_HOME: path.join(temp, "agents"), CLAUDE_CONFIG_DIR: path.join(temp, "agents", "claude"), CODEX_HOME: path.join(temp, "agents", "codex"), GALLERY_CACHE_DIR: path.join(temp, "cache"), GALLERY_NO_UPDATE_CHECK: "1",
    GALLERY_DATA_DIR: path.join(temp, "data"), // the folders' registry and what Gallery keeps: the test's, never the user's
    // The user's Gallery assets (~/.gallery: custom blocks, pages, extensions, 写作偏好) and the system's recycle bin the test's too,
    // never the user's.
    GALLERY_ASSETS_DIR: path.join(temp, "assets"), GALLERY_SYSTEM_TRASH: path.join(temp, "system-trash"),
  };
  // Where the user's global things are: custom blocks, pages and extensions in the asset folder.
  const assets = env.GALLERY_ASSETS_DIR;
  delete env.GALLERY_NO_PREVIEW;
  for (const name of Object.values(AGENT_VARIABLES).flat()) delete env[name]; // no Agent's, whoever runs this
  // A command as the user runs it (node and the package's bin: the shim is checked once below), timed.
  const gallery = (args, { expect = [0], name = `gallery ${args.join(" ")}` } = {}) => {
    const started = Date.now();
    const result = spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: "utf8", timeout: 240_000 });
    const ms = Date.now() - started;
    timed(name, ms);
    assert.ok(expect.includes(result.status), `${name}: exit ${result.status}\n${result.stdout}\n${result.stderr}`);
    return { ...result, ms, ended: Date.now() };
  };

  // --version three times (the first may wait for the system to scan new files): each is said.
  for (let run = 1; run <= 3; run++) assert.equal(gallery(["--version"], { name: `gallery --version (run ${run})` }).stdout.trim(), packed.version);
  const quick = spawnSync(process.execPath, ["-e", "0"], { cwd });
  const nodeStarted = Date.now();
  spawnSync(process.execPath, ["-e", "0"], { cwd });
  timed("node -e 0 (Node's own start, for comparison)", Date.now() - nodeStarted);
  assert.equal(quick.status, 0);
  const viaShim = Date.now();
  const shimmed = spawnSync(windows ? `"${shim}" --version` : shim, windows ? [] : ["--version"], { cwd, env, encoding: "utf8", shell: windows });
  timed("gallery --version (npm's command shim)", Date.now() - viaShim);
  assert.equal(shimmed.stdout.trim(), packed.version, shimmed.stderr);
  // gallery --version's check of the registry as the package runs it (dist/update-fetch.mjs, started
  // detached, found beside the chunk that starts it): with the check on and a registry of the test's own
  // that says a newer version, the first run prints the version alone and returns, the check writes the
  // cache, and the next run says the newer version with what to run.
  {
    const registry = http.createServer((request, response) => response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ name: packed.name, version: "99.0.0" })));
    await new Promise((resolve) => registry.listen(0, "127.0.0.1", resolve));
    // npm's settings and the machine's proxies left out (the check honours both), its .npmrc files the test's: none.
    const checkOn = {
      ...Object.fromEntries(Object.entries(env).filter(([key]) => !/^npm_config_|proxy/i.test(key))),
      GALLERY_NO_UPDATE_CHECK: "", CI: "", NO_UPDATE_NOTIFIER: "", GALLERY_REGISTRY: `http://127.0.0.1:${registry.address().port}/`,
      npm_config_userconfig: path.join(temp, "no-npmrc"), npm_config_globalconfig: path.join(temp, "no-npmrc"),
    };
    try {
      const first = spawnSync(process.execPath, [bin, "--version"], { cwd, env: checkOn, encoding: "utf8" });
      assert.deepEqual([first.status, first.stdout.trim(), first.stderr], [0, packed.version, ""]);
      const cacheFile = path.join(env.GALLERY_CACHE_DIR, "update-check.json");
      // --version claims the check in the cache as it starts it (checking); the check's answer replaces that.
      const answer = () => {
        try {
          return JSON.parse(fs.readFileSync(cacheFile, "utf8"));
        } catch {
          return null;
        }
      };
      await until(() => answer()?.latest === "99.0.0", "gallery --version's check of the registry wrote its answer to the cache");
      const second = spawnSync(process.execPath, [bin, "--version"], { cwd, env: checkOn, encoding: "utf8" });
      const lines = second.stdout.trim().split(/\r?\n/);
      assert.ok(lines.length === 2 && lines[0] === packed.version && lines[1].startsWith("新版本：npm 上有 Gallery 99.0.0，") && lines[1].includes("gallery update"), second.stdout + second.stderr);
      // The skill follows the gallery: an older Gallery skill in Claude Code's home (the test's) is brought
      // to this version by --version itself, from the package's skill/ (read-only where it can be), and
      // said; the 新版本 line's one question names it beside the command.
      const claudeSkill = path.join(env.CLAUDE_CONFIG_DIR, "skills", "gallery");
      fs.cpSync(path.join(installed, "skill"), claudeSkill, { recursive: true });
      const skillFile = path.join(claudeSkill, "SKILL.md");
      fs.chmodSync(skillFile, 0o644);
      fs.writeFileSync(skillFile, fs.readFileSync(skillFile, "utf8").replace(`This skill is Gallery ${packed.version}'s`, "This skill is Gallery 0.0.1's"));
      const check = await promisify(execFile)(process.execPath, [bin, "update", "--check", "--npm", "--json"], { cwd, env: checkOn });
      const status = JSON.parse(check.stdout);
      assert.deepEqual([status.action, status.target, status.current, status.latest], ["checked", "npm", packed.version, "99.0.0"]);
      assert.ok(fs.readFileSync(skillFile, "utf8").includes("Gallery 0.0.1's"), "check did not change the skill");
      const third = spawnSync(process.execPath, [bin, "--version"], { cwd, env: checkOn, encoding: "utf8" });
      const followed = third.stdout.trim().split(/\r?\n/);
      assert.deepEqual([followed.length, followed[0], followed[1], third.stderr], [3, packed.version, `技能：已把 ${claudeSkill} 从 Gallery 0.0.1 更新到 ${packed.version}（之后新开的 Agent 会话才读到新技能）`, ""], third.stdout + third.stderr);
      assert.equal(followed[2], lines[1]);
      assert.ok(fs.readFileSync(skillFile, "utf8").includes(`This skill is Gallery ${packed.version}'s`) && fs.readdirSync(path.dirname(claudeSkill)).join() === "gallery", "the package's skill, nothing left beside it");
      fs.writeFileSync(skillFile, fs.readFileSync(skillFile, "utf8").replace("This skill is Gallery " + packed.version + "'s", "This skill is Gallery 0.0.1's"));
      const sync = spawnSync(process.execPath, [bin, "update", "--sync-skills", "--json"], { cwd, env, encoding: "utf8" });
      assert.deepEqual(JSON.parse(sync.stdout).skills.updated, [claudeSkill], sync.stderr);
      fs.rmSync(env.CLAUDE_CONFIG_DIR, { recursive: true, force: true });
    } finally {
      registry.close();
    }
  }
  // ---------- a new user's first start (stage 4b) ----------
  // A data folder, an asset folder, a recycle bin and a documents folder of their own, none of them there yet: the first command an Agent runs finds 我的文档 made with its starter (src/server/default-folder.mjs,
  // at a command's first start as at a server's), gallery new "<我的文档>/<title>.html" starts the server, the sidebar shows 我的文档
  // alone, and every command after it lands in 我的文档, the asset folder or the data folder: nothing of a workspace (gallery.json,
  // .gallery/) is made anywhere but in Gallery's own, in its data folder. Stopped after, for the folders' part below.
  {
    const first = path.join(temp, "first");
    const mine = path.join(first, "Documents", "Gallery");
    const firstEnv = { ...env, GALLERY_DATA_DIR: path.join(first, "data"), GALLERY_ASSETS_DIR: path.join(first, "assets"), GALLERY_SYSTEM_TRASH: path.join(first, "system-trash"), GALLERY_DEFAULT_WORKSPACE: mine };
    const fresh = (args, { expect = [0], name = `gallery ${args.join(" ")} (a new user's)` } = {}) => {
      const started = Date.now();
      const result = spawnSync(process.execPath, [bin, ...args], { cwd, env: firstEnv, encoding: "utf8", timeout: 240_000 });
      timed(name, Date.now() - started);
      assert.ok(expect.includes(result.status), `${name}: exit ${result.status}\n${result.stdout}\n${result.stderr}`);
      return result;
    };
    const starter = path.join(mine, "开始使用 Gallery.html");
    const doc = path.join(mine, "冒烟测试.html");
    const listedFirst = fresh(["list"]).stdout;
    // (Since 5a-C its advice names a document by its path, gallery read <路径>: no slug anywhere.)
    assert.ok(listedFirst.includes(`我的文档：${mine}`) && listedFirst.includes("按路径交给命令") && !listedFirst.includes("<slug>") && fs.existsSync(starter), `我的文档 made by the first command, documents named by their paths:\n${listedFirst}`);
    const bySlug = fresh(["new", "smoke", "冒烟"], { expect: [1] });
    assert.ok(bySlug.stderr.includes(`gallery new "${path.join(mine, "新文档.html")}"`) && !fs.existsSync(path.join(first, "data", "workspace", "smoke")), `a slug makes nothing, the path said:\n${bySlug.stderr}`);
    const madeFirst = fresh(["new", doc, "冒烟测试"]);
    assert.ok(madeFirst.stdout.includes("新建了 Gallery 文档") && /#~fp-[a-z2-7]{26}\//.test(madeFirst.stdout) && fs.readFileSync(doc, "utf8").includes('name="gallery:format"'), madeFirst.stdout);
    const announced = JSON.parse(fs.readFileSync(path.join(first, "data", "server.json"), "utf8"));
    assert.ok(Number.isInteger(announced.port) && announced.port > 0, `server.json in its own data folder:\n${JSON.stringify(announced)}`);
    const firstOrigin = `http://127.0.0.1:${announced.port}`;
    const outline = await (await fetch(`${firstOrigin}/__gallery/workspace/outline`)).json();
    const folderColumns = outline.outline.groups.filter((group) => group.folder).map((group) => group.folder);
    assert.ok(folderColumns.length === 1 && folderColumns[0] === outline.folders.unified.default.id && outline.folders.unified.internal === true && outline.reports === undefined && JSON.stringify(Object.keys(outline.outline).sort()) === JSON.stringify(["groups", "version"]), `the sidebar: 我的文档 alone (the app host's outline its columns alone, 5a-A: no entry's facts, no tree):\n${JSON.stringify(outline.folders)}`);
    assert.ok(!fs.existsSync(path.join(first, "data", "workspace")), "no <data>/workspace made (G9, 5a-A)");
    assert.match(fresh(["check", doc]).stdout, /Checked 1 document: 1 passed/);
    assert.ok(fresh(["read", doc]).stdout.includes("# 冒烟测试"));
    assert.ok(fresh(["set", doc, "--title", "冒烟测试（改名）"]).stdout.startsWith("Set "));
    assert.ok(fresh(["history", doc]).stdout.includes("历史版本"));
    assert.ok(fresh(["notes", doc]).stdout.includes("没有批注"));
    assert.ok(fresh(["status", doc]).stdout.includes("Gallery 在运行"));
    const openedDoc = fresh(["open", doc, "--no-browser"]).stdout;
    assert.ok(/#~fp-[a-z2-7]{26}\//.test(openedDoc), `open of the file: its folder's address\n${openedDoc}`);
    const openedNone = fresh(["open", "--no-browser"]).stdout;
    assert.ok(openedNone.includes(`我的文档：${mine}`) && openedNone.includes(firstOrigin), `open of nothing: 我的文档 said, the workbench's address\n${openedNone}`);
    const offline = /交给用户（离线文件）：(.+)$/m.exec(fresh(["export", doc]).stdout)?.[1]?.trim();
    assert.ok(offline && fs.existsSync(offline) && offline.startsWith(path.join(first, "data")), `the offline file, in the data folder: ${offline}`);
    const listedAfter = fresh(["list"]).stdout;
    assert.ok(listedAfter.includes("「我的文档」") || listedAfter.includes("本地文件夹「我的文档」"), listedAfter);
    assert.ok(listedAfter.includes("冒烟测试.html") && listedAfter.includes("开始使用 Gallery.html"), listedAfter);
    // gallery init (the old workspaces', gone in 0.5.0): one line saying so, exit 1, nothing made.
    const init = fresh(["init"], { expect: [1] });
    assert.ok(init.stderr.trim().split(/\r?\n/).length === 1 && init.stderr.startsWith("gallery init 在 0.5.0 去掉了") && !init.stdout.trim(), `gallery init: one line, exit 1\n${init.stdout}\n${init.stderr}`);
    assert.ok(fresh(["block", "list"]).stdout.includes("gallery/metric"));
    fresh(["page", "new", "desk", "桌面"]);
    assert.ok(fs.existsSync(path.join(first, "assets", "pages", "desk", "page.html")), "a custom page in the asset folder");
    assert.ok(fresh(["skill", "install", "--dir", path.join(first, "skill")]).stdout.includes("Installed the Gallery skill"));
    // Nothing of a workspace made but Gallery's own, in its data folder (nor in the folder the commands ran in).
    const workspaceThings = [];
    const walk = (folder) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (full === path.join(first, "data")) continue;
        if (entry.name === "gallery.json" || entry.name === ".gallery") workspaceThings.push(full);
        else if (entry.isDirectory()) walk(full);
      }
    };
    walk(first);
    walk(cwd);
    assert.deepEqual(workspaceThings, [], "no gallery.json nor .gallery/ but in the data folder");
    assert.deepEqual(fs.readdirSync(mine).sort(), ["冒烟测试.html", "开始使用 Gallery.html"].sort(), "我的文档 holds its starter and the new document alone");
    fresh(["stop"]);
  }

  // ---------- the folders (no workspace) ----------
  // Every command names a document by its path (no slug): 我的文档 (GALLERY_DEFAULT_WORKSPACE, the test's) made by the first
  // command, the server started by gallery new, Gallery's two block packs installed as it starts (柔光风格 off).
  const listedMine = gallery(["list"]).stdout;
  assert.ok(listedMine.includes(`我的文档：${mine}`), listedMine);
  // The old workspaces' commands, gone in 0.5.0 (src/cli/usage.mjs RETIRED), and --workspace before any command: each one line
  // saying what to do instead, exit 1, nothing written in 我的文档.
  const mineBefore = fs.readdirSync(mine).sort().join("|");
  for (const args of [["init"], ["workspaces"], ["link", "add", "https://example.com"], ["copy", "a"], ["column", "list"], ["trash", "a"], ["--workspace", mine, "list"], ["list", "--workspace=x"]]) {
    const gone = gallery(args, { expect: [1] });
    const said = gone.stderr.trim();
    const named = args[0] === "list" || args[0] === "--workspace" ? "--workspace 在 0.5.0 去掉了" : `gallery ${args[0]} 在 0.5.0 去掉了`;
    assert.ok(said.split(/\r?\n/).length === 1 && said.startsWith(named) && said.includes("gallery migrate") && !gone.stdout.trim(), `gallery ${args.join(" ")}: one line, exit 1\n${gone.stdout}\n${gone.stderr}`);
  }
  assert.equal(fs.readdirSync(mine).sort().join("|"), mineBefore, "the commands gone wrote nothing");
  const smokeFile = path.join(mine, "冒烟测试.html");
  const made = gallery(["new", smokeFile, "冒烟测试"]);
  const userLine = /(http:\/\/127\.0\.0\.1:(\d+)\/#~(fp-[a-z2-7]{26})\/\S+)/.exec(made.stdout);
  const smokeId = /\/generated\/([a-z2-7]{26})\.html\?agent/.exec(made.stdout)?.[1];
  assert.ok(userLine && smokeId && Number(userLine[2]) === port, `gallery new <path>: the workbench's address and the file id\n${made.stdout}`);
  const mineId = userLine[3];
  const smokeLink = userLine[1];
  assert.ok(!/Opened it in|Not opened in a browser/.test(made.stdout), `gallery new opens no browser, and says nothing of one, without --open\n${made.stdout}`);
  const announcement = JSON.parse(fs.readFileSync(path.join(temp, "data", "server.json"), "utf8"));
  server = { pid: announcement.pid };
  assert.deepEqual([announcement.port, announcement.kind, announcement.version], [port, "cli", packed.version]);
  const log = fs.readFileSync(path.join(temp, "data", "logs", "server.log"), "utf8");
  const spawned = Date.parse(/\[([0-9T:.\-]+Z)\] gallery new /.exec(log)?.[1] ?? "");
  const listening = Date.parse(/\[gallery\] ([0-9T:.\-]+Z) listening/.exec(log)?.[1] ?? "");
  timed("server: started → listening (its log)", listening - spawned);
  timed("server: started → the document's page answered (gallery new waits for it)", made.ended - spawned);
  // Gallery's two block packs, installed from the package's packs/ (柔光风格 off: the data folder's settings.json).
  assert.ok(gallery(["block", "list"]).stdout.includes("gallery/metric") && fs.existsSync(path.join(assets, "components", "gallery", "pack.json")), "Gallery 风格 installed");
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.GALLERY_DATA_DIR, "settings.json"), "utf8")).components?.packs?.["gallery-soft"]?.enabled, false, "柔光风格 switched off (the data folder's settings.json)");
  // The file icon theme Gallery ships, imported from the package's assets/icon-themes/ as the server started, not in use.
  const iconThemes = JSON.parse(gallery(["icon-theme", "list", "--json"]).stdout);
  assert.deepEqual([iconThemes.current, iconThemes.themes.map((theme) => `${theme.id} ${theme.icons ?? ""}`.trim())], ["gallery", ["gallery", "material-icon-theme 1261"]], "Material Icon Theme imported, Gallery 原生 in use");

  // The document as an Agent writes it: the Agent's reference, every kind of block, a chart drawn with d3 (its types checked),
  // over the starter, the starter's head metas kept (gallery:format, its Native ID: the skill says to keep them) and its
  // pictures in the assets/ beside it.
  const example = fs.readFileSync(path.join(repository, "skills", "gallery", "references", "example-report.html"), "utf8");
  const starterText = fs.readFileSync(smokeFile, "utf8");
  const nativeId = /<meta name="gallery:id" content="([^"]+)"/.exec(starterText)?.[1];
  assert.ok(nativeId && starterText.includes('<meta name="gallery:format" content="1">'), starterText.slice(0, 600));
  fs.writeFileSync(smokeFile, example.replace(/(<meta charset="utf-8">)(\r?\n)/i, `$1$2  <meta name="gallery:format" content="1">$2  <meta name="gallery:id" content="${nativeId}">$2`).replace(/data-doc-id="[^"]*"/, `data-doc-id="${nativeId}"`));
  fs.mkdirSync(path.join(mine, "assets"), { recursive: true });
  fs.writeFileSync(path.join(mine, "assets", "picture.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
  fs.writeFileSync(path.join(mine, "assets", "data.csv"), "a,b\n1,2\n");
  fs.writeFileSync(path.join(mine, "assets", "embed.html"), "<p>embed</p>");
  const checked = gallery(["check", smokeFile]);
  assert.match(checked.stdout, /Checked 1 document: 1 passed/, checked.stdout);
  // Its offline file (gallery export <file>: the data folder's exports/ by default, --out a folder of the test's), its name the
  // file's (a number after it when taken: each export's path read from what it said).
  const exportsFolder = path.join(temp, "exports");
  const exportOf = (args) => {
    const said = gallery(["export", ...args]).stdout;
    const file = /交给用户（离线文件）：(.+)$/m.exec(said)?.[1]?.trim() ?? /^Exported (.+?) \(/m.exec(said)?.[1];
    assert.ok(file && fs.existsSync(file), `gallery export ${args.join(" ")}: the file it said\n${said}`);
    return { said, file };
  };
  const exported = exportOf([smokeFile]);
  assert.ok(exported.file.startsWith(path.join(temp, "data")) && fs.statSync(exported.file).size > 100_000, exported.said);
  // The export's options (src/cli/export.mjs exportFiles) by the installed command: its pictures drawn lighter by the user's browser
  // (the bundle's encodePicture, run in a page) and said under its Exported line, --original-images as they are; for another
  // platform (5a-C2: --allow-images, --embeds-as-links), pictures from an https source its policy lets in and the embeds written
  // as links, in a file of its own (<name>-web.html), the plain one still reaching nothing, its policy the same but that source; a
  // source that is no https origin refused (exit 2). The 1px picture made a 2000px one for it, then put back.
  const picture = path.join(mine, "assets", "picture.png");
  const small = fs.readFileSync(picture);
  const wide = widePng(2000, 600);
  fs.writeFileSync(picture, wide);
  const embedded = (file) => /<img src="data:(image\/\w+);base64,([^"]+)" alt="一张示意图"/.exec(fs.readFileSync(file, "utf8"));
  const lighter = exportOf([smokeFile, "--out", exportsFolder]);
  if (findBrowser()) assert.ok(embedded(lighter.file)?.[1] === "image/webp" && Buffer.from(embedded(lighter.file)[2], "base64").length < wide.length && /\n {2}pictures: \d+ of \d+ made lighter for the page/.test(lighter.said), lighter.said);
  else assert.ok(embedded(lighter.file)?.[1] === "image/png" && /no Chrome or Edge on this machine/.test(lighter.said), lighter.said);
  const web = exportOf([smokeFile, "--allow-images", "https://cdn.example.com", "--embeds-as-links", "--out", exportsFolder]);
  const webText = fs.readFileSync(web.file, "utf8");
  const plainText = fs.readFileSync(lighter.file, "utf8");
  const cards = (html) => (html.match(/<a\b[^>]*class="doc-bookmark-card"/g) ?? []).length;
  const frames = (html) => (html.match(/<iframe\b[^>]*class="doc-embed-frame"/g) ?? []).length;
  const policyOf = (html) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/i.exec(html)?.[1] ?? null;
  assert.ok(path.dirname(lighter.file) === exportsFolder && web.file === lighter.file.replace(/\.html$/, "-web.html"), `<name>-web.html beside the offline file (named by the title), never its name\n${lighter.file}\n${web.said}`);
  assert.ok(web.said.includes("  network: its pictures may load from https://cdn.example.com") && web.said.includes("交给用户（离线文件，可显示网络图片，嵌入块换成链接）"), web.said);
  assert.ok(frames(plainText) > 0 && frames(webText) === 0 && cards(webText) === cards(plainText) + frames(plainText), `each embed a link: ${frames(plainText)} frames, ${cards(plainText)} → ${cards(webText)} cards`);
  assert.ok(policyOf(plainText)?.includes("img-src data: blob:") && !plainText.includes("cdn.example.com"), "the plain export lets no picture in from the net");
  assert.equal(policyOf(webText), policyOf(plainText).replace("img-src data: blob:", "img-src data: blob: https://cdn.example.com"), "its policy the plain one's but that source");
  assert.equal(gallery(["export", smokeFile, "--allow-images", "https://cdn.example.com;script-src *", "--out", exportsFolder], { expect: [2] }).status, 2);
  assert.equal(gallery(["export", smokeFile, "--embeds-as-links", "--format", "markdown", "--out", exportsFolder], { expect: [2] }).status, 2, "for the offline HTML file alone");
  const original = exportOf([smokeFile, "--original-images", "--out", path.join(temp, "exports-original")]);
  assert.ok(embedded(original.file)?.[1] === "image/png" && Buffer.from(embedded(original.file)[2], "base64").equals(wide), "--original-images: the PNG as it is");
  fs.writeFileSync(picture, small);
  assert.ok(gallery(["list"]).stdout.includes("冒烟测试.html"));
  // The document as one reads it (gallery read <file>: the view in the command's own process, jsdom and the editor's modules
  // bundled): every block, a chart with its data and the tabs among them; the Markdown and the outline; the file left as it is.
  const handedIn = fs.readFileSync(smokeFile);
  const readView = gallery(["read", smokeFile]).stdout;
  assert.ok(readView.includes("┌─ 图形 · 图表 slope") && readView.includes("┌─ 选项卡区块「pages」") && /全部 \d+ 块都在上面，没有省略。\s*$/.test(readView), readView);
  assert.ok(gallery(["read", smokeFile, "--format", "markdown"]).stdout.startsWith("# "));
  assert.ok(gallery(["read", smokeFile, "--outline"]).stdout.includes("标题 11 个"));
  assert.ok(fs.readFileSync(smokeFile).equals(handedIn), "gallery read writes nothing");
  // gallery qa <file> (5a-C2): one line pointing to gallery check (which pictures the blocks new or changed), exit 1, nothing written.
  const qa = gallery(["qa", smokeFile], { expect: [1] });
  assert.ok(qa.stderr.trim() === `问题：gallery qa 不收文件（新加和改过的卡片、整体块由 gallery check 拍图给你看）：改用 gallery check ${/\s/.test(smokeFile) ? `"${smokeFile}"` : smokeFile}` && !qa.stdout.trim(), `${qa.stdout}\n${qa.stderr}`);
  assert.ok(fs.readFileSync(smokeFile).equals(handedIn), "gallery qa writes nothing");
  // 创建副本 by its path (gallery duplicate <file>, 5a-C): beside it in its folder, 副本 in its name, a Gallery document of a new
  // Native ID, its addresses said (the server runs), the original as it was.
  const duplicated = gallery(["duplicate", smokeFile]).stdout;
  const copyFile = /创建了副本：(.+?)（/.exec(duplicated)?.[1];
  const nativeIdOf = (text) => /<meta\s+name="gallery:id"\s+content="([^"]+)"/.exec(text)?.[1];
  assert.ok(copyFile && path.dirname(copyFile) === mine && path.basename(copyFile).includes("副本") && fs.existsSync(copyFile) && /\/generated\/[a-z2-7]{26}\.html\?agent/.test(duplicated), duplicated);
  assert.ok(nativeIdOf(fs.readFileSync(copyFile, "utf8")) && nativeIdOf(fs.readFileSync(copyFile, "utf8")) !== nativeIdOf(fs.readFileSync(smokeFile, "utf8")) && fs.readFileSync(smokeFile).equals(handedIn), "the copy a Native ID of its own, the original as it was");
  // The skill the package carries, written into a folder of the test's own (--dir: never an agent's
  // home), as the repository's skill:package makes it; a second run changes nothing.
  const skillTarget = path.join(temp, "skills", "gallery");
  const installedSkill = gallery(["skill", "install", "--dir", skillTarget]);
  assert.ok(installedSkill.stdout.includes(`Installed the Gallery skill ${packed.version}: ${skillTarget}`), installedSkill.stdout);
  const skillFiles = (directory) => fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort();
  assert.deepEqual(skillFiles(skillTarget), skillFiles(path.join(installed, "skill")), "the package's skill/, file for file");
  assert.ok(fs.readFileSync(path.join(skillTarget, "SKILL.md"), "utf8").includes(`npm i -g @heycys/gallery@^${packed.version}`), "its SKILL.md asks for this version's range");
  assert.ok(!fs.existsSync(path.join(skillTarget, "src")) && !fs.existsSync(path.join(skillTarget, "package.json")), "a thin skill");
  assert.ok(gallery(["skill", "install", "--dir", skillTarget]).stdout.includes("is installed already, unchanged"));
  const opened = gallery(["open", "--no-browser"]);
  assert.ok(opened.stdout.includes(`http://127.0.0.1:${port}/`) && !/started now/.test(opened.stdout), `open reuses the server:\n${opened.stdout}`);

  // A second folder (gallery folder add), reached through the same installed service: a document of the same name in it.
  const project = path.join(temp, "project");
  fs.mkdirSync(project);
  assert.ok(gallery(["folder", "add", project]).stdout.includes(project));
  const projectFile = path.join(project, "冒烟测试.html");
  const projectNew = gallery(["new", projectFile, "项目同名文档"]);
  const projectId = /#~(fp-[a-z2-7]{26})\//.exec(projectNew.stdout)?.[1];
  const projectDoc = /\/generated\/([a-z2-7]{26})\.html\?agent/.exec(projectNew.stdout)?.[1];
  assert.ok(projectId && projectDoc && projectId !== mineId, projectNew.stdout);
  fs.writeFileSync(projectFile, '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="viewport" content="width=device-width, initial-scale=1"><title>项目同名文档</title></head><body><main class="doc-page" data-doc-id="smoke"><header class="doc-header"><h1 class="doc-title">项目同名文档</h1></header><p>Project original words</p></main></body></html>');
  const sharedService = JSON.parse(fs.readFileSync(path.join(temp, 'data', 'server.json'), 'utf8'));
  assert.deepEqual([sharedService.pid, sharedService.port], [server.pid, port]);
  assert.deepEqual(fs.readdirSync(project).sort(), ["冒烟测试.html"], "nothing of Gallery's in the folder added");

  // ---------- the server ----------
  const origin = `http://127.0.0.1:${port}`;
  const get = async (pathname) => {
    const response = await fetch(origin + pathname);
    return { status: response.status, type: response.headers.get("content-type"), cache: response.headers.get("cache-control"), body: await response.text() };
  };
  const workbench = await get("/");
  assert.equal(workbench.status, 200);
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(workbench.body)?.[1];
  assert.ok(script, workbench.body);
  assert.deepEqual([(await get(script)).status, (await get(script)).cache], [200, "max-age=31536000, immutable"]);
  const smokePage = `/~${mineId}/generated/${smokeId}.html`;
  const page = await get(smokePage);
  assert.equal(page.status, 200);
  const editor = /\/__gallery\/edit\/v\/[a-f0-9]{16}\/src\/editor\/page\/editor\.mjs/.exec(page.body)?.[0];
  const kit = /\/kit\/runtime\.js\?v=[a-f0-9]{16}/.exec(page.body)?.[0];
  assert.ok(editor && kit, "the page names the editor and the kit by their stamps");
  for (const [pathname, type, cache] of [[editor, "text/javascript", "immutable"], [kit, "text/javascript", "immutable"], ["/kit/runtime.js", "text/javascript", "no-cache"], ["/vendor/katex/fonts/KaTeX_Main-Regular.woff2", "font/woff2", "no-cache"], ["/vendor/d3.v7.9.0.min.js", "text/javascript", "no-cache"], ["/__gallery/workspace/info", "application/json", "no-store"]]) {
    const answer = await get(pathname);
    assert.ok(answer.status === 200 && answer.type.startsWith(type) && answer.cache.includes(cache), `${pathname}: ${answer.status} ${answer.type} ${answer.cache}`);
  }
  // The text surface (MF-3; docs/render.md "The text surface"): a folder's .txt and .json pages name the package's kit/surface/
  // entry by its stamp (release.json's), which the server serves from the package with its chunks and a language's (no network:
  // every import of them a file of kit/surface/); the notices hold CodeMirror's.
  {
    const texts = path.join(temp, "texts");
    fs.mkdirSync(texts);
    fs.writeFileSync(path.join(texts, "笔记.txt"), "第一行\r\n第二行\r\n");
    fs.writeFileSync(path.join(texts, "配置.json"), '{ "a": 1 }\n');
    fs.writeFileSync(path.join(texts, "ci.yaml"), "name: ci\nsteps:\n  - build\n");
    const added = gallery(["folder", "add", texts]).stdout;
    const textsId = /（(fp-[a-z2-7]{26})）/.exec(added)?.[1];
    assert.ok(textsId, added);
    // Its files' ids are the server's once its runtime of the folder has read it (the sidebar's tree asks it to, as here).
    let listed = [];
    const tree = await get(`/~${textsId}/__gallery/folder/tree?dir=`);
    assert.equal(tree.status, 200, tree.body.slice(0, 300));
    await until(() => {
      listed = JSON.parse(gallery(["list", "--folder", textsId, "--json"]).stdout).folders[0].documents;
      return listed.length === 3 && listed.every((each) => each.doc);
    }, "the text folder's ids (gallery list --folder)").catch((error) => {
      throw new Error(`${error.message}: ${JSON.stringify(listed)}\n${tree.body.slice(0, 600)}`);
    });
    const idOf = (name) => listed.find((each) => each.path === name)?.doc;
    const stamps = JSON.parse(fs.readFileSync(path.join(installed, "release.json"), "utf8")).stamps;
    assert.match(stamps.surface ?? "", /^[a-f0-9]{16}$/, "release.json stamps kit/surface/");
    const configOf = (body) => JSON.parse(/id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(body)?.[1] ?? "null");
    const textPage = await get(`/~${textsId}/generated/${idOf("笔记.txt")}.html`);
    const textConfig = configOf(textPage.body);
    assert.ok(textPage.status === 200 && textConfig?.editable === true && textConfig.text === "第一行\r\n第二行\r\n", `a .txt's page, editable, its text as it is: ${textPage.status} ${JSON.stringify(textConfig)?.slice(0, 300)}`);
    assert.equal(textConfig.surface, `/kit/surface/surface.js?v=${stamps.surface}`, "the surface by the release's stamp");
    assert.ok(!textPage.body.replace(/<script[^>]*id="gallery-data"[^>]*>[\s\S]*?<\/script>/, "").includes("第二行"), "no word of the file in the markup but its data");
    const jsonConfig = configOf((await get(`/~${textsId}/generated/${idOf("配置.json")}.html`)).body);
    assert.deepEqual([jsonConfig?.editable, jsonConfig?.language], [true, "lang-json"], "a .json's page: its text edits (0.5.0's tiers, src/shared/text-tiers.mjs textAbilities: up to 20 MB), its language JSON's chunk");
    // A YAML's outline (MF-8): read by the package's own worker (dist/yaml-outline-worker.mjs, started beside the chunk that names
    // it: MF-8's recheck), answered of the file's bytes.
    assert.ok(fs.existsSync(path.join(installed, "dist", "yaml-outline-worker.mjs")), "dist/yaml-outline-worker.mjs in the package");
    // The embed's SDK (docs/folders.md "The SDK"): its parts in embed/, each standing alone; its Node side finding this server
    // (the data folder's record, its about's host.protocols); the in-process service, of a folder of its own, serving a panel.
    {
      const embedDir = path.join(installed, "embed");
      for (const name of ["client.mjs", "client.d.mts", "host.mjs", "protocol.schema.json", "service.mjs"]) assert.ok(fs.existsSync(path.join(embedDir, name)), `embed/${name} in the package`);
      assert.ok(!/^\s*import[\s{*"']/m.test(fs.readFileSync(path.join(embedDir, "client.mjs"), "utf8")), "embed/client.mjs imports nothing");
      assert.ok(!/^\s*import\b/m.test(fs.readFileSync(path.join(embedDir, "client.d.mts"), "utf8")), "embed/client.d.mts names no other file");
      const client = await import(pathToFileURL(path.join(embedDir, "client.mjs")).href);
      assert.deepEqual(["connectPanel", "createDocuments", "createPanelPool", "quoteAsText", "linesForLf"].map((name) => typeof client[name]), Array(5).fill("function"), "embed/client.mjs");
      const schema = JSON.parse(fs.readFileSync(path.join(embedDir, "protocol.schema.json"), "utf8"));
      assert.ok(schema.$schema === "https://json-schema.org/draft/2020-12/schema" && schema.$defs["host.hello"] && schema.$defs["page.ready"], "embed/protocol.schema.json");
      const hostSide = await import(pathToFileURL(path.join(embedDir, "host.mjs")).href);
      const found = await hostSide.findGallery({ data: path.join(temp, "data") });
      assert.ok(found.ok && found.port === port && found.protocols.includes(2), `embed/host.mjs findGallery: ${JSON.stringify(found)}`);
      const { createEmbedService } = await import(pathToFileURL(path.join(embedDir, "service.mjs")).href);
      const own = path.join(temp, "embed-service");
      const service = await createEmbedService({ data: own, logger: { warn() {} } });
      const words = Buffer.from("# 嵌入\n\n一段。\n");
      const sha256 = createHash("sha256").update(words).digest("hex");
      const put = await service.snapshot({ artifact: { id: "smoke", sha256 }, path: "嵌入.md", source: new Uint8Array(words) });
      const granted = put.ok ? await service.grant({ workspace: "smoke", doc: { provider: "snapshot", id: put.snapshot }, actions: ["view"], origin: "http://127.0.0.1:5173" }) : put;
      const panel = granted.ok ? await service.panel({ grant: granted.grant.id }) : granted;
      assert.ok(panel.ok, `embed/service.mjs: ${JSON.stringify(panel)}`);
      const shown = await fetch(panel.addresses.rendered, { headers: { "Sec-Fetch-Dest": "iframe" } });
      assert.ok(shown.status === 200 && (await shown.text()).includes("嵌入"), `the in-process service's panel: ${shown.status}`);
      await service.close();
      assert.ok(!fs.existsSync(path.join(own, "folders.json")), "the in-process service keeps no folders");
    }
    const { token } = JSON.parse((await get("/__gallery/workspace/info")).body);
    const outlined = await fetch(`${origin}/~${textsId}/__gallery/folder/text-outline`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: idOf("ci.yaml") }) });
    const outline = await outlined.json().catch(() => null);
    assert.ok(outlined.status === 200 && outline?.over === null && outline.checked === true && JSON.stringify(outline.rows?.map((row) => row.label)) === JSON.stringify(["name", "steps", ""]), `a YAML's outline from the installed package: ${outlined.status} ${JSON.stringify(outline)?.slice(0, 400)}`);
    const fetched = new Set();
    const load = async (pathname) => {
      if (fetched.has(pathname)) return;
      fetched.add(pathname);
      const answer = await get(pathname);
      assert.ok(answer.status === 200 && answer.type.startsWith("text/javascript"), `${pathname}: ${answer.status} ${answer.type}`);
      // A module's specifier after from or import (not a word of a language's data: CSS's "@import", JavaScript's snippets, SQL's keywords).
      const imports = [...answer.body.matchAll(/(?:^|[^\w$.])(?:from|import)\s*\(?\s*["']([@\w./-]+)["']/g)].map((match) => match[1]);
      for (const spec of imports) {
        assert.ok(spec.startsWith("./"), `${pathname} imports ${spec}: only files of kit/surface/`);
        await load(new URL(spec, `http://x${pathname}`).pathname);
      }
    };
    await load(new URL(textConfig.surface, origin).pathname + "");
    // Every language chunk of the table (src/shared/surface-languages.mjs), each with the chunks it imports.
    for (const language of TEXT_LANGUAGE_NAMES) await load(`/kit/surface/${language}.js`);
    assert.ok(fetched.size >= 4 + TEXT_LANGUAGE_NAMES.length, `the entry, its chunks and the languages: ${[...fetched].join(", ")}`);
    const notices = fs.readFileSync(path.join(installed, "THIRD-PARTY-NOTICES.md"), "utf8");
    for (const name of ["@codemirror/state", "@codemirror/view", "@codemirror/lang-json", "@codemirror/lang-yaml", "@codemirror/lang-markdown", "@codemirror/lang-javascript", "@codemirror/legacy-modes", "@lezer/common"]) assert.ok(notices.includes(name), `THIRD-PARTY-NOTICES.md names ${name}`);
    assert.equal(gallery(["folder", "remove", textsId]).status, 0);
  }
  // A plain page's words changed where they stand (docs/folders.md "Words changed where they stand"): the package's worker
  // (dist/web-parse.mjs, started by the bundled parse pool) finds the words' target in the page, and a text written through the
  // live route lands in the file, its markup as it was.
  {
    const pages = path.join(temp, "pages");
    fs.mkdirSync(pages);
    const written = '<!doctype html><html><head><meta charset="utf-8"><title>页</title></head><body><h1 onclick="x()">原来的字</h1><script>x()</script></body></html>\n';
    fs.writeFileSync(path.join(pages, "页.html"), written);
    const added = gallery(["folder", "add", pages]).stdout;
    const pagesId = /（(fp-[a-z2-7]{26})）/.exec(added)?.[1];
    assert.ok(pagesId, added);
    let listed = [];
    assert.equal((await get(`/~${pagesId}/__gallery/folder/tree?dir=`)).status, 200);
    await until(() => {
      listed = JSON.parse(gallery(["list", "--folder", pagesId, "--json"]).stdout).folders[0].documents;
      return listed.length === 1 && listed[0].doc;
    }, "the page folder's id (gallery list --folder)");
    const pageDoc = listed[0].doc;
    const host = await get(`/~${pagesId}/generated/${pageDoc}.html`);
    const hostConfig = JSON.parse(/id="gallery-web">([^<]*)</.exec(host.body)?.[1] ?? "null");
    assert.ok(host.status === 200 && typeof hostConfig?.edit?.token === "string", `the host page offers the edit: ${host.status} ${JSON.stringify(hostConfig)?.slice(0, 200)}`);
    const route = async (body) => {
      const response = await fetch(`${origin}/~${pagesId}/__gallery/folder/web-edit`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": hostConfig.edit.token }, body: JSON.stringify({ slug: pageDoc, ...body }) });
      return { status: response.status, body: await response.json() };
    };
    const target = await route({ action: "target", shown: hostConfig.notes.version, anchor: { quote: "原来的字", prefix: "", suffix: "", hint: { occurrence: 0, of: 1, rival: -1, reach: -1, path: [["h1", 0]] } } });
    assert.ok(target.status === 200 && target.body.target?.editable === true && Number.isSafeInteger(target.body.target.ordinal), `its target found in the package's worker: ${JSON.stringify(target)}`);
    const wrote = await route({ action: "write", version: target.body.version, request: "release-0001", edits: [{ op: "text", ordinal: target.body.target.ordinal, before: "原来的字", after: "改过的字" }] });
    assert.ok(wrote.body.wrote === true, `written: ${JSON.stringify(wrote)}`);
    assert.equal(fs.readFileSync(path.join(pages, "页.html"), "utf8"), written.replace("原来的字", "改过的字"), "those words alone");
    assert.equal((await route({ action: "open" })).status, 400, "the old edit mode's session: gone");
    assert.equal(gallery(["folder", "remove", pagesId]).status, 0);
  }
  // A Markdown file read in the package's worker (md-parse-bound; docs/folders.md "A file too costly to read": dist/markdown-worker.mjs,
  // started by the bundled adapter): gallery read and gallery check of its path, and the server's page of it, its words there.
  {
    const notes = path.join(temp, "md-notes");
    fs.mkdirSync(notes);
    const note = path.join(notes, "记.md");
    fs.writeFileSync(note, "# 记\n\n一段 **粗** 的字。\n\n- 一\n- 二\n");
    const read = gallery(["read", note, "--format", "markdown"]);
    assert.ok(read.stdout.includes("一段 **粗** 的字。") && !read.stdout.includes("提示："), `gallery read: ${read.stdout.slice(0, 300)}`);
    gallery(["check", note]);
    const added = gallery(["folder", "add", notes]).stdout;
    const notesId = /（(fp-[a-z2-7]{26})）/.exec(added)?.[1];
    assert.ok(notesId, added);
    // Its file's id is the server's once its runtime of the folder has read it (the sidebar's tree asks it to, as the text folder's above).
    const tree = await get(`/~${notesId}/__gallery/folder/tree?dir=`);
    assert.equal(tree.status, 200, tree.body.slice(0, 300));
    let listed = [];
    await until(() => {
      listed = JSON.parse(gallery(["list", "--folder", notesId, "--json"]).stdout).folders[0].documents;
      return listed.length === 1 && listed[0].doc;
    }, "the notes folder's id (gallery list --folder)");
    const shown = await get(`/~${notesId}/generated/${listed[0].doc}.html`);
    assert.ok(shown.status === 200 && shown.body.includes("一段") && shown.body.includes("<strong") && !shown.body.includes("md-costly"), `the server's page of it: ${shown.status} ${shown.body.slice(0, 200)}`);
    // 搜索文档 in the package's worker (dist/search-worker.mjs, started by the bundled server): words of three characters and more, and one alone.
    for (const words of ["的字。", "粗"]) await until(async () => {
      const answer = JSON.parse((await get(`/__gallery/workspace/search?q=${encodeURIComponent(words)}`)).body);
      return !answer.pending && !answer.named && answer.results.some((result) => result.doc?.folder === notesId && result.count === 1);
    }, `the search of ${words}`);
    assert.ok(fs.readdirSync(path.join(env.GALLERY_DATA_DIR, "cache", "search")).some((name) => name.endsWith(".db")), "what the search keeps, in the data folder");
    // Its 批注 (md-notes-cli): one made by the folder's route (as the page makes it), listed by gallery notes at its line of the .md, the
    // file's bytes as they were.
    assert.ok(gallery(["notes", note]).stdout.includes("没有批注"), "gallery notes of a Markdown file: none yet");
    const paragraph = JSON.parse(gallery(["read", note, "--format", "json"]).stdout).blocks.find((block) => block.line === 3);
    assert.ok(paragraph?.id, "the paragraph's id");
    const bytesBefore = fs.readFileSync(note);
    const noted = await fetch(`${origin}/~${notesId}/__gallery/edit/annotations`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": JSON.parse((await get("/__gallery/workspace/info")).body).token }, body: JSON.stringify({ slug: listed[0].doc, put: { id: "smoke001", text: "改成斜体", anchor: { kind: "blocks", blocks: [paragraph.id], quote: "一段 粗 的字。" } } }) });
    assert.equal(noted.status, 200, "a note made on a Markdown file");
    const saidNotes = gallery(["notes", note]).stdout;
    assert.ok(saidNotes.includes("源码：第 3 行（整块）") && saidNotes.includes("建议：改成斜体"), `gallery notes of a Markdown file: its line: ${saidNotes}`);
    assert.ok(JSON.parse(gallery(["notes", note, "--json"]).stdout).notes[0]?.lines?.start === 3, "--json's lines");
    assert.ok(fs.readFileSync(note).equals(bytesBefore), "the .md as it was");
    assert.equal(gallery(["folder", "remove", notesId]).status, 0);
  }
  // What an Agent does for the user since 0.5.5, by the installed command: a note moved and renamed with the link to it, its words found
  // where it is now, a setting changed and put back, a workbook made, written (words, a formula, a look, a width, a sheet) and read.
  {
    const files = path.join(temp, "agent-files");
    fs.mkdirSync(files);
    fs.writeFileSync(path.join(files, "甲.md"), "# 甲\n\n见 [乙](乙.md)。\n");
    fs.writeFileSync(path.join(files, "乙.md"), "# 乙\n\n只有这里写着青花瓷。\n");
    const filesId = /（(fp-[a-z2-7]{26})）/.exec(gallery(["folder", "add", files]).stdout)?.[1];
    assert.ok(filesId, "the folder of an Agent's files");
    const moved = path.join(files, "资料", "丙.md");
    const saidMove = gallery(["move", path.join(files, "乙.md"), moved]).stdout;
    assert.ok(saidMove.includes("甲.md") && fs.existsSync(moved) && !fs.existsSync(path.join(files, "乙.md")), `gallery move: ${saidMove}`);
    assert.equal(fs.readFileSync(path.join(files, "甲.md"), "utf8"), "# 甲\n\n见 [乙](资料/丙.md)。\n", "the link to it follows");
    await until(() => {
      const { documents } = JSON.parse(gallery(["search", "青花瓷", "--json"]).stdout);
      return documents.length === 1 && path.basename(documents[0].file) === "丙.md" && documents[0].count === 1;
    }, "gallery search: the note where it is now");
    const limit = () => JSON.parse(gallery(["settings", "--json"]).stdout).settings.find(({ key }) => key === "recent-limit").value;
    const limitBefore = limit();
    gallery(["settings", "recent-limit=7"]);
    assert.equal(limit(), "7", "gallery settings <key>=<value>");
    gallery(["settings", `recent-limit=${limitBefore}`]);
    assert.equal(limit(), limitBefore, "and back");
    const book = path.join(files, "预算.xlsx");
    gallery(["new", book]);
    const wrote = gallery(["cells", book, "--set", "A1=3", "--set", "A2=4", "--set", "A3==SUM(A1:A2)", "--look", "A3=bold fill:blue", "--width", "A=20", "--add-sheet", "汇总"]).stdout;
    assert.ok(wrote.includes("Sheet1!A3 = 7") && wrote.includes("汇总"), `gallery cells: ${wrote}`);
    const looked = gallery(["read", book, "--looks"]).stdout;
    assert.ok(/3 │ 7/.test(looked) && looked.includes("Sheet1!A3=bold fill:blue") && looked.includes("Sheet1!A=20") && looked.includes("2. 汇总"), `gallery read --looks: ${looked}`);
    assert.equal(gallery(["folder", "remove", filesId]).status, 0);
  }
  // A stream read until `ends` (its text so far) holds, then closed.
  const heardUntil = async (address, ends, what, act) => {
    const reader = (await fetch(`${origin}${address}`)).body.getReader();
    let heard = "";
    const listen = (async () => {
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ done: true }));
        if (done) return;
        heard += new TextDecoder().decode(value);
      }
    })();
    await until(() => heard.includes("retry:"), `${what}: the stream opened`);
    const before = heard.length;
    await act();
    await until(() => ends(heard.slice(before)), what);
    await reader.cancel().catch(() => {});
    await listen;
    return heard.slice(before);
  };
  // A page told of its document's change (the folder's watcher, then the page's events channel).
  await heardUntil(`/~${mineId}/__gallery/events?slug=${smokeId}`, (told) => /data: report [a-f0-9]+/.test(told), "the page told of its document's change", async () => {
    fs.writeFileSync(smokeFile, fs.readFileSync(smokeFile, "utf8").replace("</main>", "  <p>一段 Agent 加的话。</p>\n  </main>"));
  });
  // gallery set <file> written through the server, the workbench told on its stream; its title and icon in the file.
  const setTold = await heardUntil("/__gallery/events?workspace", (told) => /^data: \S+/m.test(told), "gallery set told the workbench", async () => {
    assert.ok(gallery(["set", projectFile, "--title", "改名的项目文档", "--icon", "📊"]).stdout.startsWith("Set "));
  });
  const renamed = fs.readFileSync(projectFile, "utf8");
  assert.ok(renamed.includes("改名的项目文档") && renamed.includes("📊"), `${setTold}\n${renamed}`);

  // ---------- in the browser ----------
  const executablePath = findBrowser();
  // Install and enable a workbench/backend extension using the installed CLI and service.
  const extensionSource = path.join(temp, 'smoke-extension');
  fs.mkdirSync(extensionSource);
  fs.writeFileSync(path.join(extensionSource, 'extension.json'), JSON.stringify({ id:'smoke-extension', workbench:{script:'workbench.js'}, server:{command:['node','server.mjs']}, agent:'AGENT.md' }));
  fs.writeFileSync(path.join(extensionSource, 'AGENT.md'), 'Use /status to read this extension status.');
  fs.writeFileSync(path.join(extensionSource, 'workbench.js'), "export function activate(api){const b=document.createElement('button');b.id='smoke-extension-button';b.textContent='Extension smoke';api.slot('topbar-end').append(b);return ()=>b.remove();}");
  fs.writeFileSync(path.join(extensionSource, 'server.mjs'), "import http from 'node:http';http.createServer((req,res)=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({pid:process.pid,path:req.url}))).listen(Number(process.env.GALLERY_EXTENSION_PORT),process.env.GALLERY_EXTENSION_HOST);");
  gallery(['extension', 'install', extensionSource]);
  assert.ok(gallery(['extension','list']).stdout.includes(path.join(assets, 'extensions','smoke-extension','AGENT.md')));
  const info = JSON.parse((await get('/__gallery/workspace/info')).body);
  const capability = JSON.parse((await get('/__gallery/extensions')).body).extensions.find(item=>item.id==='smoke-extension');
  assert.equal(capability.enabled, false);
  const enabled = await fetch(origin+'/__gallery/extensions', {method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Gallery-Token':info.token},body:JSON.stringify({id:capability.id,revision:capability.manifest.revision,enabled:true,confirmed:true})});
  assert.equal(enabled.status,200);
  const backend = await fetch(origin+'/__gallery/extensions/smoke-extension/api/status', {headers:{Origin:origin,'X-Gallery-Token':info.token}});
  assert.equal(backend.status,200);const extensionPid=(await backend.json()).pid;
  await extensionsAcceptance({ gallery, origin, token: info.token, workspace: mine, temp, assets });
  await sandboxSmoke({ bin, temp, env, origin, executablePath });
  let typed = false;
  if (executablePath) {
    const { default: puppeteer } = await import("puppeteer-core");
    browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-first-run", "--no-default-browser-check", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])] });
    const errors = [];
    const tab = await browser.newPage();
    tab.on("pageerror", (error) => errors.push(error.message));
    const workbenchStarted = Date.now();
    await tab.goto(smokeLink, { waitUntil: "load" });
    await tab.waitForFunction(() => document.querySelector("iframe")?.contentDocument?.querySelector("[data-doc-ready]"), { timeout: 30000 });
    timed("the workbench with the document open (Chrome/Edge)", Date.now() - workbenchStarted);
    await tab.waitForSelector("#smoke-extension-button", {timeout:15000});
    await tab.goto(`${origin}${smokePage}`, { waitUntil: "load" });
    await tab.waitForSelector("[data-doc-ready]", { timeout: 15000 });
    await tab.waitForSelector("html[data-ge-editing][data-ge-save]", { timeout: 15000 });
    await sleep(200);
    const placed = await tab.evaluate(() => {
      const host = [...document.querySelectorAll("[data-ge-block]")].find((node) => node.tagName === "P" && node.textContent.includes("一段 Agent 加的话") && node.getClientRects().length > 0);
      if (!host) return false;
      host.scrollIntoView({ block: "center" });
      host.focus();
      const range = document.createRange();
      range.selectNodeContents(host);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return true;
    });
    assert.ok(placed, "the caret in the paragraph the Agent added");
    await tab.keyboard.type(" smokeword");
    await until(() => fs.readFileSync(smokeFile, "utf8").includes("smokeword"), "the word typed saved to its .html");
    await tab.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 });
    typed = true;
    const homeSaved = fs.readFileSync(smokeFile,'utf8');
    await tab.goto(`${origin}/~${projectId}/generated/${projectDoc}.html`, {waitUntil:'load'});
    await tab.waitForSelector('html[data-ge-save]');
    await tab.evaluate(()=>{const p=document.querySelector('main p[data-ge-block]');p.focus();const r=document.createRange();r.selectNodeContents(p);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r)});
    await tab.keyboard.type(' owner-specific save');
    await until(()=>fs.readFileSync(projectFile,'utf8').includes('owner-specific save'),'project edit reaches its original file');
    await tab.waitForFunction(()=>document.documentElement.getAttribute('data-ge-save')==='saved');
    assert.equal(fs.readFileSync(smokeFile,'utf8'),homeSaved);
    assert.ok(exportOf([projectFile, "--out", path.join(temp, "project-exports")]).file.startsWith(path.join(temp, "project-exports")));

    assert.deepEqual(errors, [], "no page errors");
    // A one-page PDF to import, made by the browser.
    const pdfPage = await browser.newPage();
    await pdfPage.setContent("<p style='font: 24px sans-serif'>Hello Gallery</p>");
    fs.writeFileSync(path.join(temp, "hello.pdf"), await pdfPage.pdf({ format: "A4" }));
    // The PDF reader the package carries, on its chart sandbox (pdf-reader-smoke.mjs).
    const readerStarted = Date.now();
    await pdfReaderSmoke({ browser, origin });
    timed("the PDF reader: two PDFs drawn in its frame (Chrome/Edge)", Date.now() - readerStarted);
    await browser.close();
    browser = null;
  } else {
    console.log("No Chrome or Edge here: the browser's part was not run (GALLERY_BROWSER names one).");
  }

  // ---------- import ----------
  // gallery import <file> --to <folder> (5a-E): a Markdown file, a Word file and a PDF, each a Gallery document of one .html in the
  // second folder (its own head: gallery:format, a new gallery:id), written by the running server, named by its title, nothing else
  // of Gallery's put in the folder; without --to into 我的文档.
  const materials = path.join(temp, "materials");
  fs.mkdirSync(materials);
  fs.writeFileSync(path.join(materials, "notes.md"), "# 笔记\n\n第一段，带 **粗体** 和公式 $E = mc^2$。\n\n- 一\n- 二\n");
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  fs.writeFileSync(path.join(materials, "plan.docx"), createZip([
    { name: "word/document.xml", data: `<w:document ${W}><w:body><w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>章</w:t></w:r></w:p><w:p><w:r><w:t>正文</w:t></w:r></w:p></w:body></w:document>` },
    { name: "word/styles.xml", data: `<w:styles ${W}><w:style w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>` },
  ]));
  const nativeIds = new Set();
  for (const [file, words] of [["notes.md", "第一段"], ["plan.docx", "正文"], ...(fs.existsSync(path.join(temp, "hello.pdf")) ? [["../hello.pdf", "Hello Gallery"]] : [])]) {
    const before = new Set(fs.readdirSync(project));
    const said = gallery(["import", path.join(materials, file), "--to", project], { name: `gallery import ${path.extname(file)} --to <folder>` }).stdout;
    const made = fs.readdirSync(project).filter((name) => !before.has(name));
    const document = made.find((name) => name.endsWith(".html"));
    assert.ok(document && made.every((name) => name === document || name === "assets"), `${file}: one .html in the folder (${made.join(", ")})\n${said}`);
    const text = fs.readFileSync(path.join(project, document), "utf8");
    assert.ok(text.includes(words) && text.includes('<meta name="gallery:format" content="1">') && nativeIdOf(text) && !nativeIds.has(nativeIdOf(text)), `${file}: its words in ${document}, a Gallery document of its own Native ID`);
    nativeIds.add(nativeIdOf(text));
    assert.ok(said.includes(path.join(project, document)) && /\/generated\/[a-z2-7]{26}\.html/.test(said), `${file}: its path and its address said (the server wrote it)\n${said}`);
  }
  assert.ok(!fs.readdirSync(project).some((name) => name === "gallery.json" || name.startsWith(".gallery")), "nothing of a workspace in the folder");
  const intoMine = gallery(["import", path.join(materials, "notes.md"), "导入的笔记"]).stdout;
  assert.ok(fs.existsSync(path.join(mine, "导入的笔记.html")) && fs.readFileSync(path.join(mine, "导入的笔记.html"), "utf8").includes("第一段"), `no --to: into 我的文档, named by the title given\n${intoMine}`);

  // ---------- custom blocks ----------
  // Started, checked, listed and shown by the installed command (gallery block, and gallery component,
  // its other name, which says the same), a static block and one with a script; one of Gallery's own
  // added from the package (packs/gallery/); each in a document, its page served with the block's files and
  // its export holding them. No browser: the check says so and stands by the rest (3).
  const looked = executablePath ? [0] : [3];
  const packages = path.join(assets, "components", "local");
  const started = gallery(["block", "new", "smoke-strip"]);
  assert.ok(started.stdout.includes(path.join(packages, "smoke-strip")) && started.stdout.includes("gallery block check local/smoke-strip"), started.stdout);
  gallery(["component", "new", "--script", "local/smoke-ticker"]);
  const own = gallery(["block", "add", "chart-card"]);
  assert.ok(own.stdout.includes("gallery/chart-card") && own.stdout.includes("is in already, as Gallery ships it") && fs.existsSync(path.join(assets, "components", "gallery", "chart-card", "kit.js")), own.stdout);
  const listed = gallery(["block", "list"]).stdout;
  assert.ok(listed.includes("gallery/metric  指标 / Metric") && /Off by default \([^\n]*\): [^\n]*gallery\/card \(卡片 \/ Card\)/.test(listed), `Gallery 风格's blocks there, the pack installed, card among those off by default: ${listed}`);
  // A pack shared as a folder, installed, listed and removed by the installed command.
  const shared = gallery(["block", "pack", "install", path.join(repository, "tests", "fixtures", "packs", "my-cards")]);
  assert.ok(shared.stdout.startsWith("Installed the pack my-cards 1.0.0") && fs.existsSync(path.join(assets, "components", "my-cards", "greet", "component.json")), shared.stdout);
  const packs = gallery(["block", "pack", "list"]).stdout;
  assert.ok(packs.includes("Gallery 风格 / Gallery style  (gallery ") && packs.includes("柔光风格 / Soft style  (gallery-soft ") && packs.includes(", off,") && packs.includes("我的卡片 / My cards  (my-cards 1.0.0, a pack installed, on, 2 blocks, by 小林)"), packs);
  assert.ok(gallery(["block", "pack", "remove", "my-cards"]).stdout.startsWith("Removed the pack my-cards 1.0.0") && !fs.existsSync(path.join(assets, "components", "my-cards")));
  assert.equal(gallery(["block", "pack", "remove", "gallery"], { expect: [1] }).status, 1, "never one of Gallery's own");
  assert.ok(fs.existsSync(path.join(packages, "smoke-ticker", "kit.js")) && !fs.existsSync(path.join(packages, "smoke-strip", "kit.js")), "a script by the flag alone");
  for (const id of ["local/smoke-strip", "local/smoke-ticker"]) {
    const answer = gallery(["block", "check", id], { expect: looked });
    assert.match(answer.stdout, /1\. manifest: ok\n2\. kit\.js: .*\n3\. style\.css: ok\n4\. template\.html and example\.html: ok\n5\. /, answer.stdout);
    if (executablePath) assert.equal(fs.readdirSync(path.join(env.GALLERY_DATA_DIR, "qa", "components", ...id.split("/"))).length, 10, `${id}: its pictures, the six, the two overviews and the two as the editing page draws it (the data folder's qa/)`);
    // And, the check passing, the menus' two pictures of it in its folder (src/cli/block-picture.mjs), made by the release's own code.
    if (executablePath) for (const file of ["preview-light.webp", "preview-dark.webp"]) assert.ok(fs.readFileSync(path.join(packages, id.split("/")[1], file)).toString("latin1", 8, 12) === "WEBP", `${id}: its ${file}`);
  }
  // Gallery's own carry theirs from the package's packs/ (src/cli/pack-pictures.mjs).
  for (const file of ["preview-light.webp", "preview-dark.webp"]) assert.ok(fs.existsSync(path.join(assets, "components", "gallery", "weather", file)) && fs.existsSync(path.join(assets, "components", "gallery-soft", "todos", file)), `Gallery's own blocks: their ${file}`);
  assert.equal(gallery(["block", "new", "smoke-strip"], { expect: [1] }).status, 1);
  const available = gallery(["block", "list"]);
  assert.ok(available.stdout.includes("local/smoke-strip") && available.stdout.includes("local/smoke-ticker"), available.stdout);
  const howTo = gallery(["block", "show", "smoke-ticker"]);
  assert.ok(howTo.stdout.includes("How to write it (writing.md):") && howTo.stdout.includes('The example (example.html):\n<div data-doc-component="local/smoke-ticker">'), howTo.stdout);
  const blocksFile = path.join(mine, "两个块.html");
  const blocksId = /\/generated\/([a-z2-7]{26})\.html\?agent/.exec(gallery(["new", blocksFile, "两个块"]).stdout)?.[1];
  assert.ok(blocksId, "gallery new <file>: its file id");
  const blocksPage = `/~${mineId}/generated/${blocksId}.html`;
  const instanceOf = (id) => fs.readFileSync(path.join(packages, id, "example.html"), "utf8");
  const chartCard = fs.readFileSync(path.join(assets, "components", "gallery", "chart-card", "example.html"), "utf8");
  const blocksStarter = fs.readFileSync(blocksFile, "utf8");
  assert.ok(/<p><\/p>/.test(blocksStarter), blocksStarter);
  fs.writeFileSync(blocksFile, blocksStarter.replace(/<p><\/p>/, `${instanceOf("smoke-strip")}${instanceOf("smoke-ticker")}${chartCard}`));
  await until(async () => (await get(blocksPage)).body.includes("/__gallery/components/local/smoke-ticker/kit.js?v="), "the page holds the package's script");
  // The check above has just put the block's two pictures in its folder, and they are part of its stamp: a page read before the
  // catalog has taken them names it by the stamp of a moment ago, and a file under that one is given and never kept. So the page
  // is read again until the address it holds is one that is kept.
  let ticking = null;
  await until(async () => {
    ticking = /\/__gallery\/components\/local\/smoke-ticker\/kit\.js\?v=[a-f0-9]+/.exec((await get(blocksPage)).body)[0];
    const script = await get(ticking);
    assert.deepEqual([script.status, script.type.startsWith("text/javascript")], [200, true], ticking);
    return script.cache.includes("immutable");
  }, "the package's script kept for good under the stamp the page names");
  gallery(["check", blocksFile]);
  const holding = fs.readFileSync(exportOf([blocksFile, "--out", path.join(temp, "blocks-exports")]).file, "utf8");
  for (const id of ["local/smoke-strip", "local/smoke-ticker", "gallery/chart-card"]) assert.ok(holding.includes(`<style data-doc-package="${id}">`), `the export holds ${id}'s style`);
  assert.ok(holding.includes('<script data-doc-package="local/smoke-ticker">') && !/<script\b[^>]*\bsrc=/.test(holding), "and its script, inline");
  // A reader's gestures tried by the installed command (gallery block try <file>): the official scorecard's dot pressed in its
  // document's page, and Enter on another, which reaches the keyboard's layout of puppeteer's in the bundle, each one line of its
  // JSON written, said line by line, on a scratch copy, one undo giving the copy back, a fresh page reading it back, and the
  // document as it was to the byte.
  fs.cpSync(path.join(repository, "tests", "fixtures", "components", "local", "scorecard"), path.join(packages, "scorecard"), { recursive: true });
  const triedFile = path.join(mine, "试一试.html");
  gallery(["new", triedFile, "试一试"]);
  fs.writeFileSync(triedFile, fs.readFileSync(triedFile, "utf8").replace(/<p><\/p>/, instanceOf("scorecard")));
  const untried = fs.readFileSync(triedFile, "utf8");
  for (const gesture of [["--press", '.scorecard-dot[data-option="2"][data-criterion="2"][data-score="3"]'], ["--key", '.scorecard-dot[data-option="0"][data-criterion="1"][data-score="5"]', "Enter"]]) {
    const tried = gallery(["block", "try", triedFile, ...gesture], { expect: looked });
    if (!executablePath) continue;
    assert.ok(/\nWrote: scores \(-1 \+1 of its 13 lines\); nothing outside the instance changed \(data-block-id aside\)\n {2}- .*\n {2}\+ .*\nUndone: one Ctrl\+Z, and the copy of .* is as it was \(data-block-id aside\)\nRead back: /.test(tried.stdout), `${gesture[0]}: ${tried.stdout}`);
    assert.equal(fs.readFileSync(triedFile, "utf8"), untried, `${gesture[0]}: the document as it was, to the byte (a scratch copy)`);
  }

  // A custom page: a card of Gallery's note put on it right after the block is added (page add waits
  // for the server to take it), its own picture served at /pages/<slug>/assets/<file>, a gesture on the
  // card tried (page try) and the page checked (page check) by the installed command, page.html as it was.
  gallery(["block", "add", "note"]);
  gallery(["page", "new", "desk", "桌面"]);
  assert.ok(gallery(["page", "add", "desk", "note"]).stdout.includes('data-card-id="c1" on board main'), "a card of the note, through the running server");
  const deskFile = path.join(assets, "pages", "desk", "page.html");
  fs.mkdirSync(path.join(assets, "pages", "desk", "assets"), { recursive: true });
  fs.writeFileSync(path.join(assets, "pages", "desk", "assets", "dot.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><circle cx="1" cy="1" r="1"/></svg>');
  const dot = await get("/pages/desk/assets/dot.svg");
  assert.deepEqual([dot.status, dot.type], [200, "image/svg+xml"], "a page's own picture");
  const desk = fs.readFileSync(deskFile, "utf8");
  const pageTried = gallery(["page", "try", "desk", "c1", "--type", ".gallery-note-field", "你好", "--then", "Control+Enter"], { expect: looked });
  if (executablePath) assert.ok(pageTried.stdout.includes("\nWrote: note (-1 +1 of its 1 line); nothing else in page.html changed (card ids aside)\n") && /\nOK {3}desk: /.test(pageTried.stdout), pageTried.stdout);
  const pageChecked = gallery(["page", "check", "desk"], { expect: looked });
  if (executablePath) assert.ok(/\nOK {3}desk: its structure, and its 1 card at 1280, 1920, 600px in light and dark/.test(pageChecked.stdout), pageChecked.stdout);
  assert.equal(fs.readFileSync(deskFile, "utf8"), desk, "page.html as it was, to the byte (scratch copies)");

  // ---------- an Agent doing what the user can (tests/release/parity-acceptance.mjs) ----------
  await parityAcceptance({ gallery, mine, temp, executablePath });

  // ---------- stop ----------
  const stopped = gallery(["stop"]);
  assert.match(stopped.stdout, new RegExp(`Stopped the server on port ${port} \\(pid ${server.pid}\\)`), stopped.stdout);
  await until(() => {
    try {
      process.kill(server.pid, 0);
      return false;
    } catch {
      return true;
    }
  }, "the server's process gone", 10000);
  server = null;
  assert.throws(()=>process.kill(extensionPid,0), "the managed backend exits with Gallery");
  assert.equal(fs.existsSync(path.join(temp, "data", "server.json")), false, "its announcement gone");
  assert.equal(fs.readFileSync(path.join(temp, "data", "last-port"), "utf8").trim(), String(port), "its port kept");
  const serverLog = fs.readFileSync(path.join(temp, "data", "logs", "server.log"), "utf8");
  assert.ok(!/is not in the release/.test(serverLog), `the server called what the release has not:\n${serverLog}`);

  // ---------- nothing written into the package ----------
  if (!windows) execSync(`chmod -R u+w "${installed}"`);
  const after = filesOf(installed);
  assert.deepEqual(after, before, "the installed package's files as they were installed");

  // ---------- the server's keeper: a crash and a replaced package bring it back, gallery stop does not (./restart-smoke.mjs) ----------
  await restartSmoke({ bin, installed, temp, env, port, cwd });
  assert.deepEqual(filesOf(installed), before, "the installed package's files as they were installed, release.json put back");

  // ---------- what it measured ----------
  console.log(`\nInstalled ${packed.name}@${packed.version} from ${packed.filename}: tarball ${megabytes(packed.size)}, unpacked ${megabytes(packed.unpackedSize)}, ${packed.entryCount} files; the prefix holds ${megabytes(footprint)} in all.`);
  console.log(`Its dependencies (npm ls -g --all):\n${dependencies.split("\n").map((line) => `  ${line}`).join("\n")}`);
  console.log("Times (this machine):");
  for (const [what, ms] of times) console.log(`  ${String(ms).padStart(6)} ms  ${what}`);
  console.log(`\nThe release smoke test passed: built, packed, installed into ${prefix}, every command run against folders of its own, ${typed ? "a word typed in the page saved to its .html, " : ""}nothing written into the installed package.`);
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
} catch (error) {
  console.error(`\nThe release smoke test failed: ${error.stack ?? error.message}\nIts folder is kept: ${temp}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (server) {
    try {
      process.kill(server.pid);
    } catch {}
  }
}
