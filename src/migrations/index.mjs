import fs from "node:fs/promises";
import path from "node:path";
import { createDocumentStates } from "../server/document-states.mjs";
import { createFileRegistry } from "../server/file-registry.mjs";
import { assetsDirectory, dataDirectory, internalWorkspace } from "../shared/gallery-paths.mjs";
import { workspaceKey } from "./legacy-ids.mjs";
import { planMigration } from "./plan.mjs";
import { recoverMigrations, runMigration } from "./run.mjs";
import { listMigrations, readMigration, writeMigration } from "./store.mjs";

// The migration tool (4a; docs/folders.md "Migration"): an old
// workspace and old documents (<slug>/doc.html with doc.json) made Gallery HTML files in place, their state, sidebar and global
// things taken where they are kept now. Only an Agent runs it (gallery migrate: src/cli/migrate.mjs); the workbench's card
// (4a-2) reads its state file and runs nothing. Not behind the switch (GALLERY_UNIFIED): what it makes is the new layout,
// which the old runtime (the switch off) does not read.
//
//   ./legacy.mjs    the old layout read (its own spelling of every place: nothing of the old runtime's)
//   ./names.mjs     a title made a file's name; names told apart as the disk compares them
//   ./convert.mjs   an old source made a Gallery HTML file; what a conversion must keep (checkConversion)
//   ./globals.mjs   a workspace's global things where they go now
//   ./plan.mjs      发现 and 计划: the record, its digest, its backup's place and size
//   ./run.mjs       备份 → 暂存 → 验证 → 提交 → 保留, each step done again where it stopped; the recovery at a start
//   ./store.mjs     the state file (<data>/migrations/<id>.json), the commit's journal, migrated.json

/** The places a migration of this process uses: { data, assets, internal }. */
export const places = () => ({ data: dataDirectory(), assets: assetsDirectory(), internal: internalWorkspace() });

const sameRoot = (a, b) => workspaceKey(a) === workspaceKey(b);
const overlaps = (a, b) => a.sources.some((one) => b.sources.some((other) => sameRoot(one.root, other.root)));

/**
 * A plan made and written (the state file): `paths` what gallery migrate names (none: this computer's old things), `backup`
 * the folder its backup goes in (--backup; none: the default, ./plan.mjs backupPlan). Why it cannot run, if it cannot, in its
 * `blocked` (the first) and `blockers` (all: ./plan.mjs blockersOf). A plan of the same sources not run yet (planned, paused
 * before its commit: a commit stopped with nothing done is back at its plan step) is superseded by it. `by`: "workbench" for a plan
 * the migration card's 开始迁移 makes (the record's `by`, what the card says of it; none: gallery migrate's). Resolves to the record.
 */
export async function makePlan({ paths = [], backup = null, now = Date.now(), by = null } = {}) {
  const { data, assets } = places();
  const record = await planMigration({ paths, data, assets, now, backup });
  if (by === "workbench") record.by = by;
  const before = await listMigrations(data);
  for (const each of before) {
    if ((each.status === "planned" || ((each.status === "paused" || each.status === "failed") && each.step !== "commit" && each.step !== "keep")) && overlaps(each, record)) {
      each.status = "superseded";
      each.reason = { code: "superseded", message: `有了新的计划 ${record.id}`, files: [] };
      await writeMigration(data, each);
    }
  }
  return writeMigration(data, record);
}

/** Migration `id`'s record, or the newest one with none. */
export async function migrationStatus(id = null) {
  const { data } = places();
  if (id) return readMigration(data, id);
  return (await listMigrations(data))[0] ?? null;
}

/** Every migration's record, the newest first. */
export const allMigrations = () => listMigrations(places().data);

/**
 * Migration `id` run by this process with no server (a command's): its own FileRegistry and DocumentStateStore, written and
 * closed after. `options`: runMigration's (io, onStep: the tests').
 */
export async function runOffline(id, options = {}) {
  const { data, internal } = places();
  const states = createDocumentStates({ data });
  const files = options.files ?? createFileRegistry({ data, states, logger: { warn() {}, info() {} } });
  if (!options.files) await files.load();
  try {
    return await runMigration(id, { data, internal, files, states, server: false, ...options });
  } finally {
    if (!options.files) await files.close?.().catch(() => {});
  }
}

/**
 * At a server's start (and a command's), before anything reads the default folder: each migration a process ended in the middle
 * of its commit run on to its end, one before its commit paused (./run.mjs recoverMigrations). Says what it did (`logger`).
 * Never throws: a migration that cannot go on now is said, and the server starts.
 */
export async function recoverAtStart({ logger = console } = {}) {
  const { data } = places();
  let records;
  try {
    records = (await listMigrations(data)).filter((record) => record.status === "running");
  } catch {
    return [];
  }
  if (!records.length) return [];
  try {
    const states = createDocumentStates({ data });
    const files = createFileRegistry({ data, states, logger: { warn() {}, info() {} } });
    await files.load();
    try {
      const done = await recoverMigrations({ data, internal: places().internal, files, states, server: false }, records);
      for (const each of done) logger.log?.(`[gallery] the migration ${each.id}, stopped in the middle, is ${each.status} now (gallery migrate --status ${each.id})`);
      return done;
    } finally {
      await files.close?.().catch(() => {});
    }
  } catch (error) {
    logger.warn?.(`[gallery] a migration stopped in the middle did not go on: ${error.message}`);
    return [];
  }
}

/**
 * What the backup of done migration `record` holds that is nowhere else (its result's `backupOnly`: the old trash, the versions
 * that would not convert, the reviews archived, the receipts and snapshots, the old 说明 page, a global thing kept as it was there
 * already): what clearing the backup loses for good.
 */
export const backupOnlyOf = (record) => (Array.isArray(record?.result?.backupOnly) ? record.result.backupOnly : []);

/**
 * The backup of done migration `id` taken away (the user said so, having been told what is in it alone: `confirmed`; not
 * confirmed, nothing is taken away). Resolves to { removed (its folder), backupOnly } , { asked, backupOnly, root } (not
 * confirmed), { cleared, root } (its backup was taken away already, at that time: nothing to ask or take away, the record is not
 * touched) or { refused }.
 */
export async function clearBackup(id, { confirmed = true } = {}) {
  const { data } = places();
  const record = await readMigration(data, id);
  if (!record) return { refused: "missing" };
  if (record.status !== "done") return { refused: "not-done" };
  if (typeof record.backup?.cleared === "string" && record.backup.cleared) return { cleared: record.backup.cleared, root: record.backup.root ?? null };
  const root = record.backup?.root;
  if (!root || !(await fs.stat(root).catch(() => null))) return { refused: "gone" };
  if (path.basename(root) !== record.id && path.basename(root) !== `.gallery-backup-${record.id}`) return { refused: "place" };
  const backupOnly = backupOnlyOf(record);
  if (!confirmed) return { asked: true, root, backupOnly };
  await fs.rm(root, { recursive: true, force: true });
  record.backup.cleared = new Date().toISOString();
  await writeMigration(data, record);
  return { removed: root, backupOnly };
}

export { planMigration, runMigration, recoverMigrations };
