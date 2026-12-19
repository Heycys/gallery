import "../unit/workspace-env.mjs";
import fs from "node:fs";
import path from "node:path";
import { measure } from "./html-put-pages.mjs";

// The in-place write of Gallery HTML measured on documents (G5 of the unified
// folders): ./html-put-pages.mjs's runs on each file, a line of its summary each.
// Usage: node tests/measure/html-put-measure.mjs [--runs N] [--steps N] [--words N] [--seed N] [--json out.json] <file or folder>…
// (run-corpus.mjs runs it a process a document; html-put-report.mjs makes the tables of its output.)

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const [value] = args.splice(at, 2).slice(1);
  return value;
};
const RUNS = Number(option("--runs", 3));
const STEPS = Number(option("--steps", 8));
const WORDS = Number(option("--words", 40)); // G2: words changed in this many hosts at most a document
const SEED = Number(option("--seed", 20261207));
const JSON_OUT = option("--json", null);
const files = args.flatMap((root) => (fs.statSync(root).isDirectory() ? fs.readdirSync(root).filter((n) => n.endsWith(".html")).sort().map((n) => path.join(root, n)) : [root]));

const all = [];
for (const file of files) {
  const name = `${path.basename(path.dirname(file))}/${path.basename(file)}`;
  const original = fs.readFileSync(file, "utf8");
  let records;
  try {
    records = measure(original, name, { runs: RUNS, steps: STEPS, words: WORDS, annotations: 12, seed: SEED });
  } catch (error) {
    console.log(`${name}: not opened (${error.message})`);
    continue;
  }
  all.push(...records);
  const commits = records.filter((r) => !r.session && !r.error);
  const ok = commits.filter((r) => !r.refused);
  const sum = (list, f) => list.reduce((n, r) => n + f(r), 0);
  const steps = {};
  for (const r of ok) for (const step of r.steps ?? []) steps[step] = (steps[step] ?? 0) + 1;
  const refusals = {};
  for (const r of commits.filter((r) => r.refused)) refusals[r.refused] = (refusals[r.refused] ?? 0) + 1;
  console.log(JSON.stringify({
    doc: name, size: original.length, commits: commits.length, inPlace: ok.length, refusals, steps,
    errors: records.filter((r) => r.error).length,
    sameView: ok.filter((r) => r.sameView).length,
    wholeNotTarget: commits.filter((r) => !r.wholeReopensAsTarget).length,
    lines: { whole: sum(ok, (r) => r.whole.lines), inplace: sum(ok, (r) => r.inplace.lines) },
    bytes: { whole: sum(ok, (r) => r.whole.bytes), inplace: sum(ok, (r) => r.inplace.bytes) },
    untouched: sum(ok, (r) => r.untouched), lostWhole: sum(ok, (r) => r.lostWhole ?? 0), lostInplace: sum(ok, (r) => r.lostInplace ?? 0), suspectInplace: sum(ok, (r) => r.suspectInplace ?? 0),
    lostUncoupled: sum(ok.filter((r) => !/move/i.test(r.op ?? "")), (r) => r.lostUncoupled ?? 0), // block by block (the first review's low 5)
    annotate: (() => {
      const list = ok.filter((r) => r.group === "A");
      return { n: list.length, wholeLines: sum(list, (r) => r.whole.lines), inplaceLines: sum(list, (r) => r.inplace.lines), inplaceMax: Math.max(0, ...list.map((r) => r.inplace.lines)) };
    })(),
    msMax: Math.max(0, ...ok.map((r) => r.ms)), msMedian: ok.length ? ok.map((r) => r.ms).sort((x, y) => x - y)[Math.floor(ok.length / 2)] : 0,
  }));
}
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(all, null, 1));
