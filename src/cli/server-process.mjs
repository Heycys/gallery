import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { browserSaid, openBrowser } from "./browser-open.mjs";
import { distribution, packageRoot, projectRoot, release, viteConfigFile } from "../shared/paths.mjs";
import { serviceLocation } from "../shared/service-location.mjs";
import { openFactsOf } from "../shared/open-facts.mjs";
import { findPreviewServer, galleryVersion, portIsFree, previewServerFor, readAnnouncement } from "../shared/preview-server.mjs";

// Commands reuse the sole service announced in <data>/server.json. When none answers, start
// it detached at the data directory's last port, or the first free port from GALLERY_PORT/8080.
// The process serves the workbench and every folder in the sidebar (no workspace: 0.5.0); a document's addresses are its folder's
// (~fp-<id>/…). Logs live at <data>/logs/server.log. Older CLI versions are replaced; a live dev service is reused.
// new, import and duplicate print the user's workbench address immediately after creating a document
// (and open no browser unless --open asks: arguments.mjs openAsked).
// --no-preview or GALLERY_NO_PREVIEW=1 leaves the service alone.

/** The line the address to give the user is on, said as what to do now; and the Agent's own, the page alone. */
export const USER_LINE = "交给用户（现在就把这个地址给用户；用 Chrome、Edge 或桌面版 Safari 打开）：";
export const AGENT_LINE = "Agent 自用（只有文档页，不交给用户）：";
/**
 * What gallery new's and gallery import's 下一步 line says first when their last line gives the address
 * (`preview`: their lines), `then` after it: to send the user that address, written out in
 * the line, now, in a message of its own, so that the user can open the document while the Agent works.
 * A sentence to forward "as it is"
 * in its place (a second full-width colon in the line, the Agent's own words in the first person) was
 * sent in the handoff, minutes late, 6 times of 6; the address alone, with the 下一步 line starting
 * with it, is what the Agents sent at once (testing the skill with Agents, 2026-10-28), 7 times of 7. The
 * address is in the line itself, as the step's object: a step that sent the reader to "the address on
 * the last line" had the Sonnet runs read a file first and send it a minute and more later, 2 times of
 * 2 (testing the skill with Agents, 2026-11-05). `then` starts with what to write, never with what to read,
 * and names no reference (SKILL.md's step names them): a `then` starting "read references/…" had the
 * Sonnet write runs read at once, sending the address only in their handoff, 2 times of 2 (testing the
 * skill with Agents, 2026-10-30). It asks for the address and for no order of the Agent's work: "before any other
 * step" came out of it when the user left how a document is written to the Agent, the reading before
 * it as much as the writing after it.
 */
export const sendFirst = (address) => `send the user ${address} now, in a message of its own, so that they can open the document while you work; then `;
export function nextLine(preview, then) {
  const last = preview.at(-1) ?? "";
  return `下一步：${last.startsWith(USER_LINE) ? sendFirst(last.slice(USER_LINE.length)) : ""}${then}`;
}
/**
 * The default browser opened at the address a command's last line gives (`preview`: the command's lines): gallery open's and gallery page open's (a person runs them to open a page),
 * `--no-browser` (or GALLERY_NO_BROWSER=1) opening none; gallery new's, import's and duplicate's only
 * when --open asks (arguments.mjs openAsked). The line saying it, or null with no address.
 */
export async function browserLine(preview, options) {
  const last = preview.at(-1) ?? "";
  if (!last.startsWith(USER_LINE)) return null;
  if (options.has("--no-browser")) return "Not opened in a browser (--no-browser).";
  return browserSaid(await openBrowser(await browserAddress(last.slice(USER_LINE.length))));
}
/**
 * gallery open --json's browser field (open.mjs, ./gallery-file.mjs openGalleryFile): { opened: true }, or { opened: false, why }
 * (--no-browser, GALLERY_NO_BROWSER, or the browser did not start), the default browser opened at `address` as browserLine opens it.
 */
export async function browserOpened(address, options) {
  if (options.has("--no-browser")) return { opened: false, why: "--no-browser" };
  return openBrowser(await browserAddress(address));
}

// A tab opened by npm/npx can be served by the desktop app. Keep printed/shareable
// addresses unchanged. Only pass a fixed distribution name, never a local path.
export async function browserAddress(address, source = distribution, read = readAnnouncement) {
  if (source !== "npm" && source !== "npx") return address;
  const url = new URL(address);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/") return address;
  const server = await read({ ask: false });
  if (server?.port !== Number(url.port) || server.distribution === source) return address;
  if (url.searchParams.has("galleryFrom")) url.searchParams.delete("galleryFrom");
  url.search += (url.search ? "&" : "?") + "galleryFrom=" + source;
  return url.href;
}
/**
 * gallery open --json (open.mjs, ./gallery-file.mjs openGalleryFile; what the desktop app's main process reads: the plan's 1.1,
 * docs/internals.md "gallery open --json"): the server serverFor found or started (`result`, ok) as it says itself. GET
 * /__gallery/workspace/info gives its Gallery's version, its process and its data folder; GET /__gallery/about its distribution
 * (null from a Gallery before 0.5.0's desktop work, which has no such route); the announcement (<data>/server.json, read alone) its
 * keeper (the process a gallery command started, its parent: null for npm run dev's). `address` the workbench's.
 */
export async function openFacts(result) {
  const ask = async (route) => {
    try {
      const response = await fetch(`http://127.0.0.1:${result.port}${route}`, { redirect: "error", signal: AbortSignal.timeout(5000) });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };
  const [info, about, announced] = await Promise.all([ask("/__gallery/workspace/info"), ask("/__gallery/about"), readAnnouncement({ ask: false }).catch(() => null)]);
  const pid = info?.server?.pid ?? result.pid ?? null;
  return openFactsOf({
    port: result.port,
    pid,
    keeper: announced?.pid === pid && Number.isInteger(announced?.keeper) ? announced.keeper : null,
    version: info?.gallery ?? info?.server?.version ?? null,
    distribution: about?.distribution ?? null,
    kind: info?.server?.kind ?? result.kind ?? "cli",
    started: Boolean(result.started),
    replaced: result.replaced ?? null,
    movedFrom: result.movedFrom ?? null,
    data: info?.server?.data ?? layout.data,
  });
}
/** gallery open --json's line when it fails: { ok: false, reason, message }, exit 1. */
export function openFailed(reason, message) {
  console.log(JSON.stringify({ ok: false, reason, message }));
  process.exitCode = 1;
}
/** The environment variable that keeps gallery new and gallery import from starting the server. */
export const NO_PREVIEW = "GALLERY_NO_PREVIEW";
const set = (value) => !["", "0", undefined].includes(value);
/** Whether gallery new and gallery import leave the server alone: their --no-preview, or NO_PREVIEW set (not "" or "0"). */
export const previewSkipped = (options) => options.has("--no-preview") || set(process.env[NO_PREVIEW]);

/** The first port a command's server is tried on (GALLERY_PORT, else 8080), and how many from it. */
export const FIRST_PORT = 8080;
export const PORTS = 20;
export const firstPort = (env = process.env) => {
  const named = Number(env.GALLERY_PORT);
  return Number.isInteger(named) && named > 0 && named < 65536 ? named : FIRST_PORT;
};
const STARTING = 60_000; // how long a server may take to answer
// How often it is looked for meanwhile: a server started is there within a second or so, and what the last look missed is waited for
// by the user, so the first five seconds are looked at closely (a small file read each time); one that takes longer, less often.
const nextLook = (began) => (Date.now() - began < 5000 ? 40 : 300);
const LOG_LIMIT = 5 * 1024 * 1024;
const viteBin = path.join(projectRoot, "node_modules", "vite", "bin", "vite.js");
/** The release's server (src/server/start.mjs bundled): node:http, no Vite. */
export const serverEntry = path.join(packageRoot, "dist", "server.mjs");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const layout = serviceLocation();
const previewLogFile = layout.serverLog;
/** The address to give the user: the workbench. */
export const addressOf = (port) => `http://127.0.0.1:${port}/`;
/** The ports a server is tried on, in order: the data directory’s last one, then `count` from `first`. */
export async function portsToTry({ first = firstPort(), count = PORTS } = {}) {
  const last = Number((await fsp.readFile(layout.lastPortFile, "utf8").catch(() => "")).trim());
  const range = Array.from({ length: Math.max(0, count) }, (_, index) => first + index);
  return Number.isInteger(last) && last > 0 && last < 65536 ? [last, ...range.filter((port) => port !== last)] : range;
}

// The log a started server writes: the one before kept as server.log.1 once it passed LOG_LIMIT.
async function openLog() {
  await fsp.mkdir(path.dirname(previewLogFile), { recursive: true });
  const size = await fsp.stat(previewLogFile).then((stat) => stat.size, () => 0);
  if (size > LOG_LIMIT) await fsp.rename(previewLogFile, `${previewLogFile}.1`).catch(() => {});
  return fs.openSync(previewLogFile, "a");
}

// The server as a command starts it on 127.0.0.1, this port only, detached with its output in the
// log (it announces itself once it listens, kind "cli" as GALLERY_SERVER_KIND says): in the release its
// own (dist/server.mjs: src/server/production.mjs), in its home folder (never the caller's, which
// Windows would then keep from being deleted, nor the package's, which npm could not replace); in a
// source checkout Vite with the dev server's config, after the shared kit files it serves are written
// (their files are replaced in place, so a server running meanwhile never misses one).
async function start(port, command) {
  if (!release) {
    const { writeSharedAssets } = await import("../render/pipeline.mjs"); // the render's build: loaded only to start a server
    await writeSharedAssets();
  }
  const log = await openLog();
  fs.writeSync(log, `\n[${new Date().toISOString()}] ${command}: Gallery ${galleryVersion} on 127.0.0.1:${port} for ${layout.data}\n`);
  const [args, cwd] = release
    ? [[serverEntry, "--port", String(port)], os.homedir()]
    : [[viteBin, "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], projectRoot];
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, GALLERY_SERVER_KIND: "cli" },
    detached: true,
    stdio: ["ignore", log, log],
    windowsHide: true,
  });
  fs.closeSync(log);
  child.unref();
  return child;
}

/**
 * The shared Gallery server, found or started, answering (its workbench's info). `command`: what the log says started a server.
 * Resolves to { ok: true, port, pid, kind, started (a server started here), replaced ({ pid, version }
 * of an older one stopped, or null), passed (the ports passed over, as "4317 (in use)"), movedFrom (the
 * port the data directory's server was on when the last command found it, when that is another, else
 * null) } or { ok:
 * false, reason, message }: "busy" (the shared Gallery server took the
 * request and gave no answer: never a second started beside it), "newer" (a newer Gallery's server,
 * busy), "stuck" (an older one would not stop), "ports" (none free), "timeout" (no answer in
 * `starting` ms), "stopped" (the server started here stopped; its last words in the message).
 * `ports`: those to try (portsToTry: the tests name theirs).
 * GALLERY_NO_START=1 (the desktop app's commands once Electron runs: docs/desktop.md "Opening a file"): the server that answers
 * is used, whatever its version, and none is started or replaced ("ports": none runs), as in the sandbox.
 */
export async function serverFor({ command = "gallery open", ports = null, starting = STARTING } = {}) {
  // The port the last command found the server on (lastPortFile): a server on another now is a changed address, which serverLine says.
  const wasOn = Number((await fsp.readFile(layout.lastPortFile, "utf8").catch(() => "")).trim());
  const candidates = ports ?? (await portsToTry());
  const range = candidates.length ? `${Math.min(...candidates)} to ${Math.max(...candidates)}` : "none";
  // What to run once the server is there: gallery open and gallery page open again, as they were run (a
  // person runs them, to open a page; their `command` keeps an Agent's --no-browser: open.mjs, page.mjs);
  // after any other command, an Agent's, gallery open with --no-browser (no tab of the user's opened by an
  // Agent's step: the user, 2026-11-13).
  const again = /^gallery (?:page )?open\b/.test(command) ? command : "gallery open --no-browser";

  // The shared Gallery server, looked for on the candidates from index `from` on (the ports passed
  // before it in `passed`): the one announced, or one started on the first free port.
  const serverFrom = async (from, passed = []) => {
    const sandbox = Boolean(process.env.GALLERY_SANDBOX);
    const findOnly = sandbox || process.env.GALLERY_NO_START === "1";
    const found = await previewServerFor({ ports: findOnly ? [] : candidates.slice(from), start: (port) => start(port, command),
      ...(findOnly ? { version: "0.0.0" } : {}) });
    // How this one is updated: the desktop app's by its 设置 › 关于 Gallery (a new installer), the npm package's by npm.
    const update = distribution === "desktop" ? "the desktop app: 设置 › 关于 Gallery › 检查更新" : "npm i -g @heycys/gallery@latest";
    if (found.busy?.newer) return { failed: { ok: false, reason: "newer", message: `A newer Gallery (${found.busy.version}) serves this Gallery data directory (port ${found.busy.port}, pid ${found.busy.pid}) and gave no answer in 10s; this is Gallery ${galleryVersion}. Update this one (${update}), or run ${again} again in a while.` } };
    if (found.busy) return { failed: { ok: false, reason: "busy", message: `The shared Gallery server (port ${found.busy.port}, pid ${found.busy.pid}) took the request and gave no answer in 10s: it is busy or stuck. Run ${again} again in a while, or stop that process first (gallery stop): a second server for this data directory is not started beside it.` } };
    if (found.incompatible) return { failed: { ok: false, reason: "protocol", message: found.incompatible } };
    if (found.stuck) return { failed: { ok: false, reason: "stuck", message: `An older Gallery's server serves this Gallery data directory and did not stop: ${found.stuck.message}` } };
    if (found.port === null) return { failed: { ok: false, reason: "ports", message: sandbox ? "The sandbox service is stopped. Run gallery sandbox to start a new instance." : findOnly ? "No server for this data directory runs (GALLERY_NO_START: none is started here)." : `No server for this data directory runs, and no port from ${range} is free to start one on: stop a server on one of them (or name another first port: GALLERY_PORT=<n>), then run ${again}.` } };
    return { ...found, passed: [...passed, ...found.passed] };
  };

  let found = await serverFrom(0);
  if (found.failed) return found.failed;
  let { port, started, passed, replaced } = found;
  let running = found.running ?? null;
  let until = Date.now() + starting;
  let answer = "";
  let serving = null; // the pid the server started here announced (its keeper's child in the release)
  const ready = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/__gallery/workspace/info`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    answer = !response ? "no answer" : `HTTP ${response.status}`;
    return Boolean(response?.ok);
  };
  for (;; await sleep(nextLook(until - starting))) {
    if (Date.now() > until) {
      return { ok: false, reason: "timeout", message: `${addressOf(port)} did not answer in ${starting / 1000}s (${answer})${started ? `; the server's output is in ${previewLogFile}` : ""}.` };
    }
    if (started) {
      // A server started here owns the data directory once its announcement names its process (it writes
      // it as it begins to listen): until then what answers on the port may be another that took it first.
      const announced = await findPreviewServer({ answering: true });
      // The release's process started here is the server's keeper, the server its child (src/server/supervisor.mjs).
      if (announced && (announced.pid === started.pid || announced.keeper === started.pid)) serving = announced.pid;
      else if (announced) {
        // Another server for this data directory announced itself (this command run twice at once): that one
        // is used, and the one started here stopped if it still runs, never a second server.
        if (started.exitCode === null) {
          try {
            process.kill(started.pid);
          } catch {} // it stopped meanwhile
        }
        ({ port } = announced);
        running = { pid: announced.pid, kind: (await readAnnouncement())?.kind ?? "cli", version: null };
        started = null;
        continue;
      }
      if (!announced && started.exitCode === null) {
        answer = "the server started has not announced itself yet";
        continue;
      }
      if (!announced) {
        // It stopped. With its port taken meanwhile (another program's server listened first): on the
        // next free port, unless the shared Gallery server answers by now.
        if (!(await portIsFree(port))) {
          found = await serverFrom(candidates.indexOf(port) + 1, [...passed, `${port} (taken by another program while the server started)`]);
          if (found.failed) return found.failed;
          ({ port, started, passed } = found);
          running = found.running ?? null;
          until = Date.now() + starting;
          continue;
        }
        const said = await fsp.readFile(previewLogFile, "utf8").catch(() => "");
        return { ok: false, reason: "stopped", message: `The Gallery server on port ${port} stopped (exit ${started.exitCode}). Its last words (${previewLogFile}):\n${said.split("\n").slice(-15).join("\n")}` };
      }
    }
    if (await ready()) break;
  }
  // The same address next time (the browser keeps a page's storage by its origin).
  await fsp.writeFile(layout.lastPortFile, `${port}\n`).catch(() => {});
  return { ok: true, port, pid: (started ? serving ?? started.pid : null) ?? running?.pid ?? null, kind: running?.kind ?? "cli", started: Boolean(started), replaced: replaced ?? null, passed, movedFrom: Number.isInteger(wasOn) && wasOn > 0 && wasOn !== port ? wasOn : null };
}

// Ports passed over, said in one run of words, no brackets in brackets ("4317 (in use) and 4318
// (taken by another program while the server started)": found testing the skill with Agents, 2026-10-29, where
// "started now (4317 is taken; 4318 was taken as the server started)" in the line's own brackets
// did not say another program took 4318).
const listed = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * The line on the server (serverFor's `result`, ok), said only when there is news: the server started
 * here (with its log), an older one replaced, or the port changed from the one the last command found
 * (the addresses given before are dead); then that the command is done and the server runs on, nothing
 * to wait for. null when a server that ran already answered on the same port: it is not said every time.
 */
export function serverLine({ port, pid, kind, started, replaced, passed = [], movedFrom = null }) {
  if (!started && !replaced && movedFrom === null) return null;
  const facts = [
    `pid ${pid}`,
    ...(kind === "dev" ? ["npm run dev's"] : []),
    ...(started ? [`started now${passed.length ? `, after passing over ${listed(passed)}` : ""}`] : []),
    ...(replaced ? [`it replaced Gallery ${replaced.version ?? "an older version"}'s server, pid ${replaced.pid}`] : []),
  ];
  const log = started ? `; its log: ${previewLogFile}` : "";
  const moved = movedFrom === null ? "" : ` It was on port ${movedFrom} before: an address with that port no longer works; use the ones below.`;
  return `提示：Gallery's shared server is on port ${port} (${facts.join(", ")}${log}).${moved} This command is done; the server runs on in the background (nothing to wait for or keep running).`;
}

/**
 * The server's line (serverLine) when there is news in it: a server started (on another port than the
 * last, `passed`, among them) or one replacing an older Gallery's. A server found running is said by
 * nothing: every command returns by itself, and a line saying so each time was one more to read (since
 * 2026-11-11: the server's state only when it started, moved or failed).
 */
export const serverLines = (result) => {
  const line = serverLine(result);
  return line ? [line] : [];
};
