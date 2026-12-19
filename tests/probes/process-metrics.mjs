// What the A0 probes (`abc-baseline` of the plan for the workbench's viewing, the document architecture and the tabs; tests/probes/formats-baseline.mjs, desktop/tests/cold-start.mjs)
// read of the operating system's process table: the memory and the processor time of a list of processes, a browser's processes by
// kind (CDP SystemInfo.getProcessInfo names them), a program's whole tree (the desktop app: its main process, its renderers, its GPU
// process, its utility processes), and the share of the processor a set of processes uses over a few seconds (the idle CPU). Not a
// test, nothing is written; a script imports it. `node tests/probes/process-metrics.mjs [pid …]` prints the table of the pids (this
// process, when none) and the share of the processor each used over two seconds, which is how the helpers are tried by hand.
//
// Memory, on Windows, is the *private working set* (Win32_PerfRawData_PerfProc_Process.WorkingSetPrivate: what the process alone
// holds in memory), the number to add up across a browser's renderers (the plain working set counts the shared libraries of each
// renderer again, 30 to 60 MB a process); the working set is read as well. Elsewhere only the resident set (`ps` rss) is there, and
// `privateMB` is null. The processor time is the cumulative one (PercentProcessorTime, 100 ns units), so two reads give the share.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const windows = process.platform === "win32";
const round = (number, digits = 1) => (Number.isFinite(number) ? Math.round(number * 10 ** digits) / 10 ** digits : null);
const MB = 1024 * 1024;

function powershell(script, timeout = 60_000) {
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", windowsHide: true, timeout, maxBuffer: 64 * 1024 * 1024 });
  return String(result.stdout ?? "").trim();
}
const asList = (text) => {
  if (!text) return [];
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
};
// "[dd-]hh:mm:ss" or "mm:ss.ss" of ps → seconds.
function clockSeconds(text) {
  const [days, rest] = text.includes("-") ? text.split("-") : [0, text];
  const parts = rest.split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  return Number(days) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
}

/**
 * The memory and processor time of `pids`: `{ [pid]: { name, workingSetMB, privateMB (null off Windows), cpuSeconds, at (ms, the system's
 * clock of the read) } }`. A process that is gone is not in it.
 */
export function processTable(pids) {
  const ids = [...new Set(pids.filter(Number.isInteger))];
  const table = {};
  if (!ids.length) return table;
  if (windows) {
    const filter = ids.map((id) => `IDProcess=${id}`).join(" OR ");
    const rows = asList(powershell(`Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter '${filter}' | Select-Object IDProcess, Name, WorkingSet, WorkingSetPrivate, PercentProcessorTime, Timestamp_Sys100NS | ConvertTo-Json -Compress`));
    for (const row of rows) {
      table[row.IDProcess] = { name: row.Name, workingSetMB: round(Number(row.WorkingSet) / MB), privateMB: round(Number(row.WorkingSetPrivate) / MB), cpuSeconds: Number(row.PercentProcessorTime) / 1e7, at: Number(row.Timestamp_Sys100NS) / 1e4 };
    }
    if (Object.keys(table).length) return table;
    // The performance counters could not be read (a locked-down machine): Get-Process, the working set and the processor time alone.
    const fallback = asList(powershell(`Get-Process -Id ${ids.join(",")} -ErrorAction SilentlyContinue | Select-Object Id, ProcessName, WorkingSet64, CPU | ConvertTo-Json -Compress`));
    for (const row of fallback) table[row.Id] = { name: row.ProcessName, workingSetMB: round(Number(row.WorkingSet64) / MB), privateMB: null, cpuSeconds: Number(row.CPU), at: Date.now() };
    return table;
  }
  const out = spawnSync("ps", ["-o", "pid=,rss=,time=,comm=", "-p", ids.join(",")], { encoding: "utf8" }).stdout ?? "";
  for (const line of out.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (match) table[Number(match[1])] = { name: path.basename(match[4].trim()), workingSetMB: round(Number(match[2]) / 1024), privateMB: null, cpuSeconds: clockSeconds(match[3]), at: Date.now() };
  }
  return table;
}

/** What Chromium calls its processes (CDP SystemInfo.getProcessInfo) → the short name this report uses. */
const KIND = { browser: "browser", renderer: "renderer", "gpu-process": "gpu", gpu: "gpu", utility: "utility", zygote: "other" };
const kindOf = (type) => KIND[String(type)] ?? "other";

/** The processes of `browser` (puppeteer): `[{ pid, type, kind }]`, the browser's own process included. */
export async function browserProcesses(browser) {
  const session = await browser.target().createCDPSession();
  try {
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    return processInfo.map((each) => ({ pid: each.id, type: each.type, kind: kindOf(each.type) }));
  } finally {
    await session.detach().catch(() => {});
  }
}

/** The sum of `rows` ({ privateMB, workingSetMB }) as { n, privateMB, workingSetMB }; privateMB null where no row has it. */
function total(rows) {
  const privates = rows.map((row) => row.privateMB).filter(Number.isFinite);
  return { n: rows.length, privateMB: privates.length ? round(privates.reduce((a, b) => a + b, 0)) : null, workingSetMB: round(rows.reduce((sum, row) => sum + (row.workingSetMB ?? 0), 0)) };
}

/**
 * The memory of all of `browser`'s processes at this moment: `{ count, renderers, all, byKind, largestRenderer, memory: "private working set" | "resident set" }`,
 * `renderers` the sum of the renderer processes alone (every page, every iframe that has its own process), `all` of every process,
 * `largestRenderer` the renderer that holds the most ({ pid, privateMB, workingSetMB }): with one workbench open, the workbench's own
 * (its documents' pages are frames of its origin, in its process; a plain page's sandboxed frame has a small process of its own).
 */
export async function browserMemory(browser) {
  const list = await browserProcesses(browser);
  const table = processTable(list.map((each) => each.pid));
  const rows = list.filter((each) => table[each.pid]).map((each) => ({ ...table[each.pid], kind: each.kind, pid: each.pid }));
  const byKind = {};
  for (const kind of new Set(rows.map((row) => row.kind))) byKind[kind] = total(rows.filter((row) => row.kind === kind));
  const size = (row) => row.privateMB ?? row.workingSetMB ?? 0;
  const largest = rows.filter((row) => row.kind === "renderer").sort((a, b) => size(b) - size(a))[0] ?? null;
  return {
    count: rows.length, renderers: total(rows.filter((row) => row.kind === "renderer")), all: total(rows), byKind,
    largestRenderer: largest ? { pid: largest.pid, privateMB: largest.privateMB, workingSetMB: largest.workingSetMB } : null,
    memory: rows.some((row) => row.privateMB !== null) ? "private working set" : "resident set",
  };
}

/**
 * The share of one processor core each group of processes used over `seconds` (the idle CPU of a page left alone): `groups()` answers
 * `{ name: [pid, …] }` (asked at both ends, so processes that come and go are counted while they live); the answer is
 * `{ seconds, [name]: { percentOfOneCore, processes } }`. A process that was not there at the first read counts from none.
 */
export async function idleCpu(groups, seconds = 10) {
  const read = async () => {
    const named = await groups();
    const table = processTable(Object.values(named).flat());
    return Object.fromEntries(Object.entries(named).map(([name, pids]) => [name, Object.fromEntries(pids.filter((pid) => table[pid]).map((pid) => [pid, table[pid]]))]));
  };
  const first = await read();
  const began = Date.now();
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  const second = await read();
  const wall = (Date.now() - began) / 1000;
  const out = { seconds: round(wall) };
  for (const name of Object.keys(second)) {
    let used = 0;
    let n = 0;
    for (const [pid, after] of Object.entries(second[name])) {
      const before = first[name]?.[pid];
      if (!before) continue;
      used += Math.max(0, after.cpuSeconds - before.cpuSeconds);
      n++;
    }
    out[name] = { percentOfOneCore: round((used / wall) * 100), processes: n };
  }
  return out;
}

/** The processes of the whole tree under `root` (itself included): `[{ pid, parent, name, commandLine }]`; the table of the system's processes read once. */
export function processTree(root) {
  let rows;
  if (windows) {
    rows = asList(powershell("Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine | ConvertTo-Json -Compress")).map((each) => ({ pid: each.ProcessId, parent: each.ParentProcessId, name: each.Name, commandLine: each.CommandLine ?? "" }));
  } else {
    const out = spawnSync("ps", ["-A", "-o", "pid=,ppid=,args="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout ?? "";
    rows = out.split("\n").map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map((match) => ({ pid: Number(match[1]), parent: Number(match[2]), name: path.basename(match[3].split(" ")[0]), commandLine: match[3] }));
  }
  const children = new Map();
  for (const row of rows) children.set(row.parent, [...(children.get(row.parent) ?? []), row]);
  const tree = [];
  const walk = (pid) => {
    const own = rows.find((row) => row.pid === pid);
    if (own && !tree.some((row) => row.pid === pid)) tree.push(own);
    for (const child of children.get(pid) ?? []) if (!tree.some((row) => row.pid === child.pid)) walk(child.pid);
  };
  walk(root);
  return tree;
}

/** What one process of the desktop app (Electron, Chromium) is, by its command line: main, renderer, gpu, utility (the network service and the like), crashpad, other. */
export function appRoleOf(commandLine, isRoot = false) {
  if (isRoot) return "main";
  const type = /--type=([\w-]+)/.exec(commandLine ?? "")?.[1];
  if (!type) return "other";
  return type === "renderer" ? "renderer" : type === "gpu-process" ? "gpu" : type === "utility" ? "utility" : type === "crashpad-handler" ? "crashpad" : "other";
}

/**
 * The memory of a whole program (the desktop app) at this moment, by role: `{ roles: { main, renderer, gpu, utility, … : { n, privateMB, workingSetMB } },
 * all, pids }`, `extra` pids with the role to give them, `{ server: pid, … }` (the Gallery server the program starts: below it or not, it is its own role).
 */
export function appMemory(rootPid, extra = {}) {
  const tree = processTree(rootPid);
  const tagged = tree.map((row) => ({ pid: row.pid, role: appRoleOf(row.commandLine, row.pid === rootPid) }));
  for (const [role, pid] of Object.entries(extra)) {
    if (!Number.isInteger(pid)) continue;
    const known = tagged.find((row) => row.pid === pid);
    if (known) known.role = role;
    else tagged.push({ pid, role });
  }
  const table = processTable(tagged.map((row) => row.pid));
  const rows = tagged.filter((row) => table[row.pid]).map((row) => ({ ...table[row.pid], ...row }));
  const roles = {};
  for (const role of new Set(rows.map((row) => row.role))) roles[role] = total(rows.filter((row) => row.role === role));
  return { roles, all: total(rows), pids: rows.map((row) => `${row.role}:${row.pid}`), memory: rows.some((row) => row.privateMB !== null) ? "private working set" : "resident set" };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pids = process.argv.slice(2).map(Number).filter(Number.isInteger);
  const list = pids.length ? pids : [process.pid];
  console.log(JSON.stringify(processTable(list), null, 1));
  console.log(JSON.stringify(await idleCpu(async () => ({ these: list }), 2), null, 1));
}
