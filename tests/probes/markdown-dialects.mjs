// Usage: node tests/probes/markdown-dialects.mjs --dirs <folder,folder…> --list <list.json>
//        node --max-old-space-size=2048 tests/probes/markdown-dialects.mjs --old <folder> --list <list.json> [--part 1/4] --out <part.json>
//        node tests/probes/markdown-dialects.mjs --sum <part.json,part.json…> [--show 50] [--seed 1]
//
// Real Markdown read by an earlier version of the reader and by this one, and what changed (docs/folders.md "The page"; docs/testing.md
// "Other tests"): for a change of what the page shows as a block, to see on files nobody wrote for it that no ordinary words became one,
// that nothing a file says went missing and that what became a block is edited in its own spelling. Reads the files alone; writes nothing
// but --list and --out. Not part of kit:check.
//
// 1. --dirs: the .md files under them, each content once (its first path), up to --max-kb (512) KB each, into --list; no folder named .git,
//    node_modules (unless --modules) or as --skip names them.
// 2. --old: a folder holding the earlier version's src/ and a node_modules (`git archive <commit> src package.json` unpacked beside a
//    junction to this checkout's). Every file of the list (--part: of its nth of m parts; --only <regexp>: that its text matches) is made a
//    page by both, as its own folder reads it (a vault's dialect under a folder with .obsidian in it) or as --as plain | vault says, the ids
//    left out; the page put back unchanged must give the file. Of each top-level block that differs: its line, its source's first lines, what it was and is drawn as, the words the earlier
//    page showed that this one does not (a block that shows less than the file holds), and, where it holds callouts, folds, panels or
//    formulas, a character typed in its first title and first paragraph (a term in its first formula) and taken out again: the file must be the
//    old one with that character, then the old one, byte for byte.
// 3. --sum: the parts together: the files that changed, by what the blocks became, everything lost or misedited, and --show blocks drawn
//    evenly from the files that changed (at most three of one), to be read by a person.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { projectRoot } from "../../src/shared/paths.mjs";

const flag = (name, fallback = null) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const listOf = (name) => (flag(name, "") ?? "").split(",").filter(Boolean);
const VAULT = { obsidian: true, wikilinks: true, breaks: true };

// ---------- the files ----------

function walk() {
  const skipped = new Set([".git", ...(process.argv.includes("--modules") ? [] : ["node_modules"]), ...listOf("--skip")]);
  const most = Number(flag("--max-kb", "512")) * 1024;
  const seen = new Set();
  const files = [];
  let found = 0;
  let large = 0;
  const into = (dir, vault) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    vault ||= entries.some((entry) => entry.name === ".obsidian" && entry.isDirectory());
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { // (a junction or a link is none: not followed)
        if (!skipped.has(entry.name)) into(full, vault);
      } else if (entry.isFile() && /\.(?:md|markdown)$/i.test(entry.name)) {
        found++;
        try {
          const bytes = fs.readFileSync(full);
          if (bytes.length > most) {
            large++;
            continue;
          }
          const hash = createHash("sha1").update(bytes).update(vault ? "vault" : "").digest("base64");
          if (seen.has(hash)) continue;
          seen.add(hash);
          files.push(vault ? [full, 1] : [full]);
        } catch {}
      }
    }
  };
  for (const dir of listOf("--dirs")) into(path.resolve(dir), false);
  fs.writeFileSync(flag("--list"), JSON.stringify(files));
  console.log(`${found} Markdown files, ${files.length} of a content of their own, ${large} over the size left out, ${files.filter((file) => file[1]).length} in a vault`);
}

// ---------- both readings ----------

async function compare() {
  const formats = (root) => import(pathToFileURL(path.join(root, "src", "formats", "markdown", "index.mjs")).href);
  const [before, now] = [await formats(path.resolve(flag("--old"))), await formats(projectRoot)];
  const all = JSON.parse(fs.readFileSync(flag("--list"), "utf8"));
  const [part, parts] = flag("--part", "1/1").split("/").map(Number);
  const only = flag("--only") ? new RegExp(flag("--only"), "m") : null;
  const as = flag("--as", "own");
  const out = { files: 0, unread: [], opened: [], changed: [], edits: 0 };
  const started = Date.now();
  for (const [index, [file, vault]] of all.entries()) {
    if (index % parts !== part - 1) continue;
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (only && !only.test(text)) continue;
    const obsidian = as === "vault" || (as === "own" && Boolean(vault));
    const options = { doc: "aaaaaaaa", name: path.basename(file), dialect: obsidian ? VAULT : {} };
    out.files++;
    let [was, is, failure] = [null, null, null];
    try {
      was = before.view(text, options);
    } catch (error) {
      failure = `before: ${error.message}`;
    }
    try {
      is = now.view(text, options);
    } catch (error) {
      failure = `${failure ? `${failure}; ` : ""}now: ${error.message}`;
    }
    if (failure) {
      out.unread.push({ file, failure });
      if (!is && was) out.changed.push({ file, vault: obsidian, blocks: [], thrown: failure });
      continue;
    }
    if (now.put(text, is, is.text).file !== text) out.opened.push(file);
    const blocks = differences(text, was, is);
    if (blocks.length === 0) continue;
    for (const block of blocks) {
      if (!/<(?:blockquote data-md-callout|details|div class="doc-(?:callout|panel|math))|<span class="doc-math/.test(block.html)) continue;
      out.edits++;
      block.edited = edited(now.put, text, is, block);
    }
    out.changed.push({ file, vault: obsidian, blocks: blocks.map(({ html, from, ...block }) => block) });
  }
  out.seconds = Math.round((Date.now() - started) / 1000);
  fs.writeFileSync(flag("--out"), JSON.stringify(out));
  const blocks = out.changed.flatMap((each) => each.blocks);
  console.log(`part ${part}/${parts}: ${out.files} files in ${out.seconds} s, ${out.unread.length} not read, ${out.opened.length} not put back as they are, ${out.changed.length} changed in ${blocks.length} blocks, ${blocks.filter((block) => block.lost).length} showing less, ${blocks.filter((block) => block.edited).length} of ${out.edits} misedited`);
}

// The top-level blocks of a page, each { start, html, from }: its place in the file, its markup without ids, where that is in the page.
function topLevel(view) {
  const tops = view.units.filter((unit) => unit.parent === null);
  const at = tops.map((unit) => {
    const mark = view.text.indexOf(` data-block-id="${unit.id}"`);
    return mark === -1 ? null : view.text.lastIndexOf("<", mark);
  });
  const end = view.text.lastIndexOf("</main>");
  const found = new Map();
  tops.forEach((unit, index) => {
    if (at[index] === null) return;
    const next = at.slice(index + 1).find((each) => each !== null && each > at[index]) ?? end;
    found.set(unit.start, { start: unit.start, end: unit.end, from: at[index], html: view.text.slice(at[index], next).replace(/ data-block-id="[^"]*"/g, "").trim() });
  });
  return found;
}

const NAMED = [
  [/<blockquote data-md-callout="[^"]*"/g, "callout"], [/<div class="doc-callout"[^>]* data-callout/g, "alert"], [/<div class="doc-callout"(?![^>]* data-callout)/g, "提示块"],
  [/<div class="doc-panel/g, "panel"], [/<details/g, "fold"], [/<blockquote(?! data-md-callout)/g, "quote"], [/<table/g, "table"], [/<[uo]l/g, "list"], [/<pre/g, "code"],
  [/<(?:div|p|span) class="[^"]*(?:doc-math|katex)/g, "formula"], [/data-md-html|doc-md-raw/g, "html"],
];
const kindsOf = (html) => NAMED.map(([pattern, name]) => [name, html.match(pattern)?.length ?? 0]).filter(([, count]) => count > 0);
const named = (kinds) => kinds.map(([name, count]) => (count > 1 ? `${name}×${count}` : name)).join("+") || "text";
const DECODED = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
const wordsOf = (html) => html.replace(/<[^>]*>/g, " ").replace(/&(amp|lt|gt|quot|nbsp);/g, (whole, name) => DECODED[name]).match(/[\p{L}\p{N}]+/gu) ?? [];

function differences(md, was, is) {
  const [old, shown] = [topLevel(was), topLevel(is)];
  const starts = [...new Set([...old.keys(), ...shown.keys()])].sort((a, b) => a - b);
  const out = [];
  for (const start of starts) {
    const [one, other] = [old.get(start), shown.get(start)];
    if (one?.html === other?.html) continue;
    if (!other) continue; // (a block that is part of the one before now: that one's words are looked at)
    // What the earlier page drew where this block is: every block of it up to this one's end.
    const covered = [...old.values()].filter((each) => each.start >= start && each.start < Math.max(other.end, start + 1));
    const count = new Map();
    for (const word of wordsOf(other.html)) count.set(word, (count.get(word) ?? 0) + 1);
    for (const [, value] of other.html.matchAll(/ data-(?:md-callout|md-meta|callout|md-lang|lang)="([^"]*)"/g)) for (const word of wordsOf(value)) for (const each of [word, word.toUpperCase(), word.toLowerCase(), word[0].toUpperCase() + word.slice(1).toLowerCase()]) count.set(each, (count.get(each) ?? 0) + 1);
    const lost = covered.flatMap((each) => wordsOf(each.html)).filter((word) => {
      const left = count.get(word) ?? 0;
      if (left > 0) count.set(word, left - 1);
      return left === 0;
    });
    const line = md.slice(0, start).split("\n").length;
    out.push({
      line, source: md.slice(start, other.end).split(/\r?\n/).slice(0, 7).map((each) => each.slice(0, 160)).join("\n"),
      was: covered.map((each) => named(kindsOf(each.html))).join(", ") || "nothing", is: named(kindsOf(other.html)),
      ...(lost.length > 0 ? { lost: lost.slice(0, 20).join(" ") } : {}), html: other.html, from: other.from,
    });
  }
  return out;
}

// A character typed at the end of the block's first title, then at its first paragraph's start, a term at its first formulas' end: what is wrong with the files, or nothing.
function edited(put, md, view, block) {
  const from = block.from;
  const to = from + view.text.slice(from).search(/<\/main>/);
  const wrong = [];
  for (const [name, pattern] of [["title", /<span class="doc-md-callout-label"[^>]*>[^<]*(?=<\/span>)/g], ["paragraph", /<p data-block-id="[^"]*">(?=[^<])/g],
    ["inline formula", /<span class="doc-math-inline"[^>]*>\\\([^<]*?(?=\s*\\\)<\/span>)/g], ["formula", /<div class="doc-math-block"[^>]*>\\\[[^<]*?(?=\s*\\\]<\/div>)/g]]) {
    const typed = /formula/.test(name) ? "+q" : "改";
    pattern.lastIndex = from;
    const match = pattern.exec(view.text);
    if (!match || match.index > to || match.index - from > block.html.length * 2) continue;
    if (name === "title" && match[0].endsWith(">")) continue; // (none written: its type's name is drawn)
    const at = match.index + match[0].length;
    const removed = new Map();
    try {
      const written = put(md, view, `${view.text.slice(0, at)}${typed}${view.text.slice(at)}`, { removed });
      if (written.refused) {
        wrong.push(`${name}: refused ${JSON.stringify(written.refused).slice(0, 200)}`);
        continue;
      }
      if (!oneMore(md, written.file, typed)) wrong.push(`${name}: more than the character written`);
      const undone = put(written.file, written.view, view.text, { removed });
      if (undone.refused || undone.file !== md) wrong.push(`${name}: not undone ${JSON.stringify(undone.refused ?? "").slice(0, 200)}`);
    } catch (error) {
      wrong.push(`${name}: ${error.message}`);
    }
  }
  return wrong.length > 0 ? wrong.join("; ") : undefined;
}
const oneMore = (md, file, typed) => {
  let at = 0;
  while (at < md.length && md[at] === file[at]) at++;
  for (let from = at; from >= 0 && from >= at - typed.length; from--) if (file.startsWith(typed, from) && file.slice(from + typed.length) === md.slice(from)) return true;
  return false;
};

// ---------- the parts together ----------

function sum() {
  const parts = listOf("--sum").map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  const changed = parts.flatMap((part) => part.changed);
  const blocks = changed.flatMap((each) => each.blocks.map((block) => ({ ...block, file: each.file, vault: each.vault })));
  console.log(`${parts.reduce((sum, part) => sum + part.files, 0)} files, ${parts.flatMap((part) => part.unread).length} not read, ${changed.length} changed (${changed.filter((each) => each.vault).length} read as a vault's), ${blocks.length} blocks`);
  for (const each of parts.flatMap((part) => part.unread)) console.log(`  not read: ${each.file}: ${each.failure}`);
  for (const file of parts.flatMap((part) => part.opened)) console.log(`NOT PUT BACK AS IT IS ${file}`);
  const by = new Map();
  for (const block of blocks) by.set(`${block.was} -> ${block.is}`, [...(by.get(`${block.was} -> ${block.is}`) ?? []), block]);
  for (const [name, all] of [...by].sort((a, b) => b[1].length - a[1].length)) console.log(`  ${String(all.length).padStart(5)}  ${name}  (${new Set(all.map((block) => block.file)).size} files)`);
  for (const block of blocks.filter((block) => block.lost)) console.log(`LESS SHOWN ${block.file}:${block.line}: ${block.lost}`);
  for (const block of blocks.filter((block) => block.edited)) console.log(`MISEDITED ${block.file}:${block.line}: ${block.edited}`);
  // The ones to read: a file at a time in an order of the seed's, three of one at most.
  const seed = flag("--seed", "1");
  const order = [...changed].sort((a, b) => (createHash("sha1").update(seed + a.file).digest("hex") < createHash("sha1").update(seed + b.file).digest("hex") ? -1 : 1));
  const shown = order.flatMap((each) => each.blocks.slice(0, 3).map((block) => ({ ...block, file: each.file }))).slice(0, Number(flag("--show", "50")));
  for (const block of shown) console.log(`\n${block.file}:${block.line}  ${block.was} -> ${block.is}\n${block.source.replace(/^/gm, "    ")}`);
}

if (flag("--dirs")) walk();
else if (flag("--sum")) sum();
else await compare();
