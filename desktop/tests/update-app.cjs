"use strict";
// The small app of ./update-run.mjs: Gallery's own updater (desktop/main/install-update.cjs and what it uses, the same files) in a real
// Electron, with GitHub's two answers stood in for. What to do is in update-run.json beside the application (macOS starts an updated
// app itself and hands it no variables) or where GALLERY_UPDATE_RUN says; each state it reports is a line of the `log` there. Never
// part of the packaged app, which has no way to be told another address.
const { app, autoUpdater, net, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const beside = process.platform === "darwin" ? path.resolve(app.getPath("exe"), "..", "..", "..", "..") : __dirname;
const run = JSON.parse(fs.readFileSync(process.env.GALLERY_UPDATE_RUN || path.join(beside, "update-run.json"), "utf8"));
const main = run.main || path.join(__dirname, "main");
const say = (line) => fs.appendFileSync(run.log, `${JSON.stringify(line)}\n`);
app.setPath("userData", run.userData);

app.whenReady().then(async () => {
  const version = app.getVersion();
  say({ started: version });
  if (version === run.latest) return app.exit(0);
  const { createInstaller } = require(path.join(main, "install-update.cjs"));
  const { createUpdateNet } = require(path.join(main, "update-net.cjs"));
  // The system's proxy stood in for, on the session of the updates that follows the system.
  if (run.system) await session.fromPartition("gallery-update", { cache: false }).setProxy({ proxyRules: run.system });
  const own = createUpdateNet({ net, session, env: { ...process.env, GALLERY_UPDATE_FEED: run.address }, log: (line) => say({ line }) });
  const installer = createInstaller({
    version, enabled: true, platform: run.platform, arch: run.arch, dir: path.join(run.userData, "updates"), log: (line) => say({ line }),
    updater: autoUpdater, quit: () => app.quit(), launch: async (file) => say({ launched: path.basename(file) }),
    fetchImpl: async (url, init) => (url.startsWith("https://api.github.com/") ? Response.json(run.release) : own.fetch(run.address, init)),
  });
  let applying = false; // Squirrel quits the app once more
  app.on("will-quit", (event) => {
    if (!installer.restarting() || applying) return;
    applying = true;
    event.preventDefault();
    void installer.apply().then((applied) => { say({ applied }); if (!applied || process.platform !== "darwin") app.exit(applied ? 0 : 1); });
  });
  await installer.request("download", run.latest);
  let last = "";
  const timer = setInterval(async () => {
    const state = await installer.request("status");
    if (JSON.stringify(state) !== last) say({ state });
    last = JSON.stringify(state);
    if (run.quitAt && state.bytes >= run.quitAt) app.quit();
    else if (state.phase === "ready") {
      clearInterval(timer);
      await installer.request("install", run.latest);
    } else if (state.phase !== "downloading" && state.phase !== "restarting") app.exit(1);
  }, 50);
}).catch((error) => { say({ failed: error.stack }); app.exit(1); });
app.on("window-all-closed", () => {});
