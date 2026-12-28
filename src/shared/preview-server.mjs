import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { distribution, packageRoot } from "./paths.mjs";
import { compareVersions } from "./versions.mjs";
import { writeAtomic } from "./files.mjs";
import { dataDirectory, internalWorkspace } from "./gallery-paths.mjs";
import { serviceLocation } from "./service-location.mjs";
import { RECORD_ASK, askRecord, processRuns as runs, recordHolds } from "./server-record.mjs";

// One service per data directory: commands verify the announcement before reusing its port.
// Documents in every registered folder use the same service and retain owner-qualified paths.
// This identifies the CLI/service contract, independently of release numbers. The
// pre-marker releases speak v1. Keep desktop/main/server.cjs in step (desktop-paths test).
export const SERVICE_PROTOCOL = 1;
export function serviceConflict(record) {
  const protocol = record.protocol === undefined ? 1 : record.protocol;
  if (protocol === SERVICE_PROTOCOL) return null;
  const action = Number.isInteger(protocol) && protocol > SERVICE_PROTOCOL
    ? "Update this Gallery client."
    : "Update the Gallery installation serving this data folder and restart it.";
  return `Incompatible Gallery service protocol (server ${protocol}, client ${SERVICE_PROTOCOL}). ${action}`;
}

/**
 * What this server takes that one of 0.5.4 or before does not, by a name of its own, said in its announcement (`knows`): a route told
 * something it does not know leaves it out and answers ok (0.5.4's mkdir made 新建文件夹 whatever `name` it was given), so that a
 * command asks this list first (src/cli/older-server.mjs), never the version: a server run from source says the last release's.
 * "move": folder/move with `name`, `make` and `wait` (gallery move); "window-settings": the windows' own settings (gallery settings);
 * "hide-previews": the formats only previewed (PDF, pictures, audio, video) among those a folder may leave out (gallery folder settings).
 */
export const SERVER_KNOWS = Object.freeze(["move", "window-settings", "hide-previews"]);

// A directory as one name, however it was reached: on Windows a drive letter and the folders' names
// may be typed in either case (`cd /d d:\…` in cmd gives d:\), and they name the same directory.
const canonical = (directory) => {
  const resolved = path.resolve(directory);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};
/** Whether two paths name the same directory (a service home or data directory). */
export const sameDirectory = (a, b) => canonical(a) === canonical(b);

const fileOf = () => serviceLocation().serverFile;
/** How long a lease with no owner in it may be one being written (announcePreviewServer): older, it was left empty. */
export const LEASE_WRITING = 5_000;
// How long a start waits for a lease being written, or held by another server of its own process that is closing (ms).
const LEASE_WAIT = 4000;
/** How long a server starting waits for a command that holds the lease to move the local folders' data (ms). */
const MIGRATION_WAIT = 60_000;
/** Gallery's version, as its package says it (a server of another version is another Gallery's). */
export const galleryVersion = (() => {
  try {
    return JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8")).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

/** How long a start gives the port of a lease another process's number holds to answer as its server (ms): ./server-record.mjs. */
export const LEASE_ASK = 5000;
/**
 * How many looks in a row (one each `every` ms) find server.json there and unreadable before the lease's holder writes it whole
 * again: one cut off mid-write (an older Gallery's, written in place; a disk full) would otherwise leave every command finding no
 * server. Astra's security review of 2026-12-12, its lows.
 */
export const UNREADABLE_LOOKS = 3;

/** Acquire the data-directory lifetime lease and publish the sole service identity.
 * The returned closer removes only this instance’s announcement and lease. A server run by a keeper
 * (src/server/supervisor.mjs: its parent, over an IPC channel) names it too, as `keeper`: the process
 * the gallery command started, which it knows its server by. `home`: the root it serves the global places by (the app host's
 * appRoot, ./gallery-paths.mjs internalWorkspace: a path never made), which a command checks the server by (answerOf). */
export async function announcePreviewServer({ home = internalWorkspace(), port, token, kind = "dev", version = galleryVersion, every = 1000 }) {
  const file = fileOf();
  const nonce = randomBytes(8).toString("hex");
  const keeper = typeof process.send === "function" && Number(process.env.GALLERY_KEEPER_PID) === process.ppid ? { keeper: process.ppid } : {};
  const text = `${JSON.stringify({ port, pid: process.pid, ...keeper, home: path.resolve(home), token, nonce, kind, version, distribution, protocol: SERVICE_PROTOCOL, knows: SERVER_KNOWS, started: new Date().toISOString() })}\n`;
  // Written whole at once (a file of its own renamed over it): a command never reads one half written.
  const save = (content) => writeAtomic(file, content, { mode: 0o600 });
  await fs.mkdir(path.dirname(file), { recursive: true });
  const lease = path.join(path.dirname(file), "server.lock");
  // The lease made whole at once: its text written to a file of this start's own, then linked to the lease's name (a link
  // fails where the lease is there already, as "wx" does), so that no server ever reads a lease made and not yet written
  // (two servers of one process overlapping as the dev server starts again read one, and the second stopped: "Gallery is
  // starting"). Where the disk links no file, the lease is made and written as before.
  const take = async () => {
    const own = `${lease}.${process.pid}.${nonce}.tmp`;
    try {
      await fs.writeFile(own, text, { mode: 0o600 });
      await fs.link(own, lease);
      return true;
    } catch (error) {
      if (error.code === "EEXIST") return false;
      if (!["EPERM", "ENOTSUP", "ENOSYS", "EXDEV", "EINVAL", "EACCES"].includes(error.code)) throw error;
      try {
        await fs.writeFile(lease, text, { flag: "wx", mode: 0o600 });
        return true;
      } catch (made) {
        if (made.code === "EEXIST") return false;
        throw made;
      }
    } finally {
      await fs.rm(own, { force: true }).catch(() => {});
    }
  };
  const waitUntil = Date.now() + LEASE_WAIT;
  // A command moving the local folders' data of before 1b holds the lease meanwhile (src/server/state-migration.mjs
  // migrateAlone): waited for, MIGRATION_WAIT ms at most.
  const migrationUntil = Date.now() + MIGRATION_WAIT;
  // A lease judged nobody's, taken away only while it is still the one judged (judging may take a while: another start may have
  // taken it away and made its own meanwhile, which stays).
  const drop = async (judged) => {
    if ((await fs.readFile(lease, "utf8").catch(() => null)) === judged) await fs.rm(lease, { force: true });
  };
  for (let attempt = 0; ; attempt++) {
    if (await take()) break;
    if (attempt > 60) throw new Error("Gallery is starting; retry shortly.");
    const judged = await fs.readFile(lease, "utf8").catch(() => null);
    let owner = null;
    try { owner = JSON.parse(judged); } catch {}
    if (owner?.kind === "migration" && runs(owner.pid)) {
      // A run's lease that beats (src/migrations/store.mjs HOLD_BEAT: `beat`) untouched for a minute (its HOLD_HUNG, 60 s): its
      // process ended, its number another program's by now; nobody's.
      const age = owner.beat && owner.pid !== process.pid ? await fs.stat(lease).then((stat) => Date.now() - stat.mtimeMs, () => null) : null;
      if (Number.isFinite(age) && age > 60_000) { await drop(judged); continue; }
      if (Date.now() > migrationUntil) throw new Error("Gallery is moving its data (a gallery command); retry shortly.");
      await new Promise((resolve) => setTimeout(resolve, 100));
      attempt--;
      continue;
    }
    if (!owner) {
      // A lease that says no owner: one a server of an older Gallery is writing this very moment, or one a server ended
      // mid-write left empty (killed between making the file and writing it), which would hold every later start off for
      // good. One older than LEASE_WRITING is the latter: nobody's, taken away; a younger one is waited for a while.
      const age = await fs.stat(lease).then((stat) => Date.now() - stat.mtimeMs, () => 0);
      if (age > LEASE_WRITING) { await fs.rm(lease, { force: true }); continue; }
      if (Date.now() < waitUntil) { await new Promise((resolve) => setTimeout(resolve, 100)); continue; }
      throw new Error("Gallery is starting; retry shortly.");
    }
    if (runs(owner.pid)) {
      if (owner.pid === process.pid && owner.port === port) { await fs.writeFile(lease, text); break; }
      // Another server of this very process (the dev server starting again while its last one closes): waited for a while.
      if (owner.pid === process.pid && Date.now() < waitUntil) { await new Promise((resolve) => setTimeout(resolve, 100)); continue; }
      // Another process of that number: the lease's server only once it answers on the lease's port as that server (its token,
      // its process: ./server-record.mjs askRecord). A server ended without closing (the machine restarted, the process killed)
      // left its lease behind, and Windows soon hands its number to another program, whose running held every later start off
      // for good (5a-W: "Gallery already runs on port 8080 (pid 236048)", a cmd.exe by then): nothing answering as it there,
      // the lease is nobody's, taken away. A server writes its lease only once it listens (listening(): the routes answer by
      // then), so one starting is never judged so; one that takes the request and gives no answer in LEASE_ASK ms is held to
      // be the server, busy or stuck, and none starts beside it; one whose port may not be asked (a sandbox's) too. One naming no
      // port has no server to ask: held by its process.
      const { answer, code } = owner.pid === process.pid || !Number.isInteger(owner.port) ? { answer: "yes" } : await askRecord(owner, LEASE_ASK);
      if (answer === "no") { await drop(judged); continue; }
      const why = answer === "busy" ? `; it took the request and gave no answer in ${LEASE_ASK / 1000}s` : answer === "unknown" ? `; its port could not be asked (${code})` : "";
      throw new Error(`Gallery already runs on port ${owner.port} (pid ${owner.pid})${why}.`);
    }
    await drop(judged);
  }
  try { await save(text); } catch (error) {
    const owner = await fs.readFile(lease, "utf8").then(JSON.parse).catch(() => null);
    if (owner?.nonce === nonce) await fs.rm(lease, { force: true });
    throw error;
  }
  let closed = false;
  let unreadable = 0; // the looks in a row that found server.json there and unreadable
  const look = async () => {
    let there = null;
    try {
      there = JSON.parse(await fs.readFile(file, "utf8"));
      unreadable = 0;
    } catch (error) {
      if (error.code !== "ENOENT") {
        // Being written (by another server), or not an announcement: left a while; one that stays so (UNREADABLE_LOOKS) written
        // whole again, by the server whose lease it is alone.
        if (++unreadable < UNREADABLE_LOOKS) return;
        const owner = await fs.readFile(lease, "utf8").then(JSON.parse).catch(() => null);
        if (owner?.nonce !== nonce) return;
        unreadable = 0;
      }
    }
    if (there && (there.nonce === nonce || !Number.isInteger(there.pid) || runs(there.pid))) return;
    if (closed) return;
    await fs.mkdir(path.dirname(file)).catch(() => {});
    await save(text).catch(() => {});
  };
  let looking = Promise.resolve();
  const keeping = every > 0 ? setInterval(() => (looking = looking.then(look).catch(() => {})), every) : null;
  keeping?.unref();
  return async () => {
    closed = true;
    clearInterval(keeping);
    await looking;
    const announcement = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
    if (announcement?.nonce === nonce) await fs.rm(file, { force: true }).catch(() => {});
    const owner = await fs.readFile(lease, "utf8").then(JSON.parse).catch(() => null);
    if (owner?.nonce === nonce) await fs.rm(lease, { force: true }).catch(() => {});
  };
}

/**
 * The data-directory service announcement, while its server holds it (./server-record.mjs recordHolds): its process runs and, one
 * of another process, its port answers as that server, or takes the request and gives no answer in `timeout` ms (a server busy or
 * stuck may still write: kept). One whose process number runs again as another program, nothing answering as the server on its
 * port, was left behind by a server that ended without closing (the machine restarted, the process killed): none (5a-W; a
 * command reading it would ask a port where no Gallery listens, or another program's, and fail where no server runs). `ask`
 * false: the process alone (the caller asks the port itself: answerOf, which says more).
 */
export async function readAnnouncement({ ask = true, timeout = RECORD_ASK } = {}) {
  let found;
  try {
    found = JSON.parse(await fs.readFile(fileOf(), "utf8"));
  } catch {
    return null;
  }
  if (!Number.isInteger(found?.port) || !Number.isInteger(found.pid) || typeof found.token !== "string" || typeof found.home !== "string") return null;
  if (!ask) return runs(found.pid) ? found : null;
  return (await recordHolds(found, { timeout })) ? found : null;
}

/** Whether process `pid` runs (only asked: nothing is sent to it). */
export const processRuns = runs;

/**
 * How the server an announcement names answers on its port, within `timeout` ms: "yes", as that
 * server (GET /__gallery/workspace/info there names the announcement's token, its process, home and data directory, docs/workbench.md; there itself, not where it sends the request on to); "no", as none (a
 * server stopped without closing leaves its announcement behind, and by now its process's number may
 * be another program's, its port another server's); or "busy": the port took the request and gave no
 * answer in time.
 */
export async function answerOf(found, timeout = 10_000) {
  // As the server that wrote the announcement first (its token and process: ./server-record.mjs askRecord), then as this data
  // directory's, of this home (and this sandbox's).
  const { answer, info } = await askRecord(found, timeout);
  if (answer === "unknown") return "no"; // a request not let out: no answer, as it always said
  if (answer !== "yes") return answer;
  if (process.env.GALLERY_SANDBOX && info.server.sandbox !== process.env.GALLERY_SANDBOX) return "no";
  const { home, data } = info.server;
  return typeof home === "string" && typeof data === "string" && typeof found.home === "string" && sameDirectory(home, found.home) && sameDirectory(data, serviceLocation().data) ? "yes" : "no";
}

/**
 * The running server for this data directory: { port, token, pid, keeper, knows } (keeper: its keeper's pid, or null; knows: its
 * SERVER_KNOWS, [] for one of before that list), or null when none says it runs. With
 * `answering`, only one that answers on its port as the server its announcement names, within
 * `timeout` ms (gallery open, which gives its address to the user); gallery export asks without it,
 * its hand-in's own request telling whether the server takes it (a server slow to answer may still
 * write the file): readAnnouncement's, one whose port answers as no server of it passed over (5a-W).
 */
export async function findPreviewServer({ answering = false, timeout = 10_000 } = {}) {
  const found = await readAnnouncement({ ask: !answering });
  if (!found || (answering && await answerOf(found, timeout) !== "yes")) return null;
  const conflict = serviceConflict(found);
  if (conflict) throw new Error(conflict);
  return { port: found.port, token: found.token, pid: found.pid, keeper: Number.isInteger(found.keeper) ? found.keeper : null, knows: Array.isArray(found.knows) ? found.knows : [] };
}

/**
 * Whether `port` of 127.0.0.1 is free: nothing holds it (held for a moment), and nothing answers on
 * it (a server listening on every address may leave 127.0.0.1 alone to be held).
 */
export const portIsFree = (port) => new Promise((resolve) => {
  const holder = net.createServer();
  holder.once("error", () => resolve(false));
  holder.listen(port, "127.0.0.1", () => holder.close(() => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", (error) => resolve(error.code === "ECONNREFUSED"));
  }));
});

/** -1, 0 or 1 as version `a` is older than, the same as or newer than `b` (./versions.mjs, which gallery --version reads too). */
export { compareVersions };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Whether process `pid` is gone within `ms` (asked every 100 ms).
async function goneWithin(pid, ms) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(100)) if (!runs(pid)) return true;
  return !runs(pid);
}

/**
 * Stop the server announcement `found` names, which answered as that server during this call
 * (answerOf "yes": its process is this server's, never a number used again): POST
 * /__gallery/workspace/stop (its token; the server finishes the saves in its queue, closes and exits), then,
 * when its process still runs after `wait` ms, that process killed. Resolves to { ok: true, killed }
 * or { ok: false, reason: "dev" (npm run dev's: stopped where it runs) | "running" (it would not stop), message }.
 */
// The migration (gallery migrate, src/migrations/: its state files read here as they are, shared/ importing none of it) server
// `pid` runs in the middle of its commit, or null: { id, step }.
async function committingIn(pid) {
  const folder = path.join(dataDirectory(), "migrations");
  const names = (await fs.readdir(folder).catch(() => [])).filter((name) => /^m-\d{8}t\d{6}z-[0-9a-f]{4}\.json$/.test(name));
  for (const name of names) {
    const record = await fs.readFile(path.join(folder, name), "utf8").then(JSON.parse).catch(() => null);
    if (record?.status === "running" && record.owner?.pid === pid && (record.step === "commit" || record.step === "keep")) return { id: record.id, step: record.step };
  }
  return null;
}

export async function stopServer(found, { wait = 10_000, force = !process.env.GALLERY_SANDBOX, migrationWait = 10 * 60_000 } = {}) {
  const host = `127.0.0.1:${found.port}`;
  let status = 0;
  try {
    const response = await fetch(`http://${host}/__gallery/workspace/stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": found.token },
      body: "{}",
      signal: AbortSignal.timeout(wait),
    });
    status = response.status;
    await response.text().catch(() => "");
  } catch {} // it closed as it answered, or did not answer: its process says
  if (status === 409) return { ok: false, reason: "dev", message: `The shared Gallery server is npm run dev's (port ${found.port}, pid ${found.pid}): stop it where it runs.` };
  if (await goneWithin(found.pid, wait)) return { ok: true, killed: false };
  // A server in the middle of a migration's commit is never ended there (the review of 4a): it stops by itself once the commit
  // is done (its close waits for it); waited for while it goes on, else said.
  for (const until = Date.now() + migrationWait; ; await sleep(500)) {
    const busy = await committingIn(found.pid);
    if (!busy) break;
    if (!runs(found.pid)) return { ok: true, killed: false };
    if (Date.now() >= until) return { ok: false, reason: "migrating", message: `The server on port ${found.port} (pid ${found.pid}) is committing the migration ${busy.id}; it stops by itself once that is done (gallery migrate --status ${busy.id}).` };
  }
  if (await goneWithin(found.pid, 1000)) return { ok: true, killed: false };
  if (force) {
    try {
      process.kill(found.pid);
    } catch {}
    if (await goneWithin(found.pid, 3000)) return { ok: true, killed: true };
  }
  return { ok: false, reason: "running", message: `The server on port ${found.port} (pid ${found.pid}) did not stop: end that process yourself.` };
}

/**
 * The shared service, for a command that needs one (src/cli/server-process.mjs serverFor): the
 * one its announcement names when it answers there within `timeout` ms (as findPreviewServer with
 * `answering`), or else one `start(port)` starts on the first free port of `ports`. A server of
 * Gallery's of an older `version` (a command's, kind "cli": never npm run dev's) is stopped first
 * (`stop(found)`, stopServer) and replaced; a newer one, or npm run dev's of any version, is used.
 * Resolves to { port, started: what `start` gave, or null for a server that ran already, running: {
 * pid, kind, version } of that one, replaced: { pid, version } of the one stopped, or null, passed:
 * the ports passed over, as "4317 (in use)" }; `port` is null when none of `ports` is free; when the
 * announced server's port took the request and gave no answer in time, with `busy: { port, pid,
 * version, newer }`: the shared Gallery server, busy or stuck, and none is started beside it; and when
 * an older one would not stop, with `stuck: { port, pid, message }`.
 */
export async function previewServerFor({ ports, start, stop = stopServer, timeout = 10_000, version = galleryVersion }) {
  const found = await readAnnouncement({ ask: false });
  const answer = found ? await answerOf(found, timeout) : "no";
  const kind = found?.kind === "dev" ? "dev" : "cli";
  const order = found ? compareVersions(found.version, version) : 0;
  if (answer === "busy") return { port: null, started: null, passed: [], replaced: null, busy: { port: found.port, pid: found.pid, version: found.version ?? null, newer: kind === "cli" && order > 0 } };
  let replaced = null;
  if (answer === "yes") {
    const incompatible = serviceConflict(found);
    if (incompatible) return { port: null, started: null, passed: [], replaced: null, incompatible };
    if (kind === "dev" || order >= 0) return { port: found.port, started: null, passed: [], replaced: null, running: { pid: found.pid, kind, version: found.version ?? null } };
    const stopped = await stop(found);
    if (!stopped.ok) return { port: null, started: null, passed: [], replaced: null, stuck: { port: found.port, pid: found.pid, message: stopped.message } };
    replaced = { pid: found.pid, version: found.version ?? null };
  }
  const passed = [];
  for (const port of ports) {
    if (await portIsFree(port)) return { port, started: await start(port), passed, replaced };
    passed.push(`${port} (in use)`);
  }
  return { port: null, started: null, passed, replaced };
}
