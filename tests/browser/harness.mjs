import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { pathToFileURL } from "node:url";
import { AGENT_VARIABLES } from "../../src/cli/agent-skill.mjs";
import { addBlockIds } from "../../src/editor/source.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { SETTINGS_MARK } from "../../src/shared/places.mjs";
import { HOME_CARDS } from "../../src/shared/pages.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { DEFAULT_SETTINGS, FOLDERS_VERSION, canonicalRoot, folderIdentityNow } from "../../src/shared/folders.mjs";
import { randomBase32Id } from "../../src/shared/ids.mjs";
import { folderProjectId } from "../../src/shared/project-id.mjs";
import { pageLink, shortFolderLink } from "../../src/shared/page-links.mjs";
import { headOf, headSplices, withSplices } from "../../src/formats/gallery-html/index.mjs";
import { globalPlaces } from "../../src/shared/gallery-paths.mjs";
import { STATE_KINDS, statePaths } from "../../src/core/documents/state.mjs";
import { iconMarkup } from "../../src/shared/emoji/icon-value.mjs";
import { addShipped as addShippedTo, recordOf, shippedBlock, writeRecord } from "../../src/shared/shipped-blocks.mjs";
import { skippedName } from "../../src/server/folder-scan.mjs";
import { locateFiles } from "./folder-locate.mjs";
import { SYSTEM_TEMP } from "../sweep-temp.mjs";
import { emptyOnDisk } from "../registry-records.mjs";

// `run` (synchronous) with this process's environment set for that moment as the studio's servers and commands have it (its
// GALLERY_ASSETS_DIR and GALLERY_DATA_DIR), and put back after it whatever happened. For the shared modules that place the global
// things by layoutOf (src/shared/shipped-blocks.mjs addShipped, recordOf, writeRecord), run here on the studio's folder.
function asStudio(root, run) {
  const env = studioEnv(root);
  const keys = ["GALLERY_ASSETS_DIR", "GALLERY_DATA_DIR"];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { GALLERY_ASSETS_DIR: env.GALLERY_ASSETS_DIR, GALLERY_DATA_DIR: env.GALLERY_DATA_DIR });
  try {
    return run();
  } finally {
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
}

// The browser tests' studio (docs/testing.md "The folder studio"): a temporary directory whose studio/ is a plain folder, registered
// as the default folder (我的文档: GALLERY_DEFAULT_WORKSPACE, the data folder's settings.json mark), with copies of the fixture
// documents (each a Gallery document of one .html, <slug>/<slug>.html beside its assets/: tests/browser/fixtures/make-studio.mjs
// made them from the old fixtures by the migration's converter); a Vite preview server of its own on a free port (one of
// GALLERY_TEST_PORTS, "4200-4260", when set), and an installed Chrome or Edge driven by puppeteer-core; the downloads and the
// scenarios' own files beside it. The project's documents and editor state are never touched, and a preview server already
// running (npm run dev:local) is left alone. A scenario gets the fixtures with block ids (as a document is from its first
// version on), or with ids: false as they are on disk, without.
//
// The fixture: `sample`, the document the scenarios work on (tests/browser/fixtures/sample/ is the old fixture it was made from,
// a copy of an earlier Component Catalog, kept as it is so that the Component Catalog can change without them), each document
// named by its slug: t.url(slug) its page at /~fp-<folder id>/generated/<file id>.html (the file id asked of the server, as
// gallery open asks: ./folder-locate.mjs), t.read and t.write its file, t.readJson its head read back into doc.json's shape.
// Before each scenario the folder is registered anew (a fresh id: a fresh runtime, nothing kept of the last scenario's files).
const SAMPLE = "sample";
const STUDIO_FIXTURES = path.join(projectRoot, "tests", "browser", "fixtures", "studio");
const LOCATE = path.join(projectRoot, "tests", "browser", "folder-locate.mjs");
// The file of document `slug` of the studio, relative to the studio's folder: <slug>/<slug>.html; docs/<slug>.html for a slug
// that is a name the folder's column passes over by itself (src/server/folder-scan.mjs skippedName: target, build, out…), where
// <slug>/ would be a folder the sidebar lists nothing of and the watcher hears nothing in (5a-S: gallery new refuses it).
const folderDoc = (slug) => (skippedName(slug) ? `docs/${slug}.html` : `${slug}/${slug}.html`);
/** `text` a Gallery document (its head's gallery:format written where there is none: a fixture's <slug>/doc.html was one by its place). */
export const asGalleryDocument = (text) => (/<meta\s[^>]*name=["']gallery:format["']/i.test(text) || !/<head[\s>]/i.test(text) ? text : withSplices(text, headSplices(text, { format: true })));
/** The <main> element of document text `text` (its data-doc-id taken out: Gallery writes the Native ID there at a first edit), or null: what t.body compares. */
export const mainOf = (text) => {
  const found = /<main\b[^>]*>[\s\S]*<\/main>/i.exec(String(text ?? ""));
  return found ? found[0].replace(/^<main\b[^>]*>/i, (open) => open.replace(/\sdata-doc-id="[^"]*"/i, "")) : null;
};
// What doc.json said of a document (the shape scenarios read), read back from the head and header of its file (title: the big
// title's words, else the <title>; description, look: the head's metas; icon: the header's .doc-icon, an emoji or a picture's src).
function headFacts(text) {
  const head = headOf(text);
  const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  const big = /<h1\b[^>]*class="[^"]*\bdoc-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(text);
  const header = /<header\b[^>]*class="[^"]*\bdoc-header\b[^"]*"[^>]*>([\s\S]*?)<\/header>/i.exec(text)?.[1] ?? "";
  const icon = /<div\b[^>]*class="doc-icon"[^>]*>([\s\S]*?)<\/div>/i.exec(header)?.[1] ?? null;
  const picture = icon === null ? null : /<img\b[^>]*\bsrc="([^"]*)"/i.exec(icon)?.[1] ?? null;
  // An icon of the 图标 tab is its element's data-icon (iconMarkup), as doc.json said it.
  const glyph = /<div\b[^>]*class="doc-icon"[^>]*\bdata-icon="([^"]*)"/i.exec(header)?.[1] ?? null;
  const facts = { title: big ? plain(big[1]) : head.title ?? "" };
  if (head.description !== null) facts.description = head.description;
  if (Object.keys(head.look).length) facts.look = head.look;
  if (glyph) facts.icon = glyph;
  else if (icon !== null && (picture ?? plain(icon))) facts.icon = picture ?? plain(icon);
  return facts;
}
// `text` with doc.json's `facts` written where a Gallery document keeps them, as an Agent writes them into its file (t.writeFacts):
// title the big title's words and the <title>'s; icon the header's .doc-icon before the big title (null: taken
// away; iconMarkup's element); description and look the head's metas (headSplices: look's choices as gallery:look, the author's).
function withFacts(text, { title, icon, description, look } = {}) {
  const escape = (words) => String(words).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let out = text;
  if (title !== undefined) {
    out = out.replace(/(<h1\b[^>]*class="[^"]*\bdoc-title\b[^"]*"[^>]*>)[\s\S]*?(<\/h1>)/i, (whole, open, close) => `${open}${escape(title)}${close}`);
    out = out.replace(/(<title>)[\s\S]*?(<\/title>)/i, (whole, open, close) => `${open}${escape(title)}${close}`);
  }
  if (icon !== undefined) {
    out = out.replace(/(<header\b[^>]*class="[^"]*\bdoc-header\b[^"]*"[^>]*>)([\s\S]*?)(<\/header>)/i, (whole, open, inner, close) => {
      const bare = inner.replace(/[ \t]*<div\b[^>]*class="doc-icon"[^>]*>[\s\S]*?<\/div>[ \t]*\r?\n?/i, "");
      if (icon === null) return `${open}${bare}${close}`;
      return `${open}${bare.replace(/([ \t]*)(<h1\b)/i, (line, indent, h1) => `${indent}${iconMarkup(icon)}\n${indent}${h1}`)}${close}`;
    });
  }
  // null takes the meta away (headSplices leaves one it is given none for).
  for (const [name, value] of [["description", description], ["gallery:look", look]]) {
    if (value === null) out = out.replace(new RegExp(`[ \\t]*<meta\\s+name="${name}"[^>]*>[ \\t]*\\r?\\n?`, "i"), "");
  }
  if ((description ?? look) != null) out = withSplices(out, headSplices(out, { description: description ?? undefined, look: look ?? undefined }));
  return out;
}
// Commands and servers use test-owned registry data, never the user's registry.
process.env.GALLERY_DATA_DIR ||= path.join(os.tmpdir(), "gallery-browser-data");
// Nor do they find what is installed on this machine: the desktop app, npm's gallery and npm, the agents' skills
// (src/cli/skill-record.mjs installsHome).
process.env.GALLERY_INSTALLS_HOME ||= path.join(process.env.GALLERY_DATA_DIR, "installs");
// Test servers open no browser by themselves (GALLERY_NO_BROWSER), and nothing of the system at all, a reader's 在文件夹中显示 and
// external editor included (GALLERY_NO_SYSTEM_OPEN: src/workbench/reveal.mjs).
process.env.GALLERY_NO_BROWSER ||= "1";
process.env.GALLERY_NO_SYSTEM_OPEN ||= "1";
// No command a scenario runs is an Agent's, whoever runs the tests (src/cli/agent-skill.mjs: one without the skill is told so on stderr).
for (const name of Object.values(AGENT_VARIABLES).flat()) delete process.env[name];
// 发送给 Agent's tools: the fake one alone (src/server/agents/providers.mjs), never the user's own.
process.env.GALLERY_AGENTS ||= "fake";
// No Vite the studio starts keeps Node's compile cache (vite.js calls module.enableCompileCache(): an entry of about 14 MB a start,
// never taken away; docs/testing.md "Temporary folders").
process.env.NODE_DISABLE_COMPILE_CACHE ||= "1";
// The words Gallery writes into files (a new document's starter, the home page's title…) follow the system's
// language (src/shared/file-language.mjs); the scenarios read them in Chinese on any machine.
process.env.GALLERY_LANGUAGE = "zh";
// A studio and all its registered document folders share one service, data directory and default home (the studio's folder,
// registered as 我的文档). The studio's global things (its asset folder, data folder, recycle bin) and its temporary folder are in
// its root, never the user's.
export const studioEnv = (root) => {
  const tmp = path.join(root, "tmp");
  return { TEMP: tmp, TMP: tmp, TMPDIR: tmp, GALLERY_DATA_DIR: path.join(root, "data"), GALLERY_ASSETS_DIR: path.join(root, "assets"), GALLERY_SYSTEM_TRASH: path.join(root, "system-trash"), GALLERY_DEFAULT_WORKSPACE: path.join(root, "studio") };
};
const viteBin = path.join(projectRoot, "node_modules", "vite", "bin", "vite.js");
// The test browser's switches (launch, below).
const BROWSER_ARGS = ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", ...(process.env.GALLERY_TEST_SANDBOX_INPROCESS ? [] : ["--enable-features=IsolateSandboxedIframes"])];
// What the trusted page's policy stopped (src/server/trusted-page.mjs), told apart in the page as it happens: what the
// document's own code is (a script of the document's, data-doc-script, which runs nowhere on the trusted page by design; an
// on… attribute of its content; a request of its own to another origin; anything in a chart frame, whose code is the
// document's) is passed over; anything else (a script of Gallery's without the nonce, a file of Gallery's own origin
// refused) is said as a console error the scenario fails on. Chrome's own lines for every one of them are left out
// (createTest), so that a scenario's check sees only what this tells.
export const POLICY_WATCH = () => {
  if (self.origin === "null") return; // a chart frame, an isolated preview (an opaque origin): the document's code
  if (location.protocol === "about:" && window !== top) return; // a frame the document wrote (srcdoc): its own code
  addEventListener("securitypolicyviolation", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const directive = event.effectiveDirective || event.violatedDirective || "";
    const own = Boolean(target?.closest?.("[data-doc-dev]"));
    const blocked = String(event.blockedURI ?? "");
    if (/^script-src/.test(directive)) {
      if (target?.hasAttribute?.("data-doc-script")) return; // a script of the document's
      // One of its own address (a data: or blob: one is said by its scheme alone)
      if (blocked !== "inline" && [...document.querySelectorAll("script[data-doc-script][src]")].some((script) => script.src === blocked || (/^(?:data|blob)$/.test(blocked) && script.src.startsWith(`${blocked}:`)))) return;
      if (directive === "script-src-attr" && !own) return; // an on… attribute of the document's content
      if (blocked === "inline" && /^javascript:/i.test(String(event.sample ?? ""))) return; // a javascript: address of the document's
      if (blocked === "inline" && !target && document.querySelector('[href^="javascript:" i], [src^="javascript:" i]')) return; // one followed (no element said)
    } else if (directive === "object-src" || directive === "base-uri" || directive === "form-action") {
      if (!own) return; // Gallery writes no <object>, <embed>, <base> or form: the document's
    } else {
      let away = true;
      try {
        away = new URL(blocked, location.href).origin !== location.origin;
      } catch {}
      if (away && !own) return; // a request of the document's to another origin (a picture, a font, a style of the web)
    }
    console.error(`[gallery-test] the trusted page's policy stopped Gallery's own: ${directive} ${blocked.slice(0, 200)} (${target ? target.outerHTML.slice(0, 160) : "no element"}) ${String(event.sample ?? "").slice(0, 80)}`);
  }, true);
};
const POLICY_LINE = /violates the following Content Security Policy directive|Refused to (?:load|execute|frame|connect|apply)/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// These runs share the machine with whoever is working at it: all that a run starts inherits this
// priority, so that a person's typing and windows come first.
const LOW = os.constants.priority.PRIORITY_BELOW_NORMAL;
os.setPriority(LOW);

// Chrome sets its GPU process above normal and a visible page's process to normal itself, past the
// priority they inherited: each of its processes is lowered as it comes. Returns the timer.
async function keepLow(browser) {
  const system = await browser.target().createCDPSession();
  const lower = async () => {
    const { processInfo } = await system.send("SystemInfo.getProcessInfo").catch(() => ({ processInfo: [] }));
    for (const { id } of processInfo) {
      try {
        os.setPriority(id, LOW);
      } catch {} // gone meanwhile
    }
  };
  await lower();
  const keeping = setInterval(lower, 3000);
  keeping.unref();
  return keeping;
}

// A studio (a Chrome and a server) holds one of the machine's GALLERY_TEST_STUDIOS slots (6) while it
// is open, whichever worktree or session it belongs to, and waits its turn when none is free. A slot
// is a file in the OS temp folder (the system's, SYSTEM_TEMP: not a run's own, tests/own-temp.mjs) that its run keeps
// fresh, so that one a killed run left counts for nothing. Waiting ends in an error after SLOT_WAIT: two runs that each hold slots and want more
// would otherwise wait for each other for good.
const SLOTS = path.join(SYSTEM_TEMP, "gallery-browser-slots");
const SLOT_COUNT = Number(process.env.GALLERY_TEST_STUDIOS) || 6;
const SLOT_KEPT = 20_000;
const SLOT_STALE = 180_000;
const SLOT_WAIT = 3_600_000;
async function takeSlot() {
  await fs.mkdir(SLOTS, { recursive: true });
  const asked = Date.now();
  for (let waited = false; ; waited = true) {
    for (let index = 0; index < SLOT_COUNT; index++) {
      const file = path.join(SLOTS, String(index));
      const age = await fs.stat(file).then(({ mtimeMs }) => Date.now() - mtimeMs, () => null);
      if (age !== null && age > SLOT_STALE) await fs.rm(file, { force: true });
      const taken = await fs.open(file, "wx").catch(() => null);
      if (!taken) continue;
      await taken.close();
      const keeping = setInterval(() => fs.utimes(file, new Date(), new Date()).catch(() => {}), SLOT_KEPT);
      keeping.unref();
      return async () => {
        clearInterval(keeping);
        await fs.rm(file, { force: true });
      };
    }
    if (Date.now() - asked > SLOT_WAIT) throw new Error(`No free test studio of ${SLOT_COUNT} for an hour (GALLERY_TEST_STUDIOS).`);
    if (!waited) console.log(`All ${SLOT_COUNT} test studios of this machine are in use: waiting for one.`);
    await sleep(1000);
  }
}

// The browser is found as the workbench's PDF export finds it (BROWSER, or the usual places of
// Chrome, Edge and Chromium); kit-diff.mjs finds it through here.
export { findBrowser };

// A port the OS gives, or with GALLERY_TEST_PORTS ("4200-4260") the first free one of that range.
const listenOn = (port) => new Promise((resolve) => {
  const server = net.createServer();
  server.once("error", () => resolve(null));
  server.listen(port, "127.0.0.1", () => {
    const { port: given } = server.address();
    server.close(() => resolve(given));
  });
});
async function freePort() {
  const range = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
  if (!range) return listenOn(0);
  for (let port = Number(range[1]); port <= Number(range[2]); port++) if ((await listenOn(port)) !== null) return port;
  throw new Error(`No free port in GALLERY_TEST_PORTS (${process.env.GALLERY_TEST_PORTS})`);
}

// A gallery command (["export", file]) or a maintainers' script ("build-kit.mjs") run against the studio (`env`: variables
// besides: a document is named by its path, t.path); throws with its output on failure.
function runScript(root, command, args = [], env = {}) {
  const runs = command.endsWith(".mjs") ? [path.join(projectRoot, "src", "cli", command)] : [path.join(projectRoot, "src", "cli", "bin.mjs"), command];
  const result = spawnSync(process.execPath, [...runs, ...args], {
    cwd: projectRoot,
    // gallery new leaves the server alone: the harness runs its own (a second would run on after the tests).
    // No registry asked (gallery --version's check, which no command here makes but that one).
    env: { ...process.env, GALLERY_NO_PREVIEW: "1", GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_AGENTS: "fake", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_PACKS: "1", ...studioEnv(root), ...env },
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`${command} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

// The studio's preview server: `vite` as `npm run dev:local` runs it, on another port; with
// GALLERY_TEST_SERVER=release, the release's own (release/npm/dist/server.mjs, npm run release:build
// makes it: node:http, no Vite), from its home folder as a gallery command starts it. It makes no
// default home page (GALLERY_NO_DEFAULT_HOME: the workbench opens the sample, as the scenarios were
// written for) and installs none of Gallery's own block packs (GALLERY_NO_PACKS: no block in a menu
// but those a scenario adds), but where a scenario of the home page or the packs starts it again with
// `env` saying otherwise.
const releaseServer = path.join(projectRoot, "release", "npm", "dist", "server.mjs");
// A studio's Vite cache (GALLERY_VITE_CACHE_DIR, read by src/vite.config.ts): one folder of its own beside the others the
// runs at once have, under node_modules/.cache (inside the project, where the optimized files are served from), taken
// away with the studio; one a killed run left is taken away by the next run that finds it a day old. A value the caller
// sets (GALLERY_VITE_CACHE_DIR in the environment) is kept: a cache kept warm between runs, by someone who runs one at a time.
const viteCaches = path.join(projectRoot, "node_modules", ".cache", "vite-test");
const viteCacheOf = (root) => process.env.GALLERY_VITE_CACHE_DIR || path.join(viteCaches, path.basename(root));
async function pruneViteCaches() {
  for (const name of await fs.readdir(viteCaches).catch(() => [])) {
    const age = await fs.stat(path.join(viteCaches, name)).then(({ mtimeMs }) => Date.now() - mtimeMs, () => 0);
    if (age > 86_400_000) await fs.rm(path.join(viteCaches, name), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
// `sink`: the studio's log of every server it started, in order (GALLERY_TEST_SERVER_LOG: a failed scenario's share of it written out).
async function startServer(root, port, more = {}, sink = null) {
  const output = [];
  const release = process.env.GALLERY_TEST_SERVER === "release";
  if (release && !(await fs.stat(releaseServer).catch(() => null))) throw new Error(`GALLERY_TEST_SERVER=release: no ${releaseServer} (npm run release:build makes it)`);
  const child = spawn(process.execPath, release ? [releaseServer, "--port", String(port)] : [viteBin, "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: release ? os.homedir() : projectRoot,
    // Vite's cache of optimized dependencies is the studio's own (viteCacheOf): servers of runs at once sharing
    // node_modules/.vite answered "504 Outdated Optimize Dep" to each other (2026-11-08, src/vite.config.ts cacheDir).
    env: { ...process.env, GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_PACKS: "1", GALLERY_VITE_CACHE_DIR: viteCacheOf(root), ...studioEnv(root), ...more },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const take = (chunk) => {
    output.push(String(chunk));
    sink?.push(String(chunk));
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  child.once('exit', code => { if (code) console.error(`Preview server exited (${code}):\n${output.join('')}`); });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  for (let tries = 0; ; tries++) {
    const up = await fetch(`http://127.0.0.1:${port}/`).then((response) => response.ok, () => false);
    if (up) return { child, exited, output };
    if (child.exitCode !== null || tries > 300) { // a minute: a cold Vite cache on a machine running another shard took more than 30 s
      child.kill();
      throw new Error(`The preview server did not start:\n${output.join("")}`);
    }
    await sleep(200);
  }
}

async function stopServer(server) {
  if (server.child.exitCode === null) server.child.kill();
  await server.exited;
}

// Closing a browser context makes Chrome run the unload handlers of each page that has them (the
// editor's pagehide, beforeunload and visibilitychange) and wait for the page's answer. A page that
// reloads by itself just then (after someone else's write, or after sending what the crash buffer
// held) loses that answer with the document it was asked of, and the close never ends
// (`Target.disposeBrowserContext timed out`). So each page leaves for about:blank first: no
// handlers, and nothing there navigates again. The same race can lose that navigation too (the
// reload commits and the way to about:blank never ends), so it is tried again once the page has
// settled. A beforeunload prompt on the way is accepted (a page a scenario opened itself has no
// handler for it).
async function toBlank(page) {
  for (let tries = 0; tries < 3 && page.url() !== "about:blank"; tries++) await page.goto("about:blank", { timeout: 5000 }).catch(() => {});
}

async function closeContext(context) {
  for (const page of await context.pages()) {
    if (page.listenerCount("dialog") === 0) page.on("dialog", (dialog) => dialog.accept().catch(() => {}));
    await toBlank(page);
  }
  await context.close();
}

// A promise given `ms` to settle: else a rejection, "no answer in N s" (the promise left to settle by itself, its own rejection
// then held by the race).
function within(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
const firstLine = (error) => String(error?.message ?? error).split("\n")[0];

// A browser of the studio's ended for good: closed as puppeteer closes it (which ends its process when Chrome does not answer),
// in a time, then its processes killed if its own is still there (taskkill /T on Windows, puppeteer's own way, its renderers and
// GPU process with it; its process group elsewhere, which puppeteer starts it as).
async function endBrowser(browser) {
  const chrome = browser.process();
  await within(browser.close(), 15_000).catch(() => {});
  if (!chrome?.pid || chrome.exitCode !== null || chrome.signalCode !== null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(chrome.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-chrome.pid, "SIGKILL");
  } catch {} // gone meanwhile
  try {
    chrome.kill("SIGKILL");
  } catch {}
}

// How long the last scenario's context has to close at the next one's start (closeContext: a page's way to about:blank is tried
// three times for 5 s each, then Chrome disposes of the context), and a new context with its page to open, before the studio's
// browser counts as gone (begin).
const CONTEXT_CLOSE_MS = 30_000;
const PAGE_OPEN_MS = 60_000;

export async function createStudio() {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
  const leaveSlot = await takeSlot();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-browser-"));
  await fs.mkdir(studioEnv(root).TEMP, { recursive: true });
  // The fixtures (tests/browser/fixtures/studio/<slug>/: <slug>.html and assets/), as they are and with block ids.
  const originals = new Map();
  const withIds = new Map();
  for (const entry of await fs.readdir(STUDIO_FIXTURES, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const slug = entry.name;
    const directory = path.join(STUDIO_FIXTURES, slug);
    const files = { [`${slug}.html`]: await fs.readFile(path.join(directory, `${slug}.html`), "utf8") };
    for (const name of await fs.readdir(path.join(directory, "assets")).catch(() => [])) files[`assets/${name}`] = await fs.readFile(path.join(directory, "assets", name));
    originals.set(slug, files);
    withIds.set(slug, { ...files, [`${slug}.html`]: addBlockIds(files[`${slug}.html`]).text });
  }
  const studio = path.join(root, "studio");
  const data = path.join(root, "data");
  // The studio's registration now: its project id (fp-<folder id>, new at every reset), and the file ids of its documents by slug,
  // as the server said them (cached: a file id never changes while its file stays).
  let project = null;
  const fileIds = new Map();
  // Documents a scenario named by a slug of its own that are not <slug>/<slug>.html (t.adopt: a file 新建 named, one renamed),
  // by slug: their path relative to the studio's folder. Forgotten at each reset.
  const adopted = new Map();
  const docPathOf = (slug) => adopted.get(slug) ?? folderDoc(slug);
  // The studio's reset, before each scenario: its folder's registration taken away (the server closes its runtime,
  // projects.mjs reconcile, within the half second it looks at folders.json), everything Gallery keeps in the data folder but the
  // server's own (its announcement, lease and token; the files' records, which it has open, emptied) and the asset folder taken away, the studio's folder as the fixtures are and
  // nothing else, the notes closed (hints.json), the folder registered again under a new id (folders.json, its state folder's
  // settings.json, the default folder's mark: nothing made by ensureDefaultFolder at a server's start). The file ids are asked once
  // the server runs (mapFolder).
  const DATA_KEPT = new Set(["server.json", "server.lock", "token", "last-port", "logs"]);
  const resetFolder = async (fixtures) => {
    const away = Date.now();
    await fs.rm(path.join(data, "folders.json"), { force: true });
    project = null;
    fileIds.clear();
    adopted.clear();
    // The asset folder: the fixtures' custom blocks alone. Emptied, the folder itself kept: the server watches it from its start
    // (src/server/watch.mjs watchAssetFolder), and a watch of a folder taken away hears nothing more, so that every scenario after
    // the first would miss what is written there (a package, a page, a preference, an extension).
    const assets = path.join(root, "assets");
    await fs.mkdir(assets, { recursive: true });
    for (const name of await fs.readdir(assets)) await fs.rm(path.join(assets, name), { recursive: true, force: true, maxRetries: 5 });
    await fs.cp(path.join(projectRoot, "tests", "fixtures", "components"), path.join(assets, "components"), { recursive: true });
    await fs.rm(path.join(root, "exports"), { recursive: true, force: true, maxRetries: 5 });
    if (await fs.stat(path.join(data, "server.json")).catch(() => null)) await sleep(Math.max(0, 700 - (Date.now() - away)));
    // The 写作偏好 have records of their own (src/server/preferences-runtime.mjs), open too once a scenario showed one: Windows
    // takes no file away that is open (2026-12-25: every scenario after such a one stopped before it began).
    const preferences = path.join(data, "writing-preferences");
    for (const folder of [data, preferences]) {
      for (const name of await fs.readdir(folder).catch(() => [])) {
        const at = path.join(folder, name);
        if (at !== preferences && !(folder === data && DATA_KEPT.has(name)) && !name.startsWith("files.db")) await fs.rm(at, { recursive: true, force: true, maxRetries: 5 });
      }
      await emptyOnDisk(folder);
    }
    await fs.mkdir(studio, { recursive: true });
    for (const name of await fs.readdir(studio)) {
      if (!fixtures.has(name)) await fs.rm(path.join(studio, name), { recursive: true, force: true, maxRetries: 5 });
    }
    for (const [slug, files] of fixtures) {
      const folder = path.join(studio, slug);
      await fs.mkdir(folder, { recursive: true });
      const kept = new Set(Object.keys(files).map((name) => name.split("/")[0]));
      for (const name of await fs.readdir(folder)) if (!kept.has(name)) await fs.rm(path.join(folder, name), { recursive: true, force: true, maxRetries: 5 });
      await fs.rm(path.join(folder, "assets"), { recursive: true, force: true, maxRetries: 5 });
      for (const [name, text] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(folder, name)), { recursive: true });
        await fs.writeFile(path.join(folder, name), text);
      }
    }
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(path.join(data, "hints.json"), `${JSON.stringify({ home: "closed by the test harness", homeCards: HOME_CARDS, writingPreferences: "closed by the test harness" })}\n`);
    const id = randomBase32Id();
    const real = canonicalRoot(studio) ?? studio;
    const identity = folderIdentityNow(real);
    const at = new Date().toISOString();
    await fs.mkdir(path.join(data, "folders", id), { recursive: true });
    await fs.writeFile(path.join(data, "folders", id, "settings.json"), `${JSON.stringify(DEFAULT_SETTINGS, null, 2)}\n`);
    await fs.writeFile(path.join(data, "settings.json"), `${JSON.stringify({ ...SETTINGS_MARK, defaultFolder: { root: studio, at, how: "registered" } }, null, 2)}\n`);
    await fs.writeFile(path.join(data, "folders.json"), `${JSON.stringify({ version: FOLDERS_VERSION, folders: [{ id, root: real, added: at, ...(identity ? { identity } : {}) }], forgotten: [] }, null, 2)}\n`);
    project = folderProjectId(id);
  };
  // The file ids of the fixtures, asked of the server once it runs.
  const mapFolder = async (fixtures) => {
    const found = await locateFiles(port, project, [...fixtures.keys()].map(folderDoc));
    for (const slug of fixtures.keys()) {
      if (!found[folderDoc(slug)]) throw new Error(`The studio's server gave no file id for ${folderDoc(slug)}`);
      fileIds.set(slug, found[folderDoc(slug)]);
    }
  };
  // A document's file id (one the studio has no id of yet asked of the server at once: t.url is synchronous).
  const fileIdOf = (slug) => {
    if (fileIds.has(slug)) return fileIds.get(slug);
    const result = spawnSync(process.execPath, [LOCATE, String(port), project, docPathOf(slug)], { encoding: "utf8" });
    const id = result.status === 0 ? JSON.parse(result.stdout || "{}")[docPathOf(slug)] : null;
    if (!id) throw new Error(`No file id for ${docPathOf(slug)} of the studio: ${result.stderr || "the server does not list it"}`);
    fileIds.set(slug, id);
    return id;
  };
  runScript(root, "check", [...originals.keys()].map((slug) => path.join(STUDIO_FIXTURES, ...folderDoc(slug).split("/")))); // the fixtures must pass (gallery check <file>: it writes nothing, neither the file nor a record of it)
  // The shared kit files the server serves: built here, unless the run is one of several at once (run.mjs --shards), whose
  // launcher built them before it started them (they write the same files, and a server reads them as they are written).
  if (!process.env.GALLERY_TEST_KIT_BUILT) runScript(root, "build-kit.mjs");
  await pruneViteCaches();
  const port = await freePort();
  // What every server of this studio printed, in order, kept only when asked (GALLERY_TEST_SERVER_LOG: the runner writes a failed scenario's share).
  const serverLog = process.env.GALLERY_TEST_SERVER_LOG ? [] : null;
  await resetFolder(withIds);
  let server = await startServer(root, port, {}, serverLog);
  // HEADFUL=1: a visible window with the GPU, as a reader's browser draws (what headless may not show).
  // In Chinese (--lang): the UI's language follows the browser's until one is chosen (src/shared/i18n), and the
  // scenarios read its words; workbenchLanguage switches it.
  // Sandboxed frames in a process of their own, as a reader's Chrome has them (IsolateSandboxedIframes, on by default in Chrome,
  // which puppeteer turns off: the chart frames of the trusted page, src/render/kit/chart-frames/, measured as a reader meets
  // them); GALLERY_TEST_SANDBOX_INPROCESS=1 leaves puppeteer's default (the frames in the page's process, as Safari and
  // Firefox keep them).
  const launch = (options = {}) => puppeteer.launch({ executablePath, headless: !process.env.HEADFUL, ...options, args: [...BROWSER_ARGS, ...(options.args ?? [])] });
  let browser = await launch();
  let keepingLow = await keepLow(browser);
  let context = null;
  // The studio's browser gone or stuck (a scenario killed it, Chrome crashed, a context would not close or open): the old one
  // ended, its processes with it, and a new one in its place, so that the scenarios after it run (run.mjs; one that broke it fails
  // by its own checks, if at all). Said under the scenario starting then, and kept in `restarts` for the run's summary. Its slot
  // and its server stay as they are.
  const restarts = [];
  const relaunch = async (why) => {
    console.log(`  (the studio's browser started again: ${why})`);
    restarts.push(why);
    clearInterval(keepingLow);
    context = null;
    await endBrowser(browser);
    browser = await launch();
    keepingLow = await keepLow(browser);
  };
  // A scenario's context (empty storage, downloads into the studio's downloads/) and its one page, made ready.
  const openPage = async () => {
    const opened = await browser.createBrowserContext({ downloadBehavior: { policy: "allow", downloadPath: path.join(root, "downloads") } });
    const page = await opened.newPage();
    // The scenarios were written with the dashed frame around the text edited showing and before the
    // Agent's changes were marked: 显示编辑框 on and 显示变更 off (their defaults the other way:
    // src/shared/preferences.mjs) unless a scenario keeps preferences of its own.
    await page.evaluateOnNewDocument(POLICY_WATCH);
    await page.evaluateOnNewDocument(() => {
      try {
        // (A browser holding them under the name before 2026-10-26 keeps its own: scenario renamedStorage.)
        if (!localStorage.getItem("gallery:preferences") && !localStorage.getItem("html-report-studio:preferences")) localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: true, showChanges: false }));
      } catch {}
    });
    // The workbench says which pages it keeps out of sight (t.docFrames, below), each time that changes: one put away or shown again,
    // one let go (its frame taken out: no attribute changes then), and none as it is loaded (a reload lets them all go).
    await page.evaluateOnNewDocument((mark) => {
      if (window.top !== window) return;
      let said = null;
      const say = () => {
        const kept = JSON.stringify([...document.querySelectorAll("iframe[data-warm]")].map((frame) => new URL(frame.src).pathname));
        if (kept !== said) console.debug(mark + (said = kept));
      };
      say();
      new MutationObserver(say).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-warm"] });
    }, KEPT_MARK);
    // GALLERY_TEST_PULL=off: someone else's write always shown by loading the page anew, its pull off (the editor's
    // switch, page/pull/apply.mjs pullOn), for a run to compare with the pull on.
    if (process.env.GALLERY_TEST_PULL === "off") await page.evaluateOnNewDocument(() => { try { localStorage.setItem("gallery-edit:pull", "off"); } catch {} });
    // GALLERY_TEST_PREPARE=late: every page prepares its text blocks as a long one does (src/editor/page/later.mjs), and later
    // still: none at once but its title, the rest while the page is idle, so that what a scenario does as soon as the page
    // edits reaches blocks that wait (the editor's switch, editor.mjs prepareMode); "guards", none while the page is idle
    // either, only what the reader's events and the editor's entries have prepared; "now", none waits.
    if (process.env.GALLERY_TEST_PREPARE) await page.evaluateOnNewDocument((mode) => { try { localStorage.setItem("gallery-edit:prepare", mode); } catch {} }, process.env.GALLERY_TEST_PREPARE);
    await page.setViewport({ width: 1280, height: 900 });
    // GALLERY_TEST_CPU_THROTTLE=<rate> (4, 6): this page's renderer slowed that many times (CDP
    // Emulation.setCPUThrottlingRate), as a busy machine slows a reader's page, without loading the
    // machine for the runs beside it; the server and the test's own steps run at full speed.
    const throttle = Number(process.env.GALLERY_TEST_CPU_THROTTLE);
    if (throttle > 1) await (await page.createCDPSession()).send("Emulation.setCPUThrottlingRate", { rate: throttle });
    return { opened, page };
  };

  return {
    browser: executablePath,
    // Why the studio's browser was started again, each time, in order (run.mjs says them at its end).
    restarts,
    // Where the server's output stands now, and what it printed since then (run.mjs: GALLERY_TEST_SERVER_LOG).
    serverMark: () => serverLog?.length ?? 0,
    serverSince: (mark) => serverLog?.slice(mark).join("") ?? "",
    // A fresh start for one scenario: the fixture files as they were, a browser context of its
    // own (empty storage, downloads into the studio's downloads/) with one page.
    // A start that cannot be made (the browser started again and still no page, the reset refused) throws: run.mjs fails this
    // scenario alone and goes on.
    async begin({ ids = true } = {}) {
      const fixtures = ids ? withIds : originals;
      if (context) {
        const last = context;
        context = null;
        await within(closeContext(last), CONTEXT_CLOSE_MS).catch((error) => relaunch(`the last scenario's browser context did not close: ${firstLine(error)}`));
      }
      if (!browser.connected) await relaunch("its connection was gone");
      await fs.rm(path.join(root, "downloads"), { recursive: true, force: true });
      await resetFolder(fixtures);
      await mapFolder(fixtures).catch(async (error) => {
        // The server lost hold of the folder (the scenario before left it so, or it died): started again, asked once more,
        // never the end of the run with the scenarios after it unrun.
        console.log(`  (the studio's server started again: ${error.message})`);
        await stopServer(server);
        await resetFolder(fixtures);
        server = await startServer(root, port, {}, serverLog);
        await mapFolder(fixtures);
      });
      // The page, a second time in a new browser when the first try failed or took too long (the last scenario's browser left
      // alive but stuck, or gone just now).
      const { opened, page } = await within(openPage(), PAGE_OPEN_MS).catch(async (error) => {
        await relaunch(`a scenario's page did not open: ${firstLine(error)}`);
        return within(openPage(), PAGE_OPEN_MS).catch((again) => {
          throw new Error(`a scenario's page did not open in a new browser either: ${firstLine(again)}`, { cause: again });
        });
      });
      context = opened;
      // restart({ env }): the server started again with these variables besides (a scenario of the home
      // page, GALLERY_NO_DEFAULT_HOME: "", starts it again without them at its end); `between()`: what is
      // done while no server runs (a document written then: activityWhileStopped); clearState: what Gallery kept of the
      // documents (the data folder's documents/) taken away.
      return createTest({ page, root, port, launch, restart: async ({ clearState = false, env = {}, between = null } = {}) => {
        page.restarted = true;
        await stopServer(server);
        if (clearState) await fs.rm(path.join(data, "documents"), { recursive: true, force: true });
        if (between) await between();
        server = await startServer(root, port, env, serverLog);
      }, originals: fixtures, studio: { root: studio, project, fileIdOf, fileIds, docPathOf, adopted } });
    },
    async close() {
      if (context) await closeContext(context).catch(() => {});
      clearInterval(keepingLow);
      await browser.close().catch(() => {});
      await stopServer(server).catch(() => {});
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      if (!process.env.GALLERY_VITE_CACHE_DIR) await fs.rm(viteCacheOf(root), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      await leaveSlot();
    },
  };
}

const KEPT_MARK = "gallery test: pages kept ";
// What a scenario works with: the page, the studio's files and server, and small helpers.
// `studio`: the studio's folder and registration ({ root: its folder, project: its project id, fileIdOf(slug), fileIds, docPathOf, adopted }).
function createTest({ page, root, port, launch, restart, originals, studio }) {
  let failures = 0;
  const errors = [];
  const posts = [];
  let kept = new Set(); // the paths of the pages the workbench keeps out of sight now
  page.on("dialog", (dialog) => dialog.accept());
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    const text = message.text();
    if (text.startsWith(KEPT_MARK)) { kept = new Set(JSON.parse(text.slice(KEPT_MARK.length))); return; }
    // A missing favicon, the commit endpoint's answers (409 busy, 403 after a lost token) and the
    // export's (422: a document that fails its checks is not exported) are expected; so are
    // requests breaking off while a scenario restarts the server or takes the page offline.
    if (message.type() !== "error" || /status of (404|409|403|422)/.test(text)) return;
    // `/folder/new`'s own refusals a scenario asks for on purpose (400: a kind, a name or a hidden
    // format refused, MF-17), told apart from folderSettingsCard's own 400s (a bad place typed on
    // purpose, still counted) by the request's url, not the status alone.
    if (/status of 400/.test(text) && /\/folder\/new(\?|$)/.test(message.location()?.url ?? "")) return;
    if (POLICY_LINE.test(text)) return; // the trusted page's policy: what of it is Gallery's own POLICY_WATCH says
    // A chart frame's own attempt the sandbox refused (a popup, a navigation of the top: the document's code), which Chrome says
    // on the page when the frames share its process (GALLERY_TEST_SANDBOX_INPROCESS).
    if (/request was made in a sandboxed frame whose|Unsafe attempt to initiate navigation for frame/.test(text)) return;
    // A script of a frame the document wrote of its own words (srcdoc), sandboxed with no script in the view (5a-Q2: trusted-page.mjs
    // frameMarks; Gallery writes no srcdoc frame): the document's code, which runs nowhere by design (POLICY_WATCH passes it over too).
    if (/^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set/.test(text)) return;

    if ((page.restarted || page.offline) && /net::ERR_(CONNECTION_(RESET|REFUSED)|FAILED|INTERNET_DISCONNECTED)|Failed to fetch/.test(text)) return;
    errors.push(text);
  });
  page.on("request", (request) => {
    const route = request.url().split("/__gallery/edit/")[1];
    if (route && request.method() === "POST") posts.push(route);
  });
  // A document's file: the studio's <slug>/<slug>.html (docs/<slug>.html for a slug the sidebar passes over: folderDoc).
  const reportFile = (slug) => path.join(studio.root, ...studio.docPathOf(slug).split("/"));
  // The exported file of document `slug`: the one file in <root>/exports/<slug>/ (gallery export --out names it by the document's
  // title), or null.
  const exportsOf = (slug) => {
    const folder = path.join(root, "exports", slug);
    const name = (() => { try { return readdirSync(folder).find((each) => /.html$/i.test(each)); } catch { return null; } })();
    return name ? path.join(folder, name) : null;
  };
  // Where the user's global things are (t.places): the studio's asset folder (<root>/assets) and data folder (<root>/data), as
  // src/shared/gallery-paths.mjs globalPlaces says them (activity: the record of edits by day, src/workbench/activity.mjs: the data
  // folder's sharedActivity, by file id).
  const places = Object.freeze({ ...globalPlaces({ env: studioEnv(root) }), activity: path.join(root, "data", "activity.json") });
  // Where document `slug`'s kept state of `kind` is (src/core/documents/state.mjs STATE_KINDS: annotations, history, changes,
  // receipts, snapshots, droppedAnnotations, qa, rewrites, meta, ids): in the data folder by its file id (documents/<file id>/…).
  const statePath = (kind, slug = SAMPLE) => {
    if (!STATE_KINDS[kind]) throw new Error(`t.state: no kind ${kind} (src/core/documents/state.mjs STATE_KINDS)`);
    return statePaths(path.join(root, "data"), studio.fileIdOf(slug))[kind];
  };

  const t = {
    page,
    root,
    posts,
    sleep,
    get failures() { return failures; },
    // The documents' pages in the workbench, without those it keeps out of sight (docs/workbench.md "Kept pages"): the one shown, and
    // the one loading over it on a switch. page.frames() has the kept ones too.
    docFrames: () => page.frames().filter((frame) => !frame.isDetached() && frame.url().includes("/generated/") && !kept.has(new URL(frame.url()).pathname)),
    check(ok, label, detail = "") {
      if (!ok) failures++;
      console.log(`  ${ok ? "PASS" : "FAIL"} ${label}${detail && !ok ? ` — ${detail}` : ""}`);
      return ok;
    },
    fail(message) {
      failures++;
      console.log(`  FAIL ${message}`);
    },
    // Page errors and console errors seen so far (the runner checks them after each scenario).
    takeErrors: () => errors.splice(0),
    url: (slug = SAMPLE) => `http://127.0.0.1:${port}/~${studio.project}/generated/${studio.fileIdOf(slug)}.html`,
    // Always "folder": the one studio there is (a few files of tests/browser/scenarios/ still ask it, and are rid of it when they are
    // changed).
    mode: "folder",
    // The studio's folder and its project id.
    studio: studio.root,
    project: studio.project,
    // Document `slug`'s file, its full path (<slug>/<slug>.html, docs/target.html for target: folderDoc; what a command names it by).
    path: (slug = SAMPLE) => reportFile(slug),
    // The folder its file is in, where its pictures go (assets/ in it): <slug> (docs for target).
    dir: (slug = SAMPLE) => path.dirname(reportFile(slug)),
    // A file of that folder (a path under it, "assets/x.png"), or null; the names of a folder of it ([] when none).
    beside: (relative, slug = SAMPLE) => fs.readFile(path.join(path.dirname(reportFile(slug)), relative), "utf8").catch(() => null),
    besideList: (relative, slug = SAMPLE) => fs.readdir(path.join(path.dirname(reportFile(slug)), relative)).catch(() => []),
    // Its file id (asked of the server).
    fileId: (slug = SAMPLE) => studio.fileIdOf(slug),
    // Document `slug` is the file at `relative` (a path under the studio's folder, "未命名.html": one 新建 or a
    // rename named), of file id `id` where it is known (else asked of the server when wanted); every t.* of that slug then names it.
    adopt(slug, relative, id = null) {
      studio.adopted.set(slug, String(relative).split(path.sep).join("/"));
      if (id) studio.fileIds.set(slug, id);
      else studio.fileIds.delete(slug);
    },
    // Its link in the workbench's address (#<link>): file-name words and the page id.
    link: (slug = SAMPLE, title = slug) => shortFolderLink(`~${studio.project}/${pageLink({ slug: studio.fileIdOf(slug), title })}`, [studio.project]),
    // A page of a browser that draws the system's scrollbars, as a reader's does on Windows: a headless
    // one leaves them out (puppeteer's --hide-scrollbars), and what they take from a page with them.
    async withScrollbars(use) {
      const shown = await launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
      try {
        return await use(await shown.newPage());
      } finally {
        await shown.close().catch(() => {});
      }
    },
    // A page of a browser of a regular profile (a user data folder of its own, none of puppeteer's switches), as a reader's
    // Chrome is: begin()'s context is an incognito-like one, which never preconnects (a <link rel=preconnect>, a link's host
    // as it is pressed), so what a page would reach of the network that way shows here alone (the old edit mode's card used it;
    // kept for the in-place edit's own checks of the same).
    async withRegularProfile(use) {
      const dir = path.join(root, `profile-${Date.now().toString(36)}`);
      await fs.mkdir(dir, { recursive: true });
      const regular = await launch({ headless: true, ignoreDefaultArgs: true, args: ["--headless=new", `--user-data-dir=${dir}`, "--remote-debugging-port=0", "about:blank"] });
      try {
        const regularPage = await regular.newPage();
        await regularPage.setViewport({ width: 1280, height: 900 });
        return await use(regularPage);
      } finally {
        await regular.close().catch(() => {});
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },
    // A page of a browser whose screen is scaled by `scale` (Chrome's --force-device-scale-factor), as a
    // reader's at 125% is: it lays the page out in device pixels and rounds there, where a scale the tests
    // emulate (page.setViewport's deviceScaleFactor) lays it out in CSS pixels and scales after; 1280×900,
    // the preferences the scenarios start with, the document `slug` open and editing (`slug` an address: that page,
    // `ready` once it says so, a folder's CSV as its viewer shows it).
    async withScale(scale, use, slug = SAMPLE, { ready = "html[data-ge-editing][data-ge-save]" } = {}) {
      const scaled = await launch({ defaultViewport: null, args: [`--force-device-scale-factor=${scale}`, "--window-size=1280,900"] });
      try {
        const scaledPage = await scaled.newPage();
        await scaledPage.evaluateOnNewDocument(() => { try { localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: false, showChanges: false })); } catch {} });
        await scaledPage.goto(/^https?:/.test(slug) ? slug : t.url(slug), { waitUntil: "load" });
        await scaledPage.waitForSelector(ready, { timeout: 20000 });
        await sleep(300);
        return await use(scaledPage);
      } finally {
        await scaled.close().catch(() => {});
      }
    },
    // A browser of the studio's own switches with puppeteer's launch `options` besides (headless, defaultViewport, args: a
    // screen scale, a window size), given to `use` and ended after it whatever it did (endBrowser: closed, its processes killed
    // where it does not answer), `use`'s answer returned. tests/browser/shift-meter.mjs withScaledFrame opens its truly scaled
    // windows through here.
    async withBrowser(options, use) {
      const own = await launch(options);
      try {
        return await use(own);
      } finally {
        await endBrowser(own);
      }
    },
    // The workbench.
    home: () => `http://127.0.0.1:${port}/`,
    // A file of the studio (a path under its root, "data/hints.json"), or null.
    file: (relative) => fs.readFile(path.join(root, relative), "utf8").catch(() => null),
    list: (relative) => fs.readdir(path.join(root, relative)).catch(() => []),
    // A document of the studio made from the starter, as gallery new makes one (gallery new <its file> by its path, made by the
    // server, which says its file id; no description: a Gallery document's starter has none).
    newReport(slug, title) {
      mkdirSync(path.dirname(reportFile(slug)), { recursive: true });
      const said = runScript(root, "new", [reportFile(slug), title]);
      const id = /\/generated\/([a-z2-7]{26})\.html/.exec(said)?.[1];
      if (id) studio.fileIds.set(slug, id);
    },
    original: (slug = SAMPLE) => originals.get(slug)[`${slug}.html`],
    read: (slug = SAMPLE) => fs.readFile(reportFile(slug), "utf8"),
    // Its folder made, and the text a Gallery document (asGalleryDocument: where it says no gallery:format, one written into its
    // head), as an Agent writes one.
    write: async (text, slug = SAMPLE) => {
      await fs.mkdir(path.dirname(reportFile(slug)), { recursive: true });
      return fs.writeFile(reportFile(slug), asGalleryDocument(text));
    },
    // The <main> of document `slug`'s file (mainOf: its data-doc-id out), and of a text: for a scenario that held the file to
    // be what it was byte for byte, the first edit writing a Native ID into a head that had none.
    body: async (slug = SAMPLE) => mainOf(await t.read(slug)),
    mainOf,
    // The Agent edits the file directly: `change` maps its text to the new text.
    async agentEdit(change, slug = SAMPLE) {
      const before = await t.read(slug);
      const after = change(before);
      if (after === before) throw new Error("agentEdit changed nothing");
      await t.write(after, slug);
    },
    restart,
    // The page left for about:blank, so that the next goto is a fresh load: a page may be reloading by
    // itself just then, a server started again being what it hears (closeContext says the race).
    blank: () => toBlank(page),
    // A gallery command run against the studio, as an Agent runs it while the workbench is open (its server found by its
    // announcement: gallery open, set, new); returns what it printed. A document is named by its path: t.path.
    gallery: (command, ...args) => runScript(root, command, args),
    // A gallery command with variables besides (`env`).
    galleryWith: (env, command, ...args) => runScript(root, command, args, env),
    // The variables a studio's commands and server have besides (studioEnv): for a server a scenario starts itself.
    env: studioEnv(root),
    port,
    // Check a document of the studio as gallery check <its file> does; returns what it printed.
    checkReport(slug = SAMPLE) {
      return runScript(root, "check", [reportFile(slug)]);
    },
    // Export a document from the studio (`more`: others); returns the file URL of the offline file (gallery export <its files> --out
    // <root>/exports/<slug>, each <its file's name>.html, written over).
    exportReport(slug = SAMPLE, ...more) {
      for (const each of [slug, ...more]) {
        rmSync(path.join(root, "exports", each), { recursive: true, force: true });
        runScript(root, "export", [reportFile(each), "--out", path.join(root, "exports", each)]);
      }
      return pathToFileURL(exportsOf(slug)).href;
    },
    // Files the page downloaded in this scenario (the view copy), waiting briefly for them.
    async downloads(timeout = 5000) {
      const directory = path.join(root, "downloads");
      const until = Date.now() + timeout;
      for (;;) {
        const names = (await fs.readdir(directory).catch(() => [])).filter((name) => !name.endsWith(".crdownload"));
        if (names.length > 0 || Date.now() > until) return names;
        await sleep(100);
      }
    },
    readDownload: (name) => fs.readFile(path.join(root, "downloads", name), "utf8"),
    // The studio's exported file (from any export), or null; forgetExport removes it: gallery export's (exportReport), else the
    // workbench's 导出 downloaded (the last .html of the downloads).
    async exported(slug = SAMPLE) {
      const file = exportsOf(slug);
      const made = file ? await fs.readFile(file, "utf8").catch(() => null) : null;
      if (made !== null) return made;
      const directory = path.join(root, "downloads");
      const named = (await fs.readdir(directory).catch(() => [])).filter((name) => /\.html$/i.test(name));
      const times = await Promise.all(named.map(async (name) => [name, (await fs.stat(path.join(directory, name))).mtimeMs]));
      const last = times.sort((a, b) => b[1] - a[1])[0]?.[0];
      return last ? fs.readFile(path.join(directory, last), "utf8") : null;
    },
    async forgetExport(slug = SAMPLE) {
      await fs.rm(path.join(root, "exports", slug), { recursive: true, force: true });
      for (const name of (await fs.readdir(path.join(root, "downloads")).catch(() => [])).filter((each) => /\.html$/i.test(each))) await fs.rm(path.join(root, "downloads", name), { force: true });
    },
    // doc.json's shape, read back from its file's head and header (headFacts: title, description, look, icon).
    readJson: async (slug = SAMPLE) => headFacts(await t.read(slug)),
    // doc.json's facts written as an Agent writes them (`facts`: title, icon, description, look, null for none; the others kept):
    // into the document's file (withFacts: the big title and <title>, the header's icon, the head's description and gallery:look,
    // the author's look).
    writeFacts: async (facts, slug = SAMPLE) => t.write(withFacts(await t.read(slug), facts), slug),
    // Gallery's own block `written` (src/shared/shipped-blocks.mjs shippedBlock's name: "today", "gallery-soft/todos") added as
    // gallery block add puts it in (addShipped: its folder in the components, its version and fingerprint in the record of the blocks
    // added), into the studio's asset folder and data folder. Returns addShipped's answer.
    addShipped(written) {
      const block = shippedBlock(written);
      if (!block) throw new Error(`t.addShipped: no block of Gallery's own named ${written}`);
      return asStudio(root, () => addShippedTo(studio.root, block));
    },
    // The record of the blocks added (blocks.json: { "<id>": { version, fingerprint }, packs }, {} for none), read and written.
    blocksRecord: () => asStudio(root, () => recordOf(studio.root)),
    writeBlocksRecord: (record) => asStudio(root, () => writeRecord(studio.root, record)),
    // Where the user's global things are, by globalPlaces' names (components, customPages, extensions, preferences, preferencesPage,
    // emojiLibrary, keys, blocks, extensionData, workbench, settings, hints, pageState, pageQa, pageTrash, netCache, data, assets;
    // activity): the studio's asset and data folders'.
    places,
    // Where document `slug`'s kept state of `kind` is (statePath: annotations, history, changes, qa…; documents/<file id>/… of the
    // data folder).
    statePath: (kind, slug = SAMPLE) => statePath(kind, slug),
    // The look the reader chose for document `slug` (字体与布局: { font, size, … }), null for none: the reader's own in its kept meta
    // (documents/<file id>/meta.json; the author's is the head's, readJson).
    async readerLook(slug = SAMPLE) {
      const meta = await fs.readFile(statePath("meta", slug), "utf8").then(JSON.parse, () => null);
      return meta?.look ?? null;
    },

    // The preview page, editing (as it does from the start), opened as by a reader new to it: what earlier
    // pages kept for the next page of their document (the journal, autosave.mjs journalKey, which a page
    // opening on a file changed since asks of at once) is forgotten as it loads, so that a scenario writing
    // its fixture anew between parts (agentEdit or t.write, then t.open) starts each part afresh rather than
    // as a reader whose saved edits an Agent wrote over. Scenarios of the journal reload the page, open the
    // document in the workbench or in a new tab instead (agentRevertAfterReload, agentRevertReopened…).
    async open(slug = SAMPLE) {
      const { identifier } = await page.evaluateOnNewDocument(() => {
        try {
          for (const key of Object.keys(localStorage)) if (key.endsWith(":journal")) localStorage.removeItem(key);
        } catch {}
      });
      try {
        await page.goto(t.url(slug), { waitUntil: "load" });
      } finally {
        await page.removeScriptToEvaluateOnNewDocument(identifier).catch(() => {});
      }
      await t.ready();
    },
    // The page (after a reload) with the kit rendered and the editor started.
    async ready(timeout = 15000) {
      // A page reloads by itself on a file written a moment before it opened: a wait that reload cuts off
      // (any error but its time running out) starts again in the page it brought.
      const waitFor = (selector) => page.waitForSelector(selector, { timeout }).catch((error) => {
        if (error.name === "TimeoutError") throw error;
        return page.waitForSelector(selector, { timeout });
      });
      await waitFor("[data-doc-ready]");
      await waitFor("html[data-ge-editing][data-ge-save]");
      await sleep(150);
    },
    // Put the caret into the first editable block containing `text`: right after `after` (a part
    // of its text), at its start or end, or select all of it.
    async caret(text, { after, where = "end" } = {}) {
      const ok = await page.evaluate((text, after, where) => {
        const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(text) && node.getClientRects().length > 0);
        if (!host) return false;
        host.scrollIntoView({ block: "center" });
        globalThis.__galleryPrepareNear?.(host); // a block that waits (GALLERY_TEST_PREPARE) prepared as a press in it would have it
        host.focus();
        const range = document.createRange();
        if (after !== undefined) {
          const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
          let found = false;
          for (let node; !found && (node = walker.nextNode());) {
            const at = node.data.indexOf(after);
            if (at >= 0) { range.setStart(node, at + after.length); range.collapse(true); found = true; }
          }
          if (!found) return false;
        } else {
          range.selectNodeContents(host);
          if (where !== "all") range.collapse(where === "start");
        }
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return true;
      }, text, after, where);
      if (!ok) throw new Error(`No editable block with ${JSON.stringify(text)}${after ? ` and ${JSON.stringify(after)}` : ""}`);
      await sleep(60);
    },
    async type(text) {
      await page.keyboard.type(text);
      await sleep(80);
    },
    async press(key, times = 1) {
      for (let index = 0; index < times; index++) await page.keyboard.press(key);
      await sleep(100);
    },
    async combo(modifiers, key) {
      const keys = Array.isArray(modifiers) ? modifiers : [modifiers];
      for (const modifier of keys) await page.keyboard.down(modifier);
      await page.keyboard.press(key);
      for (const modifier of [...keys].reverse()) await page.keyboard.up(modifier);
      await sleep(150);
    },
    // The last notice the page showed (its toast; in a workbench, the workbench shows them).
    status: () => page.$eval(".ge-toast", (node) => node.textContent).catch(() => ""),
    // Where saving stands (autosave): "saved", "waiting", "syncing", "offline", "held", "stopped" or "reloading".
    state: () => page.evaluate(() => document.documentElement.getAttribute("data-ge-save")),
    // Whether something waits to be saved (or is on its way).
    dirty: async () => ["waiting", "syncing", "offline"].includes(await t.state()),
    // Wait until everything the page holds is saved (its checks run 60ms after a change, and a
    // commit waits for a pause in typing), or `state` is reached.
    async settle(state = "saved", timeout = 15000) {
      await sleep(150);
      await page.waitForFunction((state) => document.documentElement.getAttribute("data-ge-save") === state, { timeout }, state);
      await sleep(100);
    },
    // Ctrl+S: whatever waits goes now.
    async save() {
      await t.combo("Control", "s");
      await t.settle();
    },
    // Wait for the page to show the file as it is now by itself (the file changed elsewhere and nothing
    // waited), and to be editing again: by reloading, or by taking the write in where it stands (its pull,
    // page/pull/: the count on its root, data-ge-pulls, grows) with nothing of the file left to show (no
    // data-ge-behind: a pull that held a block the reader changed pulls again after its commit) and nothing
    // waiting or on its way (as a page loaded anew has none: a change of the page's made just before the pull
    // goes after it). Called before what makes it.
    async reloaded(timeout = 15000) {
      const loaded = page.waitForNavigation({ waitUntil: "load", timeout });
      const before = await t.pulls().catch(() => 0);
      const pulled = page.waitForFunction((count) => Number(document.documentElement.getAttribute("data-ge-pulls") ?? 0) > count && !document.documentElement.hasAttribute("data-ge-behind") && ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout, polling: 50 }, before);
      const how = await Promise.any([loaded.then(() => "reload"), pulled.then(() => "pull")]).catch(() => { throw new Error(`the page neither reloaded nor took the write in within ${timeout} ms`); });
      if (process.env.GALLERY_TEST_SHOW_RELOADS) console.log(`  (shown again by a ${how})`); // which scenarios a pull now serves
      t.lastShown = how;
      await t.ready();
    },
    // The pull off from the next page load on (the editor's switch: page/pull/apply.mjs pullOn), for a scenario of
    // what a page shown anew by a load does with someone else's write.
    async pullOff() {
      await page.evaluateOnNewDocument(() => { try { localStorage.setItem("gallery-edit:pull", "off"); } catch {} });
    },
    // Someone else's writes the page took in where it stands (its pull) since it loaded.
    pulls: () => page.evaluate(() => Number(document.documentElement.getAttribute("data-ge-pulls") ?? 0)),
    // Wait until the page took one more write in where it stands than `count` (no reload).
    async pulled(count, timeout = 15000) {
      await page.waitForFunction((count) => Number(document.documentElement.getAttribute("data-ge-pulls") ?? 0) > count, { timeout, polling: 50 }, count);
      await sleep(100);
    },
    // Commits fail as if the preview server could not be reached (true), or go through again.
    async offline(on = true) {
      page.offline = page.offline || on;
      await page.evaluate((on) => {
        window.__realFetch ??= window.fetch;
        window.fetch = on ? (url, init) => String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init) : window.__realFetch;
      }, on);
    },
    // The answers to commits held back (true) until released (false), the file written at once: the
    // reader goes on while a commit is on its way. held() waits until an answer is held.
    async hold(on = true) {
      await page.evaluate((on) => {
        window.__realFetch ??= window.fetch;
        window.__heldAnswers ??= [];
        window.fetch = !on ? window.__realFetch : async (url, init) => {
          const response = await window.__realFetch(url, init);
          if (String(url).includes("/__gallery/edit/commit")) await new Promise((resolve) => window.__heldAnswers.push(resolve));
          return response;
        };
        if (!on) window.__heldAnswers.splice(0).forEach((resolve) => resolve());
      }, on);
    },
    held: (timeout = 5000) => page.waitForFunction(() => window.__heldAnswers?.length > 0, { timeout }),
    // The answer to the next commit lost on its way back: the server took the commit, the page
    // hears nothing (the connection broke).
    async loseAnswer() {
      await page.evaluate(() => {
        window.__realFetch ??= window.fetch;
        const real = window.__realFetch;
        window.fetch = async (url, init) => {
          const response = await real(url, init);
          if (!String(url).includes("/__gallery/edit/commit")) return response;
          window.fetch = real;
          throw new TypeError("Failed to fetch");
        };
      });
    },
    // The text blocks of the page in order: what undo and redo must bring back exactly.
    blocks: () => page.evaluate(() => [...document.querySelectorAll("main [data-ge-block], main [data-ge-new]")].map((node) => `${node.tagName}:${node.textContent}`)),
  };
  return t;
}
