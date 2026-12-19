import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cardDrawnBox } from "../editor/components/figure/index.mjs";
import { APART } from "../editor/components/registry.mjs";
import { encodePicture } from "../shared/export-pictures.mjs";
import { OFFLINE_POLICY, policyText } from "../core/security.mjs";
import { EXPORT_CSP } from "../shared/export-wrap.mjs";
import { parseReport } from "../render/report-tree.mjs";
import { attr, elementsOf } from "../shared/html-tree.mjs";
import { PICTURE_HEADER } from "../server/picture-pages.mjs";

// A headless Chrome (Edge, Chromium) for what only a browser can make of a report: a PDF of it
// (the system's browser makes it, headless, with the paper and scale asked for, no print dialog),
// pictures of its charts for a Markdown export and the copies of
// an export's pictures as light as the page needs (encodePictures). Started
// when first needed, closed when idle for a minute. puppeteer-core drives the browser installed on
// the system (findBrowser); without one, a PDF says so and charts go without pictures. gallery qa
// (src/cli/qa.mjs) and the browser tests find the browser, and wait for a page, as this does.
// What a PDF runs in its page (the waits of settle, SHOW_EVERYTHING, SCROLLBAR, NO_WEBRTC) and its sizes are exported: the desktop
// app prints a PDF the same way where no Chrome or Edge is found (desktop/main/pdf.cjs holds copies of them, which
// tests/unit/desktop-pdf.mjs keeps equal to these).

const IDLE = 60_000;
/** How long the PDF waits for the page to stop changing (settle). */
export const CHANGING = 600;
/** The paper sizes an export offers, as Chrome names them. */
export const PAPERS = ["A4", "A3", "Letter", "Legal", "Tabloid"];

/**
 * GALLERY_BROWSER (its executable) picks one; otherwise the usual places of Chrome, Edge and
 * Chromium. Null when none. BROWSER is not read: on Linux it often names Firefox or xdg-open, which
 * puppeteer cannot drive.
 */
export function findBrowser() {
  if (process.env.GALLERY_BROWSER) return process.env.GALLERY_BROWSER;
  const { PROGRAMFILES = "", "PROGRAMFILES(X86)": x86 = "", LOCALAPPDATA = "", HOME = "" } = process.env;
  const candidates = {
    win32: [
      `${PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`, `${x86}\\Google\\Chrome\\Application\\chrome.exe`,
      `${LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
      `${x86}\\Microsoft\\Edge\\Application\\msedge.exe`, `${PROGRAMFILES}\\Microsoft\\Edge\\Application\\msedge.exe`,
    ],
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      ...(HOME ? [`${HOME}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, `${HOME}/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`, `${HOME}/Applications/Chromium.app/Contents/MacOS/Chromium`] : []),
    ],
    linux: [
      "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome", "/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable",
      "/opt/microsoft/msedge/msedge", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium",
    ],
  }[process.platform] ?? [];
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? null;
}

/**
 * What a headless browser is started with beyond its own arguments: --no-sandbox when this process
 * runs as root (a container, a cloud sandbox), where Chrome will not start with its sandbox.
 */
export const sandboxArguments = () => (process.getuid?.() === 0 ? ["--no-sandbox"] : []);

/** The browser gallery qa and gallery block check look at a page in: its arguments beside startBrowser's. */
export const lookingArguments = () => ["--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--lang=zh-CN", ...sandboxArguments()];

/**
 * What a browser that runs a document's own scripts on Gallery's behalf (the PDF's and the chart pictures' page, gallery
 * qa's and gallery check's look: an offline file, its scripts inline) is started with besides, so that nothing of it
 * reaches any computer, this one's services or the web, by any road a page's policy and its request interception do not
 * see (docs/render.md "The trusted page", Elsewhere): no WebRTC but through a proxy (no UDP of its own: a STUN request), a
 * proxy that answers nothing (every connection of the browser, a preconnect, a TURN server's over TCP, a WebSocket, made
 * to 127.0.0.1:9, where nothing listens), this computer's own addresses not left out of it (<-loopback>: Chrome would
 * connect to 127.0.0.1 itself), no name resolved (a DNS lookup carries what its name holds), no background requests of
 * the browser's, no pings. What a page is answered by its request interception (the file a look answers with, a data:
 * address) goes to no proxy. A popup it opens is closed as it opens (keepOffline), the default --disable-popup-blocking
 * left out (OFFLINE_DROPPED).
 */
export const OFFLINE_ARGUMENTS = Object.freeze(["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp", "--host-resolver-rules=MAP * ~NOTFOUND", "--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>", "--disable-background-networking", "--no-pings"]);
export const OFFLINE_DROPPED = Object.freeze(["--disable-popup-blocking"]);

/**
 * Browser `browser` (puppeteer's) kept from opening a page of a document's: every page a page opens (window.open, a link
 * with target=_blank, a form to a new window) closed as it opens, before it loads anything (popups are blocked besides).
 */
export function keepOffline(browser) {
  browser.on("targetcreated", (target) => {
    if (target.type() !== "page" || !target.opener()) return;
    target.page().then((page) => page?.close().catch(() => {}), () => {});
  });
  return browser;
}

// What every frame of a page that runs a document's scripts loses before they run: WebRTC (its peer connections reach
// a STUN or TURN server by no request of the page's), beacons and the like stay requests and are refused besides.
export const NO_WEBRTC = () => {
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCRtpSender", "RTCRtpReceiver", "RTCIceCandidate", "RTCSessionDescription"]) {
    try {
      delete globalThis[name];
      Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
    } catch {}
  }
};

/**
 * Whether a console message of the page at `address` is the page's own word, for what looks at a page:
 * not the browser's on a request or on the policy, which are heard apart, and not another page's in a
 * frame (an embed block's, online). `also`: what else a script of the page may say it is (sourceURL).
 */
export function ownMessage(message, address, also = []) {
  const from = message.location()?.url ?? "";
  return !/^Failed to load resource|^Refused to |Content Security Policy/.test(message.text()) && (!from || from.startsWith(address) || also.includes(from));
}

/** Keeps what the policy blocks on every page `page` opens, in the page's __qaViolations: { url, directive, source, line }, `source` and `line` of what asked, where the browser says. */
export const keepViolations = (page) => page.evaluateOnNewDocument(() => {
  globalThis.__qaViolations = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    globalThis.__qaViolations.push({ url: event.blockedURI, directive: event.effectiveDirective || event.violatedDirective, source: event.sourceFile, line: event.lineNumber });
  });
});

/**
 * The policy of a page Gallery's own browser runs a document's scripts in (a PDF, a chart's picture, gallery check's picture,
 * gallery qa's look: src/core/security.mjs OFFLINE_POLICY): the page an export makes, its scripts inline, on no origin of
 * Gallery's (about:blank, file:), and nothing of it reaching the network or this computer's services whatever the file
 * says (the export's own policy is the file's, which a file written by someone else may leave out).
 */
export const OFFLINE_PAGE_POLICY = policyText(OFFLINE_POLICY);
/** `html` with OFFLINE_PAGE_POLICY as its first element (right after its doctype: before anything of its own can run). */
export function withOfflinePolicy(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${OFFLINE_PAGE_POLICY}">`;
  const doctype = /^﻿?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html);
  return doctype ? `${doctype[0]}${meta}${html.slice(doctype[0].length)}` : `${meta}${html}`;
}
// Whether a page's text holds the export's own policy where it governs all of it (EXPORT_CSP, the same reach as
// OFFLINE_POLICY: render/pipeline.mjs withExportPolicy puts it first in the head, only metas before it).
function holdsExportPolicy(text) {
  const html = elementsOf(parseReport(text)).find((node) => node.tagName === "html");
  for (const node of elementsOf(elementsOf(html ?? {}).find((each) => each.tagName === "head") ?? {})) {
    if (node.tagName !== "meta") return false;
    if (/^content-security-policy$/i.test(attr(node, "http-equiv") ?? "")) return attr(node, "content") === EXPORT_CSP;
  }
  return false;
}
// What a page whose document's scripts run in Gallery's own browser may ask besides its file (an offline file: everything
// it shows is in it): data: and blob: addresses, and a file of this computer (a picture an offline file names beside it,
// which a check reports when it is not there); never the network (http:, https:, ws:…), which a script of the document's
// would send what it reads to (a workspace's snapshot, the page), nor a navigation away (a policy does not govern the
// page's own navigation: location.href = … takes it, and everything in its address, anywhere).
const OFFLINE_ASKS = /^(?:data|blob|file):/i;

/**
 * The file at `address` (file:) answered to `page`'s navigation as it is, with OFFLINE_PAGE_POLICY as its header unless the
 * export's own policy already governs it (two policies would say each refusal twice), once: every other navigation of the
 * page or of a frame of it is refused, and a request of anything but OFFLINE_ASKS too.
 */
export async function answerOffline(page, address, bytes) {
  const headers = holdsExportPolicy(bytes.toString("utf8")) ? {} : { "Content-Security-Policy": OFFLINE_PAGE_POLICY };
  let answered = false;
  page.on("popup", (popup) => popup?.close().catch(() => {}));
  await page.evaluateOnNewDocument(NO_WEBRTC);
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (!answered && request.url() === address && request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      answered = true;
      request.respond({ status: 200, contentType: "text/html; charset=utf-8", headers, body: bytes }).catch(() => {});
    } else if (request.isNavigationRequest() && !request.url().startsWith("data:") && !request.url().startsWith("about:")) request.abort().catch(() => {});
    else if (OFFLINE_ASKS.test(request.url())) request.continue().catch(() => {});
    else request.abort().catch(() => {});
  });
}

// A page the shared browser loads an offline file's text into (setContent: no address of its own), its document's scripts
// running: data: and blob: alone, never a navigation (the PDF's and the chart pictures' page).
async function keepToItself(page) {
  page.on("popup", (popup) => popup?.close().catch(() => {}));
  await page.evaluateOnNewDocument(NO_WEBRTC);
  await page.evaluate(NO_WEBRTC); // the blank page setContent writes into: it keeps its window
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (/^(?:data|blob):/i.test(request.url()) && !(request.isNavigationRequest() && request.frame() === page.mainFrame())) request.continue().catch(() => {});
    else request.abort().catch(() => {});
  });
}

const STARTING = 30_000; // how long a browser may take to open its DevTools port, and to answer once it has
/** How long a tab, a browser context or a browser has to close before a look goes on without it (closed). */
export const CLOSING = 5000;

/**
 * `closing` (the promise of a tab's or a context's close()) waited for `ms` at most, and never failing:
 * puppeteer's page.close() waits, with no bound of its own, for the browser to say the tab is gone (and,
 * before that, for a picture being taken), and a browser that does not say it left a look waiting
 * with the tab still open (found testing the skill with Agents, 2026-11-09: gallery page check 15 minutes). What does not
 * close in time is left for the browser's own close, which kills it (startBrowser's close()).
 */
export function closed(closing, ms = CLOSING) {
  let timer = 0;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  return Promise.race([Promise.resolve(closing).catch(() => {}), late]).finally(() => clearTimeout(timer));
}
// A wait that keeps the process from exiting no longer than what it waits for does (unref: the
// waits below race a browser's exit, and one that exited at once must not hold qa 5s more).
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref());
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
// The last line a browser wrote on its stderr, said after a colon (none: nothing).
const lastWords = (said) => {
  const line = said.split(/\r?\n/).map(oneLine).filter(Boolean).at(-1);
  return line ? `: ${line.slice(0, 200)}` : "";
};

/**
 * A headless browser at `executablePath`, with `args` beside puppeteer's own defaults, in a profile
 * of its own (a fresh temporary folder each attempt, removed after), for gallery qa: { browser (a
 * puppeteer Browser), close() (the browser closed, then its profile removed; never throws), failures
 * (the messages of the attempts that failed before it started) }. A launch that fails is tried once
 * more with a fresh profile (`attempts`, 2) before this throws, the error's `failures` each attempt's
 * message: a browser installed and not starting once, as in the dry run of the skill-only install
 * (puppeteer said the profile was in use: "Use a different userDataDir or stop the running browser
 * first", which an Agent cannot act on), most often starts the second time. `start`: what starts one
 * ({ executablePath, args, profile } -> { browser, stop }), startChromium, or a test's.
 */
export async function startBrowser({ executablePath, args = [], attempts = 2, start = startChromium, offline = false }) {
  const failures = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const profile = await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-browser-"));
    const removed = () => fsp.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    try {
      const { browser, stop } = await start({ executablePath, args: offline ? [...args, ...OFFLINE_ARGUMENTS] : args, profile, ...(offline ? { dropped: OFFLINE_DROPPED } : {}) });
      if (offline) keepOffline(browser);
      return { browser, failures, close: async () => {
        await stop().catch(() => {});
        await removed();
      } };
    } catch (error) {
      failures.push(oneLine(error?.message ?? error));
      await removed();
    }
  }
  throw Object.assign(new Error(failures.at(-1) ?? "the browser did not start"), { failures });
}

/**
 * The browser started by this process itself and driven through puppeteer.connect, never
 * puppeteer.launch: puppeteer kills a browser it launched with taskkill on Windows when it closes it
 * by force, or when this process exits while the browser still runs (a launch that failed, an exit
 * right after it), and taskkill's "ERROR: The process with PID … could not be terminated. Reason:
 * There is no running instance of the task." (the browser gone meanwhile) went to gallery qa's own
 * output (execSync hands its stderr down). Here the browser runs with puppeteer's default arguments
 * and `args`, its DevTools port its first words; it is closed through the protocol, waited for, and
 * only then killed if it still runs (TerminateProcess, or its process group's SIGKILL elsewhere:
 * silent), and killed as well if this process exits before (`exit`). Rejects when it exits, or says
 * nothing in STARTING ms, before its port opens: with its last words.
 */
export async function startChromium({ executablePath, args, profile, starting = STARTING, dropped = [] }) {
  const { default: puppeteer } = await import("puppeteer-core");
  const argv = (await puppeteer.defaultArgs({ headless: true, userDataDir: profile, args: [...args, "--remote-debugging-port=0"] })).filter((arg) => !dropped.includes(arg));
  const posix = process.platform !== "win32";
  const child = spawn(executablePath, argv, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true, detached: posix });
  let unstarted = false; // no process at all (no such file, not executable): it never exits
  child.on("error", () => (unstarted ||= child.pid === undefined));
  const gone = () => unstarted || child.exitCode !== null || child.signalCode !== null;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const kill = () => {
    if (gone()) return;
    try {
      if (posix) process.kill(-child.pid, "SIGKILL");
      else child.kill();
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {} // gone meanwhile
    }
  };
  process.once("exit", kill);
  let said = "";
  const endpoint = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`it said nothing of its DevTools port in ${starting / 1000}s${lastWords(said)}`)), starting);
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      said = `${said}${chunk}`.slice(-4000); // read to the end, so that the pipe never fills
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(said);
      if (found) clearTimeout(timer), resolve(found[1]);
    });
    child.once("error", (error) => (clearTimeout(timer), reject(error)));
    child.once("exit", (code, signal) => (clearTimeout(timer), reject(new Error(`it stopped (${signal ?? `exit ${code}`}) before it opened its DevTools port${lastWords(said)}`))));
  });
  const stop = async () => {
    try {
      if (!gone()) await Promise.race([exited, sleep(5000)]);
      kill();
      if (!gone()) await Promise.race([exited, sleep(3000)]);
    } finally {
      process.off("exit", kill);
    }
  };
  let browser;
  try {
    // A browser that opened its port and then does not answer is no longer waited for after `starting` ms (puppeteer's own bound is three minutes a call).
    const browserWSEndpoint = await endpoint;
    let timer = 0;
    const silent = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`it opened its DevTools port and did not answer in ${starting / 1000}s`)), starting); });
    const connecting = puppeteer.connect({ browserWSEndpoint, defaultViewport: { width: 800, height: 600 } });
    connecting.catch(() => {});
    browser = await Promise.race([connecting, silent]).finally(() => clearTimeout(timer));
  } catch (error) {
    kill();
    await stop();
    throw error;
  }
  return {
    browser,
    stop: async () => {
      await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
      await stop();
    },
  };
}

let browser = null; // a promise of it: the offline one (OFFLINE_ARGUMENTS), where a document's scripts run (the PDF, the chart pictures)
let timer = 0;
let users = 0;
// The one that takes 下载为图片's pictures of the trusted page, which runs Gallery's scripts alone and loads the kit's
// files from Gallery's server and the chart frames from its sandbox (this computer's services: the offline one reaches none).
let trusted = null;
let trustedTimer = 0;
let trustedUsers = 0;

async function launch({ offline = true } = {}) {
  // A GALLERY_BROWSER that is not there is none, as encodePictures and pictureCopies below take it (the desktop app prints the PDF
  // itself on "browser": docs/desktop.md "A PDF with no Chrome or Edge").
  const executablePath = findBrowser();
  if (!executablePath || !existsSync(executablePath)) throw Object.assign(new Error("没有找到 Chrome 或 Edge：导出 PDF 需要电脑上装有其中一个浏览器"), { reason: "browser" });
  const { default: puppeteer } = await import("puppeteer-core");
  const args = ["--no-first-run", "--no-default-browser-check", "--disable-extensions", ...sandboxArguments(), ...(offline ? OFFLINE_ARGUMENTS : [])];
  const launched = await puppeteer.launch({ executablePath, headless: true, args, ...(offline ? { ignoreDefaultArgs: [...OFFLINE_DROPPED] } : {}) });
  return offline ? keepOffline(launched) : launched;
}

/**
 * The shared browser closed now, when nothing uses it (a command that is done with it: left to the idle
 * wait, a gallery export of a PDF would run a minute longer, the timer and the browser keeping the process).
 */
export async function closeSharedBrowser() {
  if (trustedUsers === 0) {
    clearTimeout(trustedTimer);
    const closing = trusted;
    trusted = null;
    (await closing?.catch(() => null))?.close().catch(() => {});
  }
  if (users > 0) return;
  clearTimeout(timer);
  const closing = browser;
  browser = null;
  (await closing?.catch(() => null))?.close().catch(() => {});
}

// A page of the shared browser with `html` loaded and drawn, given to `use`; closed after.
function withPage(html, use) {
  return withSharedPage(async (page) => {
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }]);
    await page.setViewport({ width: 1200, height: 900 });
    await keepToItself(page);
    await page.setContent(withOfflinePolicy(html), { waitUntil: "load", timeout: 60_000 });
    await settle(page, { changing: CHANGING });
  }, use);
}

/**
 * Whether an export on this machine makes its pictures' copies (encodePictures): true where a Chrome or Edge is
 * found, else why not, as gallery check's and gallery export's note on a heavy picture says it (render/picture-sizes.mjs
 * largePictureNotes: without one, a picture is weighed as the export will embed it, as it is).
 */
export function pictureCopies() {
  const found = findBrowser();
  return found && existsSync(found) ? true : "no Chrome or Edge on this machine makes the export's copy lighter: copy it in at the size the page needs";
}

/**
 * Copies of an export's pictures as src/shared/export-pictures.mjs makes them (encodePicture, its text run in a blank
 * page of the shared browser): for each of `pictures` ([{ bytes, type, ceiling, lossy, quality }]) a Buffer of a
 * WebP, null where none is made, or an Error where the browser could not make one of it (a picture it cannot
 * decode, one too large for its memory: each on its own, so that one such picture leaves the others' copies, as the
 * reader's 导出当前视图副本 tries each on its own) (render/export-pictures.mjs smallerPictures asks it, the command's
 * and the workbench's export). Three at once. No Chrome or Edge on the machine: an error, `reason` "browser".
 */
export async function encodePictures(pictures) {
  // A GALLERY_BROWSER that is not there is none, as pictureCopies above and so gallery check say it (5a-Z: the export tried to start
  // it and said its start failing, the check "no Chrome or Edge").
  const found = findBrowser();
  if (!found || !existsSync(found)) throw Object.assign(new Error("no Chrome or Edge on this machine"), { reason: "browser" });
  return withSharedPage(async (page) => {
    await page.goto("about:blank");
    await page.evaluate(`globalThis.encodePicture = ${encodePicture}`);
  }, async (page) => {
    const made = new Array(pictures.length).fill(null);
    let next = 0;
    const work = async () => {
      for (let at = next++; at < pictures.length; at = next++) {
        const { bytes, type, ceiling, lossy, quality } = pictures[at];
        try {
          const copy = await page.evaluate(async (url, options) => {
            const made = await globalThis.encodePicture(await (await fetch(url)).blob(), options);
            if (!made) return null;
            return new Promise((done) => {
              const reader = new FileReader();
              reader.onload = () => done(String(reader.result).split(",")[1] ?? null);
              reader.readAsDataURL(made);
            });
          }, `data:${type};base64,${bytes.toString("base64")}`, { ceiling: Number.isFinite(ceiling) ? ceiling : 1e9, lossy, quality });
          made[at] = copy ? Buffer.from(copy, "base64") : null;
        } catch (error) {
          made[at] = error instanceof Error ? error : new Error(String(error));
        }
      }
    };
    await Promise.all([work(), work(), work()]);
    return made;
  });
}

// A page of the shared browser, made ready by `open(page)`, given to `use`; closed after. `isolated`: in a
// browser context of its own (its storage, cookies and cache its alone), closed with it.
async function withSharedPage(open, use, { isolated = false, ofTrusted = false } = {}) {
  if (ofTrusted) return withTrustedPage(open, use, { isolated });
  clearTimeout(timer);
  users += 1;
  browser ??= launch().catch((error) => {
    browser = null;
    throw error;
  });
  let page = null;
  let context = null;
  try {
    const shared = await browser;
    if (isolated) context = await shared.createBrowserContext();
    page = await (context ?? shared).newPage();
    await open(page);
    return await use(page);
  } finally {
    await page?.close().catch(() => {});
    if (context) await closed(context.close());
    users -= 1;
    if (users === 0) {
      timer = setTimeout(async () => {
        const closing = browser;
        browser = null;
        (await closing?.catch(() => null))?.close().catch(() => {});
      }, IDLE);
    }
  }
}

// A page of the browser that takes the trusted page's pictures (`trusted`), as withSharedPage gives the offline one's.
async function withTrustedPage(open, use, { isolated = false } = {}) {
  clearTimeout(trustedTimer);
  trustedUsers += 1;
  trusted ??= launch({ offline: false }).catch((error) => {
    trusted = null;
    throw error;
  });
  let page = null;
  let context = null;
  try {
    const shared = await trusted;
    if (isolated) context = await shared.createBrowserContext();
    page = await (context ?? shared).newPage();
    await open(page);
    return await use(page);
  } finally {
    await page?.close().catch(() => {});
    if (context) await closed(context.close());
    trustedUsers -= 1;
    if (trustedUsers === 0) {
      trustedTimer = setTimeout(async () => {
        const closing = trusted;
        trusted = null;
        (await closing?.catch(() => null))?.close().catch(() => {});
      }, IDLE);
    }
  }
}

/**
 * Wait until the report `page` shows is drawn: its fonts in, the kit's first drawing done
 * (html[data-doc-drawn], on a page with the kit's runtime), then the page the same in three
 * looks 100ms apart (its height, the styles its scripts set, on elements or in stylesheets they
 * adopted, its drawings and pictures), so that what a Sheet or a disclosure just shown draws is in
 * too; never a wait of fixed length alone. Each wait ends after `timeout` ms at most, the last after
 * `changing` ms: what was not reached by then is returned (the PDF goes on with the page as it is;
 * gallery qa says so), [] when everything was. The PDF and the chart pictures give the last wait
 * 600ms (`CHANGING`): under reduced motion, which they ask for, the kit's tables can keep changing
 * their width, and the page is printed as it is then.
 */
export async function settle(page, { timeout = 15_000, changing = timeout } = {}) {
  const late = [];
  // A wait in the page, true when it got there; false (too late) or the error that ended it is said.
  const reached = (what, done, ms = timeout) => {
    if (done !== true) late.push(`${what} (${done === false ? `not in ${ms / 1000}s` : done})`);
  };
  const within = (wait, ms = timeout) => page.evaluate(wait, ms).catch((error) => error.message);
  reached("the fonts loaded", await within(FONTS_LOADED));
  reached("the kit's first drawing done (data-doc-drawn)", await within(KIT_DRAWN));
  reached("the page done changing", await within(DONE_CHANGING, changing), changing);
  return late;
}

// settle's three waits, each run in the page with its time in ms, true when it got there, false when too late.
/** The page's fonts loaded. */
export const FONTS_LOADED = (ms) => Promise.race([
  Promise.resolve(document.fonts?.ready).then(() => true),
  new Promise((resolve) => setTimeout(() => resolve(false), ms)),
]);
/** The kit's first drawing done (html[data-doc-drawn]), on a page with the kit's runtime. */
export const KIT_DRAWN = (ms) => new Promise((resolve) => {
  const started = Date.now();
  const check = () => {
    if (!globalThis.DocKit || document.documentElement.hasAttribute("data-doc-drawn")) {
      globalThis.DocCode?.colorAll?.(); // its code blocks colored too, which the kit does once the page is idle (code.js)
      resolve(true);
    }
    else if (Date.now() - started > ms) resolve(false);
    else setTimeout(check, 50);
  };
  check();
});
/** The page the same in three looks 100ms apart. */
export const DONE_CHANGING = (ms) => new Promise((resolve) => {
  const look = () => [
    document.documentElement.scrollHeight,
    ...[...document.querySelectorAll("[style]")].map((element) => element.getAttribute("style")),
    // The stylesheets the page's scripts made and adopted, which no element shows: the kit lays its
    // flowcharts out in one (their rows, widths and arrows), worked out again as their width changes.
    ...[...(document.adoptedStyleSheets ?? [])].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)),
    ...[...document.querySelectorAll("svg, canvas")].map((drawing) => drawing.outerHTML.length),
    [...document.images].filter((image) => image.complete).length,
  ].join("|");
  const started = Date.now();
  let last = look();
  let same = 0;
  const check = () => {
    const now = look();
    same = now === last ? same + 1 : 0;
    last = now;
    if (same >= 3) resolve(true);
    else if (Date.now() - started > ms) resolve(false);
    else setTimeout(check, 100);
  };
  setTimeout(check, 100);
});

// Everything of the page in sight, as a document read in full: in the light theme (paper is light,
// whatever the system says), each Sheet panel shown under its own tab (a copy of the tab row
// holding that tab alone, as the page shows the one selected: the same pill, not a heading), the
// tab row itself gone; each disclosure open; then drawn again.
async function showEverything(page) {
  await page.evaluate(SHOW_EVERYTHING);
  await settle(page, { changing: CHANGING });
}

/** showEverything's part in the page. */
export const SHOW_EVERYTHING = () => {
  document.documentElement.setAttribute("data-doc-theme", "light");
  for (const area of document.querySelectorAll("[data-doc-sheets]")) {
    const row = area.querySelector(":scope > .doc-sheet-tabs");
    if (!row) continue;
    for (const tab of row.querySelectorAll(":scope > .doc-sheet-tab")) {
      const key = tab.getAttribute("data-sheet-tab");
      const panel = [...area.querySelectorAll(":scope > [data-doc-sheet]")].find((each) => each.getAttribute("data-doc-sheet") === key);
      if (!panel) continue;
      panel.hidden = false;
      panel.removeAttribute("aria-hidden");
      panel.style.setProperty("display", "block", "important");
      const label = row.cloneNode(false);
      label.removeAttribute("id");
      label.removeAttribute("role");
      label.style.setProperty("break-after", "avoid");
      const pill = tab.cloneNode(true);
      pill.removeAttribute("id");
      pill.setAttribute("aria-selected", "true");
      pill.classList.add("is-active");
      label.append(pill);
      panel.before(label);
    }
    row.style.setProperty("display", "none", "important");
  }
  for (const details of document.querySelectorAll("details")) details.open = true;
  window.dispatchEvent(new Event("resize"));
};

// Each paper's width in CSS pixels (96 to the inch: A4 210mm, A3 297mm, Letter and Legal 8.5in,
// Tabloid 11in), and the margin on either side of it (1 inch).
export const PAPER_WIDTH = Object.freeze({ A4: 793.7, A3: 1122.5, Letter: 816, Legal: 816, Tabloid: 1056 });
export const MARGIN = 96;
/** The window's scrollbar's width, in the page (layOutForPrint). */
export const SCROLLBAR = () => Math.max(0, innerWidth - document.documentElement.clientWidth);

// The page laid out as it will print before it is printed: the print media's rules on, and the window
// as wide as what the paper prints across at the scale asked for (`width`, CSS px), so that what the
// kit works out from the width it is drawn at (a flowchart's rows under 自动 and its turning arrows,
// a chart, a table's columns) is worked out at the width it prints at. Chrome lays the page out again
// for its sheets of paper without running the page's scripts, so without this they kept what they
// worked out for the 1200px window: a flowchart's rows of five, each card squeezed under the least
// width the kit gives one (116px) once printed 602px wide. (A flowchart now works its layout out again
// as the print media comes, which a browser's own print gives it too: runtime/flowchart.js; a chart
// and a table do not. Here the media is print already, so the flowchart's rows come from the width
// alone, and a flowchart that fits on a page is kept on one by the rule the kit writes for print.) A flowchart prints as a screen as wide as
// the paper shows it (the user's decision of 2026-10-25, printed as it is shown, with no print rule
// of its own; 自动 measured at the printed page's width); the window's scrollbar, when it has one, is
// added, so the page is that wide.
async function layOutForPrint(page, width) {
  await page.emulateMediaType("print");
  const bar = await page.evaluate(SCROLLBAR);
  await page.setViewport({ width: Math.floor(width) + bar, height: 900 });
  await settle(page, { changing: CHANGING });
}

/** A PDF of report `html` (an offline file): `paper` one of PAPERS, `scale` 0.1–2; 1 inch margins. */
export function pdfOf(html, { paper = "A4", scale = 1 } = {}) {
  const format = PAPERS.includes(paper) ? paper : "A4";
  const factor = Math.min(2, Math.max(0.1, scale));
  return withPage(html, async (page) => {
    await showEverything(page);
    await layOutForPrint(page, (PAPER_WIDTH[format] - 2 * MARGIN) / factor);
    return Buffer.from(await page.pdf({
      format,
      scale: factor,
      printBackground: true,
      margin: { top: "1in", right: "1in", bottom: "1in", left: "1in" },
    }));
  });
}

// The room of a card's ground round what it draws, in its picture (cardDrawnBox of the figure's component).
const CARD_ROOM = 8;

/**
 * Pictures (PNG) of the chart cards of report `html`, in their order (main figure.doc-figure; the first `most`, none more taken once
 * `deadline`, a Date.now(), is past), each of what the card draws alone (cardDrawnBox); null for one that cannot be taken.
 */
export function chartPictures(html, { most = Infinity, deadline = Infinity } = {}) {
  return withPage(html, async (page) => {
    await showEverything(page);
    const window = page.viewport();
    const cards = (await page.$$("main figure.doc-figure")).slice(0, most);
    const pictures = [];
    for (const card of cards) {
      if (Date.now() > deadline) break;
      let taller = 0;
      try {
        // One that opens apart from the page's flow as that shows it: open, drawn at its width, and what
        // holds it open first, as a closed card leaves what it holds no box. Such a card has a height of
        // its own (the settings dialogs', at most the window's) and scrolls inside, so for the picture
        // it takes its content's height, no more than the window's, and the window grows by the
        // chart's height.
        taller = await card.evaluate(async (node, apart) => {
          const opened = [];
          for (let at = node.closest(apart); at; at = at.parentElement.closest(apart)) opened.unshift(at);
          for (const each of opened) {
            each.style.setProperty("height", "auto");
            each.style.setProperty("max-height", "calc(100dvh - (2 * var(--doc-dialog-margin)))");
            each.showModal();
          }
          await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
          return opened.length ? Math.ceil(node.getBoundingClientRect().height) : 0;
        }, APART);
        if (taller) {
          await page.setViewport({ ...window, height: window.height + taller });
          await settle(page, { changing: CHANGING });
        }
        await card.evaluate((node) => node.scrollIntoView({ block: "center" }));
        const clip = await card.evaluate(cardDrawnBox, CARD_ROOM);
        pictures.push(Buffer.from(await card.screenshot({ type: "png", ...(clip ? { clip } : {}) })));
      } catch {
        pictures.push(null);
      }
      await card.evaluate((node, apart) => { // over the cards after it, were it left open
        for (let at = node.closest(apart); at; at = at.parentElement.closest(apart)) {
          at.close();
          at.style.removeProperty("height");
          at.style.removeProperty("max-height");
          if (!at.getAttribute("style")) at.removeAttribute("style");
        }
      }, APART).catch(() => {});
      if (taller) await page.setViewport(window).catch(() => {});
    }
    return pictures;
  });
}

// A block's picture (blockPicture): the window's least and greatest width while it is fitted to the block, the
// tallest it grows to for a block taller than it (CSS px), and the ground left above and below the block in it.
const NARROWEST = 320;
const WIDEST = 4000;
const TALLEST = 8000;
const ROOM = 16;

/**
 * A picture (a PNG, a Buffer) of one block of a document as its reader's page shows it (the block menu's
 * 下载为图片: ./picture.mjs marks it, `selector` finding it): the document's page as a reader sees it (the trusted page: its
 * scripts Gallery's alone, by its nonce and policy: src/server/trusted-page.mjs), which Gallery's server answers at `address`
 * (http://127.0.0.1:<port>/…, the document's page's own) to the one request that carries the key `pageKey()` gives
 * (src/server/picture-pages.mjs: one-time, issued as the browser goes there, sent in PICTURE_HEADER on that navigation of the
 * main frame alone), in a browser context of its own: its own requests (the kit's files, its pictures, what its blocks read of
 * the workspace, its charts' frames of the chart sandbox) go to the server there as a reader's page's do, from a page this
 * computer served (never one the request interception answered: Chrome's Local Network Access checks take such a page for one
 * of the public internet and refuse its frames of 127.0.0.1), and its window goes to no other page.
 * `state`: [key, value]s of what the reader chose of its reading in their browser (render/kit/state.js),
 * in its storage before the page runs; `theme`, "light" or "dark", asked of the page as the workbench asks
 * it, the system's the same. The window `width` × `height` (CSS px) as the reader's page has it, then made
 * wider or narrower, three steps at most, until the block is `blockWidth` wide as there (the page beside
 * the editor's rooms may have its column narrower than a reader's); what hides the block opened
 * (DocKit.reveal: a disclosure, a Sheet's tab, a detail card); the window as tall as the block where it is
 * taller. Taken at `density` device pixels to a CSS pixel, the page's ground under what the block leaves
 * clear; with `body`, a card's of what it draws alone (cardDrawnBox: a chart of a selection copied as rich text, its title and caption
 * the copy's words). Throws with `reason` "hidden" when the block is not on the page or takes no room there.
 */
export function blockPicture({ address, pageKey, selector, theme = "light", width = 1200, height = 900, blockWidth = null, state = [], density = 2, body = false }) {
  if (typeof pageKey !== "function") throw new Error("a block's picture is taken of the trusted page its server answers by a key (src/server/picture-pages.mjs)");
  const hidden = () => Object.assign(new Error("the block takes no room on the page"), { reason: "hidden" });
  const viewport = (page, size) => page.setViewport({ ...size, deviceScaleFactor: density });
  return withSharedPage(async (page) => {
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: theme }]);
    await viewport(page, { width, height });
    await page.evaluateOnNewDocument((entries, theme) => {
      try {
        for (const [key, value] of entries) localStorage.setItem(key, value);
      } catch {} // no storage: the reading the file says
      document.addEventListener("DOMContentLoaded", () => dispatchEvent(new CustomEvent("doc-theme-request", { detail: { theme } })), { once: true });
    }, state, theme);
    // The page's own navigation, once, carries the key; any other of the main frame goes nowhere.
    let sent = false;
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      if (request.isInterceptResolutionHandled()) return;
      if (request.frame() !== page.mainFrame() || !request.isNavigationRequest()) request.continue().catch(() => {});
      else if (!sent && request.url() === address) {
        sent = true;
        let key;
        try {
          key = pageKey();
        } catch {
          return void request.abort().catch(() => {});
        }
        request.continue({ headers: { ...request.headers(), [PICTURE_HEADER]: key } }).catch(() => {});
      } else request.abort().catch(() => {});
    });
    await page.goto(address, { waitUntil: "load", timeout: 60_000 });
    await settle(page, { changing: CHANGING });
  }, async (page) => {
    const target = await page.$(selector);
    if (!target) throw hidden();
    await target.evaluate((node) => globalThis.DocKit?.reveal?.(node));
    await settle(page, { changing: CHANGING });
    const shown = () => target.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return { width: box.width, height: box.height };
    });
    // As wide as on the reader's page: the window changed by what the block lacks, as far as the block
    // follows the window (its share of the column: `slope`), the nearest kept.
    let size = { width, height };
    let box = await shown();
    if (box.width < 1 || box.height < 1) throw hidden();
    let best = { size, box };
    for (let step = 0, slope = 1; Number.isFinite(blockWidth) && step < 3 && Math.abs(box.width - blockWidth) >= 0.5; step += 1) {
      const next = Math.round(Math.min(WIDEST, Math.max(NARROWEST, size.width + (blockWidth - box.width) / slope)));
      if (next === size.width) break;
      await viewport(page, { width: next, height });
      await settle(page, { changing: CHANGING });
      const now = await shown();
      const followed = (now.width - box.width) / (next - size.width);
      size = { width: next, height };
      box = now;
      if (Math.abs(box.width - blockWidth) < Math.abs(best.box.width - blockWidth)) best = { size, box };
      if (!(followed > 0.05)) break; // the block's width does not follow the window's
      slope = Math.min(2, followed);
    }
    if (best.size !== size) {
      await viewport(page, best.size);
      await settle(page, { changing: CHANGING });
      size = best.size;
      box = await shown();
    }
    if (box.height + 2 * ROOM > size.height) {
      await viewport(page, { width: size.width, height: Math.min(TALLEST, Math.ceil(box.height) + 2 * ROOM) });
      await settle(page, { changing: CHANGING });
    }
    await target.evaluate((node) => node.scrollIntoView({ block: "center", inline: "nearest" }));
    const clip = body ? await target.evaluate(cardDrawnBox, CARD_ROOM) : null;
    return Buffer.from(await target.screenshot({ type: "png", ...(clip ? { clip } : {}) }));
  }, { isolated: true, ofTrusted: true });
}

// ---------- 复制为富文本's pictures (src/transfer/rich/materialize.mjs) ----------

// The tallest a picture made again is (CSS px, its width scaled with it): a canvas no browser refuses. And the widest and the tallest
// a formula is taken (CSS px): one past it is its TeX.
const RECODED_TALLEST = 10_000;
const FORMULA_SIDE = 4000;

/**
 * Pictures every program a copy is pasted into reads (复制为富文本: an SVG, a WebP, an AVIF, an icon; one wider than it needs):
 * each of `pictures` ([{ bytes, type, widest, lossy }]) drawn in a blank page of the shared browser (the offline one: its address
 * about:blank, nothing it may fetch but its own data: address) at `widest` CSS px at most (RECODED_TALLEST high), and written
 * again as a PNG, a JPEG of quality 0.9 on white where `lossy` (a photo). For each { bytes, type, width, height } (its pixels),
 * null where the browser cannot draw it (a picture it does not read, an SVG of no size it says), an Error where it failed. Two at
 * once. No Chrome or Edge on the machine: an error, `reason` "browser".
 */
export async function recodedPictures(pictures) {
  const found = findBrowser();
  if (!found || !existsSync(found)) throw Object.assign(new Error("no Chrome or Edge on this machine"), { reason: "browser" });
  return withSharedPage(async (page) => {
    await page.goto("about:blank");
  }, async (page) => {
    const made = new Array(pictures.length).fill(null);
    let next = 0;
    const work = async () => {
      for (let at = next++; at < pictures.length; at = next++) {
        const { bytes, type, widest = 2000, lossy = false } = pictures[at];
        try {
          const drawn = await page.evaluate(async (url, widest, tallest, lossy) => {
            const image = new Image();
            image.src = url;
            try {
              await image.decode();
            } catch {
              return null;
            }
            const width = image.naturalWidth;
            const height = image.naturalHeight;
            if (!width || !height) return null;
            const scale = Math.min(1, widest / width, tallest / height);
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(width * scale));
            canvas.height = Math.max(1, Math.round(height * scale));
            const context = canvas.getContext("2d");
            if (lossy) {
              context.fillStyle = "#ffffff";
              context.fillRect(0, 0, canvas.width, canvas.height);
            }
            context.imageSmoothingQuality = "high";
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            const type = lossy ? "image/jpeg" : "image/png";
            const blob = await new Promise((done) => canvas.toBlob(done, type, 0.9));
            if (!blob) return null;
            const data = await new Promise((done) => {
              const reader = new FileReader();
              reader.onload = () => done(String(reader.result).split(",")[1] ?? null);
              reader.readAsDataURL(blob);
            });
            return data ? { data, type, width: canvas.width, height: canvas.height } : null;
          }, `data:${type};base64,${Buffer.from(bytes).toString("base64")}`, widest, RECODED_TALLEST, Boolean(lossy));
          made[at] = drawn ? { bytes: Buffer.from(drawn.data, "base64"), type: drawn.type, width: drawn.width, height: drawn.height } : null;
        } catch (error) {
          made[at] = error instanceof Error ? error : new Error(String(error));
        }
      }
    };
    await Promise.all([work(), work()]);
    return made;
  });
}

/**
 * Pictures of formulas (复制为富文本's, where the program a copy is pasted into reads no formula): each of `formulas` ([{ html,
 * display }]: KaTeX's markup of it, the conversion worker's) laid out at once in a blank page of the shared browser (offline,
 * its text given, KaTeX's stylesheet `css` with its fonts inside: nothing fetched), dark on white at 16 px, and taken twice its
 * size: for each { bytes (a PNG), width, height (CSS px: what it is shown at, an inline one as high as its TeX), depth
 * (CSS px below the words' baseline) }, null for one that cannot be taken (past FORMULA_SIDE either way too). `deadline`: the time
 * (Date.now()) after which none more is taken (null each). No Chrome or Edge: an error, `reason` "browser".
 */
export async function formulaPictures(formulas, { css = "", deadline = Infinity } = {}) {
  const found = findBrowser();
  if (!found || !existsSync(found)) throw Object.assign(new Error("no Chrome or Edge on this machine"), { reason: "browser" });
  if (formulas.length === 0) return [];
  const rows = formulas.map(({ html, display }, at) => `<div class="row"><span class="formula${display ? " display" : ""}" data-at="${at}">${typeof html === "string" ? html : ""}</span><span class="base"></span></div>`).join("");
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${String(css).replace(/<\/style/gi, "<\\/style")}
html, body { margin: 0; background: #ffffff; color: #2d2d2d; }
body { font: 16px/1.5 serif; padding: 8px; }
.row { white-space: nowrap; margin: 0 0 8px; }
.formula { display: inline-block; padding: 1px 2px; background: #ffffff; }
.formula.display .katex-display { margin: 0; }
.formula.display { padding: 4px 6px; }
.base { display: inline-block; width: 0; height: 0; }
</style></head><body>${rows}</body></html>`;
  return withSharedPage(async (opened) => {
    await opened.setViewport({ width: 1200, height: 900, deviceScaleFactor: 2 });
    await keepToItself(opened);
    await opened.setContent(withOfflinePolicy(page), { waitUntil: "load", timeout: 60_000 });
    await opened.evaluate(() => document.fonts.ready.then(() => undefined));
  }, async (opened) => {
    // Each formula's box and the baseline of its line (the empty box beside it stands on it), in the page's coordinates: an inline
    // one as high as its TeX (KaTeX's struts: the height and depth of each of its parts, a pixel over and under them), none of the
    // line's leading, which made it a line and a half high, its words small and high in it (the user's of 2026-12-17).
    const boxes = await opened.evaluate((side) => [...document.querySelectorAll(".formula")].map((node) => {
      const whole = node.getBoundingClientRect();
      const base = node.nextElementSibling.getBoundingClientRect().top;
      const empty = !node.querySelector(".katex");
      const struts = node.classList.contains("display") ? [] : [...node.querySelectorAll(".katex-html .katex-strut, .katex-html .strut")].map((strut) => strut.getBoundingClientRect()).filter((box) => box.height > 0);
      const top = struts.length ? Math.max(whole.top, Math.min(...struts.map((box) => box.top)) - 1) : whole.top;
      const bottom = struts.length ? Math.min(whole.bottom, Math.max(...struts.map((box) => box.bottom)) + 1) : whole.bottom;
      const box = { left: whole.left, width: whole.width, top, height: bottom - top, bottom };
      return empty || !box.width || !box.height || box.width > side || box.height > side ? null : { x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height, base: base + scrollY };
    }), FORMULA_SIDE);
    const made = [];
    for (const box of boxes) {
      if (!box || Date.now() > deadline) {
        made.push(null);
        continue;
      }
      try {
        const clip = { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.x + box.width) - Math.floor(box.x), height: Math.ceil(box.y + box.height) - Math.floor(box.y) };
        const bytes = Buffer.from(await opened.screenshot({ type: "png", clip, captureBeyondViewport: true }));
        made.push({ bytes, width: clip.width, height: clip.height, depth: Math.round(Math.max(0, clip.y + clip.height - box.base) * 10) / 10 });
      } catch {
        made.push(null);
      }
    }
    return made;
  });
}
