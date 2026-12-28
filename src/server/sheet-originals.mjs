import { createHash, randomBytes } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { BEFORE_FILE, fileWords } from "../shared/file-language.mjs";
import { nameRefusal } from "./document-lifecycle.mjs";
import { moveNoReplace, sweepBeside } from "./document-writes.mjs";
import { freeName } from "./folder-attachments.mjs";
import { isBlankWorkbook } from "./new-files.mjs";

// The workbooks as they were (docs/folders.md "Editing a workbook"): a workbook keeps no versions (one of 50 MB would keep gigabytes),
// so before Gallery's first write of it each day the whole file is kept in the data folder, byte for byte, as a picture's is
// (./picture-write.mjs): <data>/workbooks/<id>.xlsx (the bytes) and <id>.json ({ id, doc, name, at, day, size, sha256 }). Not
// kept, nothing is written. All of them together hold KEPT_BYTES and KEPT_COUNT at most, the oldest gone first, the newest never.
// A workbook just made (./new-files.mjs) is blank before its first edit: kept that day as the others are (`blank: true`), so that what
// it holds an hour later is not taken for how it was; but nothing to give back is lost with it, so nobody is offered one, and it takes
// none of the others' places: it goes at the first keeping of another day.
//   keep(docId, file, { digest })   the day's original of workbook `docId`, unless there is one: `digest` the sha256 the file must have
//                                   (what the edit was worked out from): another file is not the original (false: ask again)
//   offered(docId)                  the words of the last one kept that is not blank, or null; saved(docId): as a write knows it (below)
//   beside(docId, file)             that one put beside the workbook as <name> 改之前.xlsx, " 2" after it when taken, never over
//                                   anything: { name, file }, or null when there is none

export const KEPT_BYTES = 512 * 1024 * 1024;
export const KEPT_COUNT = 200;
const NAME = /^(w-[a-f0-9]{16})\.(?:xlsx|json)$/;

const dayOf = (at) => {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const digestOf = async (file) => {
  const hash = createHash("sha256");
  for await (const chunk of fsSync.createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(chunk);
  return hash.digest("hex");
};

/** The originals of data folder `data` (above). `keptBytes`, `keptCount`: the tests' other caps; `now` the time. */
export function createSheetOriginals({ data, keptBytes = KEPT_BYTES, keptCount = KEPT_COUNT, now = () => Date.now() }) {
  const directory = path.join(data, "workbooks");
  const bytesAt = (id) => path.join(directory, `${id}.xlsx`);
  const wordsAt = (id) => path.join(directory, `${id}.json`);
  const forget = async (id) => {
    await fs.rm(wordsAt(id), { force: true }).catch(() => {});
    await fs.rm(bytesAt(id), { force: true }).catch(() => {});
  };
  const ids = async () => [...new Set((await fs.readdir(directory).catch(() => [])).map((name) => NAME.exec(name)?.[1]).filter(Boolean))];
  // Those with their words and their bytes, the newest first.
  async function list() {
    const out = [];
    for (const id of await ids()) {
      try {
        const words = JSON.parse(await fs.readFile(wordsAt(id), "utf8"));
        const stat = await fs.stat(bytesAt(id));
        if (words?.id === id && stat.size === words.size) out.push(words);
      } catch {} // half of one (a process ended between the two): prune's
    }
    return out.sort((a, b) => b.at - a.at);
  }
  const ours = async (docId) => (await list()).filter((each) => each.doc === docId);
  const offered = async (docId) => (await ours(docId)).find((each) => !each.blank) ?? null;
  async function prune(newest) {
    const known = await list();
    const whole = new Set(known.map((each) => each.id));
    for (const id of await ids()) if (!whole.has(id) && id !== newest) await forget(id);
    known.sort((a, b) => (a.id === newest ? -1 : b.id === newest ? 1 : b.at - a.at));
    let bytes = 0;
    const today = dayOf(now());
    for (const entry of known) if (entry.blank && entry.day !== today) await forget(entry.id);
    for (const [at, entry] of known.filter((each) => !each.blank).entries()) {
      bytes += entry.size;
      if (at > 0 && (at >= keptCount || bytes > keptBytes)) await forget(entry.id);
    }
  }

  const said = new Map(); // doc id → { day, blank } its original was kept (this process's: the folder is looked through once a day)
  async function keep(docId, file, { digest }) {
    const day = dayOf(now());
    if (said.get(docId)?.day === day) return true;
    const there = (await ours(docId)).find((each) => each.day === day);
    const blank = there ? there.blank === true : isBlankWorkbook(digest);
    if (!there) {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const id = `w-${randomBytes(8).toString("hex")}`;
      let kept = false;
      try {
        await fs.copyFile(file, bytesAt(id), fsSync.constants.COPYFILE_EXCL);
        const handle = await fs.open(bytesAt(id), "r+");
        try {
          await handle.sync();
        } finally {
          await handle.close();
        }
        if ((await digestOf(bytesAt(id))) !== digest) return false;
        const { size } = await fs.stat(bytesAt(id));
        await fs.writeFile(wordsAt(id), `${JSON.stringify({ id, doc: docId, name: path.basename(file), at: now(), day, size, sha256: digest, ...(blank ? { blank } : {}) })}\n`, { flag: "wx", mode: 0o600 });
        kept = true;
      } finally {
        if (!kept) await forget(id);
      }
      await prune(id).catch(() => {});
    }
    said.set(docId, { day, blank });
    return true;
  }
  /** Whether workbook `docId` has one to offer now that keep has answered (a blank one of today is its first: there was none before it). */
  const saved = (docId) => said.get(docId)?.blank !== true;

  async function beside(docId, file) {
    const last = await offered(docId);
    if (!last) return null;
    const dir = path.dirname(file);
    const extension = path.extname(file);
    const stem = `${path.basename(file, extension)}${fileWords(BEFORE_FILE)}`;
    const key = (name) => name.normalize("NFC").toLowerCase();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const names = new Set((await fs.readdir(dir)).map(key));
      const name = freeName(stem, extension, (each) => names.has(key(each)));
      const refused = nameRefusal(name);
      if (refused) throw Object.assign(new Error(typeof refused === "string" ? refused : refused.message), { code: "NAME" });
      const target = path.join(dir, name);
      await sweepBeside(target);
      const temp = path.join(dir, `.${name}.${process.pid}.${Date.now()}.${randomBytes(3).toString("hex")}.tmp`);
      try {
        await fs.copyFile(bytesAt(last.id), temp, fsSync.constants.COPYFILE_EXCL);
        if ((await digestOf(temp)) !== last.sha256) throw Object.assign(new Error(`${bytesAt(last.id)} is not what was kept`), { code: "KEPT" });
        await moveNoReplace(temp, target);
        return { name, file: target, at: last.at };
      } catch (error) {
        if (error.code !== "EEXIST") throw error; // (its name taken since the look: another)
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    }
    return null;
  }
  return { keep, beside, list, offered, saved };
}
