// Preloaded into a run of `gallery block try` by tests/unit/component-try.mjs (node --import, the command's process alone): someone
// else's write made at a known moment, not raced. The command reads the document (TRY_MEANWHILE_FILE) with fs.promises.readFile
// before the gesture and once each step's write is saved (src/cli/component-try.mjs trial); the first read that would find the file
// changed since the command first read it (the drag's write, saved and heard by its page) waits first: TRY_MEANWHILE_MARK is made,
// and the read goes on once the test has taken it away (60 s at most), whatever the test did meanwhile (wrote the file, stopped the
// server) read with it. Once only; nothing else of the command changes. A 5 ms watch of the file raced the command's read there,
// and lost on a busy machine (2026-12-15: the command read the file 30 to 130 ms after the drag's write).
import fs from "node:fs";
import path from "node:path";
import { isMainThread } from "node:worker_threads";

const file = process.env.TRY_MEANWHILE_FILE ? path.resolve(process.env.TRY_MEANWHILE_FILE) : null;
const mark = process.env.TRY_MEANWHILE_MARK;
if (file && mark && isMainThread) {
  const read = fs.promises.readFile;
  let first = null; // the file as the command first read it
  let waited = false;
  fs.promises.readFile = async function readFile(at, ...rest) {
    if (!waited && typeof at === "string" && path.resolve(at) === file) {
      const now = await read.call(this, at, "utf8").catch(() => null);
      if (first === null) first = now;
      else if (now !== null && now !== first) {
        waited = true;
        fs.writeFileSync(mark, "");
        for (const end = Date.now() + 60_000; fs.existsSync(mark) && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    return read.call(this, at, ...rest);
  };
}
