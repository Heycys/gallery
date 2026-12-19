import "../unit/workspace-env.mjs";
import fs from "node:fs";
import { withNeededKitTags } from "../../src/render/assets.mjs";
import { mappedView } from "../../src/editor/source/in-place/map.mjs";
// the origin of each character of a view around a place (`node probe-map.mjs <file> <from> <to>`): copied ones as their file offset, made ones as "·".
const [file, from, to] = process.argv.slice(2);
const source = fs.readFileSync(file, "utf8");
const m = mappedView(source, { finish: withNeededKitTags });
let line = "";
for (let i = Number(from); i < Number(to); i++) line += `${JSON.stringify(m.text[i]).slice(1, -1)}${m.origin[i] < 0 ? "·" : `(${m.origin[i]})`} `;
console.log(line);
