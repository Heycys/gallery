#!/usr/bin/env node
// Usage: node desktop/tests/cold-start.mjs [--app dev|packaged] [--passes 3] [--idle 10] [--out <file.json>] [--keep]
//        node desktop/tests/cold-start.mjs --self-test   (no Electron: reads this process's own tree, how the measuring is tried by hand)
//
// The desktop app's start, measured (A0 `abc-baseline` of the plan for the workbench's viewing, the document architecture and the tabs, the first row of its table; nothing is
// judged, the numbers are the baseline the tab work and the later stages are compared with). The app is run hidden with roots of its
// own (launch.mjs: GALLERY_DESKTOP_TEST=1, no window on the screen, HOME and the data, asset, documents and trash folders temporary),
// its server not running, a document of the test's own in its documents folder, `--passes` times (3, the median is said):
//   cold    the first start on a data folder that has never seen the app: from the app's start (the moment this test spawns it) to
//           - `loadedMs`   the workbench's page loaded (the app's own log line `did-finish-load`, its own clock),
//           - `sidebarMs`  the sidebar drawn (the debugging endpoint found and `.sb-inner` in the page: read every 50 ms, so true to that),
//           - `rowMs`      the document's row in the sidebar, there to click,
//           - `readMs`     the document's words on the page (the row clicked as soon as it is there), and `usableMs` its editor started;
//   again   the same after the app was quit and the server stopped (`gallery stop`): the data folder knows the folder and the document, the
//           operating system's file cache is warm, nothing of the app's or the server's is running: the same four times.
// Memory at three moments of each start (the sidebar drawn, the document read, `--idle` seconds (10) after it with the document left
// alone): the app's processes by what they are (`main`, `renderer`, `gpu`, `utility`, `crashpad`) and the Gallery server and its keeper,
// each the private working set where the system tells it (else the resident set), their sum, the system's table read once (tests/probes/
// process-metrics.mjs `appMemory`); and the idle CPU of each over the idle seconds, a share of one core. No hook of the app's is used:
// the processes are the tree under the app's own process in the system's table (a test hook for `app.getAppMetrics()` would be one more
// thing in main/index.cjs, which the tab work is changing). Ports 15000-15039, or GALLERY_COLD_PORTS=<from>-<to> (40 of them: the first half
// the server's, the second the debugging endpoint's), so that it can run beside another lane's tests.
//
// It needs the app: `--app dev` runs desktop/ on desktop/node_modules' Electron and desktop/stage/ (`npm run desktop:install`,
// `node desktop/scripts/stage.mjs`), `--app packaged` the installer's output (`npm run desktop:build`, desktop/dist/win-unpacked). With
// neither it says what to run and exits 2: a machine that has no Electron (this one, when it was written: A0's dry runs could not
// run it) leaves this row of the baseline to one that has it. What it never does: show a window, touch 8080, the real data folder or
// home; what it started is ended by its process number.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appMemory, idleCpu, processTree, appRoleOf } from "../../tests/probes/process-metrics.mjs";
import { markdownNote } from "../../tests/probes/workbench-roots.mjs";
import { appEnvironment, cleanUp, clock, flag, freePort, killTree, launch, sleep, testRoots, theApp } from "./launch.mjs";

if (flag("self-test")) {
  // The measuring on a process that is there: this one, and what is under it.
  console.log(JSON.stringify({ memory: appMemory(process.pid), idleOneSecond: await idleCpu(async () => ({ main: [process.pid] }), 1) }, null, 1));
  process.exit(0);
}

const app = theApp("cold-start");
const PASSES = Number(flag("passes", 3));
const IDLE = Number(flag("idle", 10));
const OUT = flag("out", null);
const say = (text) => console.log(text);
const round = (number, digits = 0) => (Number.isFinite(number) ? Math.round(number * 10 ** digits) / 10 ** digits : null);
const median = (list) => { const sorted = list.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null; };
const DOCUMENT = "上次的文件.md";
const PORTS = /^(\d+)-(\d+)$/.test(process.env.GALLERY_COLD_PORTS ?? "") ? process.env.GALLERY_COLD_PORTS.split("-").map(Number) : [15000, 15039];

// The document's page, as the probes of tests/probes read it: its iframe (not a pending one) and what is in it.
const POLL = () => {
  const iframe = [...document.querySelectorAll("iframe")].find((each) => each.src.includes("/generated/") && !each.hasAttribute("data-pending"));
  let doc = null;
  try { doc = iframe?.contentDocument; } catch {}
  const content = Boolean(doc?.querySelector("h1, h2, p"));
  return { at: performance.timeOrigin + performance.now(), content, ready: content && Boolean(doc?.documentElement?.hasAttribute("data-ge-editing")) };
};
const ROW = (name) => {
  const row = document.querySelector(`.row.folder-doc[data-path="${name}"]`);
  if (!row) return null;
  const box = row.getBoundingClientRect();
  return box.width > 0 && box.height > 0 ? performance.timeOrigin + performance.now() : null;
};

const serverOf = (roots) => {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(roots.data, "server.json"), "utf8"));
    return { server: record.pid, keeper: record.keeper };
  } catch {
    return {};
  }
};
// The app's memory by role, the sums and the server's, short.
const memoryNow = (pid, roots) => {
  const read = appMemory(pid, serverOf(roots));
  const unit = (entry) => entry?.privateMB ?? entry?.workingSetMB ?? null;
  return { of: read.memory, totalMB: unit(read.all), processes: read.pids.length, roles: Object.fromEntries(Object.entries(read.roles).map(([role, entry]) => [role, { n: entry.n, mb: unit(entry) }])) };
};
// The log's line `did-finish-load` as epoch ms, from the app's own clock: the first one at `since` or after (the second start of a pass
// writes to the same log; C2 found the first line of the log read for it too, `loadedMs` null).
const loadedAt = (logFile, origin, since = 0) => {
  try {
    for (const line of fs.readFileSync(logFile, "utf8").split("\n")) {
      if (!line.includes(`did-finish-load: ${origin}`)) continue;
      const at = Date.parse(/^\[(\S+) \+\d+ms\]/.exec(line)?.[1] ?? "");
      if (Number.isFinite(at) && at >= since) return at;
    }
    return null;
  } catch {
    return null;
  }
};

async function pass(number) {
  const roots = testRoots("gallery-desktop-cold-");
  const port = await freePort(PORTS[0], PORTS[0] + 19);
  const debugPort = await freePort(PORTS[0] + 20, PORTS[1]);
  const origin = `http://127.0.0.1:${port}`;
  const logFile = path.join(roots.data, "logs", "desktop.log");
  const quitFile = path.join(roots.base, "quit");
  fs.writeFileSync(path.join(roots.docs, DOCUMENT), markdownNote(1, 12 * 1024));
  const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile } });
  const started = new Set();
  const out = { pass: number };
  // One start: the times, the memory, the idle CPU; then the app quit and the server stopped.
  const start = async (label) => {
    fs.rmSync(quitFile, { force: true });
    const t0 = clock();
    const run = await launch({ app, env, debugPort, origin, logFile, started, label });
    const one = { sidebarMs: clock() - t0 };
    const loaded = loadedAt(logFile, origin, t0);
    one.loadedMs = loaded ? loaded - t0 : null;
    let rowAt = null;
    for (const until = clock() + 30_000; clock() < until && rowAt === null; await sleep(20)) rowAt = await run.page.evaluate(ROW, DOCUMENT).catch(() => null);
    one.rowMs = rowAt === null ? null : round(rowAt - t0);
    one.memoryAtSidebar = memoryNow(run.app.pid, roots);
    const clicked = await run.page.evaluate((name) => { const row = document.querySelector(`.row.folder-doc[data-path="${name}"]`); row?.click(); return Boolean(row); }, DOCUMENT);
    let contentAt = null;
    let readyAt = null;
    for (const until = clock() + 60_000; clock() < until && readyAt === null && clicked; await sleep(20)) {
      const state = await run.page.evaluate(POLL).catch(() => null);
      if (state?.content && contentAt === null) contentAt = state.at;
      if (state?.ready) readyAt = state.at;
    }
    one.readMs = contentAt === null ? null : round(contentAt - t0);
    one.usableMs = readyAt === null ? null : round(readyAt - t0);
    await sleep(1500);
    one.memoryAtDocument = memoryNow(run.app.pid, roots);
    if (IDLE) {
      const groups = async () => {
        const tree = processTree(run.app.pid);
        const by = (role) => tree.filter((row) => appRoleOf(row.commandLine, row.pid === run.app.pid) === role).map((row) => row.pid);
        const { server, keeper } = serverOf(roots);
        return { main: [run.app.pid], renderer: by("renderer"), gpu: by("gpu"), utility: by("utility"), server: [server, keeper].filter(Number.isInteger) };
      };
      one.idleCpu = await idleCpu(groups, IDLE);
      one.memoryAfterIdle = memoryNow(run.app.pid, roots);
    }
    // Quit as the tests do (the file the app watches), then the server: the next start finds nothing running.
    await run.browser.disconnect().catch(() => {});
    fs.writeFileSync(quitFile, "quit");
    for (const until = clock() + 10_000; clock() < until && !run.app.exited; await sleep(50));
    if (!run.app.exited) killTree(run.app.pid);
    spawnSync(app.node, [app.cli, "stop"], { env, encoding: "utf8", windowsHide: true, timeout: 60_000 });
    await sleep(1000);
    return one;
  };
  try {
    say(`pass ${number}: cold start (${app.kind}), temporary folder ${roots.base}, port ${port}`);
    out.cold = await start("cold");
    say(`  cold: loaded ${out.cold.loadedMs} ms, sidebar ${out.cold.sidebarMs} ms, row ${out.cold.rowMs} ms, read ${out.cold.readMs} ms, usable ${out.cold.usableMs} ms, ${out.cold.memoryAtDocument.totalMB} MB`);
    out.again = await start("again");
    say(`  again: loaded ${out.again.loadedMs} ms, sidebar ${out.again.sidebarMs} ms, row ${out.again.rowMs} ms, read ${out.again.readMs} ms, usable ${out.again.usableMs} ms, ${out.again.memoryAtDocument.totalMB} MB`);
  } catch (error) {
    out.error = String(error?.stack ?? error);
    say(`  FAILED ${out.error}`);
  } finally {
    await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
  }
  return out;
}

const runs = [];
for (let number = 1; number <= PASSES; number++) runs.push(await pass(number));
const med = (which, pick) => median(runs.map((run) => pick(run[which] ?? {})));
const summary = Object.fromEntries(["cold", "again"].map((which) => [which, {
  loadedMs: med(which, (one) => one.loadedMs), sidebarMs: med(which, (one) => one.sidebarMs), rowMs: med(which, (one) => one.rowMs), readMs: med(which, (one) => one.readMs), usableMs: med(which, (one) => one.usableMs),
  totalMBAtSidebar: med(which, (one) => one.memoryAtSidebar?.totalMB), totalMBAtDocument: med(which, (one) => one.memoryAtDocument?.totalMB), totalMBAfterIdle: med(which, (one) => one.memoryAfterIdle?.totalMB),
  idleCpuPercentOfOneCore: Object.fromEntries(["main", "renderer", "gpu", "utility", "server"].map((role) => [role, med(which, (one) => one.idleCpu?.[role]?.percentOfOneCore)])),
}]));
const report = { app: app.kind, program: app.program, passes: PASSES, idleSeconds: IDLE, when: new Date().toISOString(), summary, runs };
if (OUT) fs.writeFileSync(OUT, `${JSON.stringify(report, null, 1)}\n`);
say(JSON.stringify(summary, null, 1));
process.exit(runs.some((run) => run.error) ? 1 : 0);
