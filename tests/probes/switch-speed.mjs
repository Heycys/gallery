// How long going from one document to another takes, in parts (a manual probe; about a minute; docs/workbench.md "One document open",
// "Kept pages"). A server of its own (the release's, `node src/cli/release-build.mjs` first), temporary roots, a headless Chrome: each
// document opened in turn by the window's address, `--rounds` (4) times: the first time of each ("cold": the server has not made its
// page yet) and the median of the others ("hot"). In milliseconds from the address set: frame (its iframe in the page), ttfb and
// htmlEnd (the server's answer), content (its first words in the page), dcl, drawn (data-doc-ready), shown (swapped in: when the
// reader sees it), editing (its editor started) and typing (the first frame after that: when a reader can type); and the page's
// long tasks. The parent page looks every 4 ms, in the same thread: `editing` is seen before or after the layout the editor's
// start ends in (270 ms on 300 KB), as the browser happens to order them, so compare `typing`, which the page's own frame says.
// Two builds compared: in turn, on the same cores (a machine with fast and slow ones gives 1.5 times the time on a slow one).
// `--mouse`: the documents opened by a real mouse on the sidebar's rows instead (moved there, at rest `--rest` ms (150), pressed,
// let go `--hold` ms (60) later). Three cases, the medians in milliseconds from the click (the button let go) and from the press:
// "first" (a document never opened: three files of each size), "back" (one left for the small document a moment ago) and "again" (one
// opened before, five others or more since: not kept any more). Then what the kept pages cost: the renderers' memory and their CPU
// while nothing is done for 5 s, with none kept and with as many as are.
// Usage: node tests/probes/switch-speed.mjs [--rounds 4] [--release-dir release/npm] [--port 4710] [--file <a file more>]
//        [--profile <name>] [--out <file.json>] [--mouse] [--rest 150] [--hold 60]
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";
import { galleryDocument } from "./workbench-roots.mjs";
import { pageLink } from "../../src/shared/page-links.mjs";
const flag = (n, f) => { const at = process.argv.indexOf(n); return at < 0 ? f : process.argv[at + 1]; };
const ROUNDS = Number(flag("--rounds", 4)), PORT = Number(flag("--port", 4710)), REL = path.resolve(flag("--release-dir", "release/npm"));
const OUT = flag("--out", null), PROFILE = flag("--profile", null);
const MOUSE = process.argv.includes("--mouse"), REST = Number(flag("--rest", 150)), HOLD = Number(flag("--hold", 60));
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-switch-speed-")));
const dir = (n) => { const d = path.join(base, n); fs.mkdirSync(d, { recursive: true }); return d; };
const files = dir("files");
const more = flag("--file", null);
fs.writeFileSync(path.join(files, "s2k.md"), await markdownOfSize(1400));
if (more) fs.copyFileSync(more, path.join(files, path.basename(more)));
fs.writeFileSync(path.join(files, "m40k.md"), await markdownOfSize(28_000));
fs.writeFileSync(path.join(files, "m100k.md"), await markdownOfSize(70_000));
fs.writeFileSync(path.join(files, "m300k.md"), await markdownOfSize(210_000));
fs.writeFileSync(path.join(files, "g40k.html"), galleryDocument(1, 40 * 1024));
fs.writeFileSync(path.join(files, "g75k.html"), galleryDocument(2, 75 * 1024));
if (MOUSE) {
  fs.writeFileSync(path.join(files, "m28k.md"), await markdownOfSize(20_000));
  for (const [name, make] of [["m28k", () => markdownOfSize(20_000)], ["m40k", () => markdownOfSize(28_000)], ["m100k", () => markdownOfSize(70_000)], ["m300k", () => markdownOfSize(210_000)]]) for (const copy of ["b", "c"]) fs.writeFileSync(path.join(files, `${name}-${copy}.md`), (await make()).toString().replace(/\n/, ` ${copy}\n`));
  for (const copy of ["b", "c"]) fs.writeFileSync(path.join(files, `g75k-${copy}.html`), galleryDocument(copy === "b" ? 3 : 4, 75 * 1024));
}
const env = { ...process.env, GALLERY_DATA_DIR: dir("data"), GALLERY_ASSETS_DIR: dir("assets"), GALLERY_DEFAULT_WORKSPACE: dir("home"), GALLERY_SYSTEM_TRASH: dir("trash"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh" };
delete env.GALLERY_NO_START;
const server = spawn(process.execPath, [path.join(REL, "dist/server.mjs"), "--port", String(PORT)], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
let said = ""; server.stdout.on("data", (d) => said += d); server.stderr.on("data", (d) => said += d);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const origin = `http://127.0.0.1:${PORT}`;
let info = null;
for (let i = 0; i < 100 && !info; i++) { await sleep(150); info = await fetch(`${origin}/__gallery/workspace/info`).then((r) => r.json(), () => null); }
let browser;
// The documents opened by the mouse (--mouse, above).
async function byMouse(page, docs) {
  await page.evaluate(() => {
    window.__press = window.__click = null;
    addEventListener("pointerdown", () => { window.__press = performance.now(); window.__click = null; }, true);
    addEventListener("click", () => { window.__click = performance.now(); }, true);
  });
  const at = (name) => page.evaluate((name) => {
    const row = document.querySelector(`.row.folder-doc[data-path="${name}"]`);
    row?.scrollIntoView({ block: "nearest" });
    const box = row?.getBoundingClientRect();
    return box?.width ? { x: box.left + 90, y: box.top + box.height / 2 } : null;
  }, name);
  // The row of `name` pressed; from the click and from the press until its page is the one shown, and until its editor runs.
  const visit = async (name) => {
    const { id } = docs[name];
    const point = await at(name);
    if (!point) throw new Error("no row: " + name);
    const watching = page.evaluate(async (id) => {
      const began = performance.now();
      window.__press = window.__click = null;
      const seen = {};
      for (;;) {
        await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => setTimeout(r, 2); c.port2.postMessage(0); });
        const now = performance.now();
        if (now - began > 15000) return { timeout: true, frames: [...document.querySelectorAll("iframe")].map((f) => f.src) };
        if (window.__press === null || window.__click === null) continue;
        const f = [...document.querySelectorAll("iframe.report-frame:not([data-pending]):not([data-warm])")].find((x) => x.src.includes(id));
        const root = f?.contentDocument?.documentElement;
        if (!root || f.contentDocument.URL === "about:blank") continue;
        if (root.hasAttribute("data-doc-ready")) seen.shown ??= now;
        if (root.hasAttribute("data-ge-editing") && seen.shown !== undefined) seen.editing ??= now;
        if (seen.editing !== undefined) return { click: seen.shown - window.__click, press: seen.shown - window.__press, editing: seen.editing - window.__click };
      }
    }, id);
    await page.mouse.move(700, 5);
    await page.mouse.move(point.x + 30, point.y, { steps: 3 });
    await sleep(REST);
    await page.mouse.down();
    await sleep(HOLD);
    await page.mouse.up();
    const m = await watching;
    if (m.timeout) throw new Error(`timeout: ${name} ${m.frames}`);
    await sleep(900);
    return m;
  };
  const kinds = [["m28k.md", "m28k-b.md", "m28k-c.md"], ["m40k.md", "m40k-b.md", "m40k-c.md"], ["m100k.md", "m100k-b.md", "m100k-c.md"], ["m300k.md", "m300k-b.md", "m300k-c.md"], ["g75k.html", "g75k-b.html", "g75k-c.html"]];
  const client = await browser.target().createCDPSession();
  // The renderers' private memory (MB) and the CPU they used over `ms` (percent of one core), and the pages the report area holds.
  const cost = async (ms = 5000) => {
    const used = async () => (await client.send("SystemInfo.getProcessInfo")).processInfo.filter((p) => p.type === "renderer");
    const a = await used(); await sleep(ms); const b = await used();
    const cpu = b.reduce((sum, p) => sum + p.cpuTime - (a.find((x) => x.id === p.id)?.cpuTime ?? p.cpuTime), 0) / ms * 1e5;
    const ids = b.map((p) => p.id).join(",");
    const said = process.platform === "win32" ? spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${ids} | Measure-Object PrivateMemorySize64 -Sum).Sum`], { encoding: "utf8", windowsHide: true }).stdout : "0";
    const kept = await page.evaluate(() => document.querySelectorAll("iframe.report-frame[data-warm]").length);
    return { kept, memoryMB: Math.round(Number(said) / 2 ** 20), cpu: Math.round(cpu * 100) / 100 };
  };
  const busy = () => { const c = os.cpus(); const t = c.reduce((s, x) => ({ i: s.i + x.times.idle, a: s.a + Object.values(x.times).reduce((p, q) => p + q, 0) }), { i: 0, a: 0 }); return t; };
  const b0 = busy();
  await visit("s2k.md");
  const costs = { start: await cost() };
  const got = {};
  const put = (kind, name, m) => (((got[name] ??= {})[kind] ??= []).push(m));
  for (const kind of kinds) for (const file of kind) put("first", kind[0], await visit(file));
  for (let round = 0; round < ROUNDS; round++) for (const kind of kinds) put("again", kind[0], await visit(kind[round % 3]));
  for (let round = 0; round < ROUNDS; round++) for (const [name] of kinds) { await visit(name); put("small", "s2k.md", await visit("s2k.md")); put("back", name, await visit(name)); }
  costs.mixed = await cost();
  for (const name of ["m28k.md", "m28k-b.md", "m28k-c.md", "m40k.md", "m40k-b.md", "s2k.md"]) await visit(name);
  costs.small = await cost();
  const b1 = busy();
  const med = (list, key) => { const s = (list ?? []).map((m) => m[key]).sort((x, y) => x - y); return s.length ? Math.round(s[Math.floor((s.length - 1) / 2)]) : null; };
  const table = Object.fromEntries(kinds.map(([name]) => [name, Object.fromEntries(["first", "back", "again"].flatMap((kind) => [[kind, med(got[name][kind], "click")], [`${kind}/press`, med(got[name][kind], "press")], [`${kind}/edit`, med(got[name][kind], "editing")]]))]));
  table["s2k.md"] = { back: med(got["s2k.md"].small, "click"), "back/press": med(got["s2k.md"].small, "press"), "back/edit": med(got["s2k.md"].small, "editing") };
  console.log(`rest ${REST} ms, hold ${HOLD} ms, rounds ${ROUNDS}; the machine ${Math.round((1 - (b1.i - b0.i) / (b1.a - b0.a)) * 100)}% busy over the run`);
  console.table(table);
  console.table(costs);
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ table, costs, got }, null, 1));
}
try {
  if (!info) throw new Error("server: " + said);
  const ask = (route, body) => fetch(origin + route, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((r) => r.json());
  const added = await ask("/__gallery/workspace/folders", { action: "add", root: files, path: files });
  let id = added?.folder?.id ?? added?.id;
  if (!id) { const cli = spawnSync(process.execPath, [path.join(REL, "bin/gallery.mjs"), "folder", "add", files], { env, encoding: "utf8" }); const list = JSON.parse(fs.readFileSync(path.join(base, "data/folders.json"), "utf8")).folders; id = list.find((f) => path.resolve(f.root) === path.resolve(files))?.id; if (!id) throw new Error(cli.stdout + cli.stderr); }
  id = id.startsWith("fp-") ? id : `fp-${id}`;
  const docs = {};
  for (const name of fs.readdirSync(files).filter((n) => /\.(md|html)$/.test(n))) { const f = await ask(`/~${id}/__gallery/folder/locate`, { path: name }); if (!f.ok) throw new Error(JSON.stringify(f)); docs[name] = { hash: `#~${id}/${pageLink({ slug: f.doc.id, title: f.doc.name ?? name })}`, id: f.doc.id }; }
  console.log(docs["s2k.md"]);
  browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--window-size=1280,900"], defaultViewport: null });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => { window.__long = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true }); } catch {} });
  const measure = (doc) => page.evaluate(async ({ hash, id }) => {
    const t0 = performance.now(), abs = performance.timeOrigin + t0;
    location.hash = hash;
    const seen = {};
    const until = t0 + 6000;
    for (;;) {
      await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => setTimeout(r, 4); c.port2.postMessage(0); });
      const now = Math.round(performance.now() - t0);
      const f = [...document.querySelectorAll("iframe.report-frame:not([data-warm])")].find((x) => x.src.includes(id));
      if (f) {
        seen.frame ??= now;
        const d = f.contentDocument, w = f.contentWindow;
        if (d?.documentElement && w && d.URL !== "about:blank") {
          if (!w.__typing) {
            const root = d.documentElement, says = w.__typing = { at: null };
            const look = () => {
              if (says.asked || !root.hasAttribute("data-ge-editing")) return;
              says.asked = true;
              w.requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => { says.at = Math.round(performance.now() - t0); }; c.port2.postMessage(0); });
            };
            new MutationObserver(look).observe(root, { attributes: true, attributeFilter: ["data-ge-editing"] });
            look();
          }
          if (d.querySelector("h1,h2,p,li,td")) seen.content ??= now;
          if (d.querySelector("[data-doc-ready]") || d.documentElement.hasAttribute("data-doc-ready")) seen.drawn ??= now;
          if (!f.hasAttribute("data-pending")) seen.shown ??= now;
          if (d.documentElement.hasAttribute("data-ge-editing") || d.querySelector("[data-ge-editing]")) seen.editing ??= now;
          if (seen.shown !== undefined && seen.editing !== undefined && w.__typing.at !== null) {
            seen.typing = w.__typing.at;
            const n = w.performance.getEntriesByType("navigation")[0], off = w.performance.timeOrigin - abs, r = (x) => Math.round(x + off);
            const res = w.performance.getEntriesByType("resource");
            return { ...seen, req: r(n.requestStart), ttfb: r(n.responseStart), htmlEnd: r(n.responseEnd), dcl: r(n.domContentLoadedEventEnd), res: res.length, resNet: res.filter((x) => x.transferSize > 0).length, resEnd: r(Math.max(...res.map((x) => x.responseEnd))), html: n.decodedBodySize, els: d.getElementsByTagName("*").length, long: (w.__long ?? []).map(([s, l]) => `${Math.round(s + off)}+${l}`).join(" ") };
          }
        }
      }
      if (performance.now() > until) return { ...seen, timeout: true, frames: [...document.querySelectorAll("iframe")].map((x) => x.src) };
    }
  }, doc);
  const t = Date.now(); await page.goto(`${origin}/${docs["s2k.md"].hash}`); 
  let up = false; for (let i = 0; i < 80 && !up; i++) { await sleep(100); up = await page.evaluate(() => [...document.querySelectorAll("iframe.report-frame")].some((f) => f.contentDocument?.documentElement.hasAttribute("data-ge-editing"))).catch(() => false); }
  if (!up) { console.log(await page.evaluate(() => [...document.querySelectorAll("iframe")].map((f) => [f.className, f.src, f.contentDocument && [...f.contentDocument.documentElement.attributes].map((x) => x.name + "=" + x.value.slice(0, 40)).join(" ")]))); throw new Error("no editor"); }
  console.log(`first load to editor ${Date.now() - t} ms`);
  await sleep(1500);
  if (MOUSE) { await byMouse(page, docs); process.exitCode = 0; } else {
  const rows = {};
  const order = [...(more ? [path.basename(more)] : []), "m40k.md", "m100k.md", "m300k.md", "g40k.html", "g75k.html", "s2k.md"];
  let client = null; if (PROFILE) { client = await page.createCDPSession(); await client.send("Profiler.enable"); await client.send("Profiler.setSamplingInterval", { interval: 250 }); }
  for (let round = 0; round < ROUNDS; round++) for (const name of order) {
    const prof = PROFILE === name && round === ROUNDS - 1; if (prof) await client.send("Profiler.start");
    const m = await measure(docs[name]);
    if (prof) { const { profile } = await client.send("Profiler.stop"); fs.writeFileSync(`${OUT ?? "switch"}-${name}.cpuprofile`, JSON.stringify(profile)); }
    (rows[name] ??= []).push(m); if (m.timeout) { console.log(name, JSON.stringify(m)); throw new Error("timeout"); } await sleep(700);
  }
  const med = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };
  const table = Object.fromEntries(order.map((n) => { const cold = rows[n][0], hot = rows[n].slice(1); const h = (k) => med(hot.map((x) => x[k])); return [n, { cold: cold.shown, frame: h("frame"), ttfb: h("ttfb"), htmlEnd: h("htmlEnd"), content: h("content"), dcl: h("dcl"), drawn: h("drawn"), shown: h("shown"), editing: h("editing"), typing: h("typing"), els: cold.els, htmlKB: Math.round(cold.html / 1024), res: hot[0]?.res, net: hot[0]?.resNet }]; }));
  console.table(table);
  for (const n of order) console.log(n, "long:", rows[n].at(-1).long);
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ table, rows }, null, 1));
  }
} finally {
  await browser?.close().catch(() => {});
  spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  await sleep(500); try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
}
