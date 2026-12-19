import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkFinished, letTokenizersGo, tokenizersLetGo } from "../../src/formats/markdown/micromark-light.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { renderView } from "../../src/formats/markdown/render.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

// The tokenizers micromark is done with let go (src/formats/markdown/micromark-light.mjs, md-parse-bound 2026-12-12; docs/folders.md
// "A large file"): installed on this micromark (4.0.3, the one it was made against: another is looked at again), every document
// of a corpus (samples of every kind of content, generated ones, random ones, the repository's own Markdown) read into the same
// tree and the same view with and without, each finished tokenizer's slices of every token of its events compared with
// micromark's own as it is let go; and a list of 1 MB read within a heap of 200 MB, which it is not without.

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const micromarkVersion = JSON.parse(fs.readFileSync(new URL("package.json", import.meta.resolve("micromark")), "utf8")).version;
assert.equal(micromarkVersion, "4.0.3", "micromark-light.mjs copies micromark 4.0.3's slices and hooks its parser: read it again for another");
assert.ok(tokenizersLetGo(), "installed: the check it runs as it loads passed");

let seed = 20261212;
const random = (n) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % Math.max(1, n);
};
const pick = (list) => list[random(list.length)];
const word = () => pick(["词", "word ", " ", "中文，标点。", "*em*", "**strong**", "~~del~~", "`code`", "[link](https://a.example)", "[ref][r]", "![img](p.png)", "\\*", "&amp;", "[^1]", "  \n", "\t", "[[wiki]]", "*", "_", "[", "](u)", "$x$", "https://www.example.com/x", "<kbd>k</kbd>"]);
const inline = () => Array.from({ length: 1 + random(10) }, word).join("").trim() || "x";
const block = (depth = 0) => {
  const r = random(13);
  if (r < 4 || depth > 6) return inline();
  if (r === 4) return `${"#".repeat(1 + random(4))} ${inline()}`;
  if (r === 5) return block(depth + 1).split("\n").map((l, i) => (i === 0 ? "- " : "  ") + l).join("\n");
  if (r === 6) return block(depth + 1).split("\n").map((l) => `> ${l}`).join("\n");
  if (r === 7) return `| ${inline().replaceAll("|", "\\|")} | b |\n| - | :-: |\n| 1\t2 | ${inline().replaceAll("|", "\\|")} |`;
  if (r === 8) return `1. ${inline()}\n2. ${inline()}\n\n   ${inline()}`;
  if (r === 9) return "```js\nconst x = 1;\n\tindented\n```";
  if (r === 10) return `<div>\n${inline()}\n</div>`;
  if (r === 11) return `Setext ${inline()}\n${pick(["===", "---"])}`;
  return `    code ${inline()}`;
};
const corpus = [
  "# T\n\nA *b* **c** [d](e \"f\") `g` <h>\n\n- i\n  - j\n\n> k\n> l\n\n| m | n |\n| - | - |\n| o\tp | q |\n\n```js\nr\n```\n\n[s]: t\n[s]\n",
  "a\r\nb\tc\r\n\r\n1. d\r\n2. e\r\n\r\n\t> f\r\n",
  "﻿---\ntitle: x\n---\n\nx  \ny\\\nz &amp; &#123; ~~w~~ www.example.com\n\nSetext\n===\n\n[^1]: note\n\n    more\n",
  markdownOfSize(120_000),
  Array.from({ length: 3000 }, (_, i) => `- item ${i}`).join("\n"),
  `| a | b |\n| - | - |\n${Array.from({ length: 2000 }, (_, i) => `| ${i} | **c** ${i} |`).join("\n")}`,
  ...Array.from({ length: 400 }, () => Array.from({ length: 1 + random(6) }, () => block()).join("\n\n") + "\n\n[r]: https://r.example\n\n[^1]: n\n"),
];
const walk = (dir, out) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.md$/i.test(entry.name) && fs.statSync(full).size <= 300_000) out.push(full);
  }
  return out;
};
const files = [...walk(path.join(projectRoot, "docs"), []), ...walk(path.join(projectRoot, "skills"), [])];
const options = { doc: "abcd1234", name: "note.md", dialect: { wikilinks: true } };
const read = (text) => {
  const parsed = parseMarkdown(text);
  return [JSON.stringify(parsed.tree), renderView(parsed, options).text];
};
checkFinished(true);
let documents = 0;
try {
  for (const [label, text] of [...corpus.map((text, index) => [`corpus ${index}`, text]), ...files.map((file) => [file, fs.readFileSync(file, "utf8")])]) {
    letTokenizersGo(false);
    const [tree, page] = read(text);
    letTokenizersGo(true);
    const [lightTree, lightPage] = read(text);
    assert.equal(lightTree, tree, `${label}: the same tree`);
    assert.equal(lightPage, page, `${label}: the same view`);
    documents++;
  }
} finally {
  checkFinished(false);
  letTokenizersGo(true);
}

// A list of 1 MB read within a heap of 200 MB: whole, which micromark's own tokenizers kept to the end of the parse do not fit.
const CHILD = `
const [root, on] = process.argv.slice(1);
const light = await import(new URL("src/formats/markdown/micromark-light.mjs", root).href);
const { parseTree } = await import(new URL("src/formats/markdown/parse.mjs", root).href);
light.letTokenizersGo(on === "1");
const n = 1024 * 1024;
const text = Array.from({ length: Math.ceil(n / 40) }, (_, i) => "- item number " + i + " with a few more words").join("\\n").slice(0, n);
console.log(JSON.stringify({ items: parseTree(text).children[0].children.length }));
`;
const heapRun = (on) => spawnSync(process.execPath, ["--max-old-space-size=200", "--input-type=module", "-e", CHILD, `${pathToFileURL(projectRoot).href}/`, on], { encoding: "utf8", timeout: 120000 });
const light = heapRun("1");
assert.equal(light.status, 0, `a list of 1 MB within 200 MB, tokenizers let go (${light.status}: ${light.stderr.slice(-300)})`);
assert.ok(JSON.parse(light.stdout.trim()).items > 25000, "its items all read");
const whole = heapRun("0");
assert.notEqual(whole.status, 0, "micromark's own tokenizers kept: past 200 MB (if this passes, the measure no longer tells the two apart)");

console.log(`markdown-light: ${documents} documents (${files.length} of the repository's) the same tree and view with the tokenizers let go, every slice compared; a list of 1 MB within a heap of 200 MB`);
