import crypto from "node:crypto";
import fs from "node:fs";
import { parentPort } from "node:worker_threads";
import { openZip } from "../transfer/zip.mjs";
import { ZipSpliceError, openSplice, packageZip, spliceZip, splicedSource } from "../transfer/zip-splice.mjs";
import { indexBuffers, readFormulas } from "../formats/xlsx/formula/index.mjs";
import { BookError, LIMITS, LimitError, createSheetStore, openPackage, poolBuffers, readBook, readSheet, sniffWorkbook } from "../formats/xlsx/index.mjs";
import { PatchError, checkPatch, factsBuffers, packPatch, packedBuffers, partBytes, patchBook, readBookFacts, readSheetFacts, splicedBlocks, stylesAt, turnedPatch } from "../formats/xlsx/patch/index.mjs";
import { readRules, rulesBuffers } from "../formats/xlsx/rules.mjs";
import { readStyles } from "../formats/xlsx/styles.mjs";
import { CSV_MOST, sheetCsv } from "../transfer/convert/sheet-csv.mjs";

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
//   sheet { file, part, errors, grounds, expect, limits, deadline }
//                                                     a sheet's cells (`errors`: the catalog's newer errors, `grounds` the colour of
//                                                     each of its cell formats, groundsOf's): events "head" (the head)
//                                                     and "batch" (a batch, its buffers transferred), then { ok: true, meta } or
//                                                     { ok: false, problem } ("changed": the file is no longer the one `expect`
//                                                     ({ size, mtimeMs }) says; "corrupt")
//   hash  { file, expect }                            { ok: true, sha256 } of the file's bytes (its version)
//   formulas { file, expect, book, index, parts, limits, deadline }
//                                                     what an edit of the workbook asks first (docs/folders.md "Editing a workbook"):
//                                                     { ok: true, refused (why nothing in it is changed, or null), structure, index,
//                                                     tables, count (the formulas, when `index` asks them of `book`, the catalog's
//                                                     sheets, names and errors), facts ([{ part, facts, rules (what its cells take: xlsx/rules.mjs) } or
//                                                     { part, refused }] of the sheets `parts`) } or { ok: false, problem }: "formulas" (more than are kept),
//                                                     "part" (a sheet read in part), or as the sheet job's
//   edit  { file, expect, change | undo, check, named, limits, deadline }
//                                                     the workbook changed, on paper: { ok: true, sha256 (of the file it was worked
//                                                     out from), size (the new file's), pieces, bytes (what is put between the old
//                                                     file's runs: a piece { from, to, copy } or { at, length } of `bytes`), undo (the
//                                                     packed patch that takes it back), crcs (each touched part's checksum before),
//                                                     cells (each sheet's: { styles, results (the formats of its cells and of its results now), places, lacking
//                                                     (the keys of what it was given, and of its formulas with no result) }), styles (the
//                                                     formats read again, when it added one), sheets (the workbook's, when a part was put in
//                                                     or taken out: a sheet more, or one fewer; `named`, a sheet called another
//                                                     name, or that undone: its `names` too) }. `undo` a packed patch and `check` the
//                                                     checksums its parts must come to. Or { ok: false, reason, detail } (a PatchError's
//                                                     reason, "zip" for a zip that is not spliced), or a problem as above
//   styles { file, expect, part, cells }              { ok: true, styles } (the format of each cell, one the sheet has none of too)
//   csv   { file, sheets, limits, deadline }          the workbook's sheets `sheets` (their places in it) as CSV files (转换为 › CSV: ../transfer/
//                                                     convert/sheet-csv.mjs), read one after another: { ok: true, sheets ([{ index, name, hidden }]:
//                                                     the ones with cells), active, csvs ([{ index, name, bytes, uncalculated }]) }. `sheets` null:
//                                                     its one sheet, or, where it has more, none (csvs null: the reader is asked which). Or { ok:
//                                                     false, problem, sheet (its name) }: the book job's, "no-sheet", "partial" (a sheet read in
//                                                     part), "unread", "csv-large", "changed"
// Nothing is ever written here: the file is opened for reading (an edit reads it whole and lets go of it before it works: what it
// gives is played into the file by src/server/document-writes.mjs, held to `sha256`), the zip's entries are only names to look up
// (none becomes a path).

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
export async function sheetJob({ file, part, errors = [], grounds = null, expect = null, limits = LIMITS, deadline = 0 }, { emit = () => {}, cancelled = () => false } = {}) {
  let opened = null;
  try {
    const before = fs.statSync(file);
    if (expect && !unchanged(before, expect)) return { ok: false, problem: "changed" };
    if (before.size > limits.FILE_MOST) return { ok: false, problem: "large", detail: `${before.size} bytes` };
    opened = packageOf(file, limits, { deadline, cancelled });
    const meta = await readSheet(opened.pkg, part, {
      limits,
      errors,
      grounds,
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

/** The csv job (above), in this thread. */
export async function csvJob({ file, sheets: asked = null, limits = LIMITS, deadline = 0 }, { cancelled = () => false } = {}) {
  const read = await bookJob({ file, limits, deadline }, { cancelled });
  if (!read.ok) return read;
  const { book, stat } = read;
  const sheets = book.sheets.flatMap(({ name, state, kind, part }, index) => (kind === "worksheet" && part ? [{ index, name, hidden: state !== "visible" }] : []));
  if (!sheets.length) return { ok: false, problem: "no-sheet" };
  const wanted = asked ? sheets.filter(({ index }) => asked.includes(index)) : sheets.length === 1 ? sheets : null;
  const answer = { ok: true, sheets, active: book.activeTab, csvs: null };
  if (!wanted) return answer;
  if (!wanted.length) return { ok: false, problem: "no-sheet" };
  answer.csvs = [];
  let most = CSV_MOST; // (all of them together: they are handed over at once)
  for (const { index, name } of wanted) {
    const store = createSheetStore();
    const got = await sheetJob({ file, part: book.sheets[index].part, errors: book.errors, expect: { size: stat.size, mtimeMs: stat.mtimeMs }, limits, deadline }, { emit: (event, batch) => event === "batch" && store.add(batch), cancelled });
    if (!got.ok) return { ...got, sheet: name };
    store.finish(got.meta);
    // (formulas past what is kept, or merged areas, leave the values whole: a sheet cut short in its cells is another matter)
    if (store.degraded && !["formulas", "merges"].includes(store.degraded.reason)) return { ok: false, problem: "partial", sheet: name };
    const made = sheetCsv(store, book, { fullCalc: got.meta.fullCalc === true, most });
    if (made.problem) return { ok: false, problem: made.problem, sheet: name };
    most -= made.bytes.length;
    answer.csvs.push({ index, name, bytes: new Uint8Array(made.bytes), uncalculated: made.uncalculated });
  }
  return answer;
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

// Why a change is not made, as an answer; null for an error that is none of these.
const refusalOf = (error) => {
  if (error instanceof PatchError) return { ok: false, reason: error.reason, detail: error.detail ?? {} };
  if (error instanceof ZipSpliceError) return { ok: false, reason: error.why === "large" ? "large" : "zip", detail: { why: error.why } };
  if (error instanceof LimitError) return { ok: false, reason: error.reason === "time" ? "time" : "large", detail: { why: error.reason } };
  return problemOf(error);
};

// The zip and package of a file read whole (its bytes held, the file let go of: no handle of Gallery's stands in the way of a write),
// with its sha256; { problem } where it is not the one `expect` says.
async function wholeOf(file, expect, limits, { deadline, cancelled }) {
  const fd = fs.openSync(file, "r");
  let bytes;
  try {
    const before = fs.fstatSync(fd);
    if (expect && !unchanged(before, expect)) return { ok: false, problem: "changed" };
    if (before.size > limits.EDIT_FILE) return { ok: false, reason: "file-large", detail: { size: before.size } };
    bytes = Buffer.allocUnsafeSlow(before.size);
    let at = 0;
    while (at < bytes.length) {
      const read = fs.readSync(fd, bytes, at, bytes.length - at, at);
      if (read === 0) return { ok: false, problem: "changed" };
      at += read;
    }
    const after = fs.fstatSync(fd);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) return { ok: false, problem: "changed" };
  } finally {
    fs.closeSync(fd);
  }
  const zip = await openSplice(sourceOf(bytes));
  if (zip.entries.length > limits.ENTRIES_MOST) throw new BookError("corrupt", `${zip.entries.length} entries`);
  const open = (over) => openPackage(packageZip(over), {
    inflated: 0,
    most: limits.INFLATE_MOST,
    check() {
      if (cancelled()) throw cancelledError();
      if (deadline && Date.now() > deadline) throw new LimitError("time");
    },
  });
  return { ok: true, bytes, zip, pkg: open(zip), open, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
}
const sourceOf = (bytes) => ({
  size: bytes.length,
  read(position, length) {
    if (position < 0 || length < 0 || position + length > bytes.length) throw new BookError("corrupt", `${position} + ${length} of ${bytes.length}`);
    return bytes.subarray(position, position + length);
  },
});

/** The formulas job (above), in this thread. */
export async function formulasJob({ file, expect = null, book, index = false, parts = [], limits = LIMITS, deadline = 0 }, { cancelled = () => false } = {}) {
  try {
    const whole = await wholeOf(file, expect, limits, { deadline, cancelled });
    if (!whole.ok) return whole;
    const { refused, structure, book: own } = await readBookFacts(whole.pkg);
    const out = { ok: true, sha256: whole.sha256, refused, structure, facts: [] };
    if (refused) return out;
    if (index) {
      const read = await readFormulas(whole.pkg, book, { limits });
      if (!read.ok) return read;
      Object.assign(out, { index: read.index, tables: read.tables, count: read.count });
    }
    for (const part of parts) {
      try {
        out.facts.push({ part, facts: await readSheetFacts(whole.pkg, part, own), rules: await readRules(whole.pkg, part) });
      } catch (error) {
        if (!(error instanceof PatchError)) throw error;
        out.facts.push({ part, refused: { reason: error.reason, detail: error.detail ?? {} } });
      }
    }
    return out;
  } catch (error) {
    if (error?.code === "cancelled") throw error;
    const refused = refusalOf(error);
    if (refused) return refused;
    throw error;
  }
}

/** The styles job (above), in this thread. */
export async function stylesJob({ file, expect = null, part, cells, limits = LIMITS, deadline = 0 }, { cancelled = () => false } = {}) {
  try {
    const whole = await wholeOf(file, expect, limits, { deadline, cancelled });
    return whole.ok ? { ok: true, sha256: whole.sha256, styles: await stylesAt(whole.pkg, part, cells) } : whole;
  } catch (error) {
    if (error?.code === "cancelled") throw error;
    const refused = refusalOf(error);
    if (refused) return refused;
    throw error;
  }
}

/** The edit job (above), in this thread. */
export async function editJob({ file, expect = null, change = null, undo = null, check = null, named = false, limits = LIMITS, deadline = 0 }, { cancelled = () => false } = {}) {
  try {
    const whole = await wholeOf(file, expect, limits, { deadline, cancelled });
    if (!whole.ok) return whole;
    const { zip, pkg, open, sha256 } = whole;
    const made = change ? await patchBook(pkg, change) : undo;
    if (change?.rename && zip.entries.reduce((sum, { name, size }) => sum + (made.changed.has(name) ? size : 0), 0) > limits.EDIT_SHEETS) return { ok: false, reason: "sheets-large", detail: { most: limits.EDIT_SHEETS } };
    const back = change ? made.undo : await turnedPatch(made, (name) => partBytes(pkg, name));
    const crcs = Object.fromEntries(zip.entries.filter(({ name }) => made.changed.has(name) || made.removed.includes(name)).map(({ name, crc }) => [name, crc]));
    const changed = new Map([...made.changed].map(([name, splices]) => [name, splicedBlocks(pkg.blocks(name), splices)]));
    const spliced = await spliceZip(zip, { changed, added: made.added, removed: made.removed });
    // The new file as it will lie on the disk, read again before a byte of it is written: opened as a zip, every touched part held to
    // its checksum, and to what was asked of it (an undo: to the very bytes there were).
    const next = await openSplice(splicedSource(zip, spliced));
    const nextPkg = open(next);
    if (change) await checkPatch(nextPkg, change, made);
    else await checkUndone(next, nextPkg, made, check);
    const { styles, sheets, names } = (await readBookFacts(nextPkg)).book;
    const cells = change ? change.sheets.map((sheet, at) => {
      const { styles, places, lacking } = made.results[at];
      return { styles: Uint32Array.from(made.cells[at], ({ style }) => style ?? 0), results: styles, places, lacking };
    }) : null;
    return { ok: true, sha256, size: spliced.size, ...packedPieces(spliced.pieces), undo: packPatch(back), crcs, cells, cols: made.cols ?? null, styles: made.changed.has(styles) ? await readStyles(nextPkg, styles) : null, sheets: made.added.length || made.removed.length || named ? sheets : null, names: named ? names : null };
  } catch (error) {
    if (error?.code === "cancelled") throw error;
    const refused = refusalOf(error);
    if (refused) return refused;
    throw error;
  }
}

// An undone file: every part that was put back is, by its checksum and size, the one that was there (`crcs`), and reads.
async function checkUndone(zip, pkg, made, crcs) {
  const byName = new Map(zip.entries.map((entry) => [entry.name, entry]));
  for (const name of [...made.changed.keys(), ...made.added.map((each) => each.name)]) {
    if (!/\.vml$/i.test(name)) await pkg.parse(name, {}); // (which may be no XML that closes its tags)
    if (byName.get(name)?.crc !== crcs?.[name]) throw new PatchError("check", { what: "undo", part: name });
  }
  if (made.removed.some((name) => byName.has(name))) throw new PatchError("check", { what: "removed" });
}

// Pieces (../transfer/zip-splice.mjs spliceZip) with their new bytes in one run of their own, to be handed over whole.
function packedPieces(pieces) {
  const bytes = new Uint8Array(pieces.reduce((sum, each) => sum + (each.bytes?.length ?? 0), 0));
  let at = 0;
  const out = pieces.map((each) => {
    if (!each.bytes) return { from: each.from, to: each.to, copy: each.copy };
    bytes.set(each.bytes, at);
    at += each.bytes.length;
    return { at: at - each.bytes.length, length: each.bytes.length };
  });
  return { pieces: out, bytes };
}

const JOBS = { book: bookJob, sheet: sheetJob, hash: hashJob, formulas: formulasJob, edit: editJob, styles: stylesJob, csv: csvJob };

// What of an answer is handed over rather than copied: the shared strings (up to 256 MB of them), the merged areas, the index of the
// formulas, what may not be changed, an edit's new bytes, its cells' formats and its way back.
const handedOver = (result) => [
  ...poolBuffers(result?.book?.strings), ...(result?.meta?.merges ? [result.meta.merges.buffer] : []),
  ...(result?.csvs ?? []).map(({ bytes }) => bytes.buffer),
  ...(result?.index ? indexBuffers(result.index) : []), ...(result?.facts ?? []).flatMap(({ facts, rules }) => (facts ? [...factsBuffers(facts), ...rulesBuffers(rules)] : [])),
  ...(result?.pieces ? [result.bytes.buffer, ...packedBuffers(result.undo), ...(result.cells ?? []).flatMap((each) => Object.values(each).map((list) => list.buffer))] : []),
];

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
