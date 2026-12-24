// Usage: node --max-old-space-size=2048 tests/probes/names-scale.mjs [--roots 3] [--files 5000] [--keep]
//        node --expose-gc --max-old-space-size=1500 tests/probes/names-scale.mjs --shape project,desktop [--scale 1]
//
// The scale probe of quick open (docs/folders.md "Quick open", A8 of the workbench plan): --roots folders of --files files each (a
// tree of a few levels, names of every kind: words, dashes, capitals, Chinese, numbers). Timed:
//   1. the walk of one root's disk (walkNames: nothing of a file read), the first time and once more;
//   2. the answer to a query over --roots roots of --files names each (what the server does between the key and the list: rank every
//      root's names, merge, cut at 50), for queries of one letter to four words, each many times: the plan's bound is 100 ms from a
//      key to the list, the server's share of it is this probe's number (the page's, its typing and drawing, is the scenario's);
//   3. the answer through createFolderNames with its walk made (what a second key finds: the names kept).
// --shape: a large folder instead (./shapes.mjs), its names in memory alone, nothing on the disk: each level given to createFolderNames
// as the folder's own reads give it (0.5.4), then what the names hold of memory, each query's answer, and the longest the server is held
// by one (the names gone through a slice at a time).
// Writes nothing outside a temporary folder; not part of kit:check.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { createFolderNames, rankNames, walkNames } from "../../src/server/folder-names.mjs";
import { shapeOf } from "./shapes.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const ROOTS = Number(flag("--roots", 3));
const FILES = Number(flag("--files", 5000));
const KEEP = process.argv.includes("--keep");

const WORDS = ["notes", "report", "plan", "design", "weekly", "meeting", "draft", "readme", "budget", "review", "summary", "roadmap", "周报", "会议纪要", "设计稿", "季度计划"];
const EXTENSIONS = [".md", ".md", ".md", ".csv", ".json", ".txt", ".html", ".ts", ".jsonl", ".yaml"];
const pick = (list, at) => list[at % list.length];
// The names of a root: deterministic, a few levels deep, directories of about 25 files.
const namesOf = (root) => {
  const files = [];
  for (let at = 0; at < FILES; at++) {
    const depth = at % 4;
    const parts = [];
    for (let level = 0; level < depth; level++) parts.push(`${pick(WORDS, root * 7 + Math.floor(at / 25) + level * 3)}-${(Math.floor(at / 25) + level) % 40}`);
    const name = `${pick(WORDS, at * 5 + root)}${at % 3 === 0 ? "-" : "_"}${pick(WORDS, at * 11 + 3)}-${at}${pick(EXTENSIONS, at)}`;
    files.push({ path: [...parts, name].join("/"), name });
  }
  return files;
};
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const worst = (list) => Math.max(...list);

// --shape: the names of a large folder given level by level, asked as they stand.
async function shapeCase(shape, scale) {
  global.gc?.();
  const before = process.memoryUsage().heapUsed;
  const { dirs, files } = shapeOf(shape, scale);
  const levels = new Map(["", ...dirs].map((dir) => [dir, { dirs: [], others: [] }]));
  const above = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
  for (const dir of dirs) levels.get(above(dir)).dirs.push(dir);
  // (every name one no column lists: all of them this table's, the most it can hold; each a string of its own, as the disk gives it,
  // not a part of its path)
  for (const file of files) levels.get(above(file)).others.push(Buffer.from(file.slice(file.lastIndexOf("/") + 1)).toString());
  const counts = { folders: dirs.length, files: files.length };
  dirs.length = files.length = 0;
  const names = createFolderNames({ root: path.join(os.tmpdir(), "no-such-folder"), registered: () => [], fed: true });
  void names.find("x", { all: true, wait: 0 }); // asked once: the names are kept from here
  let started = performance.now();
  names.reading();
  for (const [dir, level] of levels) names.given(dir, { files: [], passed: [], ...level });
  names.readWhole();
  const gave = performance.now() - started;
  await names.find("x", { all: true, wait: 60_000 });
  levels.clear();
  global.gc?.();
  console.log(`${shape}: ${counts.folders} folders, ${counts.files} files given in ${gave.toFixed(0)} ms${global.gc ? `, ${((process.memoryUsage().heapUsed - before) / 1048576).toFixed(0)} MB held by the names` : ""}`);
  let overall = 0;
  for (const query of ["r", "report", "report 0123", "周报", "amber notes", "result.json", "nothing-of-this"]) {
    const times = [];
    let answer;
    const loop = monitorEventLoopDelay({ resolution: 2 });
    loop.enable();
    for (let run = 0; run < 10; run++) {
      started = performance.now();
      answer = await names.find(query, { all: true, wait: 60_000 });
      times.push(performance.now() - started);
    }
    loop.disable();
    overall = Math.max(overall, median(times));
    console.log(`  "${query}": ${answer.results.length} listed, median ${median(times).toFixed(0)} ms, worst ${worst(times).toFixed(0)} ms, the server held ${(loop.max / 1e6).toFixed(0)} ms at most`);
  }
  await names.close();
  return overall;
}
if (flag("--shape", null)) {
  for (const shape of flag("--shape", "").split(",")) await shapeCase(shape, Number(flag("--scale", 1)));
  process.exit(0);
}

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "names-scale-"));
const lists = Array.from({ length: ROOTS }, (_, root) => namesOf(root));
try {
  // 1. the walk of a real disk
  for (const file of lists[0]) {
    const target = path.join(temp, ...file.path.split("/"));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, "x");
  }
  for (const pass of ["first", "second"]) {
    const started = performance.now();
    const walked = await walkNames(temp);
    console.log(`walk (${pass}): ${walked.files.length} files, incomplete ${walked.incomplete}, ${(performance.now() - started).toFixed(0)} ms`);
  }

  // 2. the ranking over every root
  const queries = ["r", "re", "rep", "report", "weekly plan", "周报", "设计稿 draft", "readme md", "plan-1 csv", "x"];
  let overall = 0;
  for (const query of queries) {
    const times = [];
    let found = 0;
    for (let run = 0; run < 30; run++) {
      const started = performance.now();
      const merged = lists.flatMap((files, root) => rankNames(files, query).map((file) => ({ ...file, root })));
      merged.sort((a, b) => b.score - a.score);
      found = Math.min(50, merged.length);
      times.push(performance.now() - started);
    }
    overall = Math.max(overall, median(times));
    console.log(`rank ${ROOTS} x ${FILES} "${query}": ${found} listed, median ${median(times).toFixed(1)} ms, worst ${worst(times).toFixed(1)} ms`);
  }

  // 3. through createFolderNames, the walk made once
  const names = createFolderNames({ root: temp, registered: () => [] });
  await names.find("x", { all: true }); // the walk
  const times = [];
  for (let run = 0; run < 50; run++) {
    const started = performance.now();
    await names.find(run % 2 ? "weekly" : "plan csv", { all: true });
    times.push(performance.now() - started);
  }
  await names.close();
  console.log(`createFolderNames find, walk kept: median ${median(times).toFixed(1)} ms, worst ${worst(times).toFixed(1)} ms`);
  console.log(overall < 100 ? `ok: the server's share of a key to the list is ${overall.toFixed(1)} ms at most (the median), the bound is 100 ms` : `TOO SLOW: ${overall.toFixed(1)} ms`);
  process.exitCode = overall < 100 ? 0 : 1;
} finally {
  if (!KEEP) await fs.rm(temp, { recursive: true, force: true });
}
