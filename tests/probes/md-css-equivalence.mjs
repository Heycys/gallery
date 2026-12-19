// Usage: node --max-old-space-size=2048 tests/probes/md-css-equivalence.mjs <old report.css> <new report.css>
//
// A manual probe (the large-Markdown restyle fix): the kit's sibling rules
// rewritten without :has(+ …) and :has(~ …) lay out every case they are about as the old ones did. A page of those
// cases (code blocks, diffs, disclosures, lists, a figure's title and caption, a flowchart's steps; in the flow, a list
// item, a callout, a column, a disclosure, a flowchart's step, a quote, a footnote, a Markdown page's HTML block and
// its Obsidian callouts) drawn twice, with two built stylesheets (public/kit/report.css before and after), and every
// element's box compared, and the flowchart's arrows (::after) by their computed content and clip. The cases the
// rewrite lays out differently on purpose are listed apart (EXPECTED) and printed with their numbers.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";

const [oldCss, newCss] = process.argv.slice(2);
if (!oldCss || !newCss) {
  console.error("Usage: node tests/probes/md-css-equivalence.mjs <old report.css> <new report.css>");
  process.exit(2);
}
const code = (n) => `<div class="doc-code"><pre><code>code ${n}\nline 2</code></pre></div>`;
const titled = (n) => `<div class="doc-code"><div class="doc-code-title">t${n}</div><pre><code>code ${n}</code></pre></div>`;
const diff = (n) => `<div class="doc-diff"><pre><code>diff ${n}</code></pre></div>`;
const details = (n) => `<details class="doc-details"><summary>Details ${n}</summary><div class="doc-details-content"><p>Body ${n}</p></div></details>`;
const open = (n) => `<details class="doc-details" open><summary>Open ${n}</summary><div class="doc-details-content"><p>Body ${n}</p></div></details>`;
// An Obsidian callout as the view draws one since ob-callout-shell (a quote of its type, its title row first).
const callout = (n, fold = "") => `<blockquote data-md-callout="note"${fold ? ` data-md-fold="${fold}"` : ""}><div class="doc-md-callout-title"><span class="doc-md-callout-label">Callout ${n}</span></div><p>Body ${n}</p></blockquote>`;
const list = (tag, n, cls = "") => `<${tag}${cls ? ` class="${cls}"` : ""}><li>${tag} ${n} a</li><li>${tag} ${n} b<ul><li>nested</li></ul></li></${tag}>`;
const flowchart = (n) => `<ol class="doc-flow"><li><strong>Step ${n}.1</strong></li><li><strong>Step ${n}.2</strong></li></ol>`;
const flow = (inner) => `<p>Before</p>${inner}<p>After</p>`;
const CASES = {
  "code+code": flow(code(1) + code(2)),
  "code+diff+code": flow(code(1) + diff(2) + code(3)),
  "titled code pair": flow(titled(1) + titled(2) + code(3)),
  "code, p, code": flow(code(1) + `<p>between</p>` + code(2)),
  "h2+code+code": `<h2>Heading</h2>${code(1)}${code(2)}<p>After</p>`,
  "details x3": flow(details(1) + details(2) + details(3)),
  "details open pair": flow(open(1) + open(2)),
  "ul+ol": flow(list("ul", 1) + list("ol", 2)),
  "ul+todo": flow(list("ul", 1) + list("ul", 2, "doc-todo")),
  "ol+ol+ul": flow(list("ol", 1) + list("ol", 2) + list("ul", 3)),
  "flowchart+ul": flow(flowchart(1) + list("ul", 2)),
  "ul+flowchart": flow(list("ul", 1) + flowchart(2)),
  "flowchart+flowchart": flow(flowchart(1) + flowchart(2)),
  "code pair in li": `<ul><li>item${code(1)}${code(2)}</li><li>next</li></ul>`,
  "details pair in li": `<ul><li>item${details(1)}${details(2)}</li></ul>`,
  "callout block": `<div class="doc-callout"><p>Callout</p>${list("ul", 1)}${list("ol", 2)}${code(1)}${code(2)}${details(1)}${details(2)}<p>end</p></div>`,
  "panel": `<div class="doc-panel"><p>Panel</p>${code(1)}${code(2)}${list("ul", 3)}${list("ol", 4)}</div>`,
  "columns": `<div class="doc-columns"><div class="doc-column">${list("ul", 1)}${list("ul", 2)}${code(1)}${code(2)}</div><div class="doc-column">${details(1)}${details(2)}</div></div>`,
  "in a disclosure": `<details class="doc-details" open><summary>outer</summary><div class="doc-details-content">${list("ul", 1)}${list("ol", 2)}${code(3)}${code(4)}${details(5)}${details(6)}</div></details>`,
  "flowchart step blocks": `<ol class="doc-flow"><li><strong>Step</strong>${code(1)}${code(2)}${details(3)}${details(4)}</li><li><strong>Next</strong></li></ol>`,
  "in a quote": `<blockquote><p>Quote</p>${code(1)}${code(2)}${list("ul", 3)}${list("ol", 4)}${details(5)}${details(6)}</blockquote>`,
  "md html block": `<div class="doc-md-html">${list("ul", 1)}${list("ol", 2)}<details class="doc-details"><summary>a</summary></details><details class="doc-details"><summary>b</summary></details></div>`,
  "footnote": `<div class="doc-md-footnote"><p>Note</p>${list("ul", 1)}${list("ol", 2)}${code(3)}${code(4)}</div>`,
  "callout+details": flow(callout(1) + details(2)),
  "details+callout": flow(details(1) + callout(2)),
  "callout+callout": flow(callout(1, "+") + callout(2)),
  "nested callouts": `<blockquote data-md-callout="tip"><div class="doc-md-callout-title"><span class="doc-md-callout-label">Outer</span></div>${callout(1)}${callout(2)}${details(3)}</blockquote>`,
  "figure title+caption": `<figure class="doc-figure"><h2>Title</h2><figcaption class="doc-figure-caption">Caption alone</figcaption></figure>`,
  "figure h3+caption": `<figure class="doc-figure"><h3>Title</h3><figcaption>Caption alone</figcaption></figure>`,
  "figure script,title,caption": `<figure class="doc-figure"><script></script><h2>Title</h2><figcaption class="doc-figure-caption">Caption</figcaption></figure>`,
  "figure title,caption,drawing": `<figure class="doc-figure"><h2>Title</h2><figcaption class="doc-figure-caption">Caption</figcaption><div>Drawing</div></figure>`,
  "figure title,drawing,caption": `<figure class="doc-figure"><h3>Title</h3><div>Drawing</div><figcaption class="doc-figure-caption">Caption</figcaption></figure>`,
  "figure title,drawing,p,script": `<figure class="doc-figure"><h2>Title</h2><div>Drawing</div><p>More</p><script></script></figure>`,
  "figure drawing,caption,template": `<figure class="doc-figure"><div style="margin: 9px">Drawing</div><figcaption class="doc-figure-caption">Caption</figcaption><template></template></figure>`,
  "figure only": `<figure class="doc-figure"><div>Only</div></figure>`,
  "figure title only": `<figure class="doc-figure"><h2>Only a title</h2></figure>`,
  "flowchart 3": `<ol class="doc-flow"><li><strong>Step 1</strong></li><li><strong>Step 2</strong></li><li><strong>Step 3</strong></li></ol>`,
  "flowchart 1": `<ol class="doc-flow"><li><strong>Only</strong></li></ol>`,
  "list ending in code + list": flow(`<ul><li>a${code(1)}</li></ul>` + list("ol", 2)),
  "list + list starting with code": flow(list("ul", 1) + `<ol><li>${code(2)}</li></ol>`),
  // Laid out differently on purpose (decided on the user's behalf).
  "EXPECTED figure drawing,title,caption": `<figure class="doc-figure"><div>Drawing</div><h2>Title</h2><figcaption class="doc-figure-caption">Caption</figcaption></figure>`,
};
const names = Object.keys(CASES);
const html = (css) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body><main class="doc-page">${names.map((name, index) => `<section data-case="${index}">${CASES[name]}</section>`).join("<hr>")}</main></body></html>`;

const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run"] });
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "md-css-eq-"));
const read = async (file, tag) => {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  const target = path.join(dir, `${tag}.html`);
  await fs.writeFile(target, html(await fs.readFile(file, "utf8")));
  await page.goto(`file:///${target.replace(/\\/g, "/")}`);
  // Each case's boxes relative to its section's top (a case laid out differently moves no other case's numbers).
  const boxes = await page.evaluate(() => [...document.querySelectorAll("main > section")].map((section) => {
    const top = section.getBoundingClientRect().top;
    return [...section.querySelectorAll("*")].map((element) => {
      const box = element.getBoundingClientRect();
      const after = getComputedStyle(element, "::after");
      return `${element.tagName}.${element.className} ${(box.top - top).toFixed(2)} ${box.left.toFixed(2)} ${box.width.toFixed(2)} ${box.height.toFixed(2)} after:${after.content}|${after.clipPath}|${after.display}`;
    });
  }));
  await page.close();
  return boxes;
};
const before = await read(oldCss, "old");
const after = await read(newCss, "new");
let elements = 0;
const report = names.map((name, index) => {
  const a = before[index], b = after[index];
  elements += a.length;
  const differ = a.map((line, at) => (line === b[at] ? null : `   ${line}\n   ${b[at]}`)).filter(Boolean);
  if (a.length !== b.length) differ.push(`   ${a.length} elements, then ${b.length}`);
  return { name, same: differ.length === 0, differ };
});
const unexpected = report.filter((each) => !each.same && !each.name.startsWith("EXPECTED"));
console.log(JSON.stringify({ cases: names.length, elements, same: report.filter((each) => each.same).length, unexpected: unexpected.map((each) => each.name) }));
for (const each of report) if (!each.same) console.log(`${each.name}:\n${each.differ.slice(0, 6).join("\n")}`);
await browser.close();
await fs.rm(dir, { recursive: true, force: true });
process.exitCode = unexpected.length ? 1 : 0;
