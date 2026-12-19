// Usage: node --max-old-space-size=2048 tests/probes/web-edit-fuzz.mjs [--seed 1] [--minutes 3] [--pages N] [--edits 2] [--per-text 1] [--only <page>] [--out <file.json>]
//
// The fuzz of a plain page's words written through Gallery itself, as its live preview writes them (W3 and W5 of the plain-HTML
// annotate and edit work; docs/folders.md "Words changed where they stand"). Not part of kit:check. Where
// tests/probes/web-html-put-fuzz.mjs holds the kernel (projection.mjs, put.mjs) to its rules, this holds the wiring around it: a
// folder runtime on a temporary folder, the route POST /__gallery/folder/web-edit (target for the version the page is served at,
// write) and the worker (src/formats/web-html/parse-pool.mjs). Page after page of tests/probes/web-html-pages.mjs (made from
// the parts a parser has to mend, the review's namespace confusion, scripts, handlers, script addresses, frames, forms, <base>,
// meta refresh; the corpus's pages mutated), each written into the folder, then edited: lists of the corpus kit's hard places and
// random edits of every text and of every picture's address (the judge's operationsFor, those the live preview sends: a text, a
// picture's address), each posted alone with the file's version and judged on the bytes on the disk (judgeWritten): written
// correctly, refused, or corrupt; the page written back before the next.
// A corrupt write or a 5xx is printed with its page's number, its page kept in the system's temporary folder, and the run exits
// with 1. Prints the three rates, the refusals by code, the pages and the time.
import "../unit/workspace-env.mjs";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { stopPool } from "../../src/formats/web-html/parse-pool.mjs";
import { readPage } from "../../src/formats/web-html/projection.mjs";
import { createTally, judgeWrite } from "../unit/format-corpus-kit.mjs";
import { judgeWritten, operationsFor } from "../unit/fixtures/web-html-judge.mjs";
import { pageOf, seedOf } from "./web-html-pages.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const seed = Number(flag("--seed", 1));
const minutes = Number(flag("--minutes", 3));
const pages = flag("--pages", null) === null ? Infinity : Number(flag("--pages", 0));
const editLists = Number(flag("--edits", 2));
const perText = Number(flag("--per-text", 1));
const only = flag("--only", null) === null ? null : Number(flag("--only", 0));
const out = flag("--out", null);

const TOKEN = "d".repeat(32);
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-web-edit-fuzz-"));
const kept = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-web-edit-fuzz-kept-"));
const root = path.join(temporary, "site");
fs.mkdirSync(root, { recursive: true });
const RELATIVE = "page.html";
const target = path.join(root, RELATIVE);
fs.writeFileSync(target, "<!doctype html><title>x</title><p>x</p>");
const runtime = createFolderRuntime({ id: "fp-fff999", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const raw = (url, { method = "GET", headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
  const at = new URL(url);
  const request = http.request({ host: "127.0.0.1", port: at.port, path: at.pathname + at.search, method, headers: { Host: at.host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end(body ?? undefined);
});
const edit = async (body) => {
  const answer = await raw(`${origin}/__gallery/folder/web-edit`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) });
  let parsed = null;
  try {
    parsed = JSON.parse(answer.body);
  } catch {}
  return { status: answer.status, body: parsed };
};
await raw(`${origin}/generated/fp-fff999.html`); // the content source started by a host page (any)
const doc = runtime.store().list().find((each) => each.path === RELATIVE).id;
// The version the live preview writes at: the target's answer for the version its page is served at (the host page's config).
const versionNow = async () => {
  const hosted = (await raw(`${origin}/generated/${doc}.html`)).body;
  const shown = JSON.parse(/id="gallery-web">([^<]*)</.exec(hosted)?.[1] ?? "{}").notes?.version;
  if (typeof shown !== "string") return null;
  return (await edit({ slug: doc, action: "target", shown, anchor: { quote: "·", prefix: "", suffix: "", hint: null } })).body?.version ?? null;
};

const tally = createTally();
const reasons = {};
const problems = [];
const started = Date.now();
const deadline = started + minutes * 60_000;
let count = 0;
let operations = 0;
let requestSerial = 0;
const nextRequest = () => `fz-${String(++requestSerial).padStart(8, "0")}`;
const keep = (page, bytes) => {
  const file = path.join(kept, `page-${seed}-${page}.html`);
  fs.writeFileSync(file, bytes);
  return file;
};
const put = async (bytes) => {
  await fsp.writeFile(target, bytes);
  await runtime.noticed([RELATIVE]);
};

try {
  for (let page = only ?? 0; only !== null ? page === only : page < pages && Date.now() < deadline; page++) {
    const { bytes } = pageOf(seed, page);
    count++;
    await put(bytes);
    const sent = operationsFor(bytes, { seed: seedOf(seed, page, 5), count: editLists, perText }).filter((operation) => operation.op === "text" || (operation.op === "attribute" && operation.kind === "image"));
    // A page refused as a whole (not UTF-8, past 2 MB, a Gallery document, too deep, unstable): its target says so and the live
    // preview never sends a write of it (改字 grey, 换图 said), as the old edit mode's open refused it; counted, not written.
    const whole = readPage(bytes);
    if (!whole.ok) {
      reasons[`page:${whole.reason}`] = (reasons[`page:${whole.reason}`] ?? 0) + 1;
      continue;
    }
    for (const operation of sent) {
      operations++;
      if (Buffer.compare(fs.readFileSync(target), bytes) !== 0) await put(bytes);
      const version = await versionNow();
      const answer = await edit({ slug: doc, action: "write", version: version ?? { source: "h:0", interpretation: "", location: "", grant: "" }, request: nextRequest(), edits: [operation] });
      const after = fs.readFileSync(target);
      const wrote = answer.status === 200 && answer.body?.wrote === true;
      if (answer.status >= 500) problems.push({ page, kind: "edit", why: `${answer.status} ${JSON.stringify(answer.body)}`, op: operation, file: keep(page, bytes) });
      if (!wrote) {
        const reason = answer.body?.conflicts?.[0]?.reason ?? answer.body?.reason ?? (answer.body?.wrote === false ? "unchanged" : String(answer.status));
        reasons[reason] = (reasons[reason] ?? 0) + 1;
      }
      let verdict;
      try {
        verdict = wrote ? judgeWritten(bytes, operation, after) : judgeWrite({ before: bytes, after, edits: [], accepted: false });
      } catch (error) {
        verdict = { outcome: "corrupt", why: `the judge threw: ${error.message}` };
      }
      tally.add({ id: `page-${page}`, format: "html" }, verdict, `page ${page} ${JSON.stringify(operation).slice(0, 300)}`);
      if (verdict.outcome === "corrupt") problems.push({ page, kind: "corrupt", why: verdict.why, op: operation, file: keep(page, bytes) });
    }
  }
} finally {
  stopPool();
  await new Promise((resolve) => server.close(resolve));
  server.closeAllConnections?.();
  await runtime.close();
  fs.rmSync(temporary, { recursive: true, force: true });
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(`web-edit fuzz: seed ${seed}, ${count} pages (${seconds} s), ${operations} operations`);
console.log(tally.line());
console.log(`  refused edits by code: ${Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([code, n]) => `${code} ${n}`).join(", ") || "none"}`);
for (const problem of problems.slice(0, 20)) console.log(`  ${problem.kind} on page ${problem.page}: ${problem.why}${problem.op ? ` ${JSON.stringify(problem.op).slice(0, 200)}` : ""}${problem.file ? ` (${problem.file}; --seed ${seed} --only ${problem.page})` : ""}`);
if (out) fs.writeFileSync(out, JSON.stringify({ seed, pages: count, seconds: Number(seconds), operations, counts: tally.counts(), reasons, problems }, null, 2));
if (!problems.length) fs.rmSync(kept, { recursive: true, force: true });
process.exitCode = problems.length ? 1 : 0;
