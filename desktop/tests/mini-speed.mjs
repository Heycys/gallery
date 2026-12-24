// The small window's opening, timed (a manual probe; docs/desktop.md "The small window"): the app run hidden with roots of its own,
// 「在独立小窗口打开」 set, then a file handed over by a second start, `--rounds` (3) times, the small window closed in between, one
// more round with the small window left open. Each round: from the second start's launch to the file handed over, the file opened, the
// window made or taken (0.5.4: the one kept ready, spare.cjs; each round waits until there is one, 8 s at most), the window shown (the
// app's log: a window that waited for its document), its page's first paint, the document's page asked for and come, its editor. The
// workbench's time is before the hand-over where its window was kept ready. `--cold <n>`: n starts more, the app not running (its
// server is), the main window's tabs kept: from the start with a file on its command line to the same. Hidden windows report no paint, and
// are drawn as shown ones are (GALLERY_DESKTOP_TEST_DRAWN: Chromium gives a hidden window that draws one frame a second). `--opener`
// (the packaged app on Windows) hands the file over as the system does since 0.5.4, by the launcher (GalleryOpen.exe, desktop/launcher/);
// without it a second Gallery.exe does.
// Usage: node desktop/tests/mini-speed.mjs [--app packaged] [--opener] [--rounds 3] [--cold 0] [--file <a file>] [--out <file.json>]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appEnvironment, cleanUp, flag, freePort, launch, puppeteer, sleep, testRoots, theApp } from "./launch.mjs";

const app = theApp("mini-speed");
const opener = flag("opener") ? path.join(path.dirname(app.program), "GalleryOpen.exe") : null;
if (opener && (app.kind !== "packaged" || !fs.existsSync(opener))) {
  console.error("mini-speed: --opener needs --app packaged and the launcher beside Gallery.exe (npm run dist:dir --prefix desktop, on Windows).");
  process.exit(2);
}
const roots = testRoots("gallery-desktop-mini-speed-");
const port = await freePort(13460, 13479);
const debugPort = await freePort(13480, 13499);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_FREE_MB: "8192", GALLERY_DESKTOP_TEST_DRAWN: "1", GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile } });
const started = new Set();
const given = flag("file");
const outside = path.join(roots.base, "elsewhere"); // a folder Gallery does not know, as a downloads folder is
fs.mkdirSync(outside, { recursive: true });
const words = given ? fs.readFileSync(given, "utf8") : `# 一篇\n\n${"这是一段话。\n\n".repeat(120)}`;
const logLines = () => { try { return fs.readFileSync(logFile, "utf8").split("\n").slice(0, -1); } catch { return []; } };
const stampOf = (line) => Date.parse(/^\[([^ ]+)/.exec(line ?? "")?.[1] ?? "");
const rows = [];
// The small window kept ready is there (the log's last word of one: ready, not let go or taken), 8 s at most: an app before 0.5.4 has none.
async function spareReady() {
  for (const until = Date.now() + 8000; Date.now() < until; await sleep(100)) {
    const last = logLines().filter((line) => /spare: window \d+ (?:made|ready|let go)|the small window kept ready takes it/.test(line)).at(-1) ?? "";
    if (/ready in/.test(last)) return sleep(500);
  }
}

async function round(name, { close = true, cold = false } = {}) {
  const file = path.join(outside, `${name}.md`);
  fs.writeFileSync(file, `${words}\n\n这是${name}。\n`);
  if (!cold) await spareReady();
  const from = logLines().length;
  const at = Date.now();
  // A cold start needs the app's own debugging port, so it is always the app's: the launcher starts it with nothing but the file.
  const child = spawn(cold ? app.program : opener ?? app.program, [...app.programArgs, ...(cold ? [`--remote-debugging-port=${debugPort}`] : []), "--", file], { env: cold ? env : { ...env, GALLERY_DESKTOP_TEST_QUIT: "" }, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  if (cold) {
    run = { browser: null, page: null, child };
    for (const until = Date.now() + 30_000; Date.now() < until && !run.browser; await sleep(20)) run.browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }).catch(() => null);
    if (!run.browser) throw new Error(`${name}: no debugging endpoint`);
  }
  let found = null;
  for (const until = Date.now() + 20_000; Date.now() < until && !found; await sleep(15)) {
    for (const page of await run.browser.pages()) {
      if (page === run.page || !(() => { try { return page.url().startsWith(origin); } catch { return false; } })()) continue; // (a page that closes meanwhile)
      found = await page.evaluate((stem) => {
        if (!document.documentElement.classList.contains("gallery-mini") || !decodeURIComponent(location.hash).includes(stem)) return null;
        const frame = [...document.querySelectorAll("iframe.report-frame")].find((each) => !each.hasAttribute("data-pending") && each.contentDocument?.body?.textContent.includes(`这是${stem}。`));
        const doc = frame?.contentDocument;
        if (!doc || !doc.documentElement.hasAttribute("data-ge-editing")) return null;
        const paint = (win) => { const entry = win.performance.getEntriesByName("first-contentful-paint")[0]; return entry ? win.performance.timeOrigin + entry.startTime : null; };
        const nav = frame.contentWindow.performance.getEntriesByType("navigation")[0];
        return { workbench: performance.timeOrigin, workbenchPaint: paint(window), document: frame.contentWindow.performance.timeOrigin, documentHtml: frame.contentWindow.performance.timeOrigin + nav.responseEnd, documentPaint: paint(frame.contentWindow), editor: Date.now() };
      }, name).catch(() => null);
      if (found) { found.page = page; break; }
    }
  }
  const lines = logLines().slice(from);
  const said = (test) => { const line = lines.find((each) => test.test(each)); return line ? stampOf(line) - at : null; };
  const since = (value) => (Number.isFinite(value) ? Math.round(value - at) : null);
  rows.push({ name, handed: said(/second start: handed over/), opened: said(/open \((?:second start|command line)\): .* opened/), window: said(/open: window \d+/), shown: said(/window \d+: shown/), workbench: since(found?.workbench), workbenchPaint: since(found?.workbenchPaint), document: since(found?.document), documentHtml: since(found?.documentHtml), documentPaint: since(found?.documentPaint), editor: since(found?.editor) });
  await sleep(500);
  if (close && found) { await found.page.evaluate(() => window.galleryDesktop.closeWindow()).catch(() => {}); await sleep(1200); }
}
// The app quit (its server runs on), its process gone.
async function quitApp(pid) {
  await run.browser.disconnect().catch(() => {});
  fs.writeFileSync(quitFile, "quit");
  for (const until = Date.now() + 8000; Date.now() < until; await sleep(50)) {
    try { process.kill(pid, 0); } catch { break; }
  }
  fs.rmSync(quitFile, { force: true });
  await sleep(500);
}

let run = null;
try {
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  await run.page.evaluate(() => window.galleryDesktop.setOpenedFiles("mini"));
  await sleep(1500);
  for (let n = 1; n <= Number(flag("rounds", 3)); n += 1) await round(`第${n}篇`);
  await round("留着窗口", { close: false });
  await round("窗口开着时");
  console.log(opener ? "handed over by the launcher (GalleryOpen.exe)" : "handed over by a second start of the app");
  const colds = Number(flag("cold", 0));
  if (colds) await quitApp(run.app.pid);
  for (let n = 1; n <= colds; n += 1) {
    await round(`冷开${n}`, { close: false, cold: true });
    await quitApp(run.child.pid);
  }
  console.table(rows);
  if (flag("out")) fs.writeFileSync(flag("out"), JSON.stringify(rows, null, 1));
  fs.writeFileSync(quitFile, "quit");
  await sleep(1500);
} finally {
  await run?.browser.disconnect().catch(() => {});
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say: console.log });
}
