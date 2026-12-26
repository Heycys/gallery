// The site's third-party-notices.txt: Gallery's own licence and notices, and the licence of every package whose code the site serves, whole, as
// each package has it. A package without one stops the build: what it says of itself elsewhere is written down here (SAID).
import fs from "node:fs";
import path from "node:path";

// What the browser's half is made of, which this build only copies (release/npm/web, kit, vendor): the workbench, the text surface, the charts, the formulas, the judge of scripts.
const COPIED = ["react", "react-dom", "scheduler", "d3", "katex", "typescript"];
const FAMILIES = ["@codemirror", "@lezer"];
const MIT = (whose) => `MIT License

${whose}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const ISC = (whose) => `ISC License

${whose}

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`;
const SAID = {
  format: MIT("Copyright 2010 - 2013 Sami Samhuri"), // (at the head of its format.js)
  saxes: ISC("Copyright (c) Louis-Dominique Dubeau"), // ("license": "ISC" and the author, in its package.json)
};
const LICENCE = /^(licen[cs]e|copying|unlicense)([.-].*)?$/i;

/** `inputs`: the files the two bundles of the server were made of, from the repository's root. */
export function notices({ root, release, inputs }) {
  const modules = path.join(root, "node_modules");
  const folders = new Map(); // a package's folder -> its package.json
  const add = (folder) => { if (!folders.has(folder)) folders.set(folder, JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"))); };
  for (const file of inputs) {
    const at = /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file.replace(/^[\w-]+:/, ""))?.[0]; // (the innermost: a package may have its own of another)
    if (at && fs.existsSync(path.join(root, at, "package.json"))) add(path.join(root, at));
  }
  for (const name of [...COPIED, ...FAMILIES.flatMap((family) => fs.readdirSync(path.join(modules, family)).map((each) => `${family}/${each}`))]) add(path.join(modules, name));
  const texts = new Map(); // a licence's text -> the packages that have it
  const without = [];
  for (const [folder, { name, version, license }] of [...folders].sort(([, a], [, b]) => (a.name < b.name ? -1 : 1))) {
    const files = fs.readdirSync(folder).filter((each) => LICENCE.test(each) || /^(third-?party|notice)/i.test(each)).sort();
    const has = files.some((each) => LICENCE.test(each));
    if (!has && !SAID[name]) { without.push(`${name} ${version}`); continue; }
    const text = !has ? SAID[name] : files.map((each) => fs.readFileSync(path.join(folder, each), "utf8").replace(/\r\n?/g, "\n").trim()).join("\n\n");
    texts.set(text, (texts.get(text) ?? new Set()).add(`${name} ${version}${typeof license === "string" ? ` (${license})` : ""}`));
  }
  if (without.length) throw new Error(`packages on the site without a licence file: ${without.join(", ")} (src/site/notices.mjs)`);
  const own = (name) => fs.readFileSync(path.join(release, name), "utf8").replace(/\r\n?/g, "\n").trim();
  const line = "=".repeat(78);
  return `${["Gallery, whose site this is:\n\n" + own("LICENSE"), own("THIRD-PARTY-NOTICES.md"), "The packages whose code this site serves, each with its licence.", ...[...texts].map(([text, names]) => `${[...names].join("\n")}\n\n${text}`)].join(`\n\n${line}\n\n`)}\n`;
}
