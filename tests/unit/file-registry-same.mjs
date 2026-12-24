import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openDisks, playSequence } from "../registry-oracle.mjs";
import { createFileRegistry as createReference } from "../fixtures/registry-reference/file-registry.mjs";

// The FileRegistry says of a folder's files what it said in 0.5.3 (tests/registry-oracle.mjs: one random sequence through both, all
// they answer compared after each step), a few hundred sequences. GALLERY_REGISTRY_SAME=<first seed>:<how many>:<steps> plays others
// (docs/testing.md "The registry held to its reference").

const [first, count, steps] = (process.env.GALLERY_REGISTRY_SAME ?? "").split(":").map(Number);
const FROM = first || 1;
const COUNT = count || 300;
const STEPS = steps || 14;
const AT_ONCE = 24; // (each waits for the disk's own writes most of the time)
// One sequence of a hundred is of about a thousand files, a third of the steps: more files come or changed in a batch than it reads the content of.
const LARGE = { spread: 2400, steps: Math.ceil(STEPS / 3) };

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-registry-same-")));
const close = openDisks();
const started = performance.now();
const counts = {};
let records = 0;
try {
  let next = FROM;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < FROM + COUNT) {
      const seed = next++;
      const done = await playSequence({ seed, steps: STEPS, temporary, between: seed % 3 === 0, ...(seed % 100 === 50 ? LARGE : {}), ...(process.env.GALLERY_REGISTRY_SELF ? { registry: createReference } : {}) });
      records += done.records;
      for (const [what, times] of Object.entries(done.counts)) counts[what] = (counts[what] ?? 0) + times;
    }
  }));
} finally {
  close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log(`file-registry-same: ${COUNT} sequences of ${STEPS} steps (seeds ${FROM} to ${FROM + COUNT - 1}), ${records} files, ${((performance.now() - started) / 1000).toFixed(0)} s: ${Object.entries(counts).map(([what, times]) => `${what} ${times}`).join(", ")}`);
