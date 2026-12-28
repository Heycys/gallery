import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import YAML from "yaml";
import { sitePath } from "../../src/site/browser/site-path.mjs";
import { edited } from "../../src/site/browser/edited.mjs";
import { FEWEST } from "../../src/server/mention-index.mjs";
import { INSTEAD, threadsAsked } from "../../src/site/checks.mjs";
import zlib from "../../src/site/node/zlib.mjs";

// What can be held of the website's window (src/site/, docs/internals.md "The site") without a browser: that what an act does can be done in its
// sample, that a sample says the same in both languages and its files agree with each other, the threads its server knows, and the workflow that
// publishes the site (.github/workflows/site.yml; the file is read, GitHub is not asked). The site itself is tried in a real Chrome by
// `node src/site/build-all.mjs --out <folder> --check`.

const root = path.resolve(import.meta.dirname, "..", "..");
const read = (...at) => fs.readFileSync(path.join(root, ...at), "utf8");

// ---------- the samples' acts ----------
assert.equal(edited("tea 1\ncup 2\n", [{ find: "1", to: "3" }, { find: "2", to: "4" }]), "tea 3\ncup 4\n", "several places, one write");
assert.equal(edited("tea 3\ncup 2\n", [{ find: "tea 1", to: "tea 3" }, { find: "cup 2", to: "cup 4" }]), "tea 3\ncup 4\n", "what is there already stays");
const shape = (value) => (Array.isArray(value) ? value.map(shape) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])])) : typeof value);
const rowsOf = (text) => text.trim().split(/\r?\n/).map((line) => line.split(","));
const samples = path.join(root, "src", "site", "samples");
const played = [];
for (const sample of fs.readdirSync(samples)) {
  const told = Object.fromEntries(fs.readdirSync(path.join(samples, sample)).map((language) => [language, JSON.parse(read("src", "site", "samples", sample, language, "agent.json"))]));
  const { en, zh } = told;
  if (!en.acts || Array.isArray(en.acts)) continue; // (one that plays nothing)
  played.push(sample);
  // (The tables' columns are called otherwise in each.)
  const pieces = ({ tables, acts, ...rest }) => ({ ...shape(rest), tables: Object.values(tables).map(({ columns, sums }) => [Object.values(columns).map(shape), sums.length]), acts: shape(acts) });
  assert.deepEqual(pieces(zh), pieces(en), `${sample}: each language's window does what the other's does`);
  for (const [language, { open, tables, acts }] of Object.entries(told)) {
    const files = path.join(samples, sample, language, "files");
    const textOf = (name) => fs.readFileSync(path.join(files, name), "utf8");
    const there = (name, act) => assert.ok(fs.existsSync(path.join(files, name)), `${sample}/${language}, ${act}: ${name}`);
    const once = (text, words, act) => assert.equal(text.split(words).length, 2, `${sample}/${language}, ${act}: once in its file: ${words}`);
    there(open, "open");
    const { agent, write, formats, more } = acts;
    assert.deepEqual(Object.keys(acts), ["agent", "write", "formats", "more"]);

    // The note is half written: it ends with the heading the words go under.
    there(write.file, "write");
    assert.ok(textOf(write.file).trimEnd().endsWith(`## ${write.after}`), `${language}: the note ends with its last heading`);

    // Each place the Agent changes is in its file, once, when it comes to it, whichever of the visitor's requests came before.
    there(agent.file, "agent");
    assert.equal(agent.file, open, "the act stands in the document the window opens with");
    const text = textOf(agent.file);
    assert.deepEqual(agent.edits.map(({ beat }) => beat), ["lead", "diagram"]);
    const [first, asked] = [agent.edits.map(({ edit }) => edit), agent.asks.map(({ edit }) => edit)];
    for (const order of [[...first, ...asked], [...first, ...asked.toReversed()]]) {
      let now = text;
      for (const edit of order) {
        for (const { find, to } of edit) { once(now, find, "agent"); assert.ok(!now.includes(to), `${language}: not there yet: ${to}`); }
        now = edited(now, edit);
      }
    }
    for (const { words } of agent.asks) assert.ok(words.length <= 33, `${language}: a request stands on one line of the page's terminal: ${words}`);

    // The table: the column it is sorted by, the one row whose status is opened, and the options it has.
    for (const name of formats.files) there(name, "formats");
    const table = formats.files.at(-1);
    const [heads, ...rows] = rowsOf(textOf(table));
    assert.ok(heads.includes(formats.sort), `${language}: ${formats.sort}`);
    assert.deepEqual(Object.keys(tables[table].columns), heads, `${language}: every column is set`);
    const { row, column } = formats.cell;
    assert.equal(rows.filter((cells) => row.every((cell) => cells.includes(cell))).length, 1, `${language}: one row`);
    const options = tables[table].columns[column].options.map(({ name }) => name);
    assert.ok(options.length > 1 && rows.every((cells) => options.includes(cells[heads.indexOf(column)])), `${language}: a status is one of ${options.join(", ")}`);
    const by = rows.map((cells) => Number(cells[heads.indexOf(formats.sort)]));
    assert.ok(by.every(Number.isFinite) && by.join() !== by.toSorted((a, b) => a - b).join(), `${language}: it is not in that order already`);

    // The document's numbers are the table's.
    const sum = (some, at) => some.reduce((all, cells) => all + Number(cells[at]), 0);
    const [, , , tasks, passed, minutes, cost] = heads.keys();
    const newest = rows.filter((cells) => cells[1] === "v1.2+");
    const mean = (at) => sum(newest, at) / newest.length;
    const results = agent.asks.find(({ id }) => id === "results").edit.map((each) => each.to).join(" ").replaceAll(",", "");
    assert.ok(results.includes(String(sum(rows, tasks))), `${language}: ${sum(rows, tasks)} tasks in all`);
    const rate = `${((sum(newest, passed) / sum(newest, tasks)) * 100).toFixed(1)}%`;
    for (const said of [results, agent.edits[0].edit[0].to]) assert.ok(said.includes(rate), `${language}: ${rate}, not ${said}`);
    assert.ok(results.includes(`${mean(minutes).toFixed(1)} `) && results.includes(`$${mean(cost).toFixed(2)}`), `${language}: ${mean(minutes)} minutes, ${mean(cost)} dollars`);

    there(more.file, "more");
    there(more.beside, "more");
    once(textOf(more.file), `<li><input type="checkbox"> ${more.on}</li>`, "more");
  }
}
assert.ok(played.includes("everyday"), "the sample the site is built of plays its acts");

// ---------- the server's threads ----------
// The build stops at a module that starts a thread the site has not been told of, and the build is seldom run: here every module of src/ is
// asked, those it stands in for left out, so that a new thread is told of where it is made.
const inSrc = fs.readdirSync(path.join(root, "src"), { recursive: true }).map((name) => `src/${name.replaceAll("\\", "/")}`).filter((name) => name.endsWith(".mjs"));
assert.ok(inSrc.includes("src/server/mention-index.mjs"));
threadsAsked(inSrc.filter((name) => !INSTEAD[name]));
assert.throws(() => threadsAsked(inSrc), /src\/server\/registry-store\.mjs starts src\/server\/registry-store-worker\.mjs/, "one it does not know is said");
const files = fs.readdirSync(path.join(root, "src", "site", "samples"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
assert.ok(files.length < FEWEST, "the samples are a small folder: no thread is asked which of their notes name a renamed one (NOT_HERE)");

// Public pages and the live document server share one origin.
for (const base of ["/", "/gallery/"]) {
  for (const file of ["", "zh/", "manual/", "zh/manual/", "sw.js", "live/id/", "g/hash/app/file.js", "p/hash/page.js", "c/hash/chart-frame.html"]) assert.ok(sitePath(base + file, base), base + file);
  for (const route of ["/assets/demo", "/kit/file.js", "/__gallery/edit/src/main.js", "/~fp-demo/file", "/vendor/thing.js"]) assert.ok(!sitePath(route, base), route);
}

// ---------- the workflow ----------
const text = read(".github", "workflows", "site.yml");
const { on, permissions, jobs, concurrency, env } = YAML.parse(text);
assert.deepEqual(Object.keys(on), ["workflow_dispatch"], "by hand only: nothing on a push or a pull request");
assert.deepEqual(permissions, {});
assert.equal(concurrency["cancel-in-progress"], false);
assert.deepEqual(Object.keys(jobs), ["build", "deploy"]);
assert.deepEqual(jobs.build.permissions, { contents: "read", pages: "read" }, "the job that runs the repository's and its dependencies' code writes nothing");
assert.deepEqual(jobs.deploy.permissions, { pages: "write", "id-token": "write" });
assert.equal(jobs.deploy.needs, "build");
assert.equal(jobs.deploy.environment.name, "github-pages");
assert.deepEqual(jobs.deploy.steps.map((step) => step.uses?.split("@")[0]), ["actions/deploy-pages"], "the publishing job does nothing else");
const active = text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
assert.doesNotMatch(active, /secrets\.|pull_request|--no-sandbox/);
const steps = Object.values(jobs).flatMap((job) => job.steps);
const desktop = read(".github", "workflows", "desktop.yml");
for (const step of steps) {
  if (step.uses) {
    assert.match(step.uses, /^actions\/[\w-]+@[0-9a-f]{40}$/, "GitHub's own, by the whole commit");
    if (/\/(checkout|setup-node)@/.test(step.uses)) assert.ok(desktop.includes(`uses: ${step.uses} #`), `${step.uses}: the same commit as in desktop.yml`);
  }
  if (step.run) assert.ok(!step.run.includes("${{"), `${step.name}: a script holds no expression`);
}
assert.deepEqual(steps.find((step) => step.uses?.startsWith("actions/checkout")).with, { ref: "${{ github.sha }}", "persist-credentials": false });
const at = (start) => { const found = jobs.build.steps.findIndex((step) => step.run?.trim().startsWith(start) || step.uses?.startsWith(start)); assert.ok(found >= 0, start); return found; };
const order = ["npm ci --ignore-scripts", "npm run release:build", "node src/site/build-all.mjs", "actions/upload-pages-artifact"].map(at);
assert.deepEqual(order, [...order].sort((a, b) => a - b), "built, tried, handed on");
const build = jobs.build.steps[order[2]].run;
assert.ok(build.includes("--check") && build.includes('--address "$SITE"'), "only a site that was tried goes up");
assert.equal(env.SITE, "https://gallerydocs.com/");
assert.ok(jobs.build.steps.find((step) => step.env?.PAGES)?.run.includes('[ "${PAGES%/}/" = "$SITE" ]'), "Pages must agree with the published address");
assert.equal(env.SITE, /option\("--address", "([^"]+)"\)/.exec(read("src", "site", "build-all.mjs"))[1], "the address the site is built for by itself");
for (const file of ["probe.mjs", "manners.mjs", "page/check.mjs"]) assert.ok(read("src", "site", "build-all.mjs").includes(`"${file}"`) && fs.existsSync(path.join(root, "src", "site", file)), file);

// ---------- what stands in for Node's zlib ----------
// All that Gallery's zips ask of it is there: a workbook made or changed in the window is packed by it (docs/folders.md "A new workbook").
for (const file of ["zip.mjs", "zip-splice.mjs"]) for (const [, name] of read("src", "transfer", file).matchAll(/\bzlib\.(\w+)\(/g)) assert.equal(typeof zlib[name], "function", `src/site/node/zlib.mjs has no ${name}, which src/transfer/${file} calls`);
{
  const words = Buffer.from("<row r=\"1\"><c r=\"A1\"/></row>".repeat(500));
  const stream = zlib.createDeflateRaw({ level: 6, chunkSize: 1 << 17 });
  const parts = [];
  const done = new Promise((resolve, reject) => { stream.on("data", (part) => parts.push(part)); stream.on("end", resolve); stream.on("error", reject); });
  stream.write(words.subarray(0, 700));
  stream.write(words.subarray(700));
  stream.end();
  await done;
  const packed = Buffer.concat(parts);
  assert.ok(packed.length < words.length / 10 && inflateRawSync(packed).equals(words), "deflated as Node's inflate reads it");
}

console.log("ok site: the samples' acts in both languages, the server's threads, the workflow");
