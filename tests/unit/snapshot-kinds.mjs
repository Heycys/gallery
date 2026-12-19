import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { SNAPSHOT_FORMATS, SNAPSHOT_LIMITS, checkSnapshot, checkSnapshotPlan, sha256Of, snapshotObject, snapshotTakesText } from "../../src/core/snapshots.mjs";
import { EMBED_ENTRY } from "../../src/render/embed-build.mjs";
import { createEmbedSource } from "../../src/server/embed-source.mjs";
import { pageAbilities } from "../../src/server/embed-content.mjs";
import { snapshotPage, snapshotRecords, snapshotViews } from "../../src/server/snapshot-page.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { EMBED_SCRIPT } from "../../src/shared/embed.mjs";
import { wireEnvelope } from "../../src/shared/embed-wire.mjs";
import { FORMATS, PREVIEWS, rowNamed } from "../../src/shared/format-rows.mjs";
import { EMBED_BUILT, EMBED_PLANNED, effective } from "../../src/shared/host-capabilities.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { KIND_SAMPLES, kindBundle } from "../fixtures/embed-host/host.mjs";

// The kinds of a snapshot beyond Markdown (docs/embed.md "Lines, quotes and what a panel can do"): its formats made of
// the format rows and the embed's table (src/core/snapshots.mjs SNAPSHOT_FORMATS of src/shared/host-capabilities.mjs EMBED_BUILT);
// each sample of tests/fixtures/embed-host/snapshots/kinds/ taken, and what is not of its kind refused; a picture kept as its bytes
// and served at its own path; the page of each (./snapshot-page.mjs: a text's source with its line numbers, a data file's raw
// lines with where each record starts, a picture alone), through the embed source (a grant's panel: every kind; v1's: Markdown
// alone); and the second protocol's page (src/editor/page/embed-page/v2.mjs) quoting a CSV's and a JSONL's lines with their record
// (the folders' own numbering, docs/folders.md "Raw records"), a picture whole. Every snapshot here is made up.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-kinds-")));
const rowOf = (id) => FORMATS.find((row) => row.id === id) ?? PREVIEWS.find((row) => row.id === id);
const NAMES = { markdown: "a.md", "gallery-html": "a.html", "web-html": "a.html", csv: "a.csv", jsonl: "a.jsonl", text: "a.txt", json: "a.json", yaml: "a.yaml", latex: "a.tex", code: "a.ts", image: "a.png" };

// ---------- the formats: made of the rows and the table ----------
assert.deepEqual(EMBED_BUILT.snapshot, EMBED_PLANNED.snapshot, "every kind the embed plans a snapshot of is built");
assert.deepEqual(Object.keys(SNAPSHOT_FORMATS), [...EMBED_BUILT.snapshot], "a snapshot's formats: the table's, in its order");
assert.ok(Object.isFrozen(SNAPSHOT_FORMATS) && Object.values(SNAPSHOT_FORMATS).every(Object.isFrozen));
for (const [id, format] of Object.entries(SNAPSHOT_FORMATS)) {
  const row = rowOf(id);
  assert.ok(row, `${id}: a row's`);
  assert.equal(format.label, row.label);
  assert.equal(format.binary, Boolean(row.binary), `${id}: bytes or text as its row says`);
  assert.equal(snapshotTakesText(id), !row.binary);
  for (const extension of row.match?.extensions ?? []) assert.equal(format.test(`docs/x${extension}`), rowNamed(row, `docs/x${extension}`), `${id} ${extension}`);
  const views = effective({ name: NAMES[id], format: id, size: 10, provider: "snapshot", lang: "en" }).views;
  assert.deepEqual(snapshotViews(id), views, `${id}: its page's views the table's`);
}
assert.deepEqual(Object.entries(SNAPSHOT_FORMATS).filter(([, format]) => format.binary).map(([id]) => id), ["image"], "a picture the one of bytes");
for (const none of ["pdf", "audio", "video", "gallery-legacy", "html", "sheet"]) assert.equal(Object.hasOwn(SNAPSHOT_FORMATS, none), false, `no snapshot of ${none}`);
assert.equal(SNAPSHOT_FORMATS.code.test("src/Dockerfile"), true, "a code file by its whole name too");
assert.equal(SNAPSHOT_FORMATS.csv.test("data/a.tsv"), true);
assert.equal(SNAPSHOT_FORMATS.markdown.test("a.txt"), false);
assert.deepEqual([snapshotViews("pdf"), snapshotViews("xlsx")], [[], []], "a format of no text row, a workbook's bytes: no view");

// ---------- each sample taken; what is not of its kind refused ----------
const samples = {};
// (The fixture's bundle is as a host posts it, its bytes in base64: the store takes them as bytes.)
const decoded = (bundle) => ({ ...bundle, source: new Uint8Array(Buffer.from(bundle.source, "base64")), resources: [] });
for (const format of Object.keys(KIND_SAMPLES)) {
  const posted = await kindBundle(format);
  const made = { ...posted, bundle: decoded(posted.bundle), source: new Uint8Array(posted.source) };
  const checked = checkSnapshot(made.bundle);
  assert.equal(checked.ok, true, `${format}: ${JSON.stringify(checked)}`);
  assert.equal(checked.manifest.format, format);
  samples[format] = made;
}
assert.ok(Buffer.from(samples.yaml.source).includes(Buffer.from("\r\n")), "the YAML's CRLF kept (the samples' bytes as they are: .gitattributes -text)");
const bundleOf = ({ format, file, source, id = "v-x" }) => ({ artifact: { id, sha256: sha256Of(source) }, path: file, format, source, resources: [] });
const png = Buffer.from(samples.image.source);
// A PNG whose head says 9000 × 9000 (past the picture row's 8192 × 8192): its IHDR's width and height changed.
const huge = Buffer.from(png);
huge.writeUInt32BE(9000, 16);
huge.writeUInt32BE(9000, 20);
for (const [what, bundle, reason] of [
  ["a CSV named .md", bundleOf({ format: "csv", file: "data/sales.md", source: samples.csv.source }), "unsupported"],
  ["a picture's name, a text's bytes", bundleOf({ format: "image", file: "docs/chart.png", source: samples.text.source }), "unsupported"],
  ["a picture named .txt", bundleOf({ format: "image", file: "docs/chart.txt", source: png }), "unsupported"],
  ["a text not UTF-8", bundleOf({ format: "text", file: "a.txt", source: new Uint8Array([0x61, 0xe9, 0x74, 0x0a]) }), "unsupported"],
  ["a code file not UTF-8", bundleOf({ format: "code", file: "a.ts", source: new Uint8Array([0xff, 0xfe, 0x00]) }), "unsupported"],
  ["a picture past its pixels", bundleOf({ format: "image", file: "docs/huge.png", source: huge }), "too-large"],
  ["a PDF", bundleOf({ format: "pdf", file: "a.pdf", source: new Uint8Array(Buffer.from("%PDF-1.7\n")) }), "unsupported"],
  ["no format's id", bundleOf({ format: "html", file: "a.html", source: samples["web-html"].source }), "unsupported"],
]) assert.equal(checkSnapshot(bundle).reason, reason, what);
assert.equal(checkSnapshot(bundleOf({ format: "gallery-html", file: "a.html", source: samples["web-html"].source })).ok, true, "a Gallery document's HTML: a text");
assert.equal(checkSnapshot(bundleOf({ format: "image", file: "docs/chart.gif", source: png })).ok, true, "a picture of another picture's name: taken, as a folder's preview takes it (looksLike: a picture's head, of any kind)");
assert.equal(checkSnapshot({ ...bundleOf({ format: "markdown", file: "a.md", source: new Uint8Array(Buffer.from("# 甲\n")) }), format: undefined }).manifest.format, "markdown", "no format given: Markdown's, as before");
// A picture's bytes are held to a picture's bound, a text's to a source's.
const sized = (format, file, size) => checkSnapshotPlan({ artifact: { id: "v-s", sha256: "a".repeat(64) }, path: file, format, size, resources: [] });
assert.equal(sized("image", "big.png", SNAPSHOT_LIMITS.resource + 1).reason, "too-large", "a picture past a resource's bound");
assert.equal(sized("image", "big.png", SNAPSHOT_LIMITS.resource).ok, true);
assert.equal(sized("text", "big.txt", SNAPSHOT_LIMITS.source + 1).reason, "too-large", "a text to a source's");
assert.equal(sized("image", "big.png", SNAPSHOT_LIMITS.source + 1).ok, true, "a picture past a text's bound, within its own");

// ---------- the store: a picture's bytes, served at its own path ----------
const store = createSnapshotStore({ data: path.join(root, "data") });
const HOST_ID = "h-0123456789abcdef0123";
const ids = {};
for (const [format, { bundle }] of Object.entries(samples)) {
  const put = await store.put(bundle, { host: HOST_ID });
  assert.equal(put.ok, true, `${format}: ${JSON.stringify(put)}`);
  ids[format] = put.id;
}
const picture = await store.source(ids.image, { host: HOST_ID });
assert.equal(picture.ok, true);
assert.equal(picture.text, null, "a picture's source: no text");
assert.deepEqual(Buffer.from(picture.bytes), png);
const served = await store.object(ids.image, samples.image.path, { host: HOST_ID });
assert.deepEqual([served.ok, served.type, served.size], [true, "image/png", png.length], "a picture's snapshot: its own path its picture");
assert.deepEqual(Buffer.from(served.bytes), png);
assert.equal((await store.object(ids.csv, samples.csv.path, { host: HOST_ID })).reason, "missing", "a text's document is never a file served");
assert.equal(snapshotObject(picture.manifest, "docs/CHART.png").ok, false, "exactly its path");
assert.equal((await store.source(ids.yaml, { host: HOST_ID })).text, Buffer.from(samples.yaml.source).toString("utf8"), "a text's words as they are, CRLF kept");
// An upload of a picture whose bytes are no picture: refused at the commit, nothing kept.
{
  const fake = bundleOf({ format: "image", file: "docs/fake.png", source: new Uint8Array(Buffer.from("not a picture at all")), id: "fake" });
  const upload = "7".repeat(32);
  const stream = Readable.from([Buffer.from(fake.source)], { objectMode: false });
  assert.equal((await store.putStreamed(stream, { sha256: fake.artifact.sha256, size: fake.source.length, upload })).ok, true);
  const plan = checkSnapshotPlan({ artifact: fake.artifact, path: fake.path, format: fake.format, size: fake.source.length, resources: [] });
  assert.equal(plan.ok, true, "the plan takes it (its bytes not seen yet)");
  const committed = await store.commit(plan, { host: HOST_ID, upload });
  assert.equal(committed.reason, "unsupported", JSON.stringify(committed));
  assert.equal(fs.existsSync(path.join(root, "data", "snapshots", "objects", fake.artifact.sha256)), false, "none of the store's objects");
  // The same of a real picture: taken.
  const good = samples.image.bundle;
  const again = "8".repeat(32);
  assert.equal((await store.putStreamed(Readable.from([png], { objectMode: false }), { sha256: good.artifact.sha256, size: png.length, upload: again })).ok, true);
  assert.equal((await store.commit(checkSnapshotPlan({ artifact: good.artifact, path: good.path, format: "image", size: png.length, resources: [] }), { host: HOST_ID, upload: again })).ok, true, "a picture's upload committed");
}

// ---------- the pages ----------
const address = (relative) => `/e/cap/r/${relative}`;
const pageOf = async (format, view) => {
  const read = await store.source(ids[format], { host: HOST_ID });
  return snapshotPage({ manifest: read.manifest, text: read.text, bytes: read.bytes, view, address });
};
for (const format of ["code", "text", "web-html", "yaml"]) {
  for (const view of ["rendered", "source"]) {
    const page = await pageOf(format, view);
    assert.equal(page.view, "source", `${format}: its source whatever view asked (${view})`);
    assert.ok(page.html.includes('class="doc-page web-source"') && page.html.includes('class="ln"'), `${format}: lines with their numbers`);
  }
}
{
  const page = await pageOf("web-html");
  assert.ok(!/<iframe\b/i.test(page.html) && !/<p onclick/i.test(page.html), "a page's HTML shown as its words, never drawn");
  assert.ok(page.html.includes("&lt;script&gt;document.title"), "its script as words");
  const yaml = await pageOf("yaml");
  assert.equal((yaml.html.match(/class="ln"/g) ?? []).length, 6, "CRLF: six lines");
}
const csvPage = await pageOf("csv");
assert.equal(csvPage.view, "raw");
assert.deepEqual(csvPage.records, { first: 2, starts: [2, 4, 5, 6], count: 4, header: true }, "a CSV's records: its header none, a quoted line break inside its record");
const jsonlPage = await pageOf("jsonl");
assert.deepEqual(jsonlPage.records, { first: 1, starts: null, count: 4, header: false }, "a JSONL's: its lines");
const imagePage = await pageOf("image", "source");
assert.equal(imagePage.view, "image");
assert.deepEqual(imagePage.image, { path: "docs/chart.png", width: 240, height: 120 }, "its size read from its head");
assert.ok(imagePage.html.includes('<img src="/e/cap/r/docs/chart.png"'), "the picture alone, at its own path");
assert.ok(!imagePage.html.includes("<script"), "nothing else on its page");
// The records' rule beside the folders' (docs/folders.md "Raw records"): blank rows count, nothing after a final line ending,
// CRLF and a CR alone each a line ending.
assert.deepEqual(snapshotRecords("a,b\n1,2\n\n3,4\n", { format: "csv", name: "x.csv" }).count, 3, "a blank row a record");
assert.deepEqual(snapshotRecords("名称编号,数值\r\n甲,1\r\n乙,2", { format: "csv", name: "x.csv" }), { first: 2, starts: null, count: 2, header: true });
assert.deepEqual(snapshotRecords("{}\r{}\r", { format: "jsonl" }), { first: 1, starts: null, count: 2, header: false });
assert.deepEqual(snapshotRecords("", { format: "jsonl" }), { first: null, starts: null, count: 0, header: false }, "none");
// What a panel's page tells its host: views and quote as the table has them.
for (const format of Object.keys(KIND_SAMPLES)) {
  const { manifest } = await store.source(ids[format], { host: HOST_ID });
  const abilities = pageAbilities({ kind: "snapshot", meta: { path: manifest.path, format, size: manifest.source.size }, actions: ["view", "quote"], lang: "en" });
  assert.deepEqual(abilities.all.views, snapshotViews(format), `${format}: its views`);
  assert.equal(abilities.all.actions.quote, true, `${format}: a quote`);
}

// ---------- through the embed source ----------
const kit = path.join(root, "kit");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js", EMBED_SCRIPT]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");
const HOST = "http://127.0.0.1:5173";
const GRANT = "G".repeat(24);
const embed = createEmbedSource({ store, files: { kit, vendor }, granted: (host, grant) => grant === GRANT, logger: { warn() {} } });
const ask = (port, pathname, { headers = {} } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET", setHost: false, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks), text: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end();
});
const configOf = (answer) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(answer.text)[1]);
const FRAME = { "Sec-Fetch-Dest": "iframe" };
const panels = {};
// (A Markdown document beside them: its two views as they were.)
ids.markdown = (await store.put(bundleOf({ format: "markdown", file: "docs/a.md", source: new Uint8Array(Buffer.from("# 标题\n\n正文。\n")), id: "kind-md" }), { host: HOST_ID })).id;
samples.markdown = { path: "docs/a.md" };
for (const format of [...Object.keys(KIND_SAMPLES), "markdown"]) {
  const made = await embed.open({ snapshot: ids[format], origin: HOST, host: HOST_ID, grant: GRANT, actions: ["view", "quote"] });
  const port = Number(new URL(made.address).port);
  const base = new URL(made.address).pathname;
  const answer = await ask(port, base, { headers: FRAME });
  assert.equal(answer.status, 200, format);
  const config = configOf(answer);
  assert.equal(config.problem, undefined, `${format}: no problem`);
  assert.deepEqual([config.view, config.doc.format, config.doc.path], [snapshotViews(format)[0], format, samples[format].path], `${format}: shown in its own view`);
  assert.deepEqual(config.wire.abilities.views, snapshotViews(format));
  assert.deepEqual(config.features, ["quote", "actions", "links"], `${format}: a quote offered`);
  panels[format] = { ...made, port, base, answer, config };
}
assert.deepEqual(panels.csv.config.records, csvPage.records, "a CSV's page carries its records");
assert.equal(panels.code.config.records, undefined, "a text's none");
assert.deepEqual(panels.image.config.image, imagePage.image, "a picture's its path and size");
assert.equal(panels.image.config.md, "", "a picture's page: no words");
assert.deepEqual([panels.code.config.lines, panels.code.config.headings], [[], []], "a text's page: no units, no headings (no rendered view to read them of)");
// The page asked in another view, or loaded again in another language (its own view's address): its own view.
for (const [format, asked] of [["csv", "rendered"], ["csv", "source"], ["csv", "raw?lang=en"], ["image", "image?lang=en"], ["image", "source"], ["code", "rendered"], ["markdown", "raw"]]) {
  const answer = await ask(panels[format].port, `${panels[format].base}${asked}`, { headers: FRAME });
  assert.equal(answer.status, 200, `${format} ${asked}`);
  const config = configOf(answer);
  assert.equal(config.view, format === "markdown" ? "rendered" : snapshotViews(format)[0], `${format} ${asked}: its own view`);
  if (asked.includes("lang=en")) assert.equal(config.lang, "en");
}
assert.equal((await ask(panels.csv.port, `${panels.csv.base}table`, { headers: FRAME })).status, 404, "a view of no page's: nothing");
// The picture at its own path, an <img>'s alone.
{
  const { port, base } = panels.image;
  const file = await ask(port, `${base}r/docs/chart.png`, { headers: { "Sec-Fetch-Dest": "image", "Sec-Fetch-Site": "same-origin" } });
  assert.deepEqual([file.status, file.headers["content-type"]], [200, "image/png"]);
  assert.deepEqual(file.body, png);
  assert.equal((await ask(port, `${base}r/docs/chart.png`, { headers: { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "same-origin" } })).status, 403, "never as a page");
  assert.ok(panels.image.answer.text.includes(`<img src="${base}r/docs/chart.png"`), "its page names it at the panel's address");
  assert.equal((await ask(panels.csv.port, `${panels.csv.base}r/data/sales.csv`, { headers: { "Sec-Fetch-Dest": "image", "Sec-Fetch-Site": "same-origin" } })).status, 404, "a text's document: no file");
}
// A plain page's script is never run, never served as one: its words alone.
assert.ok(!panels["web-html"].answer.text.includes('<script>document.title = "脚本跑了";</script>'));
// A panel of the first protocol: Markdown alone, as it was; any other kind its problem, unsupported.
for (const format of ["csv", "image", "code"]) {
  const made = await embed.open({ snapshot: ids[format], origin: HOST, host: HOST_ID });
  const config = configOf(await ask(Number(new URL(made.address).port), new URL(made.address).pathname, { headers: FRAME }));
  assert.equal(config.problem, "unsupported", `v1's panel of ${format}`);
  assert.equal(JSON.stringify(config).includes(samples[format].path), false, "nothing of the document said");
}
{
  const made = await embed.open({ snapshot: ids.markdown, origin: HOST, host: HOST_ID });
  const config = configOf(await ask(Number(new URL(made.address).port), new URL(made.address).pathname, { headers: FRAME }));
  assert.deepEqual([config.problem, config.view, config.versions], [undefined, "rendered", [1, 2]], "v1's panel of Markdown: as it was");
}

// ---------- the second protocol's page: a record's quote, a picture's ----------
const script = (await build({ absWorkingDir: projectRoot, entryPoints: [EMBED_ENTRY], bundle: true, write: false, format: "iife", platform: "browser", target: "es2022", logLevel: "silent" })).outputFiles[0].text;
const pagesOpen = [];
async function framed({ answer, config, port, base }) {
  const dom = new JSDOM(answer.text, { url: `http://127.0.0.1:${port}${base}`, runScripts: "outside-only", pretendToBeVisual: true });
  const parent = new JSDOM("", { url: `${HOST}/` }).window;
  const posted = [];
  parent.postMessage = (message) => posted.push(JSON.parse(JSON.stringify(message)));
  Object.defineProperty(dom.window, "parent", { value: parent, configurable: true });
  dom.window.scrollTo = () => {};
  await new Promise((resolve) => (dom.window.document.readyState === "loading" ? dom.window.document.addEventListener("DOMContentLoaded", resolve, { once: true }) : resolve()));
  dom.window.eval(script);
  const send = (data) => {
    const event = new dom.window.Event("message");
    for (const [key, value] of Object.entries({ data, origin: HOST, source: parent, ports: [] })) Object.defineProperty(event, key, { value });
    dom.window.dispatchEvent(event);
  };
  const host = (type, fields = {}, id) => wireEnvelope(type, { panel: config.panel, gen: type === "hello" ? undefined : config.gen, id }, fields);
  send(host("hello", { versions: [2], features: ["quote", "actions", "links"], container: { transport: "frame", storage: "session", keys: [], clipboard: true } }, "h1"));
  send(host("open", { mode: "read", look: { theme: "light" } }, "o1"));
  // (A grant's page of a text's lines readies once its text page tried to load: the surface's import, none here, its rows stay.)
  for (let waited = 0; waited < 400 && !posted.some((each) => each.type === "ready" || each.type === "problem"); waited++) await new Promise((resolve) => setTimeout(resolve, 5));
  const of = (type) => posted.filter((each) => each.type === type);
  const rows = [...dom.window.document.querySelectorAll("main.web-source .ln")];
  // Lines `from` to `to` (from 1) selected, their words' ends.
  const selectLines = (from, to = from) => {
    const words = (row) => row.lastElementChild;
    const range = dom.window.document.createRange();
    range.setStart(words(rows[from - 1]).firstChild ?? words(rows[from - 1]), 0);
    const last = words(rows[to - 1]).firstChild ?? words(rows[to - 1]);
    range.setEnd(last, last.textContent.length);
    dom.window.getSelection().removeAllRanges();
    dom.window.getSelection().addRange(range);
  };
  let asked = 0;
  const quote = (fields = {}) => {
    send(host("quoteRequest", fields, `q${++asked}`));
    return of("quote").at(-1).quote;
  };
  const page = { dom, send, host, of, rows, selectLines, quote, window: dom.window };
  pagesOpen.push(page);
  return page;
}
{
  const page = await framed(panels.csv);
  const [ready] = page.of("ready");
  assert.deepEqual([ready.view, ready.views, ready.lines, ready.doc.format], ["raw", ["raw"], 6, "csv"], "ready: its raw lines, one view");
  assert.equal(page.rows.length, 6);
  page.selectLines(4);
  const second = page.quote();
  assert.deepEqual([second.view, second.lines, second.record, second.text], ["raw", { start: 4, end: 4 }, { index: 2 }, "华北,Q1,98,"], "line 4: the second record (the first spans lines 2 and 3)");
  page.selectLines(3);
  assert.deepEqual(page.quote().record, { index: 1 }, "the second line of a quoted cell: its record's");
  page.selectLines(5, 6);
  assert.deepEqual(page.quote().record, { index: 3 }, "lines of two records: the first one's");
  page.selectLines(1);
  const header = page.quote();
  assert.deepEqual([header.lines, header.record], [{ start: 1, end: 1 }, undefined], "its header alone: no record");
  page.selectLines(1, 2);
  assert.deepEqual(page.quote().record, { index: 1 }, "from its header into the first: the first");
  assert.ok(page.of("problem").length === 0, "nothing refused");
}
{
  const page = await framed(panels.jsonl);
  assert.deepEqual(page.of("ready")[0].views, ["raw"]);
  page.selectLines(3);
  const quoted = page.quote({ context: "lines" });
  assert.deepEqual([quoted.record, quoted.lines], [{ index: 3 }, { start: 3, end: 3 }], "a JSONL's line its record");
}
{
  const page = await framed(panels.yaml);
  const [ready] = page.of("ready");
  assert.deepEqual([ready.view, ready.views, ready.lines], ["source", ["source"], 6], "a YAML of CRLF: six lines");
  page.selectLines(2);
  const quoted = page.quote();
  assert.deepEqual([quoted.view, quoted.lines, quoted.text, quoted.record], ["source", { start: 2, end: 2 }, '  title: "季度简报"', undefined], "a text's quote: its lines, no record");
  assert.equal(quoted.locate.start, panels.yaml.config.md.indexOf("  title"), "its offsets the source's (CRLF counted)");
}
{
  const page = await framed(panels["web-html"]);
  assert.notEqual(page.window.document.title, "脚本跑了", "a plain page's script never ran");
  assert.deepEqual(page.of("ready")[0].views, ["source"]);
}
{
  const page = await framed(panels.image);
  const [ready] = page.of("ready");
  assert.deepEqual([ready.view, ready.views, ready.doc.format], ["image", ["image"], "image"]);
  assert.equal(page.rows.length, 0, "no lines");
  assert.ok(page.window.document.querySelector("img[data-embed-picture]"), "the picture alone");
  const quoted = page.quote();
  assert.deepEqual({ ...quoted, doc: undefined }, { doc: undefined, view: "image", text: "", image: { path: "docs/chart.png", width: 240, height: 120 }, whole: true }, "the picture whole");
  assert.deepEqual([quoted.doc.provider, quoted.doc.path, quoted.doc.version], ["snapshot", "docs/chart.png", "kind-image"]);
  page.send(page.host("reveal", { quote: quoted }, "r1"));
  assert.deepEqual(page.of("place").at(-1).found, { state: "exact" }, "a quote of this picture: where the page is");
  page.send(page.host("reveal", { line: 3 }, "r2"));
  assert.deepEqual(page.of("place").at(-1).found, { state: "lost" }, "a line of a picture: none");
  assert.equal(page.of("problem").length, 0);
}

for (const page of pagesOpen) page.window.close();
await embed.close();

console.log("Checked a snapshot's kinds: its formats made of the format rows and the embed's table, each sample of a code file, a text, a CSV, a JSONL, a plain page, a CRLF YAML and a picture taken and what is not of its kind refused; a picture kept as its bytes and served at its own path; each page in its own view through a grant's panel (v1's Markdown alone); a CSV's and a JSONL's quote with its record, a picture's whole.");
