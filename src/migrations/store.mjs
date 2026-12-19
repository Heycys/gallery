import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { processRuns } from "../shared/preview-server.mjs";

// The migration's own records in the data folder (4a, docs/folders.md "Migration"): one state file a migration,
// <data>/migrations/<id>.json (what the workbench's migration card reads: 4a-2), its work folder <data>/migrations/<id>/
// (the staged files, the commit's journal, the run's claim), and migrated.json (the roots migrated, or being committed: what
// tells a later start that a folder that was a workspace is a plain folder now). Ids are m-<time>-<4 hex>, never the 1b
// move's (unify-1b-folders.json).

export const MIGRATION_KIND = "gallery-migration";
export const STATE_VERSION = 1;

/**
 * The workspace ids a source of a plan is known by: its real path's (`workspaceId`) and each other spelling's (`aliases`, a
 * junction's, the registry's: `workspaceIds`, the security review of 4a-2, H1); none for a source that is no workspace.
 */
export const idsOfSource = (source) => (Array.isArray(source?.workspaceIds) && source.workspaceIds.length ? source.workspaceIds.filter((id) => typeof id === "string") : typeof source?.workspaceId === "string" ? [source.workspaceId] : []);
/** The paths a source of a plan is known by: its root (its real path) and its other spellings (`aliases`). */
export const rootsOfSource = (source) => [source?.root, ...(Array.isArray(source?.aliases) ? source.aliases : [])].filter((root) => typeof root === "string" && root);
export const MIGRATION_ID = /^m-\d{8}t\d{6}z-[0-9a-f]{4}$/;
/** The statuses: planned (waiting for --run), running, paused (`reason` says why; `next` says what to do), failed, done, superseded (another plan of the same sources made since). */
export const STATUSES = Object.freeze(["planned", "running", "paused", "failed", "done", "superseded"]);
/** The steps of the protocol (7.5), in order. */
export const STEPS = Object.freeze(["plan", "backup", "stage", "verify", "commit", "keep"]);
export const MIGRATED_FILE = "migrated.json";

/**
 * The reason codes (`reason.code`, `blocked.code`: stable, what the card translates by itself; the Chinese `message` is the
 * command's), and what each asks for next (nextOf): "replan" a new plan (the sources changed, or something must be fixed
 * first and planned again), "resume" the same migration run again (gallery migrate --run <id>) once what stopped it is gone.
 */
export const REASONS = Object.freeze({
  // A plan that cannot run (`blocked`, and a --run of it refused with the same code).
  problems: "replan", // a document of a workspace cannot be migrated: fixed (or moved out of the workspace), then planned again
  "holds-folder": "replan", // the workspace holds a registered local folder (or is in one registered since)
  "backup-place": "replan", // --backup names a folder inside a source or a registered folder
  "in-folder": "replan", // a workspace to be registered is a local folder now, or in one (registered since the plan)
  "in-commit": "resume", // another migration of the same sources is in the middle of its commit: that one finished first (blocked.id)
  // A run stopped.
  changed: "replan", // a source written since the plan (before the commit began)
  taken: "replan", // a new file's name taken since the plan
  verify: "replan", // a conversion that no longer keeps the document
  space: "resume", // the disk full
  busy: "resume", // a file another program holds
  permission: "resume", // a file that cannot be read or written
  locked: "resume", // a document another Gallery process writes
  backup: "resume", // a backup copy that did not read back the same
  server: "resume", // a server holds the data folder's lease: run through it
  interrupted: "resume", // the process ended before the commit
  "new-file": "resume", // a new file placed by the commit is gone or written since: the old files kept (a --run puts a gone one back)
  error: "resume", // anything else: run again
});

export const migrationsFolder = (data) => path.join(data, "migrations");
export const migrationFile = (data, id) => path.join(migrationsFolder(data), `${id}.json`);
/** A migration's work folder: staging/ (the new files and state, made before the commit), journal.jsonl (each commit step done). */
export const workFolder = (data, id) => path.join(migrationsFolder(data), id);

export function newMigrationId(now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").toLowerCase();
  return `m-${stamp}-${randomBytes(2).toString("hex")}`;
}

/**
 * What record `record` asks for next (its `next`, what the card and the command say): { action, id }, action one of
 *   confirm   a plan waiting for the user's yes (then gallery migrate --run <id>)
 *   wait      running: nothing to do but wait
 *   resume    gallery migrate --run <id> once what stopped it is dealt with (`id` another migration's when that one is to be
 *             finished first: blocked by one in the middle of its commit)
 *   replan    gallery migrate again (a new plan of the same sources), what `reason` says fixed first where it says to
 *   none      nothing: done, superseded
 */
export function nextOf(record) {
  const id = record.id;
  if (record.status === "done" || record.status === "superseded") return { action: "none", id: null };
  if (record.status === "running") return { action: "wait", id };
  const reason = record.status === "planned" ? record.blocked ?? null : record.reason ?? record.blocked ?? null;
  if (!reason) return record.status === "planned" ? { action: "confirm", id } : { action: "resume", id };
  if (reason.code === "in-commit") return { action: "resume", id: reason.id ?? id };
  // Paused at the commit or after it, a run again goes on whatever the code (nothing of it is planned again).
  if ((record.step === "commit" || record.step === "keep") && record.status !== "planned") return { action: "resume", id };
  const action = REASONS[reason.code] ?? "resume";
  return { action, id: action === "none" ? null : id };
}

/** Migration `id`'s record, or null (none, or one that does not read). */
export async function readMigration(data, id) {
  if (!MIGRATION_ID.test(String(id))) return null;
  try {
    const value = JSON.parse(await fs.readFile(migrationFile(data, id), "utf8"));
    return value?.kind === MIGRATION_KIND ? value : null;
  } catch {
    return null;
  }
}

/** Record `record` written whole (its `updated` now, its `next` said again). */
export async function writeMigration(data, record) {
  record.updated = new Date().toISOString();
  record.next = nextOf(record);
  await fs.mkdir(migrationsFolder(data), { recursive: true });
  await writeAtomic(migrationFile(data, record.id), `${JSON.stringify(record, null, 1)}\n`, { sync: true });
  return record;
}

/** Every migration's record, the newest first. */
export async function listMigrations(data) {
  const names = (await fs.readdir(migrationsFolder(data)).catch(() => [])).filter((name) => name.endsWith(".json") && MIGRATION_ID.test(name.slice(0, -5)));
  const records = (await Promise.all(names.map((name) => readMigration(data, name.slice(0, -5))))).filter(Boolean);
  return records.sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : a.id < b.id ? 1 : -1));
}

// ---------- the run's claim: one process runs a migration at a time ----------

const claimFile = (data, id) => path.join(workFolder(data, id), "run.lock");

// A run's hold (its claim below, and a command's lease of the data folder: run.mjs takeLease) names its process by its number,
// and that says too little: one a process left behind as it ended (killed, the machine restarted) names a number Windows soon
// hands to another program (5a-W: on 2026-12-09 a lease naming a cmd.exe of another program's held every start off), and a
// migration has no port to ask, as server-record.mjs asks a server's. So the holder touches its file every HOLD_BEAT ms while it
// holds it (the hold's `beat` says it does), and a hold of another process holds only while that process runs and its file was
// touched in the last HOLD_HUNG ms: a process that ended, its number another program's, touches nothing. One without `beat`
// (written before 5a-G) is judged by its process alone, as before. A holder whose timers did not run for HOLD_HUNG ms (no step of
// a run blocks so long; a computer asleep wakes its holder as it wakes a judge) would be taken for none.
export const HOLD_BEAT = 2_000;
export const HOLD_HUNG = 60_000;

/** Whether hold `there` ({ pid, beat? } of another process) holds, its file touched `age` ms ago (null: not known). `runs`: the tests'. */
export const holdLives = (there, age, runs = processRuns) => Number.isInteger(there?.pid) && runs(there.pid) && !(there.beat && Number.isFinite(age) && age > HOLD_HUNG);

/** File `file` touched every HOLD_BEAT ms until the stop it returns is called (a hold's beat: above). */
export function beating(file) {
  const timer = setInterval(() => {
    const at = new Date();
    void fs.utimes(file, at, at).catch(() => {});
  }, HOLD_BEAT);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Whether migration `id`'s run goes on, its claim held (sync: the card's): by a run of this very process, or of another whose
 * claim holds (holdLives). No claim: no run (a run claims before it writes its `owner`, and lets go once it wrote its last
 * state), so a caller that read a record `running` reads it again when this says no: the run may have ended in between.
 */
export function runHeld(data, id, { runs = processRuns } = {}) {
  const file = claimFile(data, id);
  let there = null;
  let age = null;
  try {
    there = JSON.parse(readFileSync(file, "utf8"));
    age = Date.now() - statSync(file).mtimeMs;
  } catch {
    return false;
  }
  if (there?.pid === process.pid) return claims.has(there.nonce);
  return holdLives(there, age, runs);
}

/**
 * Migration `id` claimed by this process for one run (a file made exclusively, its holder's pid and nonce in it, touched while it
 * holds it; one left by a process that ended taken over, or one not touched in HOLD_HUNG ms: holdLives). Resolves to a release;
 * throws { code: "BUSY", pid } where another run holds it.
 */
export async function claimRun(data, id, nonce) {
  const file = claimFile(data, id);
  await fs.mkdir(path.dirname(file), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.writeFile(file, `${JSON.stringify({ pid: process.pid, nonce, at: new Date().toISOString(), beat: HOLD_BEAT })}\n`, { flag: "wx" });
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || attempt > 3) throw error;
      const there = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
      const age = await fs.stat(file).then(({ mtimeMs }) => Date.now() - mtimeMs, () => null);
      const alive = there && Number.isInteger(there.pid) && (there.pid === process.pid ? there.nonce !== nonce && claims.has(there.nonce) : holdLives(there, age));
      if (alive) throw Object.assign(new Error(`迁移 ${id} 正在别处运行（进程 ${there.pid}）`), { code: "BUSY", pid: there.pid });
      // A claim left behind (its process ended; or written half): taken over only while it is still the one judged.
      const again = await fs.readFile(file, "utf8").catch(() => null);
      if (again === null || (there && again.trim() === JSON.stringify(there))) await fs.rm(file, { force: true }).catch(() => {});
      else if (there === null) await fs.rm(file, { force: true }).catch(() => {});
    }
  }
  claims.add(nonce);
  const stop = beating(file);
  return async () => {
    stop();
    claims.delete(nonce);
    const there = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
    if (there?.nonce === nonce) await fs.rm(file, { force: true }).catch(() => {});
  };
}
const claims = new Set(); // the nonces of this process's claims

// ---------- the commit's journal: a line a step done, appended (never the state file written again for each) ----------

const journalFile = (data, id) => path.join(workFolder(data, id), "journal.jsonl");

/** The commit steps done of migration `id`: a Map of step key to what it said (a step undone since: not in it). */
export async function readJournal(data, id) {
  const done = new Map();
  const text = await fs.readFile(journalFile(data, id), "utf8").catch(() => "");
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (typeof entry?.key !== "string") continue;
      if (entry.undone) done.delete(entry.key);
      else done.set(entry.key, entry.result ?? null);
    } catch {} // a line cut short by a crash: that step is done again (each is idempotent)
  }
  return done;
}

async function append(data, id, entry) {
  await fs.mkdir(workFolder(data, id), { recursive: true });
  const handle = await fs.open(journalFile(data, id), "a");
  try {
    await handle.write(`${JSON.stringify({ ...entry, at: new Date().toISOString() })}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Step `key` of migration `id` written down as done (`result`: what a later step needs of it). */
export const journal = (data, id, key, result = null) => append(data, id, { key, result });

/** Step `key` of migration `id` written down as to be done again (a new file a later step found gone: put back). */
export const unjournal = (data, id, key) => append(data, id, { key, undone: true });

// ---------- the roots migrated ----------

const rootKey = (value) => (process.platform === "win32" || process.platform === "darwin" ? path.resolve(value).toLowerCase() : path.resolve(value));

/** The roots migrated or in the middle of their commit (migrated.json): [{ root, id, at, state: "committing" | "done" }]. */
export async function readMigrated(data) {
  try {
    const value = JSON.parse(await fs.readFile(path.join(migrationsFolder(data), MIGRATED_FILE), "utf8"));
    return Array.isArray(value?.roots) ? value.roots.filter((each) => typeof each?.root === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Root `root` (and `aliases`, other spellings of it: the default folder named through a link) written down as migrated by
 * migration `id`: `state` "committing" (written before the commit takes anything away: from then on no Gallery makes a
 * workspace there again, ./../shared/workspace.mjs defaultWorkspace and ensureWorkspace) or "done".
 */
export async function markMigrated(data, root, id, { state = "done", aliases = [] } = {}) {
  const roots = await readMigrated(data);
  let changed = false;
  for (const each of [root, ...aliases]) {
    const found = roots.find((entry) => rootKey(entry.root) === rootKey(each));
    if (found) {
      if (found.state !== state && !(found.state === "done" && state === "committing")) {
        found.state = state;
        found.id = id;
        changed = true;
      }
      continue;
    }
    roots.push({ root: path.resolve(each), id, at: new Date().toISOString(), state });
    changed = true;
  }
  if (!changed) return;
  await fs.mkdir(migrationsFolder(data), { recursive: true });
  await writeAtomic(path.join(migrationsFolder(data), MIGRATED_FILE), `${JSON.stringify({ version: 1, roots }, null, 1)}\n`, { sync: true });
}

/**
 * Migration `id`'s "committing" marks taken off migrated.json (its commit gone back to its plan step with nothing done: the
 * mark written, the journal's line of it not yet, when the process ended; the re-review of 4a). A "done" one, or another
 * migration's, is never taken off.
 */
export async function unmarkMigrated(data, id) {
  const roots = await readMigrated(data);
  const kept = roots.filter((entry) => !(entry.state === "committing" && entry.id === id));
  if (kept.length === roots.length) return false;
  await writeAtomic(path.join(migrationsFolder(data), MIGRATED_FILE), `${JSON.stringify({ version: 1, roots: kept }, null, 1)}\n`, { sync: true });
  return true;
}
