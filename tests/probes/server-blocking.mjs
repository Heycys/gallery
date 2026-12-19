// What the server's one thread is held for by the formats' own code (MF-15, D7: no worker pool yet, so this is the list of what
// would go to one in 0.5.x). Not part of kit:check, run by hand, in this process alone (no server,
// no browser):
//   node --expose-gc --max-old-space-size=2048 tests/probes/server-blocking.mjs [--md-kb 100,500,1000,1900] [--html-kb 256,1024,2048] [--out file.json]
// (`--md-kb` is the file's size in characters, KiB: the Chinese text of the generator takes about 1.4 bytes a character.)
// The Markdown view of a file of each size (src/formats/markdown: what the page is served with, and what every save asks again of
// the file: `put` of one word typed), and `sanitizeHtml` (the file page's HTML blocks) on blocks of the shapes that cost it most: a
// million tiny siblings, a nest of <div>s as deep as a block can be written. Each time is wall time of one call in a thread that
// does nothing else; the machine's busy share is read before and after (other programs move every number here).
import os from "node:os";
import fs from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { sanitizeHtml } from "../../src/formats/markdown/sanitize.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const list = (name, fallback) => String(flag(name, fallback)).split(",").filter(Boolean).map(Number);
const MD_KB = list("--md-kb", "100,500,1000,1900");
const HTML_KB = list("--html-kb", "256,1024,2048");
const NEST_KB = list("--nest-kb", "8,32,92");
const OUT = flag("--out", null);
const round = (value) => Math.round(value);

const cpuTimes = () => os.cpus().reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle, all: sum.all + Object.values(cpu.times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });
async function busy(ms = 1500) {
  const a = cpuTimes();
  await new Promise((resolve) => setTimeout(resolve, ms));
  const b = cpuTimes();
  return round((1 - (b.idle - a.idle) / Math.max(1, b.all - a.all)) * 100);
}
const timed = (run) => {
  globalThis.gc?.();
  const at = performance.now();
  let error = null;
  let value = null;
  try {
    value = run();
  } catch (caught) {
    error = `${caught.constructor.name}: ${String(caught.message).slice(0, 60)}`;
  }
  return { ms: round(performance.now() - at), error, value };
};

const results = { machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, node: process.version, cpuBusyBefore: await busy() }, markdown: [], sanitize: [] };

for (const kb of MD_KB) {
  const md = markdownOfSize(kb * 1024);
  const made = timed(() => view(md, { doc: "t", name: "t.md" }));
  const row = { chars: md.length, kb: round(Buffer.byteLength(md) / 1024), viewMs: made.ms, viewError: made.error };
  if (made.value) {
    const word = /<p[^>]*>([A-Za-z]{4,})/.exec(made.value.text)?.[1];
    if (word) {
      const written = timed(() => put(md, made.value, made.value.text.replace(`>${word}`, `>${word}X`)));
      Object.assign(row, { putMs: written.ms, putError: written.error ?? (written.value?.refused ? "refused" : null) });
    }
  }
  results.markdown.push(row);
  console.log(`markdown ${String(row.kb).padStart(5)} KB (${md.length} characters)   view ${String(row.viewMs).padStart(6)} ms   put (one word typed) ${String(row.putMs ?? "-").padStart(6)} ms ${row.viewError ?? row.putError ?? ""}`);
}

const shapes = {
  "<p>word</p> x N (siblings)": (kb) => "<p>word</p>".repeat(Math.floor((kb * 1024) / 11)),
  "<span>w</span> x N (siblings)": (kb) => "<span>w</span>".repeat(Math.floor((kb * 1024) / 14)),
};
for (const [name, make] of Object.entries(shapes)) {
  for (const kb of HTML_KB) {
    const source = make(kb);
    const done = timed(() => sanitizeHtml(source));
    const row = { shape: name, kb: round(source.length / 1024), ms: done.ms, outKB: done.value ? round(done.value.html.length / 1024) : null, error: done.error };
    results.sanitize.push(row);
    console.log(`sanitize ${name.padEnd(30)} ${String(row.kb).padStart(5)} KB   ${String(row.ms).padStart(6)} ms   out ${row.outKB ?? "-"} KB ${row.error ?? ""}`);
  }
}
for (const kb of NEST_KB) {
  const n = Math.floor((kb * 1024) / 11);
  const source = "<div>".repeat(n) + "x" + "</div>".repeat(n);
  const done = timed(() => sanitizeHtml(source));
  const row = { shape: "<div> nested", kb: round(source.length / 1024), depth: n, ms: done.ms, outKB: done.value ? round(done.value.html.length / 1024) : null, error: done.error };
  results.sanitize.push(row);
  console.log(`sanitize <div> nested ${String(n).padStart(6)} deep ${String(row.kb).padStart(5)} KB   ${String(row.ms).padStart(6)} ms   ${row.error ?? "ok"}`);
}

results.machine.cpuBusyAfter = await busy();
console.log(JSON.stringify(results.machine));
if (OUT) await fs.writeFile(OUT, `${JSON.stringify(results, null, 1)}\n`);
