// Usage: node tests/probes/web-html-chrome.mjs [--seed 8] [--minutes 3] [--pages N] [--set random|corpus] [--edits 4] [--per-text 2] [--only <page>] [--out <file.json>]
//
// A plain web page's write-back kernel (MF-5a; src/formats/web-html/projection.mjs and put.mjs; docs/folders.md "Plain HTML")
// held to Chrome itself (the review of 2026-12-10's idea: its judge found what parse5's reading of the same pages could not, a
// <select> Chrome parses by the customizable select's rules, a declarative shadow root joining two texts). Not part of
// kit:check and not of the fuzz (tests/probes/web-html-put-fuzz.mjs, parse5's reading, no browser): run it by hand where a
// Chrome or an Edge is (findBrowser: GALLERY_BROWSER, else the usual places); docs/testing.md "The formats corpus".
// Pages: --set random (default) those of tests/probes/web-html-pages.mjs, page after page of --seed, as the fuzz makes them;
// --set corpus the corpus's plain pages (tests/fixtures/formats/). Each page is served to Chrome as the response of one
// address (request interception: nothing else loads, a policy of default-src 'none' runs none of its scripts) and its DOM
// read back flat (template contents and shadow roots marked apart). On each:
//   - its projection, where one is given: in Chrome's DOM nothing that runs, loads or leaves (a <script>, a plug-in, <base>,
//     a <meta http-equiv> but content-type, a <link> but a style sheet, SVG's animations, an on… attribute, a script address,
//     srcdoc, action, formaction, ping, nonce, contenteditable, an iframe's src), and the texts it counts by the table's rule
//     (never a template's content, a <script>'s, an HTML <select>'s, a shadow root's) the table, hash for hash;
//   - each operation (--edits lists of the corpus kit's hard places and --per-text random edits of every text and the title,
//     as the fuzz), planned (planTextEdit) and, when written, the file before and after read by Chrome: the same document's
//     mode, and one text changed from the operation's `before` to its `after` (or a longer text holding them, its neighbours
//     joined), nothing else; parse5's judge (judgePlan) besides.
// A difference is printed with its page and operation, the page kept in the system's temporary folder, and the run exits
// with 1. Prints Chrome's three rates, parse5's, the refusals by code and the time.
import "../unit/workspace-env.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { applyTextPlan, strictText } from "../../src/core/formats.mjs";
import { projectPage, textHash } from "../../src/formats/web-html/projection.mjs";
import { planTextEdit } from "../../src/formats/web-html/put.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { createTally } from "../unit/format-corpus-kit.mjs";
import { judgePlan, operationsFor } from "../unit/fixtures/web-html-judge.mjs";
import { CORPUS, pageOf, seedOf } from "./web-html-pages.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const seed = Number(flag("--seed", 8));
const minutes = Number(flag("--minutes", 3));
const pages = flag("--pages", null) === null ? Infinity : Number(flag("--pages", 0));
const set = flag("--set", "random");
const editLists = Number(flag("--edits", 4));
const perText = Number(flag("--per-text", 2));
const only = flag("--only", null) === null ? null : Number(flag("--only", 0));
const out = flag("--out", null);

// ---------- Chrome ----------
const ADDRESS = "http://judge.test/page";
// Runs in the page: its DOM in document order as a flat list, template contents ("C") and shadow roots ("S") marked, each text
// marked counted or not by the table's rule; adjacent texts joined (Chrome splits a text past 65,536 characters).
const WALK = `(() => {
  const H = "http://www.w3.org/1999/xhtml";
  const out = [];
  const walk = (parent, counted) => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3) {
        const last = out[out.length - 1];
        if (last && last[0] === "t") last[1] += node.data;
        else out.push(["t", node.data, counted]);
      } else if (node.nodeType === 8) out.push(["c", node.data]);
      else if (node.nodeType === 10) out.push(["d", node.name, node.publicId, node.systemId]);
      else if (node.nodeType === 4) out.push(["cdata", node.data]);
      else if (node.nodeType === 7) out.push(["pi", node.target, node.data]);
      else if (node.nodeType === 1) {
        out.push(["e", node.namespaceURI, node.localName, Array.from(node.attributes, (attr) => [attr.namespaceURI, attr.localName, attr.value])]);
        if (node.shadowRoot) { out.push(["S", node.shadowRoot.mode]); walk(node.shadowRoot, false); out.push(["/S"]); }
        if (node.localName === "template" && node.namespaceURI === H) { out.push(["C"]); walk(node.content, false); out.push(["/C"]); }
        walk(node, counted && node.localName !== "script" && !(node.localName === "select" && node.namespaceURI === H));
        out.push(["/"]);
      }
    }
  };
  walk(document, true);
  return { mode: document.compatMode, out };
})()`;

async function launch() {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-web-html-chrome-"));
  const browser = await puppeteer.launch({ executablePath, headless: true, pipe: true, userDataDir: profile, args: ["--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-sync", "--disable-component-update"] });
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  let body = Buffer.alloc(0);
  page.on("request", (request) => {
    if (request.url() === ADDRESS && request.isNavigationRequest()) request.respond({ status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Cache-Control": "no-store" }, body }).catch(() => {});
    else request.abort().catch(() => {});
  });
  page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
  // The DOM Chrome builds of `text` (a string, its byte-order mark kept), or null when it could not be read (a page that
  // refreshes itself away three times).
  const tree = async (text) => {
    body = Buffer.from(text, "utf8");
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await page.goto(ADDRESS, { waitUntil: "domcontentloaded", timeout: 60000 });
        return await page.evaluate(WALK);
      } catch {
        // navigated away while read (a <meta http-equiv="refresh"> of the file): again
      }
    }
    return null;
  };
  const close = async () => {
    await browser.close();
    fs.rmSync(profile, { recursive: true, force: true });
  };
  return { tree, close };
}

// ---------- the checks ----------
const HTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";
function projectionProblems(read, projection) {
  const found = [];
  for (const entry of read.out) {
    if (entry[0] !== "e") continue;
    const [, namespace, name, attrs] = entry;
    if (name === "script") found.push("script");
    if (namespace === HTML && ["object", "embed", "applet", "base", "portal", "fencedframe"].includes(name)) found.push(name);
    if (namespace === HTML && name === "meta" && attrs.some(([, local, value]) => local === "http-equiv" && value.trim().toLowerCase() !== "content-type")) found.push("meta http-equiv");
    if (namespace === HTML && name === "link" && !attrs.some(([, local, value]) => local === "rel" && /^\s*(?:(?:alternate\s+)?stylesheet|stylesheet\s+alternate)\s*$/i.test(value))) found.push("link");
    if (namespace === SVG && /^(animate|set|animatemotion|animatetransform|animatecolor)$/i.test(name)) found.push(`svg ${name}`);
    for (const [, local, value] of attrs) {
      let squeezed = value.replace(/[\t\n\r]/g, "");
      while (squeezed && squeezed.charCodeAt(0) <= 0x20) squeezed = squeezed.slice(1);
      squeezed = squeezed.toLowerCase();
      if (/^on/i.test(local)) found.push(`${name}[${local}]`);
      if (squeezed.startsWith("javascript:") || squeezed.startsWith("vbscript:")) found.push(`${name}[${local}]=script address`);
      if (/^(srcdoc|action|formaction|ping|nonce|contenteditable)$/i.test(local)) found.push(`${name}[${local}]`);
      if (local === "src" && (name === "iframe" || name === "frame")) found.push(`${name}[src]`);
    }
  }
  const counted = read.out.filter((entry) => entry[0] === "t" && entry[2]).map((entry) => textHash(entry[1]));
  const table = projection.texts.map((each) => each.hash);
  let table1 = null;
  if (counted.length !== table.length) table1 = `Chrome counts ${counted.length} texts, the table ${table.length}`;
  else {
    const at = counted.findIndex((hash, index) => hash !== table[index]);
    if (at >= 0) table1 = `text ${at}: Chrome's ${counted[at]}, the table's ${table[at]}`;
  }
  return { found, table: table1 };
}

// Whether Chrome's DOM `after` of the file written is `before`'s with the words of operation `op` alone changed: null, else why not.
function changeProblem(before, after, op) {
  if (before.mode !== after.mode) return `the mode ${before.mode} -> ${after.mode}`;
  const a = before.out;
  const b = after.out;
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  let start = 0;
  while (start < a.length && start < b.length && same(a[start], b[start])) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && same(a[a.length - 1 - end], b[b.length - 1 - end])) end++;
  const was = a.slice(start, a.length - end);
  const now = b.slice(start, b.length - end);
  const words = (part) => (part.length === 1 && part[0][0] === "t" ? part[0][1] : part.length === 0 ? "" : null);
  const oldWords = words(was);
  const newWords = words(now);
  if (oldWords === null || newWords === null) return `the tree changed past one text: ${JSON.stringify(was).slice(0, 160)} -> ${JSON.stringify(now).slice(0, 160)}`;
  if (!was.length && !now.length) return op.before === op.after ? null : "Chrome sees no change";
  if (oldWords === op.before && newWords === op.after) return null;
  // the text is part of a longer one in Chrome's DOM (its neighbours joined): the words changed within it
  for (let at = oldWords.indexOf(op.before); at >= 0 && op.before.length; at = oldWords.indexOf(op.before, at + 1)) {
    if (newWords === oldWords.slice(0, at) + op.after + oldWords.slice(at + op.before.length)) return null;
  }
  return `the text changed is ${JSON.stringify(oldWords.slice(0, 60))} -> ${JSON.stringify(newWords.slice(0, 60))}, the reader's ${JSON.stringify(op.before.slice(0, 60))} -> ${JSON.stringify(op.after.slice(0, 60))}`;
}

// ---------- the run ----------
const chrome = await launch();
const tally = createTally();
const parse5Tally = createTally();
const reasons = {};
const problems = [];
const kept = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-web-html-chrome-pages-"));
const started = Date.now();
const deadline = started + minutes * 60_000;
let count = 0;
let operations = 0;
let written = 0;
let projections = 0;
let unread = 0;
const keep = (label, bytes) => {
  const file = path.join(kept, `${label}.html`);
  fs.writeFileSync(file, bytes);
  return file;
};
const list = set === "corpus" ? CORPUS.map((sample, index) => ({ label: sample.id.replace(/[\\/]/g, "_"), number: index, bytes: Buffer.from(sample.bytes) })) : null;
try {
  for (let number = only ?? 0; ; number++) {
    if (only !== null && number !== only) break;
    if (list ? number >= list.length : number >= pages || Date.now() >= deadline) break;
    const { bytes, label } = list ? list[number] : { bytes: pageOf(seed, number).bytes, label: `page-${seed}-${number}` };
    count++;
    const projection = projectPage(bytes);
    if (projection.ok && projection.html !== null) {
      projections++;
      const read = await chrome.tree(projection.html);
      if (!read) unread++;
      else {
        const { found, table } = projectionProblems(read, projection);
        if (found.length) problems.push({ label, kind: "projection", why: found.slice(0, 5).join(", "), file: keep(label, bytes) });
        if (table) problems.push({ label, kind: "table", why: table, file: keep(label, bytes) });
      }
    }
    let input;
    try {
      input = strictText(bytes);
    } catch {
      input = bytes;
    }
    let before;
    for (const op of operationsFor(bytes, { seed: seedOf(seed, number, 2), count: editLists, perText })) {
      operations++;
      const made = planTextEdit(input, op, { settled: true });
      if (made.refused) reasons[made.refused[0].reason] = (reasons[made.refused[0].reason] ?? 0) + 1;
      const theirs = judgePlan(bytes, op, made);
      parse5Tally.add({ id: label, format: "html" }, theirs, `${label} ${JSON.stringify(op).slice(0, 200)}`);
      let verdict;
      if (made.refused) verdict = { outcome: "refused", why: made.refused[0].reason };
      else if (!made.edits.length) verdict = { outcome: "correct", why: "" };
      else {
        written++;
        before ??= await chrome.tree(input);
        const after = await chrome.tree(applyTextPlan(input, made));
        if (!before || !after) {
          unread++;
          verdict = { outcome: "refused", why: "Chrome could not read it" };
        } else {
          const why = changeProblem(before, after, op);
          verdict = why ? { outcome: "corrupt", why } : { outcome: "correct", why: "" };
        }
      }
      tally.add({ id: label, format: "html" }, verdict, `${label} ${JSON.stringify(op).slice(0, 200)}`);
      if (verdict.outcome === "corrupt" || theirs.outcome === "corrupt") problems.push({ label, kind: verdict.outcome === "corrupt" ? "corrupt in Chrome" : "corrupt by parse5's judge", why: verdict.outcome === "corrupt" ? verdict.why : theirs.why, op, file: keep(label, bytes) });
    }
  }
} finally {
  await chrome.close();
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(`web-html Chrome probe: ${set === "corpus" ? "the corpus" : `seed ${seed}`}, ${count} pages (${seconds} s), ${operations} operations, ${written} written and read by Chrome before and after`);
console.log(`  Chrome: ${tally.line().trim()}`);
console.log(`  parse5's judge: ${parse5Tally.line().trim()}`);
console.log(`  refused by code: ${Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([code, n]) => `${code} ${n}`).join(", ")}`);
console.log(`  projections read by Chrome: ${projections}${unread ? `; not read (refreshed away) ${unread}` : ""}; problems ${problems.length}`);
for (const problem of problems.slice(0, 30)) console.log(`  ${problem.kind} on ${problem.label}: ${problem.why}${problem.op ? ` ${JSON.stringify(problem.op).slice(0, 200)}` : ""}${problem.file ? ` (${problem.file})` : ""}`);
if (out) fs.writeFileSync(out, JSON.stringify({ set, seed, pages: count, seconds: Number(seconds), operations, written, chrome: tally.counts(), parse5: parse5Tally.counts(), reasons, projections, unread, problems }, null, 2));
if (!problems.length) fs.rmSync(kept, { recursive: true, force: true });
process.exitCode = problems.length ? 1 : 0;
