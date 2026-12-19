import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// html-put-measure.mjs on each document of the given folders in a process of its own (jsdom keeps memory a
// long run never gets back), `--jobs` at a time. Each document's records in <out>/<name>.json, the summary lines in
// <out>/summary.jsonl. Usage: node tests/measure/run-corpus.mjs --out <dir> [--jobs 3] [measure options…] <folder or file>…
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const take = (name, fallback) => {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  return args.splice(at, 2)[1];
};
const out = take("--out", null);
const jobs = Number(take("--jobs", Math.max(1, Math.min(3, os.cpus().length - 2))));
const passed = [];
for (const name of ["--runs", "--steps", "--words", "--seed"]) {
  const value = take(name, null);
  if (value !== null) passed.push(name, value);
}
fs.mkdirSync(out, { recursive: true });
const files = args.flatMap((root) => (fs.statSync(root).isDirectory() ? fs.readdirSync(root).filter((n) => n.endsWith(".html")).sort().map((n) => path.join(root, n)) : [root]));
const summary = path.join(out, "summary.jsonl");
fs.writeFileSync(summary, "");
let next = 0;
const one = () => new Promise((resolve) => {
  if (next >= files.length) return resolve(false);
  const file = files[next++];
  const name = `${path.basename(path.dirname(file))}__${path.basename(file, ".html")}`;
  const child = spawn(process.execPath, ["--max-old-space-size=6144", path.join(here, "html-put-measure.mjs"), ...passed, "--json", path.join(out, `${name}.json`), file], { stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  child.stdout.on("data", (chunk) => { text += chunk; });
  child.stderr.on("data", (chunk) => { text += chunk; });
  child.on("close", (code) => {
    const line = text.split("\n").filter((each) => each.startsWith("{\"doc\"")).at(-1);
    fs.appendFileSync(summary, `${line ?? JSON.stringify({ doc: name, exit: code, tail: text.slice(-400) })}\n`);
    console.log(line ?? `${name}: exit ${code}`);
    resolve(true);
  });
});
const worker = async () => { while (await one()); };
await Promise.all(Array.from({ length: jobs }, worker));
