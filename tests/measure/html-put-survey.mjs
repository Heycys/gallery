import "../unit/workspace-env.mjs";
import fs from "node:fs";
import path from "node:path";
import { shownSource } from "../../src/editor/source/natural.mjs";
import { withNeededKitTags } from "../../src/render/assets.mjs";
import { mappedView } from "../../src/editor/source/in-place/map.mjs";

// The corpus surveyed: for each document of the corpus, how natural it is (the rules naturalize applies), and whether the
// origin map makes the view (mappedView's text = shownSource's; every copied character the file's).
const roots = process.argv.slice(2);
const files = roots.flatMap((root) => (fs.statSync(root).isDirectory() ? fs.readdirSync(root).filter((n) => n.endsWith(".html")).map((n) => path.join(root, n)) : [root]));
for (const file of files) {
  const source = fs.readFileSync(file, "utf8");
  const t0 = performance.now();
  const shown = shownSource(source, { finish: withNeededKitTags });
  const t1 = performance.now();
  const mapped = mappedView(source, { finish: withNeededKitTags });
  const t2 = performance.now();
  let bad = 0;
  for (let i = 0; i < mapped.text.length; i++) if (mapped.origin[i] >= 0 && source[mapped.origin[i]] !== mapped.text[i]) bad++;
  const synthetic = mapped.origin.reduce((n, o) => n + (o < 0 ? 1 : 0), 0);
  const rules = {};
  for (const change of shown.changes) rules[change.rule] = (rules[change.rule] ?? 0) + 1;
  console.log(JSON.stringify({
    doc: path.basename(path.dirname(file)) + "/" + path.basename(file),
    bytes: source.length,
    changes: shown.changes.length,
    sameAsFile: shown.text === source,
    mapOk: mapped.text === shown.text && bad === 0,
    synthetic,
    ms: { shown: Math.round(t1 - t0), map: Math.round(t2 - t1) },
    rules,
  }));
}
