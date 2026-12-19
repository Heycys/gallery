// Usage: node tests/probes/web-html-put-fuzz.mjs [--seed 1] [--minutes 3] [--pages N] [--edits 8] [--per-text 2] [--only <page>] [--trace] [--out <file.json>]
//
// The fuzz of a plain web page's write-back kernel (MF-5a of the multi-format work;
// src/formats/web-html/projection.mjs and put.mjs; docs/folders.md "Plain HTML"). Not part of kit:check; parse5's reading
// (Chrome's: tests/probes/web-html-chrome.mjs). Page after page, each made from its own seed (the run's --seed and its number:
// `--only <page>` makes that one again, alone, with --trace), by tests/probes/web-html-pages.mjs: made (its grammar, the
// review's namespace confusion, declarative shadow roots, <select>s, siblings by the ten thousand among them), of the review's
// grammar, or a made page or one of the corpus's plain pages (tests/fixtures/formats/) mutated.
// On each: a projection given only when it reads back as written (`stable`), held to the rules of what it must not hold
// (tests/unit/fixtures/web-html-judge.mjs leftovers), its texts as a browser's DOM of it holds them (the judge's chromeTexts:
// a declarative shadow root attached) the table; then --edits lists of the corpus kit's hard places
// (tests/unit/format-corpus-kit.mjs unitEdits and byteEdits) and --per-text random edits of every text and the title (and of
// every picture's and link's address, MF-11: its tables held to the judge's chromeElements as the texts' are), each
// planned (planTextEdit) and judged apart from the planner (judgePlan: the bytes outside the text, the references in it,
// the page parsed again, the line endings): written correctly, refused, or corrupt. A corrupt one is printed with its page's
// number and the operation, its page kept in the system's temporary folder, and the run exits with 1; so does a projection
// that holds what it must not. Prints the three rates, the refusals by code, the pages and the time.
import "../unit/workspace-env.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { strictText } from "../../src/core/formats.mjs";
import { projectPage } from "../../src/formats/web-html/projection.mjs";
import { REFUSALS, planTextEdit } from "../../src/formats/web-html/put.mjs";
import { createTally } from "../unit/format-corpus-kit.mjs";
import { chromeElements, chromeTexts, judgePlan, leftovers, operationsFor } from "../unit/fixtures/web-html-judge.mjs";
import { pageOf, seedOf } from "./web-html-pages.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const seed = Number(flag("--seed", 1));
const minutes = Number(flag("--minutes", 3));
const pages = flag("--pages", null) === null ? Infinity : Number(flag("--pages", 0));
const editLists = Number(flag("--edits", 8));
const perText = Number(flag("--per-text", 2));
const only = flag("--only", null) === null ? null : Number(flag("--only", 0));
const trace = process.argv.includes("--trace") || only !== null;
const out = flag("--out", null);

// ---------- the run ----------
const tally = createTally();
const reasons = {};
const byKind = { made: createTally(), review: createTally(), mutated: createTally() };
const problems = [];
const started = Date.now();
const kept = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-web-html-fuzz-"));
let count = 0;
let operations = 0;
let projectionFailures = 0;
let stable = 0;
let readable = 0;
const pageReasons = {};
let editableTexts = 0;
let allTexts = 0;
const deadline = started + minutes * 60_000;
for (let page = only ?? 0; only !== null ? page === only : page < pages && Date.now() < deadline; page++) {
  const { bytes, kind } = pageOf(seed, page);
  count++;
  // The projection: given only when it reads back as written, nothing it must not hold, a browser's texts of it the table.
  const projection = projectPage(bytes);
  if (projection.ok) readable++;
  const pageReason = projection.ok ? projection.page : projection.reason;
  if (pageReason) pageReasons[pageReason] = (pageReasons[pageReason] ?? 0) + 1;
  if (projection.ok && projection.html !== null && !projection.stable) {
    projectionFailures++;
    problems.push({ page, kind: "projection", why: "a projection given that does not read back as written" });
  }
  if (projection.ok && projection.html !== null) {
    const left = leftovers(projection.html);
    if (left.length) {
      projectionFailures++;
      problems.push({ page, kind: "projection", why: left.slice(0, 5).join(", ") });
    }
    if (projection.stable) {
      stable++;
      const again = chromeTexts(projection.html);
      if (again.length !== projection.texts.length || again.some((hash, index) => hash !== projection.texts[index].hash)) {
        projectionFailures++;
        problems.push({ page, kind: "table", why: `the projection counted again: ${again.length} texts / ${projection.texts.length}` });
      }
      // Its pictures and links (MF-11) as a browser's DOM of it holds them: the elements' tables.
      const elements = chromeElements(projection.html);
      for (const kind of ["image", "link"]) {
        const rows = projection[kind === "image" ? "images" : "links"];
        if (elements[kind].length !== rows.length || elements[kind].some((hash, index) => hash !== rows[index].hash)) {
          projectionFailures++;
          problems.push({ page, kind: "table", why: `the projection's ${kind}s counted again: ${elements[kind].length} / ${rows.length}` });
        }
      }
    }
    allTexts += projection.texts.length;
    editableTexts += projection.texts.filter((each) => each.editable).length;
  }
  let input;
  try {
    input = strictText(bytes);
  } catch {
    input = bytes;
  }
  for (const op of operationsFor(bytes, { seed: seedOf(seed, page, 2), count: editLists, perText })) {
    operations++;
    let made;
    try {
      made = planTextEdit(input, op, { settled: true });
    } catch (error) {
      made = null;
      problems.push({ page, kind: "threw", why: error.stack.split("\n").slice(0, 3).join(" | "), op });
    }
    if (made?.refused) {
      const code = made.refused[0].reason;
      reasons[code] = (reasons[code] ?? 0) + 1;
      if (!(code in REFUSALS)) problems.push({ page, kind: "code", why: `an unknown code ${code}` });
    }
    let verdict;
    try {
      verdict = made ? judgePlan(bytes, op, made) : { outcome: "corrupt", why: "the planner threw" };
    } catch (error) {
      verdict = { outcome: "corrupt", why: `the judge threw: ${error.message}` };
    }
    const label = `page ${page} ${JSON.stringify(op).slice(0, 300)}`;
    tally.add({ id: `page-${page}`, format: "html" }, verdict, label);
    byKind[kind].add({ id: `page-${page}`, format: "html" }, verdict, label);
    if (verdict.outcome === "corrupt") {
      const file = path.join(kept, `page-${seed}-${page}.html`);
      fs.writeFileSync(file, bytes);
      problems.push({ page, kind: "corrupt", why: verdict.why, op, file });
    }
    if (trace) console.log(`page ${page} ${verdict.outcome}${made?.refused ? ` ${made.refused[0].reason}` : ""} ${JSON.stringify(op).slice(0, 160)}${verdict.why ? ` -- ${verdict.why}` : ""}`);
  }
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(`web-html put fuzz: seed ${seed}, ${count} pages (${seconds} s), ${operations} operations`);
console.log(tally.line());
console.log(`  made pages:    ${byKind.made.line().trim()}`);
console.log(`  review's:      ${byKind.review.line().trim()}`);
console.log(`  mutated pages: ${byKind.mutated.line().trim()}`);
console.log(`  refused by code: ${Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([code, n]) => `${code} ${n}`).join(", ")}`);
console.log(`  projections: ${readable} of ${count} pages read (UTF-8, small, no Gallery format), ${stable} of them stable; pages none of whose words edit: ${Object.entries(pageReasons).map(([code, n]) => `${code} ${n}`).join(", ") || "none"}; ${editableTexts} of ${allTexts} texts edit; problems of the projection ${projectionFailures}`);
for (const problem of problems.slice(0, 20)) console.log(`  ${problem.kind} on page ${problem.page}: ${problem.why}${problem.op ? ` ${JSON.stringify(problem.op).slice(0, 200)}` : ""}${problem.file ? ` (${problem.file}; --seed ${seed} --only ${problem.page})` : ""}`);
if (out) fs.writeFileSync(out, JSON.stringify({ seed, pages: count, seconds: Number(seconds), operations, counts: tally.counts(), made: byKind.made.counts(), review: byKind.review.counts(), mutated: byKind.mutated.counts(), reasons, readable, stable, pageReasons, editableTexts, allTexts, problems }, null, 2));
if (!problems.length) fs.rmSync(kept, { recursive: true, force: true });
process.exitCode = problems.length ? 1 : 0;
