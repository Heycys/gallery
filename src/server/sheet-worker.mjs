import crypto from "node:crypto";
import fs from "node:fs";
import { parentPort } from "node:worker_threads";
import { openZip } from "../transfer/zip.mjs";
import { BookError, LIMITS, LimitError, openPackage, poolBuffers, readBook, readSheet, sniffWorkbook } from "../formats/xlsx/index.mjs";

// The worker an Excel workbook is read in (docs/folders.md "Excel workbooks"): ./sheet-pool.mjs starts it, gives it one job at a
// time and ends it when a job runs past its time or fills its heap, so that a workbook made to be slow or large holds this thread
// alone, never the server's. It puts together what formats may not (src/formats/xlsx/, the reader) and transfer (src/transfer/zip.mjs,
// the zip: openZip and its stream); the command runs the same jobs in its own process the same way. The release bundles it as
// dist/sheet-worker.mjs (src/cli/release-build.mjs), beside the chunk that starts it.
//
// Its jobs ({ id, type, payload, cancel } in; cancel a SharedArrayBuffer whose first Int32 a cancel sets; out: { id, event, data }
// as it goes, then { id, result } or { id, error }):
//   book  { file, limits, deadline }                  the workbook's catalog: { ok: true, book, stat } or { ok: false, problem,
//                                                     detail }: "large" (past FILE_MOST), "empty", "text", "html", "encrypted",
//                                                     "xls", "xlsb", "not-a-workbook", "corrupt", "complex" (its catalog past
//                                                     BOOK_TIME or the inflated bytes), "busy" (another program holds the file),
//                                                     "missing" (no such file)
//   sheet { file, part, errors, expect, limits, deadline }
//                                                     a sheet's cells (`errors`: the catalog's newer errors): events "head" (the head)
//                                                     and "batch" (a batch, its buffers transferred), then { ok: true, meta } or
//                                                     { ok: false, problem } ("changed": the file is no longer the one `expect`
//                                                     ({ size, mtimeMs }) says; "corrupt")
//   hash  { file, expect }                            { ok: true, sha256 } of the file's bytes (its version)
// Nothing is ever written: the file is opened for reading, the zip's entries are only names to look up (none becomes a path).

const cancelledError = () => Object.assign(new Error("cancelled"), { code: "cancelled" });

const problemOf = (error) => {
  if (error instanceof BookError) return { ok: false, problem: error.problem, detail: error.detail };
  if (error?.code === "EBUSY" || error?.code === "EPERM" || error?.code === "EACCES") return { ok: false, problem: "busy", detail: error.code };
  if (error?.code === "ENOENT") return { ok: false, problem: "missing", detail: error.code };
  return null;
};

// Whether `file` is still the one `expect` ({ size, mtimeMs }) says.
const unchanged = (stat, expect) => stat.size === expect.size && Math.abs(stat.mtimeMs - expect.mtimeMs) <= 1;
const changedSince = (file, expect) => {
  try {
    return !unchanged(fs.statSync(file), expect);
  } catch {
    return true;
  }
};

// The zip of `file`, its parts counted in a budget that stops at `deadline` (ms since the epoch) and at a cancel.
function packageOf(file, limits, { deadline, cancelled }) {
  let zip;
  try {
    zip = openZip(file);
  } catch (error) {
    if (problemOf(error)?.problem === "busy" || error?.code === "ENOENT") throw error;
    throw new BookError("corrupt", String(error?.message ?? error));
  }
  if (zip.entries.length > limits.ENTRIES_MOST) {
    zip.close();
    throw new BookError("corrupt", `${zip.entries.length} entries`);
  }
  const budget = {
    inflated: 0,
    most: limits.INFLATE_MOST,
    check() {
      if (cancelled()) throw cancelledError();
      if (deadline && Date.now() > deadline) throw new LimitError("time");
    },
  };
  return { zip, pkg: openPackage(zip, budget), budget };
}

const reader = (fd) => (position, length) => {
  const buffer = Buffer.alloc(length);
  const count = fs.readSync(fd, buffer, 0, length, position);
  return buffer.subarray(0, count);
};

/** The book job (above), in this thread. */
export async function bookJob({ file, limits = LIMITS, deadline = 0 }, { cancelled = () => false } = {}) {
  let stat;
  let kind;
  try {
    stat = fs.statSync(file);
    if (!stat.isFile()) return { ok: false, problem: "not-a-workbook", detail: "not a file" };
    if (stat.size > limits.FILE_MOST) return { ok: false, problem: "large", detail: `${stat.size} bytes` };
    const fd = fs.openSync(file, "r");
    try {
      kind = sniffWorkbook(reader(fd), stat.size);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    const problem = problemOf(error);
    if (problem) return problem;
    throw error;
  }
  if (kind !== "zip") return { ok: false, problem: kind };
  let opened = null;
  try {
    opened = packageOf(file, limits, { deadline, cancelled });
    const book = await readBook(opened.pkg, limits);
    return { ok: true, book, stat: { size: stat.size, mtimeMs: stat.mtimeMs, ino: Number(stat.ino) || 0 }, inflated: opened.budget.inflated, opened: opened.pkg.opened };
  } catch (error) {
    if (error?.code === "cancelled") throw error;
    if (error instanceof LimitError) return { ok: false, problem: "complex", detail: error.reason };
    const problem = problemOf(error);
    if (problem) return problem;
    throw error;
  } finally {
    opened?.zip.close();
  }
}

/** The sheet job (above), in this thread: `emit(event, data, transfer)` for its head and batches. */
export async function sheetJob({ file, part, errors = [], expect = null, limits = LIMITS, deadline = 0 }, { emit = () => {}, cancelled = () => false } = {}) {
  let opened = null;
  try {
    const before = fs.statSync(file);
    if (expect && !unchanged(before, expect)) return { ok: false, problem: "changed" };
    if (before.size > limits.FILE_MOST) return { ok: false, problem: "large", detail: `${before.size} bytes` };
    opened = packageOf(file, limits, { deadline, cancelled });
    const meta = await readSheet(opened.pkg, part, {
      limits,
      errors,
      onHead: (head) => emit("head", head),
      onBatch: (batch, buffers) => emit("batch", batch, buffers),
    });
    if (expect && changedSince(file, expect)) return { ok: false, problem: "changed" };
    return { ok: true, meta, inflated: opened.budget.inflated, opened: opened.pkg.opened };
  } catch (error) {
    if (error?.code === "cancelled") throw error;
    const problem = problemOf(error);
    // half of one file and half of the next read as a damaged one: it was written as it was read
    if (problem?.problem === "corrupt" && expect && changedSince(file, expect)) return { ok: false, problem: "changed" };
    if (problem) return problem;
    throw error;
  } finally {
    opened?.zip.close();
  }
}

/** The hash job (above), in this thread. */
export async function hashJob({ file, expect = null }, { cancelled = () => false } = {}) {
  try {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    for await (const chunk of stream) {
      hash.update(chunk);
      if (cancelled()) {
        stream.destroy();
        throw cancelledError();
      }
    }
    if (expect && changedSince(file, expect)) return { ok: false, problem: "changed" };
    return { ok: true, sha256: hash.digest("hex") };
  } catch (error) {
    if (error?.code === "cancelled") throw error;
    const problem = problemOf(error);
    if (problem) return problem;
    throw error;
  }
}

const JOBS = { book: bookJob, sheet: sheetJob, hash: hashJob };

// What of an answer is handed over rather than copied: the shared strings (up to 256 MB of them), the merged areas.
const handedOver = (result) => [...poolBuffers(result?.book?.strings), ...(result?.meta?.merges ? [result.meta.merges.buffer] : [])];

parentPort?.on("message", async ({ id, type, payload, cancel }) => {
  const flag = cancel instanceof SharedArrayBuffer ? new Int32Array(cancel) : null;
  const cancelled = () => (flag ? Atomics.load(flag, 0) !== 0 : false);
  try {
    const job = JOBS[type];
    if (!job) throw new Error(`no job ${type}`);
    const emit = (event, data, transfer = []) => parentPort.postMessage({ id, event, data }, transfer);
    const result = await job(payload ?? {}, { emit, cancelled });
    parentPort.postMessage({ id, result }, handedOver(result));
  } catch (error) {
    if (error?.code === "cancelled") parentPort.postMessage({ id, result: { ok: false, cancelled: true } });
    else parentPort.postMessage({ id, error: { message: String(error?.message ?? error), code: error?.code ?? null } });
  }
});
