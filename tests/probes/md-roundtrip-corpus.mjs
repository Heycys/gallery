// Usage: node --max-old-space-size=2048 tests/probes/md-roundtrip-corpus.mjs [--readmes 99] [--max-kb 40] [--vault] [--files <a.md,b.md>] [--dir <folder>] [--out <file.json>]
//        node --max-old-space-size=2048 tests/probes/md-roundtrip-corpus.mjs --measure [--kinds mixed,tables,features] [--sizes 16,64,128,256,512,1024] [--runs 3] [--files <a.md,b.md>]
//
// The round trip's gate on real Markdown (T5's L6a; docs/folders.md "Converting"; the unit tests/unit/md-roundtrip.mjs holds the
// same three checks on tests/fixtures/markdown-lossless): each file converted into a Gallery document (the conversion worker's job,
// convertInWorker, run in this process) and that written back into Markdown (转换为 › Markdown), then (1) what the conversion says
// it loses (its counts, the third check's `structure` among them), (2) the two Markdown files read as the conversion reads Markdown
// (markdown-roundtrip.mjs roundtripDiffs), (3) the pieces kept byte for byte (missingPieces). Writes nothing but --out; not part
// of kit:check.
//
// The corpus: the README.md of up to --readmes packages in node_modules (each up to --max-kb KB, sampled by a hash of its path, the
// same on every run; the main checkout's node_modules, also when run from a worktree), --files and each .md of --dir besides. A
// folder of GitHub's (--vault: an Obsidian vault too).
//
// --measure: what the third check (roundtripCheck: the Markdown written back and both read) adds to a conversion
// (markdownGallery alone), on Markdown generated at --sizes KB (UTF-8 bytes, within a section) of --kinds: `mixed`
// (tests/fixtures/formats/generate.mjs markdownOfSize: headings, paragraphs, lists, tasks, tables, code, quotes, links), `tables`
// (denseTablesOfSize: tables of 12 rows one after another), `features` (the files of tests/fixtures/markdown-lossless/features
// one after another, again and again: footnotes, front matter, alerts, HTML, formulas…); and on --files: the median of --runs,
// after one run to warm up.
import "../unit/workspace-env.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { convertInWorker, roundtripCheck } from "../../src/transfer/convert/documents.mjs";
import { markdownGallery } from "../../src/transfer/convert/markdown-gallery.mjs";
import { exactPieces, missingPieces, roundtripDiffs } from "../../src/transfer/convert/markdown-roundtrip.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { denseTablesOfSize, markdownOfSize } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const inWorktree = /[\\/]\.claude[\\/]worktrees[\\/]/.test(projectRoot);
const repo = inWorktree ? path.resolve(projectRoot, "..", "..", "..") : projectRoot;
const GITHUB = { obsidian: false, wikilinks: false, breaks: false };
const VAULT = { obsidian: true, wikilinks: true, breaks: false };
const extra = (flag("--files", "") ?? "").split(",").filter(Boolean).map((file) => path.resolve(file));
const dir = flag("--dir", null);
if (dir) for (const name of fs.readdirSync(dir)) if (/\.md$/i.test(name)) extra.push(path.join(dir, name));
const hashOf = (text) => createHash("sha1").update(text).digest("hex");
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const placeOf = (file) => makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: "0" });

if (process.argv.includes("--measure")) await measure();
else await gate();

// ---------- the gate ----------

function readmes(count, maxBytes) {
  const modules = path.join(repo, "node_modules");
  const dirs = [];
  const packages = (at) => {
    let entries = [];
    try {
      entries = fs.readdirSync(at, { withFileTypes: true });
    } catch {
      return [];
    }
    const out = [];
    for (const entry of entries) {
      if ((!entry.isDirectory() && !entry.isSymbolicLink()) || entry.name.startsWith(".")) continue;
      const full = path.join(at, entry.name);
      if (entry.name.startsWith("@")) for (const inner of fs.readdirSync(full)) out.push(path.join(full, inner));
      else out.push(full);
    }
    return out;
  };
  dirs.push(...packages(modules));
  for (const each of [...dirs]) dirs.push(...packages(path.join(each, "node_modules")));
  const seen = new Set();
  const found = [];
  for (const each of dirs) {
    let names = [];
    try {
      names = fs.readdirSync(each);
    } catch {
      continue;
    }
    const name = names.find((one) => /^readme\.(md|markdown)$/i.test(one));
    if (!name) continue;
    const file = path.join(each, name);
    const bytes = fs.readFileSync(file);
    if (bytes.length > maxBytes || bytes.length === 0) continue;
    const key = hashOf(bytes);
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(file);
  }
  found.sort((a, b) => hashOf(path.relative(modules, a)).localeCompare(hashOf(path.relative(modules, b))));
  return found.slice(0, count);
}

async function gate() {
  const corpus = [...readmes(Number(flag("--readmes", 99)), Number(flag("--max-kb", 40)) * 1024).map((file) => ({ file, group: "readme" })), ...extra.map((file) => ({ file, group: "files" }))];
  const dialects = process.argv.includes("--vault") ? [GITHUB, VAULT] : [GITHUB];
  const results = [];
  const started = performance.now();
  for (const { file, group } of corpus) {
    const md = fs.readFileSync(file, "utf8");
    for (const dialect of dialects) {
      const where = `${path.relative(repo, file)} (${dialect.obsidian ? "vault" : "GitHub"})`;
      const result = { file: path.relative(repo, file), group, dialect: dialect.obsidian ? "vault" : "github", bytes: Buffer.byteLength(md) };
      try {
        const stem = path.basename(file).replace(/\.(md|markdown)$/i, "");
        const root = path.dirname(file);
        const made = await convertInWorker({ from: "markdown", to: "gallery-html", source: md, file, stem, root, dialect, wikiTargets: {} });
        const html = path.join(root, `${stem}.html`);
        const back = await convertInWorker({ from: "gallery-html", to: "markdown", source: made.text, file: html, stem, place: placeOf(html), targets: {}, root, dialect });
        result.counts = Object.fromEntries(made.counts);
        result.roundtrip = made.checks?.roundtrip ?? null;
        result.diffs = roundtripDiffs(md, back.text, { name: path.basename(file), dialect });
        result.pieces = exactPieces(md, { dialect, gallery: made.text }).length;
        result.missing = missingPieces(md, back.text, { dialect, gallery: made.text });
        result.back = Object.fromEntries(back.counts);
      } catch (error) {
        result.error = String(error?.stack ?? error);
      }
      result.ok = !result.error && Object.keys(result.counts).length === 0 && result.diffs.length === 0 && result.missing.length === 0;
      results.push(result);
      if (!result.ok) {
        console.log(`FAIL ${where}`);
        if (result.error) console.log(`  error: ${result.error.split("\n")[0]}`);
        else {
          if (Object.keys(result.counts).length) console.log(`  (1) counts ${JSON.stringify(result.counts)}`);
          for (const diff of result.diffs.slice(0, 4)) console.log(`  (2) ${diff.what}\n      a: ${JSON.stringify(diff.a)?.slice(0, 300)}\n      b: ${JSON.stringify(diff.b)?.slice(0, 300)}`);
          if (result.diffs.length > 4) console.log(`  (2) … ${result.diffs.length - 4} more`);
          for (const missing of result.missing.slice(0, 4)) console.log(`  (3) ${missing.what}: ${JSON.stringify(missing.piece).slice(0, 200)}`);
        }
      }
    }
  }
  const passed = results.filter((each) => each.ok).length;
  const pieces = results.reduce((sum, each) => sum + (each.pieces ?? 0), 0);
  const backSays = new Map();
  for (const each of results) for (const [key, n] of Object.entries(each.back ?? {})) backSays.set(key, (backSays.get(key) ?? 0) + n);
  console.log(`\n${results.length} conversions of ${corpus.length} files (${dialects.map((each) => (each.obsidian ? "vault" : "GitHub")).join(", ")}), ${Math.round((performance.now() - started) / 1000)} s: ${passed} passed all three, ${results.length - passed} failed; ${pieces} pieces byte for byte`);
  console.log(`  (1) counts not empty: ${results.filter((each) => each.counts && Object.keys(each.counts).length).length}; third check not 0: ${results.filter((each) => each.roundtrip).length}; (2) read otherwise: ${results.filter((each) => each.diffs?.length).length}; (3) pieces missing: ${results.filter((each) => each.missing?.length).length}; errors: ${results.filter((each) => each.error).length}`);
  console.log(`  writing back says (the Gallery document into Markdown, all files): ${JSON.stringify(Object.fromEntries(backSays))}`);
  const out = flag("--out", null);
  if (out) fs.writeFileSync(out, JSON.stringify(results, null, 1));
}

// ---------- measuring the third check ----------

async function measure() {
  const runs = Number(flag("--runs", 3));
  const sizes = (flag("--sizes", "16,64,128,256,512,1024") ?? "").split(",").filter(Boolean).map(Number);
  const kinds = (flag("--kinds", "mixed") ?? "").split(",").filter(Boolean);
  const featuresDir = path.join(projectRoot, "tests", "fixtures", "markdown-lossless", "features");
  const features = fs.readdirSync(featuresDir).filter((name) => name.endsWith(".md")).sort().map((name) => fs.readFileSync(path.join(featuresDir, name), "utf8")).join("\n");
  // Up to `bytes` (UTF-8) of a kind, cut where a piece ends.
  const upTo = (piece, bytes) => {
    const out = [];
    let size = 0;
    for (let at = 0; size < bytes; at++) {
      const text = piece(at);
      out.push(text);
      size += Buffer.byteLength(text) + 1;
    }
    return out.join("\n");
  };
  const MAKE = {
    mixed: (bytes) => {
      // markdownOfSize counts characters: grown until its bytes reach `bytes`.
      let chars = bytes / 2;
      let md = markdownOfSize(chars);
      while (Buffer.byteLength(md) < bytes) md = markdownOfSize((chars *= 1.1));
      return md;
    },
    tables: (bytes) => denseTablesOfSize(bytes),
    features: (bytes) => upTo(() => features, bytes),
  };
  const cases = [
    ...kinds.flatMap((kind) => sizes.map((kb) => ({ name: `${kind} ${kb} KB`, md: MAKE[kind](kb * 1024), file: path.join(repo, `generated-${kind}-${kb}.md`) }))),
    ...extra.map((file) => ({ name: path.basename(file), md: fs.readFileSync(file, "utf8"), file })),
  ];
  const one = async ({ md, file }) => {
    const stem = path.basename(file).replace(/\.md$/i, "");
    const root = path.dirname(file);
    let at = performance.now();
    const made = await markdownGallery(md, { name: path.basename(file), dialect: GITHUB, wikiTargets: {} });
    const convert = performance.now() - at;
    at = performance.now();
    const check = await roundtripCheck(md, made.text, { file, stem, root, dialect: GITHUB });
    const roundtrip = performance.now() - at;
    return { convert, roundtrip, diffs: check.diffs.length, out: Buffer.byteLength(made.text) };
  };
  await one(cases[0]); // the modules loaded, jsdom warmed
  console.log("| file | bytes | conversion (ms) | third check (ms) | ratio | differences |");
  console.log("|---|---|---|---|---|---|");
  for (const each of cases) {
    const times = [];
    for (let run = 0; run < runs; run++) times.push(await one(each));
    const convert = median(times.map((time) => time.convert));
    const roundtrip = median(times.map((time) => time.roundtrip));
    console.log(`| ${each.name} | ${Buffer.byteLength(each.md)} | ${Math.round(convert)} | ${Math.round(roundtrip)} | ${(roundtrip / convert).toFixed(2)} | ${times[0].diffs} |`);
    globalThis.gc?.();
  }
  console.log(`heap now ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB, rss ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
}
