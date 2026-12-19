#!/usr/bin/env node
// Usage: node desktop/tests/embed-view.mjs [--keep]
//
// The embed's sample container (docs/folders.md "The SDK", "The embed's second protocol"; the multi-host plan's A3): a desktop shell of
// Electron's that shows a Gallery panel at the top of a view of its own, no frame and no parent window, as a host's desktop app would.
// Not Gallery's own desktop app: Electron alone (desktop/node_modules' 45.7; `npm run desktop:install`, then, when npm's install-script
// allowlist held its binary back, `node desktop/node_modules/electron/install.js` once) and the kit built (`node src/cli/build-kit.mjs`).
//   - this process is the host's: Gallery's in-process service (src/server/embed-service.mjs createEmbedService, a data folder of the
//     test's own, no Gallery server, nothing of the person's) takes the bundle (docs/report.md's first version, its picture), grants
//     it for the shell's origin (app://gallery-embed-sample) and makes its panel; the SDK's client (src/embed/client.ts, built as the
//     release build builds it; GALLERY_TEST_EMBED_SDK=<a package's embed/> for that one) is written beside it for the shell;
//   - the shell (this file again, run by Electron: process.versions.electron) shows the panel's address in a WebContentsView of a hidden
//     window, its web preferences contextIsolation, sandbox, no Node integration, its preload ./embed-preload.cjs, which asks the main
//     process for a port as each page starts and hands the page that one port, and does nothing else; the main process holds the other
//     end and speaks the second protocol over it through the SDK's connectPanel({ port }), usePort as the page loads again.
// What it checks: the panel ready over the port (its view, its document, its lines); its page at the top of its window with nothing of
// Node or of Electron in it, nothing the preload put on its window, the view's preferences as given; a reveal of line 120; two
// characters selected and quoted (their line, the version), the quote as text; a port a page's own script posts to its window as the
// preload does, after the first, never taken (nothing answers a hello over it); the page loaded again: another port handed, the SDK on
// it, the page one generation on, ready again where the reader was; asked to close: it may (nothing of the reader's), disposed; the
// shell quit, no Electron of this test left running. Ports: the service's and the embed source's are the system's. Nothing on the
// screen (the window never shown); `--keep` keeps the temporary folder.
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY = path.resolve(HERE, "..", "..");
const TARGET = "收入比上季度增长 18%，主要来自新签的三家客户。";
const SHELL_ORIGIN = "app://gallery-embed-sample";
const TASK = "GALLERY_EMBED_VIEW_TASK";

// (The shell's main module ends before the app is ready: Electron waits for a main module of ESM to be evaluated before it is.)
if (process.versions.electron) void shell();
else await driver();

// ---------- the host's process ----------

async function driver() {
  const { alive, appProcesses, killTree, windows } = await import("./launch.mjs");
  const electron = path.join(REPOSITORY, "desktop", "node_modules", "electron", "dist", windows ? "electron.exe" : path.join("Electron.app", "Contents", "MacOS", "Electron"));
  for (const [file, how] of [[electron, "npm run desktop:install (and node desktop/node_modules/electron/install.js where the binary was held back)"], [path.join(REPOSITORY, "public", "kit"), "node src/cli/build-kit.mjs"]]) {
    if (!fs.existsSync(file)) {
      console.error(`embed-view: ${file} is not there: run \`${how}\` first.`);
      process.exit(2);
    }
  }
  const keep = process.argv.includes("--keep");
  const failures = [];
  const check = (ok, label, detail) => {
    console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${!ok && detail !== undefined ? ` -- ${String(detail).slice(0, 600)}` : ""}`);
    if (!ok) failures.push(label);
  };
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-embed-view-")));
  const data = path.join(base, "data");
  fs.mkdirSync(data, { recursive: true });
  const { createEmbedService } = await import(pathToFileURL(path.join(REPOSITORY, "src", "server", "embed-service.mjs")).href);
  const { reportBundle } = await import(pathToFileURL(path.join(REPOSITORY, "tests", "fixtures", "embed-host", "host.mjs")).href);
  const { sdkClient } = await import(pathToFileURL(path.join(REPOSITORY, "tests", "fixtures", "embed-host", "host-v2.mjs")).href);
  console.log(`embed-view: Electron ${electron}\n  temporary folder ${base}`);
  const service = await createEmbedService({ data, language: "zh", logger: { log() {}, warn() {}, error() {}, info() {} } });
  let child = null;
  try {
    const one = await reportBundle("v1");
    const put = await service.snapshot(one.bundle);
    const granted = await service.grant({ workspace: "sample", doc: { provider: "snapshot", id: put.snapshot }, actions: ["view", "quote"], origin: SHELL_ORIGIN });
    const made = await service.panel({ grant: granted.grant?.id });
    check(put.status === 201 && granted.status === 201 && made.status === 201, "the host's process: the bundle, its grant for the shell's origin, its panel (the in-process service)", JSON.stringify({ put: put.status, granted: granted.status, made: made.status }));
    if (made.status !== 201) throw new Error("no panel");
    const client = path.join(base, "client.mjs");
    await fsp.writeFile(client, (await sdkClient()).text);
    const results = path.join(base, "results.json");
    const task = path.join(base, "task.json");
    const userData = path.join(base, "electron");
    await fsp.writeFile(task, JSON.stringify({ address: made.address, panel: made.panel, origin: made.origin, client, preload: path.join(HERE, "embed-preload.cjs"), results, userData, version: one.bundle.artifact, target: TARGET }));
    const env = { ...process.env, [TASK]: task };
    for (const name of ["ELECTRON_RUN_AS_NODE", "ELECTRON_ENABLE_LOGGING", "ELECTRON_NO_ATTACH_CONSOLE"]) delete env[name];
    const output = [];
    const started = Date.now();
    child = spawn(electron, [fileURLToPath(import.meta.url), `--user-data-dir=${userData}`], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    child.stdout.on("data", (chunk) => output.push(String(chunk)));
    child.stderr.on("data", (chunk) => output.push(String(chunk)));
    const exited = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ code: null, timedOut: true }), 120_000);
      child.on("exit", (code) => {
        clearTimeout(timer);
        resolve({ code, timedOut: false });
      });
    });
    if (exited.timedOut) killTree(child.pid);
    const said = JSON.parse(await fsp.readFile(results, "utf8").catch(() => "null"));
    for (const each of said?.checks ?? []) check(each.ok, each.label, each.detail);
    check(Boolean(said) && exited.code === 0 && !exited.timedOut, `the shell ran its checks and quit by itself (${Math.round((Date.now() - started) / 100) / 10} s)`, JSON.stringify({ exited, output: output.join("").split("\n").filter((line) => line.trim() && !/^\[\d+:\d+\/|DevTools listening/.test(line)).slice(-12) }));
    // Nothing of this test's Electron left running (its user data folder is on every one of its processes' command lines).
    await new Promise((resolve) => setTimeout(resolve, 1500));
    let left = appProcesses(electron, [userData]);
    for (const pid of left) killTree(pid);
    if (left.length) await new Promise((resolve) => setTimeout(resolve, 1000));
    check(left.length === 0 && !alive(child.pid), "no Electron of this test left running", JSON.stringify(left));
    left = appProcesses(electron, [userData]);
    if (left.length) console.log(`  note: still running after being ended: ${left.join(", ")}`);
  } catch (error) {
    check(false, "the sample ran", error.stack ?? error.message);
  } finally {
    if (child && alive(child.pid)) killTree(child.pid);
    await service.close();
    if (keep) console.log(`  kept ${base}`);
    else for (let attempt = 0; attempt < 5 && fs.existsSync(base); attempt++) {
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { await new Promise((resolve) => setTimeout(resolve, 1000)); }
    }
  }
  console.log(failures.length ? `embed-view: ${failures.length} check(s) failed.` : "embed-view: all checks passed.");
  process.exit(failures.length ? 1 : 0);
}

// ---------- the shell (Electron's main process) ----------

async function shell() {
  // (Electron's API before the first await: the user data folder is set before the app is ready.)
  const { app, BaseWindow, WebContentsView, MessageChannelMain, ipcMain } = createRequire(import.meta.url)("electron");
  const task = JSON.parse(fs.readFileSync(process.env[TASK], "utf8"));
  app.setPath("userData", task.userData);
  app.disableHardwareAcceleration();
  const checks = [];
  const check = (ok, label, detail) => checks.push({ ok: Boolean(ok), label, ...(ok ? {} : { detail: typeof detail === "string" ? detail : JSON.stringify(detail) }) });
  const finish = (code) => {
    fs.writeFileSync(task.results, JSON.stringify({ checks }));
    app.exit(code);
  };
  setTimeout(() => {
    console.log(`[shell] timed out: ${JSON.stringify(checks.map((each) => each.label))}`);
    check(false, "the shell's checks within 90 seconds");
    finish(3);
  }, 90_000).unref();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (ready, ms = 10_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ready()) return true;
    return Boolean(await ready());
  };

  try {
    await app.whenReady();
    const sdk = await import(pathToFileURL(task.client).href);
    const shellWindow = new BaseWindow({ show: false, width: 960, height: 720 });
    const view = new WebContentsView({ webPreferences: { preload: task.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, backgroundThrottling: false } });
    shellWindow.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 960, height: 720 });
    const page = view.webContents;
    const run = (code) => page.executeJavaScript(code, true);
    // What went wrong in the view, said on the shell's output (the driver shows its last lines when a check fails).
    page.on("preload-error", (event, file, error) => console.log(`[shell] preload error: ${error?.message ?? error}`));
    page.on("did-fail-load", (event, code, description, url) => console.log(`[shell] did-fail-load ${code} ${description} ${url}`));
    page.on("console-message", (event) => console.log(`[page] ${event.level ?? ""} ${event.message ?? ""}`));
    page.on("render-process-gone", (event, details) => console.log(`[shell] render process gone: ${details.reason}`));

    // A MessagePortMain as the SDK hears ports (addEventListener, start, close).
    const portOf = (main) => {
      const heard = new Map();
      return {
        addEventListener(type, listener) {
          const each = (event) => listener({ data: event.data, ports: event.ports });
          heard.set(listener, each);
          main.on("message", each);
        },
        removeEventListener(type, listener) {
          const each = heard.get(listener);
          if (each) main.off("message", each);
          heard.delete(listener);
        },
        postMessage: (message) => main.postMessage(message),
        start: () => main.start(),
        close: () => main.close(),
      };
    };
    let panel = null;
    let ports = 0;
    let connected;
    const ready = new Promise((resolve) => { connected = resolve; });
    ipcMain.on("gallery-embed:want-port", (event) => {
      if (event.sender !== page) return;
      const { port1, port2 } = new MessageChannelMain();
      ports++;
      event.sender.postMessage("gallery-embed:port", { panel: task.panel }, [port2]);
      const own = portOf(port1);
      if (panel) panel.usePort(own);
      else {
        panel = sdk.connectPanel({ panel: task.panel, origin: task.origin, port: own, container: { storage: "session", keys: [], clipboard: false }, onAction: () => {}, onLink: () => {} });
        connected(panel);
      }
    });
    void page.loadURL(task.address);
    console.log("[shell] loading");
    await ready;
    console.log("[shell] a port handed");
    const opened = await panel.open({ mode: "read" });
    console.log(`[shell] open: ${opened.state}`);
    check(opened.state === "ready" && opened.ready.view === "rendered" && opened.ready.doc?.path === "docs/report.md" && opened.ready.doc.version === task.version.id && opened.ready.doc.sha256 === task.version.sha256 && opened.ready.lines > 100, "ready over the port the preload handed: its view, its document, its lines", opened);
    check(panel.state.phase === "ready" && !panel.framed && panel.state.features.includes("quote"), "the SDK's panel: of a port, no frame, ready, quote agreed", panel.state);

    // The page: at the top of its window, nothing of Node or of Electron in it, nothing the preload left on its window.
    const top = await run(`({ top: window.top === window && window.parent === window, node: [typeof require, typeof process, typeof module, typeof Buffer, typeof global, typeof __dirname].join(","), named: Object.keys(window).filter((key) => /electron|ipc|preload|require/i.test(key)), origin: location.origin, shown: document.body.textContent.includes(${JSON.stringify(task.target)}) })`);
    check(top.top && top.node === "undefined,undefined,undefined,undefined,undefined,undefined" && top.named.length === 0 && top.shown, "its page at the top of the view, with nothing of Node or of Electron, nothing of the preload's on its window", top);
    const preferences = page.getLastWebPreferences();
    check(preferences.contextIsolation === true && preferences.sandbox === true && !preferences.nodeIntegration && !preferences.nodeIntegrationInSubFrames, "the view's preferences: context isolation, sandbox, no Node", { contextIsolation: preferences.contextIsolation, sandbox: preferences.sandbox, nodeIntegration: preferences.nodeIntegration });

    // A reveal, two characters quoted.
    const placed = await panel.reveal({ line: 120 });
    check(placed.state === "place" && placed.place?.view === "rendered" && placed.place.line > 80 && placed.place.line <= 120, "a reveal of line 120", placed);
    const at = task.target.indexOf("18");
    await run(`(() => {
      const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => each.textContent.trim().startsWith(${JSON.stringify(task.target)})).at(-1);
      const node = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.setStart(node, ${at});
      range.setEnd(node, ${at + 2});
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    })()`);
    await until(() => panel.state.selection?.lines?.start === 120, 5000);
    const quoted = await panel.quote();
    check(quoted.state === "quote" && quoted.quote?.text === "18" && quoted.quote.lines?.start === 120 && quoted.quote.doc?.version === task.version.id, "two characters quoted: those two, their line, the version shown", quoted);
    const text = quoted.quote ? sdk.quoteAsText(quoted.quote, { lang: "zh" }) : "";
    check(text.includes("docs/report.md") && text.includes("120") && text.includes("18"), "the quote as text, in the host's process", text);

    // A port the page's own script posts to its window as the preload does (after the first): never taken.
    await run(`(() => {
      const channel = new MessageChannel();
      window.__strayHeard = [];
      channel.port1.onmessage = (event) => window.__strayHeard.push(event.data);
      window.postMessage({ protocol: "gallery/embed", v: 2, type: "port", panel: ${JSON.stringify(task.panel)} }, location.origin, [channel.port2]);
      setTimeout(() => channel.port1.postMessage({ protocol: "gallery/embed", v: 2, type: "hello", panel: ${JSON.stringify(task.panel)}, id: "stray", versions: [2], features: ["quote"], container: { transport: "port", storage: "session", keys: [], clipboard: false } }), 100);
    })()`);
    await sleep(1500);
    const stray = await run("window.__strayHeard.length");
    const still = await panel.reveal({ line: 3 });
    check(stray === 0 && still.state === "place", "a second port a page's script posts: never taken, the first still spoken over", { stray, still });

    // The page loaded again: another port, the SDK on it, one generation on, ready again where the reader was.
    await panel.reveal({ line: 120 });
    await sleep(300);
    const before = { gen: panel.state.gen, place: panel.state.place };
    page.reload();
    const again = await until(() => ports >= 2 && panel.state.phase === "ready" && panel.state.gen > before.gen, 20_000);
    await sleep(500);
    check(again && ports === 2 && panel.state.place?.line === before.place?.line, "loaded again: another port handed, the page one generation on, ready where the reader was", { before, after: { gen: panel.state.gen, place: panel.state.place, phase: panel.state.phase }, ports });
    const shownAgain = await run(`document.body.textContent.includes(${JSON.stringify(task.target)})`);
    check(shownAgain, "its words shown again");

    // Asked to close: it may; disposed.
    const close = await panel.prepareClose("close");
    check(close.answered && close.canClose && close.state === "nothing", "asked to close: it may (nothing of the reader's)", close);
    panel.dispose();
    check(panel.state.phase === "closed", "disposed");
    shellWindow.destroy();
    finish(0);
  } catch (error) {
    check(false, "the shell ran", error.stack ?? error.message);
    finish(1);
  }
}
