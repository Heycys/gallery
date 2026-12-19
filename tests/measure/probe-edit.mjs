import "../unit/workspace-env.mjs";
import fs from "node:fs";
import { closePages, hosts, seeded, studio, textNodeOf } from "./html-put-pages.mjs";

// One edit of a document's words, its write in place shown: node tests/measure/probe-edit.mjs <file> <words in a block> <words typed after them>
const [file, words, typed] = process.argv.slice(2);
const source = fs.readFileSync(file, "utf8");
const s = studio(source, file);
const host = hosts(s).find((each) => each.textContent.includes(words));
if (!host) throw new Error(`no block holds ${words}`);
const node = [...(function* walk(n) { for (const c of n.childNodes) { if (c.nodeType === 3) yield c; else yield* walk(c); } })(host)].find((each) => each.data.includes(words)) ?? textNodeOf(host, seeded());
node.data = node.data.replace(words, words + typed);
const record = s.commit("probe");
console.log(JSON.stringify({ refused: record?.refused, steps: record?.steps, lines: record?.inplace?.lines, whole: record?.whole?.lines, sameView: record?.sameView }));
for (const splice of record?.splices ?? []) console.log(`[${splice.start},${splice.end}) ${JSON.stringify(source.slice(splice.start, splice.end))}\n  => ${JSON.stringify(splice.text)}`);
closePages();
