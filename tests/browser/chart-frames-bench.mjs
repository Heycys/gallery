// Usage: node tests/browser/chart-frames-bench.mjs [--n 1,10,30] [--reps 5] [--inprocess] [--out <file.json>]
// What the trusted page's charts cost (stage 1e, docs/render.md "Charts on the trusted page"; the gate of
// the chart isolation): a page of N static charts (the Component Catalog's bars and trend,
// alternately, as an Agent writes them) served two ways by one small server of this script's, each opened `--reps` times
// in a fresh headless Chrome (sandboxed frames in a process of their own, as a reader's Chrome; --inprocess: puppeteer's
// default, the frames in the page's process, as Safari and Firefox keep them), the median of each kept:
//   inline    the page as it was before 1e: the kit's charts.js and d3 on the page, the document's chart script run there
//   isolated  the trusted page: the kit's tags with the nonce, the view made the trusted page's, chart-frames.js drawing
//             in the chart sandbox's frames (src/server/chart-sandbox.mjs, started by this script)
// and prints, for each: `done` (ms from the navigation to data-doc-drawn, every chart answered: DocKit.hold), `task` (the
// page renderer's main-thread time, CDP TaskDuration), `cpu` (every renderer process's CPU time), `memory` (the private
// memory of all the browser's processes once settled and collected, over the same browser on about:blank), the renderer
// processes, and whether every chart drew. The gate: 30 charts drawn within inline + 150 ms, memory within inline +
// 40 MB, the page's main thread no more than inline's.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { ASSETS, publicFileOf, publicPathOf, withKitTags } from "../../src/render/assets.mjs";
import { createChartSandbox } from "../../src/server/chart-sandbox.mjs";
import { freshPage, NONCE_MARK, trustView } from "../../src/server/trusted-page.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const NS = option("n", "1,10,30").split(",").map(Number);
const REPS = Number(option("reps", 5));
const ISOLATE = !args.includes("--inprocess");
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);

// The page of N charts.
const catalog = fs.readFileSync(path.join(projectRoot, "tests", "fixtures", "component-catalog", "doc.html"), "utf8");
const chartScript = /<script>\s*(\/\/ ---------- 图表[\s\S]*?)<\/script>/.exec(catalog)?.[1];
if (!chartScript) throw new Error("the Component Catalog's chart script was not found");
const bars = (index) => JSON.stringify([{ label: "甲", value: 12 + (index % 7) }, { label: "乙", value: 18 }, { label: "丙", value: 9 + (index % 5) }, { label: "丁", value: 15 }, { label: "戊", value: 21 - (index % 4) }]);
const trend = (index) => JSON.stringify({ unit: "次", points: ["一月", "二月", "三月", "四月", "五月", "六月"].map((label, at) => ({ label, value: 20 + ((at * 7 + index * 3) % 17) })), reference: { value: 25, label: "目标" } });
const pageOf = (n) => {
  let body = "";
  for (let index = 0; index < n; index++) {
    const type = index % 2 ? "trend" : "bars";
    body += `    <p>第 ${index + 1} 段：一段正文。</p>\n    <figure class="doc-figure"><h3>图 ${index + 1}</h3><div data-doc-chart="${type}"><script type="application/json">${type === "bars" ? bars(index) : trend(index)}</script></div></figure>\n`;
  }
  return `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<title>图表 ${n} 张</title>\n</head>\n<body>\n<main class="doc-page" data-doc-id="bench">\n${body}</main>\n<script>\n${chartScript}\n</script>\n</body>\n</html>\n`;
};

const sandbox = createChartSandbox({ logger: { warn() {}, info() {} } });
const files = new Map(ASSETS.map((asset) => [publicPathOf(asset), asset]));
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const asset = files.get(url.pathname);
  if (asset) {
    response.writeHead(200, { "Content-Type": url.pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", "Cache-Control": "max-age=31536000, immutable" });
    return response.end(fs.readFileSync(publicFileOf(asset)));
  }
  const n = Number(url.searchParams.get("n"));
  if (url.pathname === "/inline") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return response.end(withKitTags(pageOf(n)));
  }
  if (url.pathname === "/isolated") {
    const { html } = trustView(withKitTags(pageOf(n), { nonce: NONCE_MARK }));
    const { body, policy } = freshPage(html, { sandbox: sandbox.origin, frameSrc: sandbox.frameAddress() });
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": policy });
    return response.end(body);
  }
  response.writeHead(404);
  response.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
await sandbox.start();
sandbox.allow(origin);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
function privateMemory(pids) {
  try {
    return Number(execFileSync("powershell", ["-NoProfile", "-Command", `Get-Process -Id ${pids.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { $_.PrivateMemorySize64 } | Measure-Object -Sum | ForEach-Object { $_.Sum }`], { encoding: "utf8" }).trim()) || 0;
  } catch (error) {
    return Number(String(error.stdout ?? "").trim()) || 0;
  }
}
const metricsOf = async (session) => Object.fromEntries((await session.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));

async function measure(variant, n) {
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", ...(ISOLATE ? ["--enable-features=IsolateSandboxedIframes"] : [])] });
  try {
    const system = await browser.target().createCDPSession();
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.evaluateOnNewDocument(() => {
      // The document itself (its root is not there yet as this runs), the root's attribute among what it watches.
      new MutationObserver((records, observer) => {
        if (document.documentElement?.hasAttribute("data-doc-drawn")) {
          window.__drawnAt = performance.now();
          observer.disconnect();
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-doc-drawn"] });
    });
    const session = await page.createCDPSession();
    await session.send("Performance.enable");
    await page.goto("about:blank");
    await sleep(800);
    const before = (await system.send("SystemInfo.getProcessInfo")).processInfo;
    const memoryBefore = privateMemory(before.map((info) => info.id));
    const cpuBefore = before.filter((info) => info.type === "renderer").reduce((sum, info) => sum + info.cpuTime, 0);
    const metricsBefore = await metricsOf(session);
    await page.goto(`${origin}/${variant}?n=${n}`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__drawnAt != null, { timeout: 30000 }).catch(() => {});
    const done = await page.evaluate(() => window.__drawnAt ?? null);
    const drew = await page.evaluate(() => [...document.querySelectorAll("[data-doc-chart]")].every((host) => host.querySelector("svg")));
    await sleep(1000);
    const metricsAfter = await metricsOf(session);
    const settled = (await system.send("SystemInfo.getProcessInfo")).processInfo;
    const cpuAfter = settled.filter((info) => info.type === "renderer").reduce((sum, info) => sum + info.cpuTime, 0);
    const kinds = new Set();
    for (const target of browser.targets()) {
      if (target.type() !== "page" && kinds.has(target.type())) continue;
      kinds.add(target.type());
      try {
        const each = await target.createCDPSession();
        await each.send("HeapProfiler.collectGarbage").catch(() => {});
        await each.detach().catch(() => {});
      } catch {}
    }
    await sleep(400);
    const after = (await system.send("SystemInfo.getProcessInfo")).processInfo;
    return { done, drew, task: (metricsAfter.TaskDuration - metricsBefore.TaskDuration) * 1000, cpu: (cpuAfter - cpuBefore) * 1000, memory: (privateMemory(after.map((info) => info.id)) - memoryBefore) / 1048576, renderers: after.filter((info) => info.type === "renderer").length };
  } finally {
    await browser.close();
  }
}

const rows = [];
console.log(`sandboxed frames ${ISOLATE ? "in a process of their own" : "in the page's process"}; ${REPS} runs each, the median`);
for (const n of NS) {
  for (const variant of ["inline", "isolated"]) {
    const runs = [];
    for (let rep = 0; rep < REPS; rep++) runs.push(await measure(variant, n));
    const pick = (key) => median(runs.map((run) => run[key]));
    const row = { variant, n, done: pick("done"), task: pick("task"), cpu: pick("cpu"), memory: pick("memory"), renderers: pick("renderers"), drew: runs.every((run) => run.drew) };
    rows.push(row);
    const fmt = (value) => (value == null ? "-" : value.toFixed(0));
    console.log(`${variant.padEnd(9)} n=${String(n).padEnd(3)} done ${fmt(row.done).padStart(5)} ms  task ${fmt(row.task).padStart(5)} ms  cpu ${fmt(row.cpu).padStart(5)} ms  memory +${fmt(row.memory).padStart(4)} MB  renderers ${row.renderers}  every chart drew: ${row.drew}`);
  }
}
const at = (variant, n) => rows.find((row) => row.variant === variant && row.n === n);
if (at("inline", 30) && at("isolated", 30)) {
  const [inline, isolated] = [at("inline", 30), at("isolated", 30)];
  const gate = [["drawn within inline + 150 ms", isolated.done <= inline.done + 150], ["memory within inline + 40 MB", isolated.memory <= inline.memory + 40], ["the page's main thread no more than inline's", isolated.task <= inline.task], ["every chart drew", isolated.drew && inline.drew]];
  for (const [what, ok] of gate) console.log(`${ok ? "PASS" : "FAIL"} 30 charts: ${what}`);
  process.exitCode = gate.every(([, ok]) => ok) ? 0 : 1;
}
const out = option("out", null);
if (out) fs.writeFileSync(out, `${JSON.stringify(rows, null, 2)}\n`);
await sandbox.close();
server.close();
