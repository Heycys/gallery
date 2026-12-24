"use strict";
// The late-start path reads the same announcement as src/shared/preview-server.mjs.
const SERVICE_PROTOCOL = 1;
// The Gallery server the window shows, found or started by the `gallery` the app carries, exactly as the npm package's command does
// it: one server for the data folder (a keeper and a worker that outlive the app), whichever Gallery is newer serving it. No Electron
// here. docs/desktop.md "The server" says why a server is started either before Electron is ready or through a clean launcher.
//
// Why (found 2026-12-14, docs/desktop.md "The quit that never ended"): Node's spawn on Windows creates the child with every handle
// that is inheritable in the parent at that instant. While Chromium launches one of its own processes (the GPU process, the network
// service, a renderer, a utility process), the client end of that process's mojo channel (a named pipe,
// \Device\NamedPipe\LOCAL\mojo.<main pid>.…) is inheritable in Electron's main process. A `gallery open` spawned then hands it on
// to the keeper and the worker it starts; they keep it as long as they run, Chromium never sees that channel close, and the main
// process, asked to quit, waits for it forever. So: a server is started before `ready` (no Chromium process launched yet), or, once
// Electron runs, by a `gallery open` that wscript.exe starts with WshShell.Run (ShellExecuteEx: nothing of the app inherited), and
// after ready no command the app runs itself ever starts one (the server is then found by its announcement, <data>/server.json).
//
// Every program is named by its whole path (wscript.exe and powershell.exe in the system's folder: a bare name is looked for in the
// working folder first, where a file of anyone's may be) and runs in the user's home folder, never the folder the app was started in.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openAnswer, originOf } = require("./rules.cjs");

const RUNNING = 90_000; // a command's longest (gallery open waits up to 60 s for a server to answer)
const ASKING = 30_000; // the server's own answer to a file to open (open.cjs), its longest: the command is run after it

// The clean launcher: WshShell.Run starts a program with ShellExecuteEx, so that it inherits none of the handles of the process that
// started wscript (which ends as soon as the program does). Hidden (0), waited for (true); its exit code is wscript's.
const LAUNCHER = `// Gallery desktop (desktop/main/server.cjs): runs a program hidden, inheriting nothing, and ends with its exit code.
var args = WScript.Arguments, line = [];
for (var i = 0; i < args.length; i++) line.push('"' + args(i) + '"');
try { WScript.Quit(new ActiveXObject("WScript.Shell").Run(line.join(" "), 0, true)); } catch (e) { WScript.Quit(9009); }
`;

/** The system's own programs the clean launcher uses, by their whole paths (`root`: %SystemRoot%). */
function systemPrograms(root = process.env.SystemRoot || process.env.windir || "C:\\Windows") {
  const system = path.win32.join(root, "System32");
  return { wscript: path.win32.join(system, "wscript.exe"), powershell: path.win32.join(system, "WindowsPowerShell", "v1.0", "powershell.exe") };
}

// A directory as one name, however it was reached (src/shared/preview-server.mjs sameDirectory: on Windows in either case).
const sameDirectory = (a, b, platform = process.platform) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const canonical = (directory) => (platform === "win32" ? path.resolve(directory).toLowerCase() : path.resolve(directory));
  return canonical(a) === canonical(b);
};

/**
 * `node`, `cli`: the Node and the launcher the app carries; `env`: the environment the commands run with; `data`: the data folder
 * (its server.json names the server, and only a server of this data folder is the app's); `launcherFile`: where the clean
 * launcher's script is written (Windows); `log`. `ready()`: whether Electron is ready (after it, a server is started only through
 * the clean launcher on Windows). `cwd`: where every command runs (the user's home folder). `programs`: systemPrograms()'s (a test's).
 */
function createServer({ node, cli, env = process.env, data, launcherFile, log, platform = process.platform, ready = () => true, cwd = os.homedir(), programs = systemPrograms() }) {
  // No browser opened by itself (the window is the app's). The reader's 在文件夹中显示 and external editor are not held back by it
  // (src/workbench/reveal.mjs): GALLERY_NO_SYSTEM_OPEN alone stops those, and only a test sets it.
  const childEnv = { ...env, GALLERY_NO_BROWSER: "1" };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  let last = null; // the last answer that was ok
  let verified = null; // { port, token, pid } of the server found last, once it answered as its announcement says (found): whom ask asks

  /**
   * One `gallery` command with the app's Node: { code, stdout, stderr, ms }. Its pipes are let go of when it exits, not when they close.
   * `env`: more of its environment (open.cjs's GALLERY_NO_START).
   */
  function run(args, { timeout = RUNNING, env: more = null } = {}) {
    return new Promise((resolve) => {
      const started = Date.now();
      let child;
      try {
        child = spawn(node, [cli, ...args], { cwd, env: more ? { ...childEnv, ...more } : childEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) {
        resolve({ code: null, stdout: "", stderr: error.message, ms: 0 });
        return;
      }
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (data) => { stdout += data; });
      child.stderr.on("data", (data) => { stderr += data; });
      const timer = setTimeout(() => {
        log(`server: gallery ${args.join(" ")} ran ${timeout / 1000} s; ended`);
        try { child.kill(); } catch {}
      }, timeout);
      const done = (code, error) => {
        clearTimeout(timer);
        // A server the command started inherits the command's pipes on Windows: the app's ends are let go of here, or they stay open.
        child.stdout.destroy();
        child.stderr.destroy();
        resolve({ code, stdout, stderr: error ? `${stderr}${error.message}` : stderr, ms: Date.now() - started });
      };
      child.on("error", (error) => done(null, error));
      child.on("exit", (code) => done(code));
    });
  }

  /** `gallery open [args] --no-browser --json`: its answer ({ ok: true, address, port, pid, keeper, version, started, … } or { ok: false, reason, message }). */
  async function open(args = []) {
    const said = await run(["open", ...args, "--no-browser", "--json"]);
    const answer = openAnswer(said.stdout) ?? { ok: false, reason: "command", message: `gallery open exited ${said.code} with no answer: ${(said.stderr || said.stdout).trim().slice(0, 400)}` };
    log(`server: gallery open${args.length ? ` ${args.join(" ")}` : ""} --json ${said.ms} ms: ${answer.ok ? `${answer.address} pid ${answer.pid} keeper ${answer.keeper} Gallery ${answer.version} (${answer.distribution ?? "?"})${answer.started ? ", started now" : ""}${answer.replaced ? `, replaced ${answer.replaced.version}` : ""}` : `${answer.reason}: ${answer.message}`}`);
    if (answer.ok) last = answer;
    return answer;
  }

  function announcement() {
    try {
      return JSON.parse(fs.readFileSync(path.join(data, "server.json"), "utf8"));
    } catch {
      return null;
    }
  }

  /**
   * The server of this data folder that answers now, as `gallery open --json` would say it (started false), or null: the one
   * <data>/server.json announces, asked on its port (GET /__gallery/workspace/info) and answering as that server (its token, its
   * process) of this very data folder. Another program on the port, a server of another data folder, an announcement left behind:
   * null. Nothing is started.
   */
  async function found(ms = 1500, record = announcement(), initial = false) {
    const answer = await announced(ms, record, initial);
    verified = answer?.ok ? { port: record.port, token: record.token, pid: record.pid } : null; // (as it ends: a file being opened meanwhile asks the one it found)
    return answer;
  }
  async function announced(ms, record, initial) {
    if (!Number.isInteger(record?.port) || !Number.isInteger(record.pid) || typeof record.token !== "string") return null;
    const address = `http://127.0.0.1:${record.port}/`;
    try {
      const response = await fetch(new URL("__gallery/workspace/info", address), { redirect: "error", signal: AbortSignal.timeout(ms) });
      const info = response.ok ? await response.json() : null;
      if (info?.token !== record.token || info.server?.pid !== record.pid || !sameDirectory(info.server?.data, data, platform)) return null;
      // The first lookup replaces a CLI lookup: match the home too (preview-server.mjs).
      if (initial && (!sameDirectory(info.server.home, record.home, platform) || info.server.sandbox ||
          info.server.kind !== record.kind || (info.gallery ?? info.server.version) !== record.version)) return null;
      const protocol = record.protocol === undefined ? 1 : record.protocol;
      if (protocol !== SERVICE_PROTOCOL) {
        const action = Number.isInteger(protocol) && protocol > SERVICE_PROTOCOL
          ? "Update the Gallery desktop app." : "Update the Gallery installation serving this data folder and restart it.";
        return { ok: false, reason: "protocol", message: `Incompatible Gallery service protocol (server ${protocol}, client ${SERVICE_PROTOCOL}). ${action}` };
      }
      return {
        ok: true, address, port: record.port, pid: record.pid, keeper: Number.isInteger(record.keeper) ? record.keeper : null,
        version: info.gallery ?? info.server?.version ?? null, distribution: record.distribution ?? null, kind: info.server?.kind ?? null, started: false, data: info.server.data,
      };
    } catch {
      return null;
    }
  }

  /**
   * POST `route` { body } of the server found last (its announcement checked against its own answer: `verified`), as a gallery command
   * asks it (its token, its own Host and Origin): { status, answer (its JSON, or null) }, or null when none was found, or it gave
   * no answer within `timeout` ms. Opening a file asks it so (open.cjs openOne), where starting a command took 0.3 to 0.9 s of its time.
   * The token goes to that port of 127.0.0.1 alone, never into the log nor to a page.
   */
  async function ask(route, body, { timeout = ASKING } = {}) {
    if (!verified) return null;
    const host = `127.0.0.1:${verified.port}`;
    try {
      const response = await fetch(`http://${host}${route}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
        headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": verified.token }, body: JSON.stringify(body),
      });
      return { status: response.status, answer: await response.json().catch(() => null) };
    } catch {
      return null;
    }
  }

  /** The server found last as one word, its port and its process (another process is another server, its workbench perhaps another), or null. */
  const identity = () => (verified ? `${verified.port}/${verified.pid}` : null);

  // A program run so that it inherits nothing of this process (Windows): resolves to its exit code, or null when it did not run.
  function exitOf(program, args) {
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(program, args, { cwd, env: childEnv, windowsHide: true, stdio: "ignore" });
      } catch {
        resolve(null);
        return;
      }
      const timer = setTimeout(() => { try { child.kill(); } catch {} }, RUNNING);
      child.on("error", () => { clearTimeout(timer); resolve(null); });
      child.on("exit", (code) => { clearTimeout(timer); resolve(code); });
    });
  }
  /**
   * `gallery open --no-browser` started through the clean launcher: wscript's WshShell.Run (JScript named, //E:JScript, whatever
   * program .js files are given to), then, when that left no server of this data folder answering (Windows Script Host turned off,
   * the script not written or taken away, the command failed), PowerShell's Start-Process (ShellExecuteEx as well). Judged by what
   * answers after each (found), never by an exit code. Resolves to found()'s answer (started true), or null when neither started one.
   */
  async function startClean(initial = false) {
    let written = true;
    try {
      fs.mkdirSync(path.dirname(launcherFile), { recursive: true });
      if (!fs.existsSync(launcherFile) || fs.readFileSync(launcherFile, "utf8") !== LAUNCHER) fs.writeFileSync(launcherFile, LAUNCHER);
    } catch (error) {
      written = false;
      log(`server: the clean launcher could not be written: ${error.message}`);
    }
    const quoted = (text) => `'${String(text).replaceAll("'", "''")}'`;
    const script = `$p = Start-Process -FilePath ${quoted(node)} -ArgumentList ${quoted(`"${cli}" open --no-browser`)} -WorkingDirectory ${quoted(cwd)} -WindowStyle Hidden -PassThru; $p.WaitForExit(); exit $p.ExitCode`;
    const ways = [
      ...(written ? [["wscript", () => exitOf(programs.wscript, ["//B", "//Nologo", "//E:JScript", launcherFile, node, cli, "open", "--no-browser"])]] : []),
      ["powershell", () => exitOf(programs.powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")])],
    ];
    for (const [how, start] of ways) {
      const started = Date.now();
      const code = await start();
      const running = await found(3000, announcement(), initial);
      if (running && !running.ok) return running;
      log(`server: started through ${how} (nothing of the app inherited): exit ${code} in ${Date.now() - started} ms${running ? `: ${running.address} pid ${running.pid}` : ": no server of the data folder answers"}`);
      if (running) return { ...running, started: true };
    }
    return null;
  }

  /**
   * The server, found or started, at any time. Before Electron is ready: `gallery open` itself (it finds the server or starts one,
   * or a newer one in an older one's place; `args` are its). After: the data folder's server when it answers (found: nothing run);
   * else on Windows `gallery open` through the clean launcher, and nothing more (no command the app runs itself starts one then);
   * on macOS and Linux (no handles inherited there) `gallery open` itself.
   */
  async function ensure(args = []) {
    if (!ready()) return open(args);
    const running = await found();
    if (running && !running.ok) return running;
    if (running) {
      log(`server: ${running.address} pid ${running.pid} answers: nothing started`);
      last = running;
      return running;
    }
    if (platform !== "win32") return open(args);
    return cleanAnswer();
  }

  async function cleanAnswer(initial = false) {
    const started = await startClean(initial);
    if (started && !started.ok) return started;
    if (started) {
      last = started;
      return started;
    }
    return { ok: false, reason: "start", message: `The background service did not start: ${path.join(data, "logs", "server.log")} says why.` };
  }

  // On a warm start even spawning Node blocks the main thread before Chromium can
  // launch its own processes. Only take the shortcut for the exact packaged version
  // on the same port, and only after the running server proves its identity. A cold
  // start or upgrade still spawns the CLI synchronously, before the first await.
  async function initial(version) {
    const record = announcement();
    if (!version || env.GALLERY_SANDBOX || env.GALLERY_NO_START || record?.version !== version ||
        record.kind !== "cli" || record.protocol !== SERVICE_PROTOCOL || !record.home || !record.token ||
        !Number.isInteger(record.port) || record.port < 1 || record.port > 65535 || !Number.isInteger(record.pid) || record.pid < 1) return open();
    try {
      if (Number(fs.readFileSync(path.join(data, "last-port"), "utf8")) !== record.port) return open();
      process.kill(record.pid, 0); // liveness check, sends nothing
    } catch {
      return open();
    }
    const start = Date.now();
    const answer = await found(1500, record, true);
    if (answer?.ok && answer.version === version && answer.kind === record.kind) {
      log(`server: verified in ${Date.now() - start} ms: ${answer.address} pid ${answer.pid} Gallery ${version}, already running`);
      last = answer;
      return answer;
    }
    // There was an await. Chromium may be launching children now even if the
    // ready callback has not run yet. Never spawn a server directly on Windows.
    log("server: could not confirm the running service, asking the CLI");
    return platform === "win32" ? cleanAnswer(true) : open();
  }

  /** `gallery stop`: the server finishes what it holds and ends. */
  async function stop() {
    const said = await run(["stop"], { timeout: 30_000 });
    log(`server: gallery stop exited ${said.code} in ${said.ms} ms${said.code ? `: ${(said.stderr || said.stdout).trim().slice(0, 300)}` : ""}`);
    return said.code === 0;
  }

  return { run, open, initial, ensure, found, ask, identity, stop, origin: () => originOf(last?.address ?? ""), last: () => last };
}

module.exports = { createServer, systemPrograms, LAUNCHER, SERVICE_PROTOCOL };
