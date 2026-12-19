import { rngOf } from "../fixtures/formats/generate.mjs";
import { checkEdit, randomOp, randomText, randomTree } from "../fixtures/json-ops.mjs";
import { jsonOpUnits, wireOp } from "../../src/shared/json-edits.mjs";
import { parseJson } from "../../src/shared/json-tree.mjs";

// The JSON tree's edits, at random (MF-7; docs/testing.md "JSON edits"): random files (tests/fixtures/json-ops.mjs randomTree
// and randomText: every layout, escapes, big numbers, keys written twice, a mark, CRLF) and on each a chain of random edits
// (value, type, key, add, delete, and some to be refused), every one held to checkEdit: the file written reads as exactly the
// tree the edit makes, every byte outside the edit's units as it was, its lines broken as the file breaks them, a refusal for
// the reason the tree gives; each also as the page sends it (wireOp: a key's or a delete's was that holds something its digest,
// MF-7's recheck #1), refused or written alike. Pure (no server, no browser): one process, a few hundred MB at most.
//
//   node --max-old-space-size=2048 tests/probes/json-edit-fuzz.mjs [seed] [files] [edits per file]
//
// Prints the counts (written, unchanged, refused by reason) and exits 1 with the first failure, its seed, file and edit.

const seed = Number(process.argv[2] ?? 1);
const files = Number(process.argv[3] ?? 2000);
const chain = Number(process.argv[4] ?? 10);
const random = rngOf(seed);
const counts = { files: 0, edits: 0, written: 0, same: 0, refused: {} };
const started = Date.now();
for (let file = 0; file < files; file++) {
  let text = randomText(random, randomTree(random, 1 + Math.floor(random() * 4)));
  counts.files++;
  for (let step = 0; step < chain; step++) {
    const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const tree = parseJson(body).value;
    let op = null;
    for (let tries = 0; tries < 6 && !op; tries++) op = randomOp(random, tree);
    if (!op) break;
    let result;
    try {
      result = checkEdit(text, op);
      const sent = wireOp(op);
      if (sent !== op && JSON.stringify(jsonOpUnits(text, sent)) !== JSON.stringify(jsonOpUnits(text, op))) throw new Error(`as sent (its was a digest) not alike: ${JSON.stringify(op).slice(0, 300)}`);
    } catch (error) {
      console.error(`FAIL seed ${seed}, file ${file}, edit ${step}: ${error.message}`);
      process.exit(1);
    }
    counts.edits++;
    if (result.outcome === "written") counts.written++;
    else if (result.outcome === "same") counts.same++;
    else counts.refused[result.reason] = (counts.refused[result.reason] ?? 0) + 1;
    text = result.text;
  }
}
console.log(`seed ${seed}: ${counts.files} files, ${counts.edits} edits in ${Date.now() - started} ms: ${counts.written} written, ${counts.same} unchanged, refused ${JSON.stringify(counts.refused)}; none failed.`);
