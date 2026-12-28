// A tab moved to a window of its own, timed (a manual probe; docs/desktop.md "The main window made ready for a tab"): the app run hidden
// with roots of its own, a main window of two tabs, and one of them, of each kind (`--files`), dragged out over the window's top by the
// browser's own input and let go `--hold` ms after it left the window, `--rounds` (5) times; with `--ways menu` (for an older
// `--desktop`: up to 0.5.4 the tab's menu had 在新窗口中打开) chosen from that menu, the pointer `--rest` (300) ms on the item. In
// milliseconds from the let-go (the click on the item): `window` (the new window on the screen: the app's log; hidden here, the moment it
// would be shown), `workbench` (its top bar drawn, not before the window), `document` (its words seen: swapped in and drawn), `typing`
// (its editor ready, the first frame after that) and `gone` (the tab out of the window it left). Each new window is closed again. Hidden windows are drawn as shown ones are
// (GALLERY_DESKTOP_TEST_DRAWN). `--desktop <folder>`: another checkout's desktop/ (with its stage/), for a before and an after in turn;
// one older than 0.5.4 says nothing as its window is shown, and `window` is then its workbench's first paint, which shows it.
// With `--small` the setting 「在独立小窗口打开」 is on, and with it a small window kept ready, which the tab's window is made of.
// Usage: node desktop/tests/tab-out-speed.mjs [--rounds 5] [--small] [--hold 600] [--rest 300] [--files s2k.md,m28k.md,m100k.md,g40k.html] [--ways drag]
//        [--desktop <folder>] [--out <file.json>] [--trace] (what each new page loaded, and when)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { markdownOfSize } from "../../tests/fixtures/formats/generate.mjs";
import { galleryDocument } from "../../tests/probes/workbench-roots.mjs";
import { appEnvironment, cleanUp, desktop, flag, freePort, launch, sleep, testRoots, theApp } from "./launch.mjs";

const own = theApp("tab-out-speed");
const other = flag("desktop") ? path.resolve(flag("desktop")) : null;
const carried = (...names) => path.join(other, "stage", ...names);
const app = other ? { ...own, programArgs: [other], node: carried("node", path.basename(own.node)), cli: carried("gallery", "bin", "gallery.mjs") } : own;
const roots = testRoots("gallery-desktop-tab-out-speed-");
const [from, to] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TAB_OUT_PORTS ?? "") ?? [null, 13540, 13579]).slice(1).map(Number);
const half = from + Math.floor((to - from + 1) / 2);
const port = await freePort(from, half - 1);
const debugPort = await freePort(half, to);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_FREE_MB: "8192", GALLERY_DESKTOP_TEST_DRAWN: "1", GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile } });
const started = new Set();
const rounds = Number(flag("rounds", 5)), hold = Number(flag("hold", 600)), rest = Number(flag("rest", 300));
const files = String(flag("files", "s2k.md,m28k.md,m100k.md,g40k.html")).split(",");
const ways = String(flag("ways", "drag")).split(",");
const making = { "s2k.md": () => markdownOfSize(1400), "m28k.md": () => markdownOfSize(20_000), "m100k.md": () => markdownOfSize(70_000), "g40k.html": () => galleryDocument(1, 40 * 1024) };
for (const name of files) fs.writeFileSync(path.join(roots.docs, name), await making[name]());
fs.writeFileSync(path.join(roots.docs, "stays.md"), "# stays\n\n这一篇留在原来的窗口。\n");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const stampOf = (line) => Date.parse(/^\[([^ ]+)/.exec(line ?? "")?.[1] ?? "");
const until = async (test, ms = 20_000, every = 50) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    const got = await Promise.resolve().then(test).catch(() => null);
    if (got) return got;
  }
  return null;
};
/** The machine's processors busy over a second (%). */
async function busy() {
  const read = () => os.cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + times.user + times.nice + times.sys + times.idle + times.irq }), { idle: 0, all: 0 });
  const before = read();
  await sleep(1000);
  const after = read();
  return Math.round(100 * (1 - (after.idle - before.idle) / (after.all - before.all)));
}

/** In a window's page, from its start: when its top bar is drawn, and when each document's words are seen and can be typed in (Date.now()). */
const watch = () => {
  if (window.__seen || window.top !== window) return;
  const seen = window.__seen = { bar: null, document: null, typing: null, slug: null };
  const channel = new MessageChannel();
  const again = () => setTimeout(() => channel.port2.postMessage(0), 4);
  channel.port1.onmessage = () => {
    if (seen.bar === null && document.querySelector("header.topbar")) requestAnimationFrame(() => { seen.bar ??= Date.now(); });
    const frame = document.querySelector("iframe.report-frame:not([data-pending]):not([data-warm])");
    const doc = frame?.contentDocument;
    const root = doc?.documentElement;
    if (root && doc.URL !== "about:blank") {
      if (seen.document === null && (doc.querySelector("[data-doc-ready]") || root.hasAttribute("data-doc-ready")) && !seen.asked) {
        seen.asked = true;
        frame.contentWindow.requestAnimationFrame(() => { seen.document ??= Date.now(); });
      }
      if (seen.typing === null && root.hasAttribute("data-ge-editing") && !seen.typingAsked) {
        seen.typingAsked = true;
        frame.contentWindow.requestAnimationFrame(() => { const drawn = new MessageChannel(); drawn.port1.onmessage = () => { seen.typing ??= Date.now(); }; drawn.port2.postMessage(0); });
      }
    }
    if (seen.typing === null) again();
  };
  again();
};
const watched = new WeakSet();
async function watchPage(target) {
  if (target.type() !== "page") return;
  const page = await target.page().catch(() => null);
  if (!page || watched.has(page)) return;
  watched.add(page);
  await page.evaluateOnNewDocument(watch).catch(() => {});
  await page.evaluate(watch).catch(() => {});
}
const stripOf = (page) => page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].map((tab) => {
  const box = tab.getBoundingClientRect();
  return { name: tab.querySelector(".doc-tab-name")?.textContent ?? "", x: box.left + box.width / 2, y: box.top + box.height / 2, on: tab.getAttribute("aria-selected") === "true" };
}));
const stem = (name) => name.replace(/\.html$/, "");

let run = null;
const rows = [];
try {
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  const { page, browser } = run;
  browser.on("targetcreated", (target) => void watchPage(target));
  const row = (name) => `.row.folder-doc[data-path="${name}"]`;
  await until(() => page.evaluate((all) => all.every((each) => document.querySelector(each)), ["stays.md", ...files].map(row)));
  await page.click(row("stays.md"));
  await sleep(1500);
  await page.evaluate(() => {
    window.addEventListener("pointerup", (event) => { window.__let = { at: Date.now(), x: event.screenX, y: event.screenY }; }, true);
    window.addEventListener("click", (event) => { if (event.target.closest?.(".menu-item")) window.__chosen = Date.now(); }, true);
    window.__gone = null;
    new MutationObserver(() => { if (window.__count && document.querySelectorAll(".topbar .doc-tab").length < window.__count) window.__gone ??= Date.now(); }).observe(document.body, { childList: true, subtree: true });
  });
  // 「在独立小窗口打开」 set: a small window is kept ready, and a tab on its way out gets it
  const small = Boolean(flag("small"));
  if (small) await page.evaluate(() => window.galleryDesktop.setOpenedFiles("mini"));
  const load = await busy();
  for (let round = 1; round <= rounds; round += 1) for (const way of ways) for (const name of files) {
    await page.bringToFront().catch(() => {});
    // The file in a tab of its own beside 「stays」, its editor ready
    await page.keyboard.down("Control");
    await page.click(row(name));
    await page.keyboard.up("Control");
    const tab = await until(async () => {
      const strip = await stripOf(page);
      const found = strip.find((each) => each.name === stem(name) && each.on);
      const editing = await page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending]):not([data-warm])")?.contentDocument?.documentElement.hasAttribute("data-ge-editing"));
      return found && editing ? found : null;
    });
    if (!tab) throw new Error(`${name}: no tab of it, or no editor (${JSON.stringify(await stripOf(page))})`);
    // (the last said of a small one: it is ready, not taken since)
    if (small) await until(() => /spare: window \d+ ready in/.test(logText().split("\n").filter((line) => /spare: window|the small window kept ready/.test(line)).at(-1) ?? ""), 20_000);
    await sleep(1200);
    const known = new Set(await browser.pages());
    const mark = logText().length;
    await page.evaluate(() => { window.__let = window.__chosen = window.__gone = null; window.__count = document.querySelectorAll(".topbar .doc-tab").length; });
    if (way === "drag") {
      await page.mouse.move(tab.x, tab.y);
      await page.mouse.down();
      await page.mouse.move(tab.x + 12, tab.y - 4, { steps: 4 });
      await page.mouse.move(tab.x + 30, -20, { steps: 6 });
      const left = Date.now();
      while (Date.now() - left < hold) { await page.mouse.move(tab.x + 30 + (Date.now() - left) / 8, -40 - (Date.now() - left) / 20); await sleep(16); }
      await page.mouse.up();
    } else {
      await page.mouse.click(tab.x, tab.y, { button: "right" });
      const item = await until(() => page.evaluate(() => {
        const found = [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "在新窗口中打开");
        const box = found?.getBoundingClientRect();
        return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
      }), 5000);
      if (!item) throw new Error(`${name}: no 在新窗口中打开 in the tab's menu`);
      await page.mouse.move(item.x, item.y, { steps: 5 });
      await sleep(rest);
      await page.mouse.click(item.x, item.y);
    }
    // The new window: a page there was not before, or one kept ready that has a document now
    let made = null;
    const seen = await until(async () => {
      for (const each of await browser.pages()) {
        if (each === page || !each.url().startsWith(origin)) continue;
        const now = await each.evaluate(() => window.__seen).catch(() => null);
        if (now?.typing) { made = each; return now; }
      }
      return null;
    }, 30_000);
    const at = await page.evaluate((way) => (way === "drag" ? window.__let?.at : window.__chosen), way);
    const gone = await until(() => page.evaluate(() => window.__gone), 10_000);
    const paint = made ? await made.evaluate(() => { const entry = performance.getEntriesByName("first-contentful-paint")[0]; return entry ? performance.timeOrigin + entry.startTime : null; }).catch(() => null) : null;
    if (flag("trace") && made) {
      const trace = await made.evaluate(() => {
        const at = (value) => Math.round(performance.timeOrigin + value);
        const [nav] = performance.getEntriesByType("navigation");
        const frame = document.querySelector("iframe.report-frame:not([data-pending]):not([data-warm])");
        const inner = frame?.contentWindow?.performance;
        const [own] = inner?.getEntriesByType("navigation") ?? [];
        const innerAt = (value) => Math.round(inner.timeOrigin + value);
        return [["origin", at(0)], ["html asked", at(nav.requestStart)], ["html there", at(nav.responseEnd)], ["dom ready", at(nav.domContentLoadedEventEnd)], ["load", at(nav.loadEventEnd)],
          ...performance.getEntriesByType("paint").map((each) => [each.name, at(each.startTime)]), ["bar", window.__seen.bar], ["document", window.__seen.document], ["typing", window.__seen.typing],
          ...performance.getEntriesByType("resource").filter((each) => !/\.(woff2|svg|png)/.test(each.name)).map((each) => [each.name.replace(location.origin, "").slice(0, 70), at(each.startTime), at(each.responseEnd)]),
          ...(own ? [["doc asked", innerAt(own.requestStart)], ["doc there", innerAt(own.responseEnd)], ["doc dom ready", innerAt(own.domContentLoadedEventEnd)], ...inner.getEntriesByType("paint").map((each) => ["doc " + each.name, innerAt(each.startTime)])] : [])];
      });
      console.log(way, name, trace.sort((a, b) => a[1] - b[1]).map(([what, start, end]) => `\n  ${start - at}${end ? `..${end - at}` : ""} ${what}`).join(""));
    }
    const lines = logText().slice(mark).split("\n");
    const said = lines.find((line) => /window \d+: on the screen/.test(line));
    const shown = said ? stampOf(said) : paint;
    const since = (value) => (Number.isFinite(value) && value ? Math.round(value - at) : null);
    const ready = lines.find((line) => /ready in \d+ ms/.test(line));
    rows.push({ way, file: name, round, window: since(shown), workbench: since(Math.max(shown ?? 0, seen?.bar ?? 0)), document: since(Math.max(shown ?? 0, seen?.document ?? 0)), typing: since(seen?.typing), gone: since(gone), readyBefore: ready ? Math.round(at - stampOf(ready)) : null, fresh: made ? !known.has(made) : null });
    if (made) await made.evaluate(() => window.galleryDesktop.closeWindow()).catch(() => {});
    await until(async () => !(await browser.pages()).includes(made), 5000);
    await sleep(900);
  }
  const loadAfter = await busy();
  const median = (all) => { const sorted = all.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null; };
  const table = [];
  for (const way of ways) for (const name of files) {
    const mine = rows.filter((each) => each.way === way && each.file === name);
    const spread = (key) => { const all = mine.map((each) => each[key]).filter(Number.isFinite); return all.length ? `${median(all)} [${Math.min(...all)}–${Math.max(...all)}]` : "-"; };
    table.push({ way, file: name, rounds: mine.length, window: spread("window"), workbench: spread("workbench"), document: spread("document"), typing: spread("typing"), gone: spread("gone") });
  }
  console.log(`${other ?? desktop}${small ? ", the small window kept ready" : ""}\nhold ${hold} ms, rest ${rest} ms; processors busy ${load}% before, ${loadAfter}% after; free memory ${(os.freemem() / 1024 ** 3).toFixed(1)} GB`);
  console.table(table);
  if (flag("out")) fs.writeFileSync(flag("out"), JSON.stringify({ load, loadAfter, table, rows }, null, 1));
  fs.writeFileSync(quitFile, "quit");
  await sleep(1500);
} catch (error) {
  console.error(error.stack);
  console.error(logText().split("\n").slice(-25).join("\n"));
  process.exitCode = 1;
} finally {
  await run?.browser.disconnect().catch(() => {});
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say: console.log });
}
