#!/usr/bin/env node
// Usage: node desktop/tests/update-run.mjs [--app <Gallery.app>] [--keep]
//
// The app's updater in a real Electron (docs/desktop.md "Check for updates"): ./update-app.cjs, a small app around the very files of
// desktop/main, downloads a file from a server of this test's own on 127.0.0.1 and hands it on. No GitHub, no Gallery started, none of
// its data touched; everything is in a temporary folder.
//   - without --app, with desktop/node_modules' Electron, on any system, as Windows does it: a connection cut twice is taken up again
//     where it stopped; the app quits half way and the next start goes on from there; HTTPS_PROXY is the way it goes, and
//     the system's proxy when that one refuses, wants a sign-in or says nothing; a server that sends other bytes is refused. The installer is never started: that it would be is a line in the log;
//   - with --app, on a Mac (smoke-mac.mjs runs it on the runner), the real thing with Squirrel.Mac: copies of the given Gallery.app
//     with the small app in place of Gallery's, under an identifier of their own (com.heycys.gallery.updatetest), signed ad hoc with
//     that identifier as their designated requirement, so that Squirrel's check of the signature has something to hold to. Version
//     1.0.0 downloads 1.0.1's ZIP over a connection that is cut, macOS puts it in place and starts it; a ZIP signed as another
//     application is refused and 1.0.0 stays.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const flag = (name) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : null; };
const given = flag("app");
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const electron = path.join(desktop, "node_modules", "electron", "dist", windows ? "electron.exe" : mac ? path.join("Electron.app", "Contents", "MacOS", "Electron") : "electron");
if (given ? !mac : !fs.existsSync(electron)) {
  console.error(given ? "update-run: --app is for macOS" : `update-run: ${electron} is not there: run \`npm run desktop:install\` first.`);
  process.exit(2);
}
const failures = [];
const check = (ok, label, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `: ${detail}`}`);
  if (!ok) failures.push(label);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-update-run-")));

// The server: the file at hand, `cuts` connections of it ended half way through what is left. It is a proxy too: an address of
// another host is answered the same.
const serving = { bytes: Buffer.alloc(0), cuts: 0, pause: 0, asked: [] };
const server = http.createServer(async (request, response) => {
  const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? "")?.[1] ?? 0);
  const { bytes } = serving;
  serving.asked.push({ from, url: request.url });
  response.writeHead(from ? 206 : 200, { "Content-Length": bytes.length - from, ...(from && { "Content-Range": `bytes ${from}-${bytes.length - 1}/${bytes.length}` }) });
  const half = serving.cuts-- > 0 ? from + Math.floor((bytes.length - from) / 2) : bytes.length;
  for (let at = from; at < half && !response.destroyed; at += 1024 * 1024) {
    response.write(bytes.subarray(at, Math.min(half, at + 1024 * 1024)));
    if (serving.pause) await sleep(serving.pause);
  }
  if (half < bytes.length) response.write("", () => response.socket?.destroySoon());
  else response.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

/** What update-app.cjs is told: the release GitHub's API would name, its file as `bytes` are, the address they come from. */
const told = (folder, bytes, { platform, arch, latest = "1.0.1", ...rest }) => {
  const name = platform === "darwin" ? `Gallery-${latest}-${arch}.zip` : `Gallery-Setup-${latest}-x64.exe`;
  const asset = (each) => ({ name: each, size: bytes.length, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, browser_download_url: `https://github.com/Heycys/gallery/releases/download/v${latest}/${each}` });
  fs.mkdirSync(folder, { recursive: true });
  const run = { latest, platform, arch, address: `${origin}/file`, log: path.join(folder, "log.jsonl"), userData: path.join(folder, "user"),
    release: { tag_name: `v${latest}`, assets: [asset(name), ...(platform === "darwin" ? [asset(name.replace(/zip$/, "dmg"))] : [])] }, ...rest };
  const file = path.join(folder, "update-run.json");
  fs.writeFileSync(file, JSON.stringify(run));
  return { file, run, name };
};
const linesOf = (run) => (fs.existsSync(run.log) ? fs.readFileSync(run.log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
/** A program run to its end, at most two minutes; its exit code, or null when it had to be ended. */
const ended = (program, args, env) => new Promise((resolve) => {
  const child = spawn(program, args, { env: { ...process.env, ...env }, stdio: "ignore" });
  const timer = setTimeout(() => { child.kill(); resolve(null); }, 120_000);
  child.on("exit", (code) => { clearTimeout(timer); resolve(code); });
});

async function everywhere() {
  const app = path.join(base, "app");
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "gallery-update-run", version: "1.0.0", main: "update-app.cjs" }));
  fs.copyFileSync(path.join(desktop, "tests", "update-app.cjs"), path.join(app, "update-app.cjs"));
  const main = path.join(desktop, "main");
  const plain = { HTTPS_PROXY: "", https_proxy: "", ALL_PROXY: "", all_proxy: "", NO_PROXY: "", no_proxy: "" };
  const go = async (file, env = {}) => ended(electron, [app], { ...plain, ...env, GALLERY_UPDATE_RUN: file });
  serving.bytes = randomBytes(24 * 1024 * 1024);

  console.log("a connection cut twice");
  Object.assign(serving, { cuts: 2, pause: 20, asked: [] });
  let { file, run, name } = told(path.join(base, "cut"), serving.bytes, { platform: "win32", arch: "x64", main });
  check(await go(file) === 0, "the app ends by itself", JSON.stringify(linesOf(run).slice(-3)));
  let lines = linesOf(run);
  const starts = serving.asked.map((each) => each.from);
  check(starts.length === 3 && starts[0] === 0 && starts[1] > 0 && starts[2] > starts[1], `three connections, each from where the one before stopped (${starts.join(", ")})`);
  const downloading = lines.filter((line) => line.state?.bytes);
  check(downloading.length > 3 && downloading.every((line, at) => !at || line.state.bytes >= downloading[at - 1].state.bytes) && downloading.every(({ state }) => state.size === serving.bytes.length && state.percent === Math.floor(100 * state.bytes / state.size)), `how much of how much, ${downloading.length} times`);
  check(lines.some((line) => line.state?.phase === "ready") && lines.some((line) => line.launched === name), "ready, and handed to the system");
  check(fs.readFileSync(path.join(run.userData, "updates", name)).equals(serving.bytes), "the file is the server's");

  console.log("the app quits half way");
  Object.assign(serving, { cuts: 0, pause: 40, asked: [] });
  ({ file, run } = told(path.join(base, "quit"), serving.bytes, { platform: "win32", arch: "x64", main, quitAt: 6 * 1024 * 1024 }));
  check(await go(file) === 0, "it quits at once");
  const [half] = fs.readdirSync(path.join(run.userData, "updates"));
  const had = fs.statSync(path.join(run.userData, "updates", half)).size;
  check(/\.part$/.test(half) && had >= 6 * 1024 * 1024 && had < serving.bytes.length, `${had} bytes of it are kept, as a part (${half})`);
  serving.pause = 0;
  told(path.join(base, "quit"), serving.bytes, { platform: "win32", arch: "x64", main });
  check(await go(file) === 0 && serving.asked.at(-1).from === had, `the next start goes on from there (${serving.asked.at(-1).from})`);
  check(linesOf(run).some((line) => line.launched), "and is whole");

  console.log("the proxy of the variables");
  Object.assign(serving, { asked: [] });
  ({ file, run } = told(path.join(base, "proxy"), serving.bytes, { platform: "win32", arch: "x64", main, address: "http://gallery-update-run.invalid/file" }));
  check(await go(file, { HTTPS_PROXY: origin }) === 0 && serving.asked.some((each) => each.url === "http://gallery-update-run.invalid/file"), "HTTPS_PROXY is the way it goes", JSON.stringify(linesOf(run).slice(-2)));

  console.log("a proxy of the variables that does not let it through");
  const silent = net.createServer((socket) => socket.on("error", () => {}));
  const locked = http.createServer((_request, response) => response.writeHead(407, { "Proxy-Authenticate": 'Basic realm="a company"' }).end());
  const closed = http.createServer();
  const at = {};
  for (const [each, one] of Object.entries({ silent, locked, closed })) at[each] = await new Promise((resolve) => one.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${one.address().port}`)));
  await new Promise((resolve) => closed.close(resolve));
  for (const [each, label] of [["closed", "it refuses the connection"], ["locked", "it wants a sign-in"], ["silent", "it takes the connection and says nothing"]]) {
    Object.assign(serving, { asked: [] });
    ({ file, run } = told(path.join(base, each), serving.bytes, { platform: "win32", arch: "x64", main, address: "http://gallery-update-run.invalid/file", system: origin }));
    check(await go(file, { HTTPS_PROXY: at[each] }) === 0 && serving.asked.length === 1 && linesOf(run).some((line) => line.launched), `${label}: the system's proxy brings it, in one connection`, JSON.stringify(linesOf(run).slice(-2)));
  }
  silent.unref();
  locked.close();

  console.log("other bytes than the release's");
  ({ file, run } = told(path.join(base, "lie"), randomBytes(serving.bytes.length), { platform: "win32", arch: "x64", main }));
  check(await go(file) === 1 && linesOf(run).at(-1).state?.reason === "integrity" && !fs.readdirSync(path.join(run.userData, "updates")).length, "refused, nothing kept", JSON.stringify(linesOf(run).at(-1)));
}

async function onMac() {
  const run = (program, args) => {
    const result = spawnSync(program, args, { encoding: "utf8", timeout: 300_000 });
    if (result.status !== 0) throw new Error(`${path.basename(program)} ${args.join(" ")}: ${result.stdout}${result.stderr}`);
    return result.stdout;
  };
  const OWN = "com.heycys.gallery.updatetest";
  const bundle = (folder, version, identifier) => {
    const app = path.join(base, folder, "Gallery.app");
    fs.mkdirSync(path.dirname(app), { recursive: true });
    run("ditto", [given, app]);
    const resources = path.join(app, "Contents", "Resources");
    for (const name of ["app.asar", "app.asar.unpacked", "gallery", "node", "bin"]) fs.rmSync(path.join(resources, name), { recursive: true, force: true });
    const own = path.join(resources, "app");
    fs.mkdirSync(path.join(own, "main"), { recursive: true });
    fs.writeFileSync(path.join(own, "package.json"), JSON.stringify({ name: "gallery-update-run", version, main: "update-app.cjs" }));
    fs.copyFileSync(path.join(desktop, "tests", "update-app.cjs"), path.join(own, "update-app.cjs"));
    for (const name of ["install-update", "updates", "update-download", "update-net", "update-mac"]) fs.copyFileSync(path.join(desktop, "main", `${name}.cjs`), path.join(own, "main", `${name}.cjs`));
    const plist = path.join(app, "Contents", "Info.plist");
    for (const [key, value] of [["CFBundleIdentifier", identifier], ["CFBundleShortVersionString", version], ["CFBundleVersion", version]]) run("plutil", ["-replace", key, "-string", value, plist]);
    spawnSync("plutil", ["-remove", "CFBundleDocumentTypes", plist]);
    // The fuses that keep the packaged app to its own archive: off in these copies alone, which carry a folder.
    run(path.join(desktop, "node_modules", ".bin", "electron-fuses"), ["write", "--app", app, "OnlyLoadAppFromAsar=off", "EnableEmbeddedAsarIntegrityValidation=off"]);
    run("codesign", ["--force", "--deep", "--sign", "-", app]);
    run("codesign", ["--force", "--sign", "-", "--identifier", identifier, `-r=designated => identifier "${identifier}"`, app]);
    return app;
  };
  const zipped = (app) => {
    const zip = path.join(path.dirname(app), "update.zip");
    run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, zip]);
    return fs.readFileSync(zip);
  };
  const versionOf = (app) => run("plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(app, "Contents", "Info.plist")]).trim();
  const arch = process.arch;
  const caches = path.join(os.homedir(), "Library", "Caches");
  try {
    for (const [name, identifier] of [["an update signed as the installed one is", OWN], ["an update signed as another application", `${OWN}.other`]]) {
      console.log(name);
      const good = identifier === OWN;
      const app = bundle(good ? "good" : "bad", "1.0.0", OWN);
      Object.assign(serving, { bytes: zipped(bundle(good ? "good-new" : "bad-new", "1.0.1", identifier)), cuts: 1, pause: 0, asked: [] });
      const { run: way } = told(path.dirname(app), serving.bytes, { platform: "darwin", arch });
      await ended(path.join(app, "Contents", "MacOS", "Gallery"), [], {});
      const updated = () => linesOf(way).some((line) => line.started === "1.0.1");
      for (let left = good ? 120 : 10; left > 0 && !updated(); left -= 1) await sleep(500);
      const lines = linesOf(way);
      check(serving.asked.length === 2 && serving.asked[1].from > 0, `downloaded over a connection that was cut (${serving.asked.map((each) => each.from).join(", ")})`);
      check(lines.some((line) => line.state?.percent > 0) && lines.some((line) => line.state?.checking), "with its percent, and the word that it is being checked");
      if (good) check(updated() && versionOf(app) === "1.0.1", "macOS put it in place and started it", `${versionOf(app)}; ${JSON.stringify(lines.slice(-4))}`);
      else check(!updated() && versionOf(app) === "1.0.0" && lines.at(-1).state?.phase === "error", "refused by its signature; the installed one is as it was", `${versionOf(app)}; ${JSON.stringify(lines.slice(-4))}`);
    }
  } finally {
    for (const name of [OWN, `${OWN}.ShipIt`]) fs.rmSync(path.join(caches, name), { recursive: true, force: true });
  }
}

try {
  await (given ? onMac() : everywhere());
} catch (error) {
  check(false, "the run", error.stack);
} finally {
  server.closeAllConnections();
  server.close();
  if (process.argv.includes("--keep")) console.log(`kept: ${base}`);
  else for (let left = 20; left > 0; left -= 1) try { fs.rmSync(base, { recursive: true, force: true }); break; } catch { await sleep(250); }
}
console.log(failures.length ? `\nupdate-run: ${failures.length} FAILED\n  - ${failures.join("\n  - ")}` : "\nupdate-run: every check passed");
process.exit(failures.length ? 1 : 0);
