// Usage: node --max-old-space-size=2048 tests/probes/workbench-roots.mjs [--scale 1] [--seed 1] [--only docs,code,data] [--sized 2000,10000,20000] [--out <folder>] [--keep] [--json <file>]
//
// The generator of the A0 baseline (A0 `abc-baseline` of the plan for the workbench's viewing, the document architecture and the tabs): three roots of the
// mixed kind a reader adds to the workbench, made in a temporary folder from a fixed seed (the same files, byte for byte, in every run
// and on every machine) and taken away when the run ends (--keep leaves them, --out says where):
//   docs  Markdown 500 files of 10 to 40 KB in 25 folders, two of 1 MB and one of 3 MB (`big/`), Gallery documents 50 (`gallery/`),
//         plain pages 20 (`pages/`, one of them animated: `animated.html`), a README.md at the root
//   code  3000 code files (`src/`: .ts .tsx .js .py .go .rs .sh .json .yml .toml, and a README.md, a Dockerfile, a package.json), `.github/`
//         (a workflow and issue templates), `.claude/` (200 JSONL session logs of 20 to 200 KB, a settings file, a notes file), `.git/` (5000
//         objects of a few hundred bytes of no meaning, HEAD, config, refs) and `node_modules/` (20,000 files in 400 packages)
//   data  a CSV of 10 MB (`orders-10mb.csv`), a JSONL of 200 MB (`events-200mb.jsonl`), 50 small CSV and 50 small JSONL (`small/`)
// What it makes it takes from the disk's free space first: the roots need the room of what they hold and 4 KB a file, three times
// over; a disk with less is made less of by one factor of all the counts and sizes (`scale`, said in the answer with the reason), never
// by one root alone, so that the roots keep their proportions. `--scale 0.1` asks for a tenth by hand (a dry run).
// `--sized 2000,10000,20000` makes, besides, roots of that many files each (`makeSizedRoot`: a project's, half of it a node_modules, a
// twentieth a .git, the rest source and notes, a README.md at the top and a Markdown file three folders down for the "first file opened
// by its path" of the plan's table), what formats-baseline.mjs's `rootsize` case reads for how the first open of a known path grows with
// the root. The other probes import `makeRoots`, `makeSizedRoot` and the single-file makers below; nothing here runs on import.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { MB, markdownOfSize, rngOf, writeCsv, writeJsonl } from "../fixtures/formats/generate.mjs";

const WORDS = "alpha beta gamma delta 文档 本地 文件夹 笔记 项目 计划 search index markdown gallery 周报 会议 总结 设计 测试 发布 the of and 的 了 是 数据 接口 缓存 队列 回滚 迁移".split(" ");
const words = (random, count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(" ");
const hex = (random, length) => Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join("");
const uuidOf = (index) => `${(0x10000000 + index).toString(16)}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const round = (number, digits = 1) => Math.round(number * 10 ** digits) / 10 ** digits;

/** What the three roots are made of at scale 1 (the plan's A0, item 1). */
export const PLAN = Object.freeze({
  docs: { markdown: 500, markdownKB: [10, 40], folders: 25, bigMarkdownMB: [1, 1, 3], gallery: 50, galleryKB: 40, pages: 20 },
  code: { code: 3000, claudeLogs: 200, claudeLogKB: [20, 200], gitObjects: 5000, nodeModules: 20000, packageFiles: 50 },
  data: { csvMB: 10, jsonlMB: 200, smallCsv: 50, smallJsonl: 50 },
});

// ---------- single files ----------
/** A Markdown note of about `bytes` bytes: sections of paragraphs, lists, now and then a table or a code fence, a link to another note. */
export function markdownNote(index, bytes, seed = 1) {
  const random = rngOf(seed * 100003 + index);
  const out = [`# 笔记 ${index}`, "", words(random, 30), ""];
  let size = 0;
  for (let section = 1; size < bytes; section++) {
    const block = [
      `## 第 ${section} 节 ${words(random, 2)}`, "",
      `${words(random, 50)}。**${words(random, 2)}**，见 [另一篇](../area-00/doc-0000.md)。`, "",
      `- ${words(random, 6)}`, `- ${words(random, 6)}`, "",
      ...(section % 4 === 0 ? ["| 名 | 值 |", "| --- | --- |", `| ${words(random, 1)} | ${section} |`, ""] : []),
      ...(section % 5 === 0 ? ["```ts", `export const n${section} = ${section};`, "```", ""] : []),
      `${words(random, 40)}。`, "",
    ].join("\n");
    out.push(block);
    size += Buffer.byteLength(block) + 1;
  }
  return `${out.join("\n")}\n`;
}

/**
 * A Gallery document (`gallery:format`, a Native ID) of about `bytes` bytes as an Agent writes one, in natural HTML: sections of
 * paragraphs, lists, a table, a quote, a figure and a code block.
 */
export function galleryDocument(index, bytes = 40 * 1024, seed = 1) {
  const random = rngOf(seed * 100019 + index);
  const head = `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="${uuidOf(index)}">\n<title>季度复盘 ${index}</title>\n</head>\n<body>\n<main class="doc-page">\n  <header class="doc-header"><h1 class="doc-title">季度复盘 ${index}</h1></header>\n`;
  const parts = [head];
  let size = Buffer.byteLength(head);
  for (let section = 1; size < bytes; section++) {
    const html = [
      `  <section>`,
      `    <h2>第 ${section} 节 ${words(random, 2)}</h2>`,
      `    <p>${words(random, 50)}，其中 <mark>${words(random, 2)}</mark> 增长 ${Math.floor(random() * 90)}%。</p>`,
      `    <ul>${Array.from({ length: 3 }, () => `<li>${words(random, 6)}</li>`).join("")}</ul>`,
      ...(section % 3 === 0 ? [`    <table><thead><tr><th>渠道</th><th>上季度</th><th>本季度</th></tr></thead><tbody>${Array.from({ length: 4 }, () => `<tr><td>${words(random, 1)}</td><td>${Math.floor(random() * 300)}</td><td>${Math.floor(random() * 300)}</td></tr>`).join("")}</tbody></table>`] : []),
      ...(section % 4 === 0 ? [`    <blockquote>${words(random, 14)}</blockquote>`] : []),
      ...(section % 5 === 0 ? [`    <pre><code>const section = ${section};</code></pre>`] : []),
      `    <p>${words(random, 60)}。</p>`,
      `  </section>`,
      ``,
    ].join("\n");
    parts.push(html);
    size += Buffer.byteLength(html) + 1;
  }
  parts.push("</main>\n</body>\n</html>\n");
  return parts.join("\n");
}

/** A plain page (no `gallery:format`): a heading, paragraphs, a list, a style; `index` makes the words. */
export function plainPage(index, seed = 1) {
  const random = rngOf(seed * 100043 + index);
  return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<title>网页 ${index}</title>\n<style>body{font:16px/1.7 system-ui,sans-serif;margin:40px auto;max-width:720px;color:#222}h1{font-size:28px}li{margin:4px 0}</style>\n</head>\n<body>\n<h1>网页 ${index}</h1>\n${Array.from({ length: 12 }, () => `<p>${words(random, 40)}。</p>`).join("\n")}\n<ul>${Array.from({ length: 6 }, () => `<li>${words(random, 5)}</li>`).join("")}</ul>\n</body>\n</html>\n`;
}

/** A plain page that never stands still: CSS animations (a spinner, a bar), a canvas redrawn every frame, a counter on a timer. */
export function animatedPage() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>动画网页</title>
<style>
body{font:16px/1.6 system-ui,sans-serif;margin:30px auto;max-width:760px;color:#222}
.spin{width:60px;height:60px;border:6px solid #cde;border-top-color:#38c;border-radius:50%;animation:spin 1s linear infinite;display:inline-block}
.bar{height:14px;background:linear-gradient(90deg,#38c,#8cf);border-radius:7px;animation:grow 2.5s ease-in-out infinite alternate}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes grow{from{width:10%}to{width:100%}}
canvas{display:block;margin:16px 0;background:#f4f7fb}
</style>
</head>
<body>
<h1>动画网页</h1>
<p>一个一直在动的普通网页：转圈、进度条、每一帧重画的画布、每 100 毫秒走一下的计数。用来量切换时“带动画的页”多花多少，和放着不动时占多少处理器。</p>
<div class="spin"></div>
<div class="bar"></div>
<canvas id="c" width="720" height="160"></canvas>
<p>计数：<b id="n">0</b></p>
<script>
const canvas = document.getElementById("c"), ctx = canvas.getContext("2d");
let frame = 0;
function draw() {
  ctx.clearRect(0, 0, 720, 160);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = "hsl(" + ((i * 9 + frame * 2) % 360) + ",70%,55%)";
    ctx.fillRect(i * 18, 80 + Math.sin((i + frame / 6) / 2) * 60, 14, 14);
  }
  frame++;
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
let count = 0;
setInterval(() => { document.getElementById("n").textContent = String(++count); }, 100);
</script>
</body>
</html>
`;
}

let gbkMap = null;
/** char → its GBK bytes, from what TextDecoder("gbk") reads of every two-byte code (no table of ours, no package). */
function gbkTable() {
  if (gbkMap) return gbkMap;
  gbkMap = new Map();
  const decoder = new TextDecoder("gbk", { fatal: true });
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (let trail = 0x40; trail <= 0xfe; trail++) {
      if (trail === 0x7f) continue;
      try {
        const char = decoder.decode(new Uint8Array([lead, trail]));
        if ([...char].length === 1 && !gbkMap.has(char)) gbkMap.set(char, [lead, trail]);
      } catch {}
    }
  }
  return gbkMap;
}

/** A Markdown of about `bytes` bytes written in GBK (not UTF-8: what a file from an older Chinese editor is): the bytes of it. */
export function gbkMarkdown(bytes = 300 * 1024, seed = 1) {
  const table = gbkTable();
  const text = markdownNote(7, Math.ceil(bytes / 1.6), seed);
  const out = [];
  for (const char of text) {
    if (char.codePointAt(0) < 0x80) out.push(char.codePointAt(0));
    else if (table.has(char)) out.push(...table.get(char));
    else out.push(0x3f);
  }
  return Buffer.from(out);
}

// ---------- the files of a root ----------
// The folders made so far: a run that takes its folder away and makes it again (the probe's passes) says so with forget(), or mkdir would be skipped.
const made = new Set();
const forget = () => made.clear();
async function ensure(dir) {
  if (made.has(dir)) return;
  await fs.mkdir(dir, { recursive: true });
  made.add(dir);
}
/** `count` files, file `at` as `make(at)` says ([path, text|Buffer]), written 48 at a time; { files, bytes }. */
async function fill(count, make, concurrency = 48) {
  let next = 0;
  let bytes = 0;
  const worker = async () => {
    for (;;) {
      const at = next++;
      if (at >= count) return;
      const [file, content] = make(at);
      await ensure(path.dirname(file));
      await fs.writeFile(file, content);
      bytes += typeof content === "string" ? Buffer.byteLength(content) : content.length;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, count)) }, worker));
  return { files: count, bytes };
}
const add = (...parts) => ({ files: parts.reduce((sum, part) => sum + part.files, 0), bytes: parts.reduce((sum, part) => sum + part.bytes, 0) });

const CODE = {
  ts: (random, at) => `import { read } from "./util";\n\nexport interface Item${at} { id: number; name: string; tags: string[] }\n\nexport function load${at}(path: string): Item${at}[] {\n  return read(path).map((row, id) => ({ id, name: row, tags: ["${words(random, 1)}", "${words(random, 1)}"] }));\n}\n\n${Array.from({ length: 12 }, (_, line) => `// ${words(random, 8)} ${line}`).join("\n")}\n`,
  tsx: (random, at) => `import React from "react";\n\nexport function View${at}({ title }: { title: string }) {\n  return (\n    <section className="view-${at}">\n      <h2>{title}</h2>\n      <p>${words(random, 8)}</p>\n    </section>\n  );\n}\n`,
  js: (random, at) => `"use strict";\nconst items = [${Array.from({ length: 10 }, () => `"${words(random, 1)}"`).join(", ")}];\nmodule.exports = function pick${at}(index) {\n  return items[index % items.length];\n};\n`,
  py: (random, at) => `import os\n\n\ndef handler_${at}(request):\n    """${words(random, 8)}"""\n    values = [${Array.from({ length: 8 }, (_, i) => i * 3).join(", ")}]\n    return {"ok": True, "n": len(values), "path": os.getcwd()}\n\n\n${Array.from({ length: 10 }, (_, line) => `# ${words(random, 7)} ${line}`).join("\n")}\n`,
  go: (random, at) => `package mod\n\nimport "fmt"\n\n// Run${at} ${words(random, 6)}\nfunc Run${at}(n int) string {\n\treturn fmt.Sprintf("%d:%s", n, "${words(random, 1)}")\n}\n`,
  rs: (random, at) => `pub fn run_${at}(n: u32) -> String {\n    // ${words(random, 6)}\n    format!("{}:{}", n, "${words(random, 1)}")\n}\n`,
  sh: (random, at) => `#!/usr/bin/env bash\nset -euo pipefail\n# ${words(random, 6)}\nfor i in $(seq 1 ${at % 9 + 2}); do\n  echo "step $i of ${at}"\ndone\n`,
  json: (random, at) => `${JSON.stringify({ id: at, name: words(random, 2), tags: [words(random, 1), words(random, 1)], nested: { value: at * 7, note: words(random, 6) } }, null, 2)}\n`,
  yml: (random, at) => `name: job-${at}\non: [push]\nsteps:\n${Array.from({ length: 5 }, (_, i) => `  - run: echo ${words(random, 1)} ${i}`).join("\n")}\n`,
  toml: (random, at) => `[package]\nname = "crate-${at}"\nversion = "0.${at % 20}.0"\ndescription = "${words(random, 6)}"\n`,
};
const EXTENSIONS = Object.keys(CODE);

/** One JSONL line of a coding agent's session log (a user turn or an assistant turn), `at` the line's number. */
const sessionLine = (random, session, at) => JSON.stringify({ parentUuid: at ? uuidOf(session * 100000 + at - 1) : null, uuid: uuidOf(session * 100000 + at), type: at % 2 ? "assistant" : "user", sessionId: uuidOf(session), timestamp: `2026-12-10T08:${String(Math.floor(at / 60) % 60).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}.000Z`, message: { role: at % 2 ? "assistant" : "user", content: [{ type: "text", text: words(random, 30 + Math.floor(random() * 120)) }] } });

async function makeDocs(dir, plan, seed) {
  const random = rngOf(seed);
  const per = Math.max(1, Math.ceil(plan.markdown / plan.folders));
  const markdown = await fill(plan.markdown, (at) => {
    const kb = plan.markdownKB[0] + Math.floor(random() * (plan.markdownKB[1] - plan.markdownKB[0] + 1));
    return [path.join(dir, `area-${String(Math.floor(at / per)).padStart(2, "0")}`, `doc-${String(at).padStart(4, "0")}.md`), markdownNote(at, kb * 1024, seed)];
  });
  const big = await fill(plan.bigMarkdownMB.length, (at) => [path.join(dir, "big", at === 2 ? "three-mb.md" : `one-mb-${"ab"[at]}.md`), markdownOfSize(plan.bigMarkdownMB[at] * MB)]);
  const gallery = await fill(plan.gallery, (at) => [path.join(dir, "gallery", `review-${String(at).padStart(3, "0")}.html`), galleryDocument(at, plan.galleryKB * 1024, seed)]);
  const pages = await fill(plan.pages, (at) => [path.join(dir, "pages", at === 0 ? "animated.html" : `page-${String(at).padStart(2, "0")}.html`), at === 0 ? animatedPage() : plainPage(at, seed)]);
  const readme = await fill(1, () => [path.join(dir, "README.md"), "# 文档仓\n\n三个根里的文档那一个：笔记、两份 1 MB 的 Markdown、一份 3 MB 的、Gallery 文档和网页。\n"]);
  return { counts: { markdown: markdown.files, bigMarkdown: big.files, gallery: gallery.files, pages: pages.files }, ...add(markdown, big, gallery, pages, readme) };
}

async function makeCode(dir, plan, seed) {
  const random = rngOf(seed + 1);
  const per = 60;
  const source = await fill(plan.code, (at) => {
    const ext = EXTENSIONS[at % EXTENSIONS.length];
    return [path.join(dir, "src", `mod-${String(Math.floor(at / per)).padStart(3, "0")}`, `file-${String(at).padStart(5, "0")}.${ext}`), CODE[ext](random, at)];
  });
  const top = await fill(4, (at) => [path.join(dir, ["README.md", "Dockerfile", "package.json", ".gitignore"][at]), [
    "# 代码仓\n\n三个根里的代码那一个：源码、.github、.claude 的会话日志、.git 和 node_modules。\n",
    "FROM node:24\nWORKDIR /app\nCOPY . .\nRUN npm ci\nCMD [\"node\", \"src/mod-000/file-00003.js\"]\n",
    `${JSON.stringify({ name: "mixed-code-root", version: "1.0.0", private: true }, null, 2)}\n`,
    "node_modules/\ndist/\n.env\n",
  ][at]]);
  const github = await fill(3, (at) => [path.join(dir, ".github", ["workflows/ci.yml", "ISSUE_TEMPLATE/bug.md", "ISSUE_TEMPLATE/feature.md"][at]), at === 0 ? CODE.yml(random, 1) : `---\nname: ${at === 1 ? "Bug" : "Feature"}\n---\n\n${words(random, 20)}\n`]);
  const logs = await fill(plan.claudeLogs, (at) => {
    const kb = plan.claudeLogKB[0] + Math.floor(rngOf(seed * 7 + at)() * (plan.claudeLogKB[1] - plan.claudeLogKB[0] + 1));
    const rows = [];
    let size = 0;
    for (let line = 0; size < kb * 1024; line++) {
      const text = sessionLine(random, at, line);
      rows.push(text);
      size += text.length + 1;
    }
    return [path.join(dir, ".claude", "projects", "mixed-code-root", `${uuidOf(at)}.jsonl`), `${rows.join("\n")}\n`];
  });
  const claude = await fill(2, (at) => [path.join(dir, ".claude", at ? "notes.md" : "settings.json"), at ? "# 项目说明\n\n给 Agent 的说明。\n" : `${JSON.stringify({ permissions: { allow: ["Bash(npm test)"] } }, null, 2)}\n`]);
  const objects = await fill(plan.gitObjects, (at) => {
    const own = rngOf(seed * 13 + at);
    const name = hex(own, 40);
    return [path.join(dir, ".git", "objects", name.slice(0, 2), name.slice(2)), Buffer.from(Array.from({ length: 120 + Math.floor(own() * 600) }, () => Math.floor(own() * 256)))];
  });
  const git = await fill(3, (at) => [path.join(dir, ".git", ["HEAD", "config", "refs/heads/main"][at]), ["ref: refs/heads/main\n", "[core]\n\trepositoryformatversion = 0\n", `${hex(random, 40)}\n`][at]]);
  const packages = Math.max(1, Math.round(plan.nodeModules / plan.packageFiles));
  const modules = await fill(packages * plan.packageFiles, (at) => {
    const pkg = Math.floor(at / plan.packageFiles);
    const within = at % plan.packageFiles;
    const base = path.join(dir, "node_modules", `pkg-${String(pkg).padStart(3, "0")}`);
    if (within === 0) return [path.join(base, "package.json"), `${JSON.stringify({ name: `pkg-${pkg}`, version: `1.${pkg % 30}.0`, main: "index.js", license: "MIT" }, null, 2)}\n`];
    if (within === 1) return [path.join(base, "README.md"), `# pkg-${pkg}\n\n${words(random, 40)}\n`];
    if (within === 2) return [path.join(base, "LICENSE"), "MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.\n"];
    if (within === 3) return [path.join(base, "index.js"), CODE.js(random, pkg)];
    const ext = ["js", "d.ts", "js.map", "json"][within % 4];
    return [path.join(base, "lib", `part-${within}.${ext}`), ext === "json" ? CODE.json(random, within) : ext === "d.ts" ? `export declare function part${within}(): string;\n` : CODE.js(random, within)];
  });
  return { counts: { code: source.files, claudeLogs: logs.files, gitObjects: objects.files, nodeModules: modules.files }, ...add(source, top, github, logs, claude, objects, git, modules) };
}

/** A CSV of about `bytes` bytes (its row length measured on a sample first). */
async function makeCsvOfSize(file, bytes, columns = 12) {
  const sample = `${file}.sample`;
  await writeCsv(sample, { rows: 2000, columns });
  const perRow = (await fs.stat(sample)).size / 2001;
  await fs.rm(sample, { force: true });
  await writeCsv(file, { rows: Math.max(10, Math.ceil(bytes / perRow)), columns });
  return (await fs.stat(file)).size;
}

async function makeData(dir, plan, seed) {
  await ensure(dir);
  const csvBytes = await makeCsvOfSize(path.join(dir, "orders-10mb.csv"), Math.round(plan.csvMB * MB));
  await writeJsonl(path.join(dir, "events-200mb.jsonl"), { bytes: Math.round(plan.jsonlMB * MB) });
  const jsonlBytes = (await fs.stat(path.join(dir, "events-200mb.jsonl"))).size;
  const csv = await fill(plan.smallCsv, (at) => [path.join(dir, "small", `table-${String(at).padStart(3, "0")}.csv`), `${["编号", "名称", "数量", "备注"].join(",")}\n${Array.from({ length: 300 }, (_, row) => `${row},${words(rngOf(seed + at * 1000 + row), 1)},${row * 3 + at},${row % 7 ? "" : "有备注"}`).join("\n")}\n`]);
  const jsonl = await fill(plan.smallJsonl, (at) => {
    const random = rngOf(seed + at * 77);
    const rows = [];
    let size = 0;
    for (let row = 0; size < (100 + (at % 5) * 25) * 1024; row++) {
      const line = JSON.stringify({ id: row, at: `2026-12-10T08:00:${String(row % 60).padStart(2, "0")}Z`, msg: words(random, 12), n: Math.floor(random() * 1000) });
      rows.push(line);
      size += line.length + 1;
    }
    return [path.join(dir, "small", `events-${String(at).padStart(3, "0")}.jsonl`), `${rows.join("\n")}\n`];
  });
  return { counts: { csvBigBytes: csvBytes, jsonlBigBytes: jsonlBytes, smallCsv: csv.files, smallJsonl: jsonl.files }, files: 2 + csv.files + jsonl.files, bytes: csvBytes + jsonlBytes + csv.bytes + jsonl.bytes };
}

const scaleCount = (value, scale) => Math.max(1, Math.round(value * scale));
/** The plan with every count and size made `scale` of what it is (at least one of each). */
export function scaledPlan(scale = 1) {
  if (scale === 1) return structuredClone(PLAN);
  const { docs, code, data } = PLAN;
  return {
    docs: { ...docs, markdown: scaleCount(docs.markdown, scale), folders: scaleCount(docs.folders, scale), gallery: scaleCount(docs.gallery, scale), pages: scaleCount(docs.pages, scale), bigMarkdownMB: docs.bigMarkdownMB.map((mb) => Math.max(0.25, round(mb * Math.max(scale, 0.25), 2))) },
    code: { ...code, code: scaleCount(code.code, scale), claudeLogs: scaleCount(code.claudeLogs, scale), gitObjects: scaleCount(code.gitObjects, scale), nodeModules: scaleCount(code.nodeModules, scale) },
    data: { ...data, csvMB: Math.max(0.5, round(data.csvMB * scale, 2)), jsonlMB: Math.max(5, round(data.jsonlMB * scale, 1)), smallCsv: scaleCount(data.smallCsv, scale), smallJsonl: scaleCount(data.smallJsonl, scale) },
  };
}

/** About how much disk the plan takes: the bytes of what it holds and 4 KB for each file (the file system's cluster). */
export function diskNeeded(plan) {
  const avg = (range) => ((range[0] + range[1]) / 2) * 1024;
  const files = plan.docs.markdown + plan.docs.bigMarkdownMB.length + plan.docs.gallery + plan.docs.pages + plan.code.code + plan.code.claudeLogs + plan.code.gitObjects + plan.code.nodeModules + 2 + plan.data.smallCsv + plan.data.smallJsonl;
  const bytes = plan.docs.markdown * avg(plan.docs.markdownKB) + plan.docs.bigMarkdownMB.reduce((sum, mb) => sum + mb * MB, 0) + plan.docs.gallery * plan.docs.galleryKB * 1024 + plan.code.code * 1500 + plan.code.claudeLogs * avg(plan.code.claudeLogKB) + plan.code.nodeModules * 900 + plan.code.gitObjects * 400 + (plan.data.csvMB + plan.data.jsonlMB) * MB + (plan.data.smallCsv + plan.data.smallJsonl) * 12 * 1024;
  return bytes + files * 4096;
}
const freeBytes = (dir) => fs.statfs(dir).then((stat) => Number(stat.bavail) * Number(stat.bsize), () => Infinity);

/**
 * The three roots under `base` (made if it is not): `{ roots: { docs, code, data }, known, counts, files, bytes, scale, scaleReason, freeBeforeMB,
 * diskNeededMB, ms }`. `scale` 1 is the whole plan; a disk with less than three times what it needs is given less of everything, by one factor.
 * `known` the paths (relative to each root) the other probes open first.
 */
export async function makeRoots(base, { seed = 1, scale = 1, only = ["docs", "code", "data"] } = {}) {
  forget();
  await fs.mkdir(base, { recursive: true });
  const started = performance.now();
  let plan = scaledPlan(scale);
  const free = await freeBytes(base);
  const needed = diskNeeded(plan);
  let scaleReason = scale === 1 ? null : "asked for";
  if (free < needed * 3) {
    const factor = Math.max(0.01, (free / (needed * 3)) * scale);
    plan = scaledPlan(factor);
    scale = round(factor, 3);
    scaleReason = `the disk has ${round(free / MB, 0)} MB free and the plan needs about ${round(needed / MB, 0)} MB (three times that is wanted): every count and size made ${scale} of the plan`;
  }
  const roots = { docs: path.join(base, "docs"), code: path.join(base, "code"), data: path.join(base, "data") };
  const out = { roots, known: { docs: "area-00/doc-0000.md", code: "src/mod-000/file-00000.ts", data: "small/table-000.csv" }, counts: {}, files: 0, bytes: 0, perRoot: {} };
  const makers = { docs: () => makeDocs(roots.docs, plan.docs, seed), code: () => makeCode(roots.code, plan.code, seed), data: () => makeData(roots.data, plan.data, seed) };
  for (const name of only) {
    const at = performance.now();
    const root = await makers[name]();
    out.counts[name] = root.counts;
    out.perRoot[name] = { files: root.files, bytes: root.bytes, ms: round(performance.now() - at, 0) };
    out.files += root.files;
    out.bytes += root.bytes;
  }
  return { ...out, scale, scaleReason, freeBeforeMB: round(free / MB, 0), diskNeededMB: round(needed / MB, 0), ms: round(performance.now() - started, 0) };
}

/**
 * A project's root of `files` files in `dir` (the "root size" of the plan's table: 2000, 10000, 20000): half of them in `node_modules`, a twentieth in
 * `.git/objects`, the rest the project's own, source (60%) and notes (25%), data (10%) and a few pages (5%); a README.md at the top and a
 * Markdown `docs/guide/deep/intro.md`, the known path. `{ files, bytes, known: { top, deep } }`.
 */
export async function makeSizedRoot(dir, files, { seed = 1 } = {}) {
  forget();
  const random = rngOf(seed + files);
  const modules = Math.floor(files * 0.5);
  const objects = Math.floor(files * 0.05);
  const own = files - modules - objects - 2;
  const parts = [];
  parts.push(await fill(2, (at) => [path.join(dir, at ? path.join("docs", "guide", "deep", "intro.md") : "README.md"), at ? markdownNote(1, 12 * 1024, seed) : "# 根\n\n一个有很多文件的项目。\n"]));
  parts.push(await fill(own, (at) => {
    const kind = at % 20;
    const folder = path.join(dir, "src", `mod-${String(Math.floor(at / 60)).padStart(4, "0")}`);
    if (kind < 12) { const ext = EXTENSIONS[at % EXTENSIONS.length]; return [path.join(folder, `file-${at}.${ext}`), CODE[ext](random, at)]; }
    if (kind < 17) return [path.join(folder, `note-${at}.md`), markdownNote(at, 4 * 1024, seed)];
    if (kind < 19) return [path.join(folder, `data-${at}.json`), CODE.json(random, at)];
    return [path.join(folder, `page-${at}.html`), plainPage(at, seed)];
  }));
  parts.push(await fill(modules, (at) => [path.join(dir, "node_modules", `pkg-${String(Math.floor(at / 50)).padStart(4, "0")}`, at % 50 === 0 ? "package.json" : path.join("lib", `part-${at % 50}.js`)), at % 50 === 0 ? `${JSON.stringify({ name: `pkg-${Math.floor(at / 50)}`, version: "1.0.0" })}\n` : CODE.js(random, at)]));
  parts.push(await fill(objects, (at) => {
    const name = hex(rngOf(seed * 17 + at), 40);
    return [path.join(dir, ".git", "objects", name.slice(0, 2), name.slice(2)), Buffer.alloc(200, at & 255)];
  }));
  const total = add(...parts);
  return { ...total, known: { top: "README.md", deep: "docs/guide/deep/intro.md" } };
}

// ---------- the command line ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = (name, fallback) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? fallback : process.argv[at + 1];
  };
  const keep = process.argv.includes("--keep") || Boolean(flag("--out", null));
  const base = flag("--out", null) ?? (await fs.mkdtemp(path.join(os.tmpdir(), "gallery-workbench-roots-")));
  try {
    const answer = await makeRoots(base, { seed: Number(flag("--seed", 1)), scale: Number(flag("--scale", 1)), only: String(flag("--only", "docs,code,data")).split(",").filter(Boolean) });
    const sized = {};
    for (const files of String(flag("--sized", "")).split(",").filter(Boolean).map(Number)) {
      const at = performance.now();
      sized[files] = { ...(await makeSizedRoot(path.join(base, `sized-${files}`), files)), ms: round(performance.now() - at, 0) };
    }
    const report = { ...answer, sized, base, kept: keep };
    if (flag("--json", null)) await fs.writeFile(flag("--json", null), `${JSON.stringify(report, null, 1)}\n`);
    console.log(JSON.stringify(report, null, 1));
  } finally {
    if (!keep) await fs.rm(base, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
