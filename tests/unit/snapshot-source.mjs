import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SNAPSHOT_LIMITS, checkSnapshot, manifestId, readManifest, sha256Of, snapshotFiles, snapshotObject, snapshotPathProblem, snapshotPlace, snapshotResource, snapshotRoot } from "../../src/core/snapshots.mjs";
import { lineQuote, quoteProblems, sourceQuote, unitAtLine } from "../../src/formats/markdown/lines.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { snapshotPage, snapshotView } from "../../src/server/snapshot-page.mjs";
import { REMOTE_OFF } from "../../src/shared/remote-picture.mjs";

// A snapshot (docs/embed.md): src/core/snapshots.mjs (the bundle a host hands in, checked; the
// manifest; where a reference leads, in the manifest alone), src/server/snapshot-store.mjs (kept by content, revoked, cleaned
// past the quota) and src/server/snapshot-page.mjs (the page read only). The checks the plan names: two versions of one
// report.md whose words move from line 120 to 140 and back; a picture of the same name in each, each version's own; one
// withdrawn, missing there and never taken from the other version or a disk; the portable path rule; a hash that is not the
// bytes' refused; the quota's cleaning. Every snapshot of the test is made up here.

const data = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-source-")));
const encode = (text) => new TextEncoder().encode(text);
// Two pictures of one name, different bytes (a PNG of one pixel, and the same with bytes after its end).
const PNG_A = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
const PNG_B = Buffer.concat([PNG_A, Buffer.from("version two")]);
const bundle = ({ id = "artifact-1", file = "report.md", text, resources = [], dialect = null, format = "markdown" }) => {
  const source = encode(text);
  return { artifact: { id, sha256: sha256Of(source) }, path: file, format, source, dialect, resources: resources.map(([where, bytes]) => ({ path: where, sha256: sha256Of(bytes), bytes })) };
};

// ---------- the portable path rule ----------
for (const good of ["chart.png", "a/b.png", "图/表 1.png", "docs/weekly/report.md", "x".repeat(1024)]) assert.equal(snapshotPathProblem(good), null, good);
for (const bad of ["", "/a.png", "a//b.png", "../a.png", "a/../b.png", "a/./b.png", ".", "a\\b.png", "C:/a.png", "a:b.png", "con", "nul.txt", "COM1.png", "lpt9", "a./b.png", "a /b.png", "a.", "x".repeat(1025), "a\u0001b", "a\u007fb", "a?.png", "a*.png", null, 3]) {
  assert.equal(snapshotPathProblem(bad), "shape", JSON.stringify(bad));
}

// ---------- a bundle checked ----------
// report.md, first version: the words 收入 twice, the second time on line 120; a picture beside it.
const lines = ["# 季度报告"];
for (let at = 1; at < 119; at++) lines.push(at % 2 === 1 || at === 118 ? "" : `第 ${at} 行的段落。`);
lines[2] = "收入 是本季度的重点。";
lines.push("第二处：收入在这里。", "", "![图表](./chart.png)", "");
const first = lines.join("\n");
assert.equal(first.split("\n")[119], "第二处：收入在这里。", "the second 收入 on line 120");
// The second version: twenty lines put first, the same words on line 140, another picture of the same name.
const second = [...Array.from({ length: 20 }, (_, at) => (at % 2 === 0 ? `前言 ${at}` : "")), first].join("\n");
assert.equal(second.split("\n")[139], "第二处：收入在这里。", "the same words on line 140");

const one = bundle({ text: first, resources: [["chart.png", PNG_A]] });
const checked = checkSnapshot(one);
assert.equal(checked.ok, true, JSON.stringify(checked));
assert.equal(checked.manifest.id, manifestId(checked.manifest), "its id is the hash of what names it");
assert.deepEqual(checked.manifest.resources, { "chart.png": { sha256: sha256Of(PNG_A), size: PNG_A.length } });
assert.equal(checked.manifest.source.sha256, one.artifact.sha256, "the source's hash the host's, checked");
assert.equal(Object.hasOwn(checked.manifest, "revoked"), false, "a manifest says what the snapshot is, nothing of what a host withdrew (its claim's: tests/unit/host-grants.mjs)");
assert.equal(checkSnapshot(bundle({ text: first, resources: [["chart.png", PNG_A]] })).manifest.id, checked.manifest.id, "the same bundle, the same snapshot");
const two = bundle({ text: first, resources: [["b.png", PNG_B], ["a.png", PNG_A]] });
assert.equal(checkSnapshot(two).manifest.id, checkSnapshot({ ...two, resources: [...two.resources].reverse() }).manifest.id, "its resources' order names nothing");
assert.notEqual(checkSnapshot(bundle({ id: "artifact-2", text: first, resources: [["chart.png", PNG_A]] })).manifest.id, checked.manifest.id, "another artifact, another snapshot");
assert.deepEqual(readManifest(JSON.parse(JSON.stringify(checked.manifest))), checked.manifest, "a manifest read back as it was kept");
assert.equal(readManifest({ ...JSON.parse(JSON.stringify(checked.manifest)), path: "other.md" }), null, "a manifest changed by hand: its id is not its own");

// Refused: a hash that is not the bytes' (the source's, a resource's), another format, a path of no Markdown, bytes that are
// no UTF-8, two paths that are one, too many, too large, a field of another shape.
const refusedFor = (value) => checkSnapshot(value).reason;
assert.equal(refusedFor({ ...one, artifact: { ...one.artifact, sha256: sha256Of("another text") } }), "digest");
assert.equal(refusedFor({ ...one, resources: [{ ...one.resources[0], sha256: sha256Of(PNG_B) }] }), "digest");
assert.equal(refusedFor({ ...one, format: "html" }), "unsupported");
assert.equal(refusedFor({ ...one, path: "report.txt" }), "unsupported");
const latin = new Uint8Array([0x23, 0x20, 0xe9, 0x74, 0xe9, 0x0a]);
assert.equal(refusedFor({ ...one, source: latin, artifact: { ...one.artifact, sha256: sha256Of(latin) } }), "unsupported", "a source that is not UTF-8");
assert.equal(refusedFor(bundle({ text: first, resources: [["chart.png", PNG_A], ["Chart.png", PNG_B]] })), "conflict", "two paths that differ in case alone");
assert.equal(refusedFor(bundle({ text: first, resources: [["report.md", PNG_A]] })), "conflict", "a resource at the document's own path");
assert.equal(refusedFor(bundle({ text: first, resources: Array.from({ length: SNAPSHOT_LIMITS.resources + 1 }, (_, at) => [`p${at}.png`, PNG_A]) })), "too-large");
const big = new Uint8Array(SNAPSHOT_LIMITS.source + 1).fill(0x61);
assert.equal(refusedFor({ ...one, source: big, artifact: { ...one.artifact, sha256: sha256Of(big) } }), "too-large");
assert.equal(refusedFor({ ...one, artifact: { id: "", sha256: one.artifact.sha256 } }), "shape");
assert.equal(refusedFor({ ...one, artifact: { id: "a", sha256: "ABC" } }), "shape");
assert.equal(refusedFor({ ...one, resources: [{ path: "../x.png", sha256: sha256Of(PNG_A), bytes: PNG_A }] }), "shape");
assert.equal(refusedFor(null), "shape");

// ---------- where a reference leads: the manifest alone ----------
const nested = checkSnapshot(bundle({ file: "docs/weekly/report.md", text: "x", resources: [["docs/img/a.png", PNG_A], ["docs/weekly/b.png", PNG_B], ["top.png", PNG_A]] })).manifest;
assert.equal(snapshotResource(nested, "../img/a.png").path, "docs/img/a.png", "a path from the document's folder");
assert.equal(snapshotResource(nested, "./b.png").path, "docs/weekly/b.png");
assert.equal(snapshotResource(nested, "b.png?x=1#y").path, "docs/weekly/b.png", "read as a browser reads an address");
assert.equal(snapshotResource(nested, "/top.png").path, "top.png", "a path from the snapshot's root");
assert.equal(snapshotResource(nested, "../../top.png").path, "top.png");
assert.equal(snapshotResource(nested, "c.png").reason, "missing", "a file the manifest does not list");
assert.equal(snapshotResource(nested, "../../../top.png").ok, false, "out of the snapshot's root");
assert.equal(snapshotResource(nested, "../IMG/A.png").reason, "missing", "another case is another path");
assert.equal(snapshotResource(nested, "../img/a.png", { purpose: "embed" }).ok, false, "a picture is no embed");
assert.equal(snapshotResource(nested, "report.md").ok, false, "the document is no picture of itself");
// The snapshot's disk: what the manifest lists and the folders it holds, nothing else (no disk is read: the core reads none).
const files = snapshotFiles(nested);
const inRoot = (relative) => path.join(snapshotRoot(nested), ...relative.split("/"));
assert.equal(files.realpath(inRoot("docs/img/a.png")), inRoot("docs/img/a.png"));
assert.equal(files.realpath(inRoot("docs")), inRoot("docs"), "a folder it holds");
assert.equal(files.realpath(inRoot("docs/img/c.png")), null, "a path outside the manifest is no file");
assert.equal(files.realpath(inRoot("docs/IMG/a.png")), null);
assert.equal(files.realpath(path.join(snapshotRoot(nested), "..", "other", "a.png")), null, "a path outside its root");
assert.equal(files.realpath(os.tmpdir()), null, "a real folder of the disk is none of the snapshot's");
assert.deepEqual(files.excluded(), []);
assert.equal(snapshotPlace(nested).relativePath, "docs/weekly/report.md");
// Obsidian's embeds by their name alone: the one file of that name, never one of several.
const vault = checkSnapshot(bundle({ file: "vault/a.md", text: "![[chart.png]]", dialect: { wikilinks: true }, resources: [["assets/chart.png", PNG_A], ["x/one.png", PNG_A], ["y/one.png", PNG_B]] })).manifest;
assert.equal(snapshotResource(vault, "chart.png", { wiki: true }).path, "assets/chart.png");
assert.equal(snapshotResource(vault, "CHART.png", { wiki: true }).path, "assets/chart.png", "a name in any case, as Obsidian finds it");
assert.equal(snapshotResource(vault, "one.png", { wiki: true }).reason, "missing", "two files of the name: neither");
assert.equal(snapshotResource(vault, "chart.png").reason, "missing", "not an embed: from the document's folder alone");

// ---------- the store: two versions, the same name ----------
const store = createSnapshotStore({ data });
const v1 = await store.put(bundle({ text: first, resources: [["chart.png", PNG_A]] }));
const v2 = await store.put(bundle({ text: second, resources: [["chart.png", PNG_B]] }));
assert.equal(v1.ok && v2.ok, true);
assert.notEqual(v1.id, v2.id);
assert.equal(v1.added, true);
assert.equal((await store.put(bundle({ text: first, resources: [["chart.png", PNG_A]] }))).added, false, "handed in again: the same snapshot");
assert.equal(fs.existsSync(path.join(data, "snapshots", "objects", sha256Of(PNG_A))), true, "objects by their content");
assert.equal(fs.existsSync(path.join(data, "snapshots", "manifests", `${v1.id}.json`)), true);

const address = (id) => (relative) => `/snapshot-test/${id}/${relative}`;
const target = (text) => text.indexOf("收入", text.indexOf("收入") + 1);
// Opened, quoted, opened again: the words where that version has them.
const quoteAt = async (id) => {
  const { text, manifest } = await store.source(id);
  const page = await snapshotPage({ manifest, text, address: address(id) });
  assert.equal(page.view, "rendered");
  const at = target(text);
  const quote = sourceQuote(text, at, at + 2, { artifact: manifest.artifact });
  assert.deepEqual(quoteProblems(quote), []);
  const landed = unitAtLine(page.lines, quote.anchor.startLine);
  return { page, quote, landed, line: lineQuote(text, quote.anchor.startLine, quote.anchor.endLine), manifest };
};
const firstRead = await quoteAt(v1.id);
assert.deepEqual(firstRead.quote.anchor, { kind: "text_range", startLine: 120, endLine: 120 });
assert.equal(firstRead.quote.excerpt, "收入");
assert.deepEqual(firstRead.quote.artifact, { id: "artifact-1", sha256: v1.manifest.artifact.sha256 }, "the host's reference handed back");
assert.equal(firstRead.landed.exact, true);
assert.equal(firstRead.landed.unit.startLine, 120, "a reveal of line 120 lands on the paragraph there");
assert.equal(firstRead.line.excerpt, "第二处：收入在这里。");
const secondRead = await quoteAt(v2.id);
assert.deepEqual(secondRead.quote.anchor, { kind: "text_range", startLine: 140, endLine: 140 });
assert.equal(secondRead.quote.excerpt, "收入");
assert.equal(secondRead.landed.unit.startLine, 140);
const again = await quoteAt(v1.id);
assert.deepEqual(again.quote.anchor, { kind: "text_range", startLine: 120, endLine: 120 }, "the first version read again: line 120 still");

// Each version's picture its own: its page names its own snapshot's file, and the store gives each its own bytes.
assert.ok(firstRead.page.html.includes(`src="/snapshot-test/${v1.id}/chart.png" data-ge-src="./chart.png"`), "the first version's picture");
assert.ok(secondRead.page.html.includes(`src="/snapshot-test/${v2.id}/chart.png" data-ge-src="./chart.png"`), "the second version's");
assert.ok(!firstRead.page.html.includes(v2.id), "the first version's page names nothing of the second's");
const pictureOf = async (id) => store.object(id, "chart.png");
assert.equal(sha256Of((await pictureOf(v1.id)).bytes), sha256Of(PNG_A));
assert.equal(sha256Of((await pictureOf(v2.id)).bytes), sha256Of(PNG_B));
assert.equal((await pictureOf(v1.id)).type, "image/png");
assert.equal((await store.object(v1.id, "./chart.png")).reason, "missing", "a route's path is the manifest's exactly, never a reference read again");
assert.equal((await store.object(v1.id, "report.md")).reason, "missing", "the source is no picture of the route's");
// The page: no editor, no token, no live script; frozen.
for (const page of [firstRead.page, secondRead.page]) {
  assert.ok(!page.html.includes("doc-edit-map") && !/"token"\s*:/.test(page.html) && !page.html.includes("src/editor/page/editor.mjs"), "no editor and no token on a snapshot's page");
  assert.ok(!page.html.includes("/__gallery/events"), "no live script");
}
// The source view: its lines with their numbers.
const sourceView = await snapshotPage({ manifest: v1.manifest, text: first, view: "source", address: address(v1.id) });
assert.equal(sourceView.view, "source");
assert.match(sourceView.html, /<div class="ln" data-kind="same"><span><\/span><span>120<\/span><span><\/span><span>第二处：收入在这里。<\/span><\/div>/);

// ---------- withdrawn: missing there, never another's ----------
const withdrawn = await store.revoke({ id: v1.id, path: "chart.png" });
assert.deepEqual(withdrawn.paths, [{ id: v1.id, path: "chart.png" }]);
assert.deepEqual(withdrawn.objects, [sha256Of(PNG_A)], "an object no live path holds is deleted");
assert.equal((await pictureOf(v1.id)).reason, "revoked");
assert.equal(sha256Of((await pictureOf(v2.id)).bytes), sha256Of(PNG_B), "the second version's as it was");
const revokedPage = await snapshotPage({ ...(await store.source(v1.id)), address: address(v1.id) });
assert.ok(revokedPage.html.includes(`src="${REMOTE_OFF}" data-ge-src="./chart.png" data-snapshot-missing="revoked" title="资源不可用"`), "the grey picture, said unavailable");
assert.ok(!revokedPage.html.includes(`/snapshot-test/${v1.id}/chart.png`) && !revokedPage.html.includes(v2.id), "neither its own address nor the other version's");
assert.equal(snapshotResource((await store.manifest(v1.id)), "./chart.png").reason, "revoked");
assert.equal(snapshotFiles(await store.manifest(v1.id)).realpath(path.join(snapshotRoot(v1.manifest), "chart.png")), null, "a revoked file is no file of the snapshot's");
const english = await snapshotPage({ ...(await store.source(v1.id)), address: address(v1.id), lang: "en" });
assert.ok(english.html.includes('data-snapshot-missing="revoked" title="Resource unavailable"'));
// A picture of the same content in two snapshots: withdrawn from one, the other keeps it.
const v3 = await store.put(bundle({ file: "copy/report.md", text: first, resources: [["chart.png", PNG_B]] }));
const usedOf = (id) => fs.statSync(path.join(data, "snapshots", "manifests", `${id}.json`)).mtimeMs;
fs.utimesSync(path.join(data, "snapshots", "manifests", `${v3.id}.json`), new Date(1_000_000), new Date(1_000_000));
const fromThree = await store.revoke({ id: v3.id, path: "chart.png" });
assert.equal(usedOf(v3.id), 1_000_000, "a withdrawal is no use: its time of use as it was");
assert.deepEqual(fromThree.objects, [], "still held by the second version");
assert.equal((await pictureOf(v3.id)).reason, "revoked");
assert.equal(sha256Of((await pictureOf(v2.id)).bytes), sha256Of(PNG_B));
// Withdrawn by its content: every snapshot's file of it.
const byContent = await store.revoke({ object: sha256Of(PNG_B) });
assert.deepEqual(byContent.paths, [{ id: v2.id, path: "chart.png" }]);
assert.deepEqual(byContent.objects, [sha256Of(PNG_B)]);
assert.equal((await pictureOf(v2.id)).reason, "revoked");
// Handed in again: granted again (the host's word).
assert.equal((await store.put(bundle({ text: first, resources: [["chart.png", PNG_A]] }))).id, v1.id);
assert.equal(sha256Of((await pictureOf(v1.id)).bytes), sha256Of(PNG_A));
// Withdrawn whole: nothing of it.
assert.deepEqual((await store.revoke({ id: v2.id })).snapshots, [v2.id]);
assert.equal(await store.manifest(v2.id), null);
assert.equal((await store.source(v2.id)).reason, "missing");
assert.equal((await pictureOf(v2.id)).reason, "missing");
assert.equal((await store.revoke({ id: v2.id })).reason, "missing");
assert.equal((await store.revoke({ object: sha256Of("held by none") })).reason, "missing", "a content no snapshot holds");
assert.equal((await store.revoke({ object: "not a hash" })).reason, "missing");
assert.equal((await store.revoke({ id: v1.id, path: "other.png" })).reason, "missing");
// A store's file changed on the disk is none of it: a manifest by hand, an object's bytes.
const changedFile = path.join(data, "snapshots", "objects", sha256Of(PNG_A));
fs.writeFileSync(changedFile, PNG_B);
assert.equal((await pictureOf(v1.id)).reason, "missing", "an object whose bytes changed is no object");
fs.writeFileSync(changedFile, PNG_A);
const manifestFile = path.join(data, "snapshots", "manifests", `${v1.id}.json`);
const kept = fs.readFileSync(manifestFile, "utf8");
fs.writeFileSync(manifestFile, kept.replace('"report.md"', '"other.md"'));
assert.equal(await store.manifest(v1.id), null, "a manifest changed by hand");
fs.writeFileSync(manifestFile, kept);
assert.equal((await store.manifest(v1.id)).id, v1.id);
assert.equal(await store.manifest("../../etc"), null, "an id is a hash, nothing else");
assert.equal((await store.object(v1.id, "../chart.png")).reason, "missing");

// ---------- an HTML block, a picture written as HTML, one of the web ----------
const html = bundle({ file: "page.md", text: "# 页面\n\n<div><b>粗体</b><img src=\"chart.png\"></div>\n\n<img src=\"chart.png\" alt=\"图\">\n\n按 <kbd>K</kbd> 键。\n\n![网上的](https://example.com/x.png)\n\n![没有的](./none.png)\n\n[附件](chart.png)、[另一篇](other.md)、[网页](https://example.com/a)、[标题](#页面)、按 <a href=\"other.md\">这里</a>。\n", resources: [["chart.png", PNG_A]] });
const htmlKept = await store.put(html);
const htmlPage = await snapshotPage({ ...(await store.source(htmlKept.id)), address: address(htmlKept.id) });
assert.match(htmlPage.html, /<div class="doc-md-raw" data-md-kind="html"[^>]* data-md-hidden=""><div class="doc-md-limit" contenteditable="false"><\/div><\/div>/, "an HTML block a grey line");
assert.ok(!htmlPage.html.includes("<b>粗体</b>"), "none of its HTML drawn");
assert.ok(htmlPage.html.includes(`<figure class="doc-image"`) && htmlPage.html.includes(`src="/snapshot-test/${htmlKept.id}/chart.png" data-ge-src="chart.png" alt="图"`), "a picture written as HTML is a picture block, the snapshot's");
assert.ok(htmlPage.html.includes("<code>K</code>"), "a format written as HTML is the format");
assert.ok(htmlPage.html.includes(`src="${REMOTE_OFF}" data-ge-src="https://example.com/x.png" data-md-remote=""`), "a picture of the web never loaded");
assert.ok(htmlPage.html.includes('data-ge-src="./none.png" data-snapshot-missing="missing"'), "a picture the manifest does not list");
assert.ok(htmlPage.html.includes('<a data-ge-href="chart.png" data-snapshot-link="">附件</a>') && htmlPage.html.includes('<a data-ge-href="other.md" data-snapshot-link="">另一篇</a>') && htmlPage.html.includes('<a data-ge-href="other.md" data-snapshot-link="">这里</a>'), "a link to a file leads nowhere");
assert.ok(htmlPage.html.includes('<a href="https://example.com/a">网页</a>') && /<a href="#[^"]+">标题<\/a>/.test(htmlPage.html), "a link of the web and one to a heading stay");
assert.ok(!htmlPage.html.includes("/__gallery/edit/file/") && !htmlPage.html.includes("/__gallery/media") && !/\/~fp-/.test(htmlPage.html), "no address of a folder's route on a snapshot's page");
assert.throws(() => snapshotView('<img src="chart.png">', { manifest: htmlKept.manifest, address: () => "relative/chart.png" }), /from the site's root/, "an address the render would read as a file of a folder is refused");

// ---------- the quota: the ones used longest ago go ----------
let clock = 0;
const small = createSnapshotStore({ data: removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-quota-"))), quota: 2600, now: () => clock });
const sized = (name, fill) => bundle({ file: `${name}.md`, text: `# ${name}`, resources: [[`${name}.png`, new Uint8Array(1000).fill(fill)]] });
const a = await small.put(sized("a", 1));
clock = 100_000;
const b = await small.put(sized("b", 2));
clock = 200_000;
assert.ok(await small.manifest(a.id), "a used again");
clock = 300_000;
const c = await small.put(sized("c", 3));
assert.equal(await small.manifest(b.id), null, "the one used longest ago went");
assert.ok((await small.manifest(a.id)) && (await small.manifest(c.id)), "the one used again and the one just handed in stayed");
assert.ok((await small.usage()).bytes <= 2600, "under the quota");
assert.equal((await small.put(bundle({ file: "huge.md", text: "x", resources: [["h.png", new Uint8Array(3000)]] }))).reason, "too-large", "a bundle past the quota");
assert.equal(snapshotObject(a.manifest, "a.png").ok, true);

console.log("Checked snapshots: the portable path rule, a bundle checked (its hashes Gallery's own, another format, no UTF-8, two paths of one, too many, too large), its id the hash of what names it, a manifest changed by hand refused; references in the manifest alone (from the document's folder, from the root, out of the root, another case, an embed by its name, never one of several), its disk none but the manifest's; two versions of report.md, the words on line 120 and 140 and on 120 again, each version's picture its own; a picture withdrawn missing there and never another's, one content in two snapshots, withdrawn by content, granted again, withdrawn whole; an object or manifest changed on the disk none of the store's; an HTML block a grey line, a picture of the web never loaded, a link to a file leading nowhere; the quota's cleaning by last use.");
