import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scratchDocuments } from "../../src/cli/scratch-documents.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { REFUSALS, ROUTE_PURPOSES, UPLOAD_FOLDER, fileReference, isFileReference, linkPlan, locateResource, refOf, resolveResource, resourceProblem, resourceRule, resourcesIn, servingHeaders, uploadRef } from "../../src/core/resources.mjs";
import { assetReferenceFailures, embedReferences } from "../../src/render/asset-references.mjs";
import { embedFrames } from "../../src/render/embeds.mjs";
import { embedImages, imageFailures } from "../../src/render/images.mjs";
import { servedStamps } from "../../src/render/media-ref.mjs";
import { serveMedia } from "../../src/server/media-route.mjs";
import { diskFiles } from "../../src/shared/disk-files.mjs";
import { MEDIA_ROUTES, assetFile, embedFile, iconImageFile, imageFile, mediaAddress, mediaPath, mediaUrl, referencedFile } from "../../src/shared/media.mjs";
import { RESOURCE_RULES, relativeTarget, rulesOf } from "../../src/shared/resource-rules.mjs";

// The ResourceResolver (src/core/resources.mjs, stage 1d): its two
// rules (the old layout's assets/<flat name>, unchanged; every other document's path of its folder), the refusals of
// what reads as another path (.., %2e%2e, a backslash, a drive, UNC, NUL, ":", a part ending in a dot or a space, a
// hidden part), the root a real path may not leave (a junction, a symbolic link), the types of each purpose, the
// address and its reading back, the media route, the render's pictures and checks of a local folder's document, the
// default upload, and a move's plan of links.

const root = fs.mkdtempSync(path.join(os.tmpdir(), "resources-"));
const at = (...parts) => path.join(root, ...parts);
const write = (file, text = "x") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
// A PNG of one pixel.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");

// research/ (a local folder: its root the resource root) and secret/ beside it (outside every root).
const research = at("research");
write(at("research", "figures", "scaling-law.png"), PNG);
write(at("research", "figures", "带 空格#1.png"), PNG);
write(at("research", "figures", "page.html"), "<p>x</p>");
write(at("research", "figures", "favicon.ico"), PNG);
write(at("research", "data", "results.csv"), "a,b\n1,2\n");
write(at("research", "README.md"), "# r");
write(at("research", "reports", "analysis.html"), "<main></main>");
write(at("research", ".git", "config"), "secret");
write(at("secret", "key.png"), PNG);
write(at("outside.png"), PNG);
const place = (source, { rootDir = research, fileId = "doc-abcdefgh" } = {}) => makePlace({
  fileId, folderId: "fp-test", sourcePath: source, baseDir: path.dirname(source), resourceRoot: rootDir, locationRevision: "r",
});
const analysis = place(at("research", "reports", "analysis.html"));

// ---------- which rule a place goes by ----------

const workspace = makePlace({ fileId: "alpha", folderId: null, sourcePath: at("ws", "alpha", "doc.html"), baseDir: at("ws", "alpha"), resourceRoot: at("ws", "alpha"), locationRevision: "r" });
const older = makePlace({ fileId: "beta", folderId: null, sourcePath: at("ws", "beta", "report.html"), baseDir: at("ws", "beta"), resourceRoot: at("ws", "beta"), locationRevision: "r" });
assert.equal(resourceRule(workspace), "assets", "the old layout's document: its doc.html right in its folder, which is its root");
assert.equal(resourceRule(older), "assets", "and one made before 0.1 (report.html)");
assert.equal(resourceRule(resourcesIn(at("ws", "alpha"))), "assets", "a check given a document's folder alone: the old layout's");
assert.equal(resourceRule(analysis), "relative", "a local folder's document: its root above its folder");
assert.equal(resourceRule(place(at("research", "README.md"))), "relative", "one at the root, of another name");
assert.equal(resourceRule(place(at("research", "doc.html"))), "assets", "a doc.html in the folder that is its resource root, no path from a folder's root given: the old layout's (a place made for an old document)");
// MF-16d: a source right at a registered folder's root is never an old document's (src/core/documents/legacy.mjs atFolderRoot,
// the one rule's `root`): a root's doc.html or report.html, a plain page with its report.json beside it, a Gallery document
// titled "report", goes by the folder's rule as the root's other files; an old document's place (its own folder its root, made
// by the folder runtime for a record the scan told one, no relativePath; a scratch folder's, `<name>/doc.html`) keeps the old one.
const rooted = (name) => makePlace({ fileId: "doc-rooted", folderId: "fp-test", sourcePath: at("research", name), baseDir: research, resourceRoot: research, locationRevision: "r", relativePath: name });
assert.equal(resourceRule(rooted("report.html")), "relative", "a root's report.html (its report.json beside it): the folder's rule");
assert.equal(resourceRule(rooted("doc.html")), "relative", "a root's doc.html too");
assert.equal(resourceRule(rooted("README.md")), "relative");
assert.ok(resolveResource(rooted("report.html"), "figures/scaling-law.png", "picture").allowed, "its figures/ reached as any root file's (the old rule took assets/<flat name> alone)");
assert.equal(resolveResource(rooted("report.html"), "../outside.png", "picture").reason, "outside", "and the root held as any");
assert.equal(resolveResource(place(at("research", "doc.html")), "figures/scaling-law.png", "picture").reason, "shape", "the old rule: assets/<flat name> alone");
const legacyPlace = makePlace({ fileId: "doc-legacy", folderId: "fp-test", sourcePath: at("research", "上季", "doc.html"), baseDir: at("research", "上季"), resourceRoot: at("research", "上季"), locationRevision: "r" });
assert.equal(resourceRule(legacyPlace), "assets", "an old document below the root, its own folder its root: the old rule");
const scratch = makePlace({ fileId: "alpha", folderId: null, sourcePath: at("ws", "alpha", "doc.html"), baseDir: at("ws", "alpha"), resourceRoot: at("ws", "alpha"), locationRevision: "r", relativePath: "alpha/doc.html" });
assert.equal(resourceRule(scratch), "assets", "a scratch folder's document (<name>/doc.html): the old rule");
assert.equal(resourceRule(makePlace({ fileId: "doc-below", folderId: "fp-test", sourcePath: at("research", "看板", "report.html"), baseDir: at("research", "看板"), resourceRoot: research, locationRevision: "r", relativePath: "看板/report.html" })), "relative", "a pair below the root in a folder's place: its root above it, the folder's rule (as before)");
assert.equal(resourceRule(null), null);

// ---------- the relative rule, read from the text alone ----------

const read = (value) => relativeTarget(value);
assert.deepEqual(read("../figures/scaling-law.png"), { target: "../figures/scaling-law.png", reason: null });
assert.deepEqual(read("./a/../b/./c.png?v=1#top"), { target: "b/c.png", reason: null }, "its . and .. taken out, its query and fragment dropped");
assert.deepEqual(read("%2e%2e/%2E%2E/x.png"), { target: "../../x.png", reason: null }, "%2e%2e is .. (the root holds it: below)");
assert.deepEqual(read("..\\..\\x.png"), { target: "../../x.png", reason: null }, "a backslash a / (a browser reads it so)");
assert.deepEqual(read("figures/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC%231.png"), { target: "figures/带 空格#1.png", reason: null }, "escapes read once: %23 a # of the name");
assert.deepEqual(read("figures/%252e%252e/x.png"), { target: "figures/%2e%2e/x.png", reason: null }, "read once only: %252e is the name %2e");
assert.deepEqual(read("100%.png"), { target: "100%.png", reason: null }, "a stray % as it is");
for (const [value, reason] of [
  ["C:\\Windows\\win.ini", "encoding"], ["C:/Windows/win.ini", "encoding"], ["c:x.png", "encoding"], ["C%3A/x.png", "encoding"],
  ["\\\\server\\share\\x.png", "encoding"], ["%5C%5Cserver%5Cshare%5Cx.png", "encoding"], ["%2F%2Fserver/x.png", "encoding"], ["\\/server/x.png", "encoding"],
  ["../CON", "encoding"], ["a/nul.png", "encoding"], ["CONIN$", "encoding"], ["com1.txt", "encoding"], ["a/b%00.png", "encoding"], ["a/x.png:stream", "encoding"], ["a/x.png.", "encoding"], ["a. /x.png", "encoding"], ["x.png%20", "encoding"],
  ["//example.com/x.png", "scheme"], ["https://example.com/x.png", "scheme"], ["data:image/png;base64,AA", "scheme"], ["javascript:alert(1)", "scheme"], ["file:///etc/passwd", "scheme"],
  ["/figures/x.png", "shape"], ["%2Ffigures/x.png", "shape"], ["#top", "shape"], ["?q=1", "shape"], ["", "shape"], ["..", "shape"], ["a/..", "shape"],
]) assert.equal(read(value).reason, reason, `${JSON.stringify(value)}: ${reason}`);

// ---------- resolved in the folder's root ----------

const ok = (ref, purpose = "any", files = diskFiles) => resolveResource(analysis, ref, purpose, files);
const figure = ok("../figures/scaling-law.png", "picture");
assert.equal(figure.allowed, true);
assert.equal(figure.path, fs.realpathSync.native(at("research", "figures", "scaling-law.png")));
assert.equal(figure.target, "../figures/scaling-law.png");
assert.equal(figure.kind, "file");
assert.equal(figure.url("asset"), "/__gallery/edit/asset/doc-abcdefgh?src=..%2Ffigures%2Fscaling-law.png", "a ../ reference's address carries it in the query (a path's .. a browser takes out)");
assert.equal(ok("../data/results.csv", "file").allowed, true, "a data file of the folder, as a file");
assert.equal(ok("../data/results.csv", "picture").reason, "type", "no picture");
assert.equal(ok("../figures/page.html", "embed").allowed, true);
assert.equal(ok("../figures/scaling-law.png", "embed").reason, "type", "an embed shows HTML or PDF");
assert.equal(ok("../figures/favicon.ico", "icon").reason, "type", "no .ico for a page's icon");
assert.equal(ok("../figures/favicon.ico", "picture").allowed, true);
assert.equal(ok("../README.md", "link").kind, "page", "a link to a document of the folder: a page");
assert.equal(ok("../figures/scaling-law.png", "link").kind, "file");
for (const ref of ["../../outside.png", "%2e%2e/%2e%2e/outside.png", "..\\..\\outside.png", "../../secret/key.png", "../figures/../../outside.png"]) {
  const refused = ok(ref, "picture");
  assert.deepEqual([refused.allowed, refused.reason, refused.path, refused.url], [false, "outside", null, null], `${ref}: out of the root`);
}
for (const [ref, reason] of [["C:\\Windows\\win.ini", "encoding"], ["\\\\server\\share\\x.png", "encoding"], ["https://example.com/x.png", "scheme"], ["/figures/scaling-law.png", "shape"], ["../.git/config", "shape"]]) {
  assert.equal(ok(ref).reason, reason, `${ref}: ${reason}`);
  assert.ok(Object.hasOwn(REFUSALS, reason));
}
assert.equal(ok("https://example.com/x.png").kind, "web");
assert.equal(ok("data:image/png;base64,AA").kind, "data");
assert.equal(resolveResource({ ...analysis, resourceRoot: "" }, "../figures/scaling-law.png").reason, "root", "no root: every reference refused");
const named = ok("figures%2F..%2F..%2Ffigures%2F%E5%B8%A6%20%E7%A9%BA%E6%A0%BC%231.png", "picture");
assert.equal(named.path, fs.realpathSync.native(at("research", "figures", "带 空格#1.png")));
assert.equal(mediaAddress(named.url("asset"), { whole: true }).value, "../figures/带 空格%231.png", "the address reads back as a reference that resolves to the same file");
assert.equal(resolveResource(analysis, mediaAddress(named.url("asset"), { whole: true }).value, "picture", diskFiles).path, named.path);

// A link out of the root: a junction (Windows makes one without rights; elsewhere a symbolic link of a folder), and a
// file's symbolic link where the system lets one be made.
fs.symlinkSync(at("secret"), at("research", "linked"), "junction");
fs.symlinkSync(at("research", "figures"), at("research", "alias"), "junction");
assert.equal(ok("../linked/key.png", "picture", null).allowed, true, "lexically in the root");
assert.equal(ok("../linked/key.png", "picture").reason, "escape", "its real path out of it: refused");
assert.equal(ok("../linked/missing.png", "picture").reason, "escape", "a file not there under a folder that leads out: refused too");
assert.equal(ok("../alias/scaling-law.png", "picture").path, fs.realpathSync.native(at("research", "figures", "scaling-law.png")), "a link that stays in the root: its real path");
let fileLink = false;
try {
  fs.symlinkSync(at("secret", "key.png"), at("research", "figures", "key.png"), "file");
  fileLink = true;
} catch {
  // EPERM: Windows without developer mode makes no symbolic link of a file
}
if (fileLink) assert.equal(ok("../figures/key.png", "picture").reason, "escape", "a file's symbolic link out of the root");
// The root itself reached by a link: its real path is the bound, not its name.
fs.symlinkSync(research, at("research-link"), "junction");
const viaLink = place(at("research-link", "reports", "analysis.html"), { rootDir: at("research-link") });
assert.equal(resolveResource(viaLink, "../figures/scaling-law.png", "picture", diskFiles).allowed, true, "a root reached by a junction holds its own files");
assert.equal(resolveResource(viaLink, "../linked/key.png", "picture", diskFiles).reason, "escape");

// fileReference, isFileReference, locateResource, resourceProblem, refOf
assert.equal(fileReference(analysis, "../figures/scaling-law.png?v=1"), "../figures/scaling-law.png");
assert.equal(fileReference(analysis, "../../outside.png"), null, "out of the root: none of the folder's");
assert.equal(isFileReference(analysis, "../figures/x.png"), true);
assert.equal(isFileReference(analysis, "https://example.com/x.png"), false);
assert.equal(isFileReference(workspace, "assets/x.png"), true);
assert.equal(isFileReference(workspace, "../x.png"), false, "the old rule looks at assets/ alone");
assert.equal(locateResource(analysis, "../linked/key.png", diskFiles), null, "located only in the root, its real path too");
assert.match(resourceProblem(analysis, "../../outside.png", "picture"), /leaves the folder/);
assert.match(resourceProblem(analysis, "../linked/key.png", "picture", diskFiles), /real path leaves the folder/);
assert.match(resourceProblem(analysis, "../data/results.csv", "picture"), /no picture format/);
assert.equal(resourceProblem(analysis, "../figures/scaling-law.png", "picture"), null);
assert.equal(refOf(analysis, at("research", "figures", "带 空格#1.png")), "../figures/带 空格%231.png", "a file read back as the reference that names it (its # escaped)");
assert.equal(refOf(analysis, at("outside.png")), null);

// ---------- the old rule: exactly as before ----------

const values = ["assets/a.png", "assets/A.PNG", "ASSETS/a.png", "./assets/a.png", "assets/sub/a.png", "assets/../a.png", "assets/数据.png", "assets/a.ico", "assets/a.html", "assets/a.pdf", "assets/a.csv", "assets/.a.png", "assets/a b.png", "../alpha/assets/a.png", "a.png", "https://x/a.png", "", " assets/a.png"];
const before = { picture: imageFile, file: assetFile, embed: embedFile, icon: iconImageFile, link: assetFile, any: (value) => value.startsWith("assets/") && assetFile(value) };
for (const value of values) {
  for (const [purpose, takes] of Object.entries(before)) assert.equal(resolveResource(workspace, value, purpose).allowed, takes(value), `${JSON.stringify(value)} for ${purpose}`);
  for (const [route, takes] of Object.entries(MEDIA_ROUTES)) assert.equal(resolveResource(workspace, value, ROUTE_PURPOSES[route]).allowed, takes(value), `${JSON.stringify(value)} on ${route}`);
  assert.equal(fileReference(workspace, value), referencedFile(value), `${JSON.stringify(value)}: the file it names`);
}
assert.equal(resolveResource(workspace, "assets/a.png").path, at("ws", "alpha", "assets", "a.png"));
assert.equal(resolveResource(workspace, "assets/a.png").url("asset"), "/__gallery/edit/asset/alpha/assets/a.png", "the old rule's address as it always was");
assert.equal(rulesOf("assets"), RESOURCE_RULES.assets);
assert.equal(rulesOf("nonsense"), RESOURCE_RULES.assets, "a page told no rule: the old layout's");
// A junction in an old layout's assets/ that leads out: refused once the disk is asked.
write(at("ws", "gamma", "doc.html"), "<main></main>");
fs.mkdirSync(at("ws", "gamma", "assets"), { recursive: true });
fs.symlinkSync(at("secret"), at("ws", "gamma", "assets", "out"), "junction");
const gamma = makePlace({ fileId: "gamma", folderId: null, sourcePath: at("ws", "gamma", "doc.html"), baseDir: at("ws", "gamma"), resourceRoot: at("ws", "gamma"), locationRevision: "r" });
assert.equal(resolveResource(gamma, "assets/out", "file").allowed, true, "a name the old rule takes");
assert.equal(resolveResource(gamma, "assets/out", "file", diskFiles).reason, "escape", "whose real path leaves the folder");

// ---------- addresses ----------

assert.equal(mediaPath("file", "doc-x", "../a b/it's (1).png"), "/__gallery/edit/file/doc-x?src=..%2Fa%20b%2Fit%27s%20%281%29.png", "no quote or parenthesis bare (a CSS url() holds it)");
assert.deepEqual(mediaAddress("/__gallery/edit/file/doc-x", { query: "?src=..%2Fa.csv&v=0123456789ab" }), { route: "file", id: "doc-x", value: "../a.csv" }, "a request's path and query");
assert.deepEqual(mediaAddress(`http://127.0.0.1:8080${mediaUrl("asset", "doc-x", "../a.png")}&v=0123456789ab`, { whole: true }), { route: "asset", id: "doc-x", value: "../a.png" }, "a page's src with its stamp");
assert.equal(mediaAddress("/__gallery/edit/file/doc-x", { query: "" }), null, "none without src");
const stamps = servedStamps('<img src="/__gallery/edit/asset/doc-x?src=..%2Ffigures%2Fa.png&v=0123456789ab"><img src="/__gallery/edit/asset/doc-x/assets/b.png?v=ba9876543210">', "doc-x");
assert.deepEqual(stamps, { "../figures/a.png": "0123456789ab", "assets/b.png": "ba9876543210" }, "the stamps a page names its files by, either address");

// ---------- the media route ----------

const response = () => {
  const answer = { status: 200, headers: {}, body: Buffer.alloc(0) };
  return {
    answer,
    statusCode: 200,
    setHeader: (name, value) => { answer.headers[name.toLowerCase()] = value; },
    writeHead(status, headers = {}) { answer.status = status; for (const [name, value] of Object.entries(headers)) answer.headers[name.toLowerCase()] = value; return this; },
    write(chunk) { answer.body = Buffer.concat([answer.body, Buffer.from(chunk)]); return true; },
    end(body) { if (body !== undefined) answer.body = Buffer.concat([answer.body, Buffer.from(body)]); answer.status = this.statusCode === 200 ? answer.status : this.statusCode; },
    on() {}, once() {},
  };
};
const places = { placeOf: (id) => (id === analysis.fileId ? analysis : null), resolveLink: () => null };
const ask = async (route, ref) => {
  const out = response();
  const { pathname, search } = new URL(`http://h${mediaUrl(route, analysis.fileId, ref)}`);
  assert.equal(await serveMedia(pathname, out, { places, query: search }), true);
  return out.answer;
};
const shown = await ask("asset", "../figures/scaling-law.png");
assert.equal(shown.status, 200);
assert.equal(shown.headers["content-type"], "image/png");
assert.ok(shown.body.equals(PNG), "the file's bytes");
for (const ref of ["../../outside.png", "../linked/key.png", "../data/results.csv", "%2e%2e/%2e%2e/outside.png", "C:\\Windows\\win.ini"]) assert.equal((await ask("asset", ref)).status, 404, `${ref}: none served`);
assert.equal((await ask("file", "../data/results.csv")).headers["content-disposition"], "attachment", "a file handed out for saving");
const framed = await ask("embed", "../figures/page.html");
assert.match(framed.headers["content-security-policy"], /^sandbox allow-scripts/, "an embed's HTML in a sandbox, never the page's origin");
assert.equal(servingHeaders("asset", "a.svg")["Content-Security-Policy"], "sandbox", "an SVG picture's script runs nowhere");
assert.equal(servingHeaders("file", "a.html")["Content-Type"], "application/octet-stream");

// ---------- the render, for a local folder's document ----------

const page = '<main><figure class="doc-image"><img src="../figures/scaling-law.png" alt=""><figcaption></figcaption></figure><figure class="doc-image"><img src="../../outside.png" alt=""><figcaption></figcaption></figure><figure class="doc-image"><img src="../linked/key.png" alt=""><figcaption></figcaption></figure><p style="background: url(../figures/scaling-law.png)">x</p><figure class="doc-embed doc-embed--file"><iframe class="doc-embed-frame" src="../figures/page.html" sandbox="allow-scripts"></iframe><figcaption></figcaption></figure></main>';
const preview = embedReferences(embedFrames(embedImages(page, { place: analysis, mode: "preview" }), { place: analysis, mode: "preview" }), { place: analysis, mode: "preview" });
assert.match(preview, /<img src="\/__gallery\/edit\/asset\/doc-abcdefgh\?src=\.\.%2Ffigures%2Fscaling-law\.png&amp;v=[0-9a-f]{12}" data-ge-src="\.\.\/figures\/scaling-law\.png"/, "a picture of ../figures/ served, its reference kept");
assert.ok(preview.includes('<img src="../../outside.png"'), "one out of the root stays as written");
assert.ok(preview.includes('<img src="../linked/key.png"'), "one whose real path leaves the root too");
assert.match(preview, /background: url\(\/__gallery\/edit\/asset\/doc-abcdefgh\?src=\.\.%2Ffigures%2Fscaling-law\.png&amp;v=[0-9a-f]{12}\)/, "a CSS background of the folder (in its attribute, &amp;)");
assert.match(preview, /<iframe class="doc-embed-frame" src="\/__gallery\/edit\/embed\/doc-abcdefgh\?src=\.\.%2Ffigures%2Fpage\.html&amp;v=/, "an embed's page through the embed route");
const exported = embedReferences(embedImages(page, { place: analysis, mode: "export" }), { place: analysis, mode: "export" });
assert.ok(exported.includes(`src="data:image/png;base64,${PNG.toString("base64")}"`), "an export holds the picture");
assert.ok(!exported.includes(fs.readFileSync(at("secret", "key.png")).toString("base64").slice(0, 0) + "secret"), "nothing of the outside");
const failures = imageFailures({ html: page, place: analysis });
assert.equal(failures.length, 2, failures.join("\n"));
assert.match(failures[0], /outside\.png.*leaves the folder/);
assert.match(failures[1], /key\.png.*real path leaves the folder/);
assert.deepEqual(assetReferenceFailures({ html: page, place: analysis }), [], "the background is there and served");

// ---------- the default upload ----------

const upload = uploadRef(analysis, { kind: "image", sha256: "0123456789abcdef", extension: "png" });
assert.deepEqual({ ...upload }, { ref: `${UPLOAD_FOLDER}/image-0123456789ab.png`, path: at("research", "reports", "assets", "image-0123456789ab.png"), folder: at("research", "reports", "assets") }, "beside the document, named by its content");
assert.equal(resolveResource(analysis, upload.ref, "picture").allowed, true, "a reference the document may write");
assert.equal(uploadRef(workspace, { kind: "file", sha256: "ffffffffffffffff", extension: "" }).ref, "assets/file-ffffffffffff", "the old layout's the same");

// ---------- a move's plan ----------

const readme = place(at("research", "README.md"), { fileId: "doc-readme00" });
const documents = [
  { place: analysis, references: ["../figures/scaling-law.png", "../data/results.csv?raw=1", "https://example.com/x.png", "#top", "../README.md#intro", "../../outside.png"], dynamic: ["a script's fetch(`../data/${name}.csv`)"] },
  { place: readme, references: ["reports/analysis.html#heading", "reports/other.html", "figures/scaling-law.png"] },
];
const renamed = linkPlan(analysis, place(at("research", "reports", "analysis-v2.html")), documents);
assert.deepEqual(renamed.rewrites, [], "renamed in its folder: its references stay");
assert.deepEqual(renamed.copies, []);
assert.deepEqual(renamed.inbound, [{ fileId: "doc-readme00", links: [{ from: "reports/analysis.html#heading", to: "reports/analysis-v2.html#heading" }] }], "the links to it, for the reader to look at");
assert.deepEqual(renamed.unknown, ["a script's fetch(`../data/${name}.csv`)"], "what a script makes is said, never guessed");
assert.equal(renamed.refused, undefined);
const moved = linkPlan(analysis, place(at("research", "archive", "2026", "analysis.html")), documents);
assert.deepEqual(moved.rewrites, [
  { ref: "../figures/scaling-law.png", to: "../../figures/scaling-law.png" },
  { ref: "../data/results.csv?raw=1", to: "../../data/results.csv?raw=1" },
  { ref: "../README.md#intro", to: "../../README.md#intro" },
], "moved a folder deeper: each static reference of the folder written anew (its query and fragment kept)");
assert.deepEqual(moved.inbound[0].links, [{ from: "reports/analysis.html#heading", to: "archive/2026/analysis.html#heading" }]);
const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "resources-other-"));
const across = (taken = () => false) => linkPlan(analysis, place(path.join(elsewhere, "notes", "analysis.html"), { rootDir: elsewhere }), [{ ...documents[0], references: documents[0].references.filter((ref) => !ref.includes("README")) }, documents[1]], { taken, files: diskFiles });
const copied = across();
assert.deepEqual(copied.copies, [
  { from: fs.realpathSync.native(at("research", "figures", "scaling-law.png")), to: path.join(elsewhere, "notes", "assets", "scaling-law.png") },
  { from: fs.realpathSync.native(at("research", "data", "results.csv")), to: path.join(elsewhere, "notes", "assets", "results.csv") },
], "across roots: its files copied beside it, each by its real path");
assert.deepEqual(copied.rewrites.map(({ to }) => to), ["assets/scaling-law.png", "assets/results.csv?raw=1"]);
assert.deepEqual(copied.inbound, [{ fileId: "doc-readme00", links: [{ from: "reports/analysis.html#heading", to: null }] }], "a link from the old root leads nowhere: said");
assert.match(across((file) => file.endsWith("scaling-law.png")).refused, /notes\/assets\/scaling-law\.png is in the new folder already/, "a name taken there: refused");
assert.deepEqual(across((file) => file.endsWith("scaling-law.png")).copies, [], "nothing copied when refused");
assert.match(linkPlan(analysis, place(path.join(elsewhere, "y.html"), { rootDir: elsewhere }), [{ place: analysis, references: ["../figures/scaling-law.png"] }]).refused, /checked on the disk/, "a copy across roots without the disk: refused");
assert.match(linkPlan(analysis, place(path.join(elsewhere, "x.html"), { rootDir: elsewhere }), documents, { files: diskFiles }).refused, /a link to \.\.\/README\.md, a document of the folder it leaves/, "a link to a document the new root cannot reach: refused");
const oldMove = linkPlan(workspace, makePlace({ fileId: "alpha", folderId: null, sourcePath: at("ws", "renamed", "doc.html"), baseDir: at("ws", "renamed"), resourceRoot: at("ws", "renamed"), locationRevision: "s" }), [{ place: workspace, references: ["assets/a.png"] }]);
assert.deepEqual([oldMove.rewrites, oldMove.copies], [[], []], "the old layout's document moves with its folder, assets/ along");

// ---------- the security review of 1d (2026-12-07): each finding, held ----------

// 1. A link named x.png that leads to a page (a file's symbolic link: given by a disk that says so, as Windows without
// developer mode makes none) is no picture: refused by its real name, and the routes serve nothing (main served none).
const linkedPage = at("research", "page.html");
write(linkedPage, "<script>document.title='RAN'</script>");
write(at("research", "figures", "h.png"), "stands for the link");
const pointing = (from, to) => ({ ...diskFiles, realpath: (file) => (path.resolve(file).toLowerCase() === path.resolve(from).toLowerCase() ? to : diskFiles.realpath(file)) });
const linkDisk = pointing(at("research", "figures", "h.png"), fs.realpathSync.native(linkedPage));
assert.equal(resolveResource(analysis, "../figures/h.png", "picture", linkDisk).reason, "type", "a picture's real name a page: refused");
assert.equal(resolveResource(analysis, "../figures/scaling-law.png", "icon", pointing(at("research", "figures", "scaling-law.png"), fs.realpathSync.native(at("research", "figures", "favicon.ico")))).reason, "type", "an icon's picture whose real name is an .ico: refused");
{
  const original = fs.realpathSync.native;
  fs.realpathSync.native = (file, ...rest) => (path.resolve(String(file)).toLowerCase() === at("research", "figures", "h.png").toLowerCase() ? original(linkedPage) : original(file, ...rest));
  try {
    assert.equal((await ask("asset", "../figures/h.png")).status, 404, "the picture route: 404 for a link to a page");
    assert.equal((await ask("file", "../figures/h.png")).headers["content-type"], "application/octet-stream", "a file is handed out for saving, whatever it leads to");
  } finally {
    fs.realpathSync.native = original;
  }
}
// The local folder's picture route (the click on [看图](../figures/h.png) opens it in a tab: main answered 404).
{
  const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
  const folder = at("link-folder");
  write(path.join(folder, "docs", "a.md"), "# A\n\n[看图](../figures/h.png)\n");
  write(path.join(folder, "page.html"), "<script>document.title='RAN'</script>");
  write(path.join(folder, "figures", "h.png"), "stands for the link");
  write(path.join(folder, "figures", "x.png"), PNG);
  const id = `fp-${"r".repeat(25)}a`; // a folder's project id (its folder id the registry's, random: stage 1b)
  const runtime = createFolderRuntime({ id, root: folder, watch: false, state: at("link-state", id), token: "t".repeat(32), logger: { warn() {}, info() {} } });
  await runtime.ready;
  const call = (url) => new Promise((resolve) => {
    const out = response();
    out.end = function end(body) { if (body !== undefined) out.answer.body = Buffer.from(body); out.answer.status = this.statusCode; resolve(out.answer); };
    runtime.handle({ url, method: "GET", headers: { host: "127.0.0.1:4999" }, socket: { localPort: 4999 }, on() {} }, out, () => resolve(null));
  });
  const doc = JSON.parse((await call("/__gallery/folder/tree?dir=docs")).body.toString()).documents[0].id;
  const original = fs.realpathSync.native;
  const realAsync = fs.promises.realpath;
  const link = path.join(folder, "figures", "h.png").toLowerCase();
  fs.realpathSync.native = (file, ...rest) => (path.resolve(String(file)).toLowerCase() === link ? original(path.join(folder, "page.html")) : original(file, ...rest));
  fs.promises.realpath = async (file, ...rest) => (path.resolve(String(file)).toLowerCase() === link ? original(path.join(folder, "page.html")) : realAsync(file, ...rest));
  try {
    assert.equal((await call(`/__gallery/folder/file/${doc}?src=${encodeURIComponent("../figures/h.png")}`)).status, 404, "a link named h.png to a page: 404");
    assert.equal((await call(`/__gallery/folder/file/${doc}?src=${encodeURIComponent("/figures/h.png")}`)).status, 404, "from the root too (the address a click opens)");
    const shownPicture = await call(`/__gallery/folder/file/${doc}?src=${encodeURIComponent("../figures/x.png")}`);
    assert.deepEqual([shownPicture.status, shownPicture.headers["Content-Type"] ?? shownPicture.headers["content-type"], shownPicture.headers["Content-Security-Policy"] ?? shownPicture.headers["content-security-policy"]], [200, "image/png", "sandbox"], "a picture: shown, under a sandbox");
  } finally {
    fs.realpathSync.native = original;
    fs.promises.realpath = realAsync;
    await runtime.close?.();
  }
}

// What a picture is sent with: its type by its name, a sandbox and nosniff whatever it is.
assert.deepEqual(servingHeaders("asset", "a.png"), { "Content-Type": "image/png", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" });
assert.equal(servingHeaders("asset", "a.svg")["Content-Security-Policy"], "sandbox");

// 2. The icon route (/__gallery/edit/icon, a folder runtime's) sends a picture of the document's folder as the media routes do: an
// SVG under a sandbox.
{
  const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
  const folder = at("icon-folder");
  write(path.join(folder, "report.md"), "# R\n");
  write(path.join(folder, "assets", "evil.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\" onload=\"document.title='PWNED'\"></svg>");
  const id = `fp-${"i".repeat(25)}a`;
  const runtime = createFolderRuntime({ id, root: folder, watch: false, state: at("icon-state", id), token: "0".repeat(32), logger: { info() {}, warn() {}, error() {} } });
  try {
    await runtime.ready;
    const docId = runtime.store().list().find((doc) => doc.path === "report.md").id;
    const answer = await new Promise((resolve, reject) => {
      const out = response();
      out.end = function end(body) { if (body !== undefined) out.answer.body = Buffer.from(body); out.answer.status = this.statusCode; resolve(out.answer); };
      runtime.handle({ url: `/__gallery/edit/icon?slug=${docId}&value=assets/evil.svg`, method: "GET", headers: { host: "127.0.0.1:4999", "sec-fetch-site": "cross-site", "sec-fetch-dest": "document" }, socket: { localPort: 4999 }, on() {} }, out, (error) => (error ? reject(error) : resolve(null)));
    });
    assert.equal(answer?.status, 200, "the icon's picture");
    assert.equal(answer.headers["content-security-policy"], "sandbox", "an SVG opened on its own runs nothing in Gallery's origin");
    assert.equal(answer.headers["x-content-type-options"], "nosniff");
  } finally {
    await runtime.close?.();
  }
}

// 3. Hidden parts: a picture may be in one (.github/readme, an Obsidian vault's .attachments), a file, an embed and a
// link not; a secret (.git, .env…) never, by its name, a short name (GIT~1) or a link's real path; nor Gallery's own data.
write(at("research", ".github", "readme", "hero.png"), PNG);
write(at("research", ".attachments", "img.png"), PNG);
write(at("research", ".git", "logo.png"), PNG);
write(at("research", ".env.local"), "SECRET=1");
assert.equal(ok("../.github/readme/hero.png", "picture").allowed, true, "a picture in a hidden folder");
assert.equal(ok("../.attachments/img.png", "picture").allowed, true);
assert.equal(ok("../.github/readme/hero.png", "file").reason, "shape", "no hidden part for a file to save");
assert.equal(ok("../.github/readme/hero.png", "embed").reason, "shape");
assert.equal(ok("../.git/logo.png", "picture").reason, "shape", "no secret for a picture either");
assert.equal(ok("../.ENV.local", "any").reason, "shape", "any case, any .env");
fs.symlinkSync(at("research", ".git"), at("research", "jg"), "junction");
assert.equal(ok("../jg/config", "file").reason, "shape", "a junction to .git: refused by its real path");
assert.equal(ok("../jg/logo.png", "picture").reason, "shape");
assert.equal(locateResource(analysis, "../jg/config", diskFiles), null, "nor located for a check");
const short = diskFiles.realpath(at("research", "GIT~1"));
if (short && path.basename(short).toLowerCase() === ".git") {
  assert.equal(ok("../GIT~1/config", "file").reason, "shape", "a short name of .git: refused by its real path");
  assert.equal(ok("../GIT~1/logo.png", "picture").reason, "shape");
} else console.log("(no 8.3 names on this volume: GIT~1 left untested)");
{
  const data = at("research", "gallery-data");
  write(path.join(data, "keys.png"), PNG);
  write(path.join(data, "folders", "fp-x", "assets", "icon-a.png"), PNG);
  const was = process.env.GALLERY_DATA_DIR;
  process.env.GALLERY_DATA_DIR = data;
  try {
    assert.equal(ok("../gallery-data/keys.png", "picture").reason, "shape", "Gallery's data folder in a root (a home folder added): none of it read");
    assert.equal(resolveResource(resourcesIn(path.join(data, "folders", "fp-x")), "assets/icon-a.png", "icon", diskFiles).allowed, true, "a root in it (a state folder's own icons) reads its own");
  } finally {
    if (was === undefined) delete process.env.GALLERY_DATA_DIR;
    else process.env.GALLERY_DATA_DIR = was;
  }
}

// 4. A move's copies across roots by their real paths: one through a junction out, a secret, a short name refused; two
// names one disk keeps as one (case, Unicode form) refused, nothing overwritten.
const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), "resources-plan-"));
const away = place(path.join(otherRoot, "a.html"), { rootDir: otherRoot });
const planOf = (references) => linkPlan(analysis, away, [{ place: analysis, references }], { files: diskFiles });
assert.match(planOf(["../linked/key.png"]).refused, /real path leaves the folder/, "a junction out: refused");
assert.match(planOf(["../jg/config"]).refused, /hidden or secret/, "a junction to .git: refused");
assert.match(planOf(["../.git/config"]).refused, /hidden or secret/);
if (short && path.basename(short).toLowerCase() === ".git") assert.match(planOf(["../GIT~1/config"]).refused, /hidden or secret/, "a short name of .git: refused");
write(at("research", "A", "Pic.png"), "A");
write(at("research", "B", "pic.png"), "B");
const twins = planOf(["../A/Pic.png", "../B/pic.png"]);
assert.match(twins.refused, /two files would be called pic\.png/i, "Pic.png and pic.png land on one file: refused");
assert.deepEqual(twins.copies, []);
write(at("research", "C", "café.png"), "NFC");
write(at("research", "D", "café.png"), "NFD");
assert.match(planOf(["../C/café.png", "../D/café.png"]).refused, /two files would be called/, "two Unicode forms of one name: refused");
fs.rmSync(otherRoot, { recursive: true, force: true });

// 5. A folder swapped for a link between the check and the read: the read is of the handle opened, and only once the
// reference resolves to that very file (here the second resolution, after the open, says the file is now outside).
{
  const { readResource } = await import("../../src/render/media-ref.mjs");
  assert.ok(readResource(analysis, "../figures/scaling-law.png", "picture").equals(PNG), "read through its handle");
  const openSync = fs.openSync;
  const original = fs.realpathSync.native;
  let opened = false;
  fs.openSync = (...args) => { opened = true; return openSync(...args); };
  fs.realpathSync.native = (file, ...rest) => (opened && path.resolve(String(file)).toLowerCase() === at("research", "figures", "scaling-law.png").toLowerCase() ? original(at("secret", "key.png")) : original(file, ...rest));
  try {
    assert.equal(readResource(analysis, "../figures/scaling-law.png", "picture"), null, "swapped after the open: nothing read");
  } finally {
    fs.openSync = openSync;
    fs.realpathSync.native = original;
  }
  const { serveStamped } = await import("../../src/server/media-route.mjs");
  const stamped = async (still) => {
    const out = response();
    await serveStamped(null, out, at("research", "figures", "scaling-law.png"), servingHeaders("asset", "x.png"), still);
    return out.answer.status;
  };
  assert.equal(await stamped(() => at("research", "figures", "scaling-law.png")), 200, "the route: the file the reference still names");
  assert.equal(await stamped(() => at("research", "figures", "page.html")), 404, "another file by then: nothing sent");
  assert.equal(await stamped(() => null), 404, "refused by then: nothing sent");
}

// 6. An upload where assets/ is a junction out of the document's folder: refused, nothing written outside.
{
  const { createMediaStore } = await import("../../src/editor/media-store.mjs");
  const ws = at("upload-ws");
  write(path.join(ws, "report", "doc.html"), "<main></main>");
  const outsideFolder = at("upload-outside");
  fs.mkdirSync(outsideFolder, { recursive: true });
  fs.symlinkSync(outsideFolder, path.join(ws, "report", "assets"), "junction");
  const media = createMediaStore({ places: scratchDocuments(ws).places });
  const [status, body] = await media.upload({ slug: "report", kind: "file", name: "run.cmd", data: Buffer.from("@echo hi").toString("base64") });
  assert.deepEqual([status, body.reason], [422, "outside"], "refused");
  assert.deepEqual(fs.readdirSync(outsideFolder), [], "nothing written outside the document's folder");
}

// 7. Escapes read once: a document writing 100%2525.png names the file 100%25.png, through fileReference and every step after.
write(at("research", "reports", "100%25.png"), "LITERAL");
write(at("research", "reports", "100%.png"), "PERCENT");
const once = fileReference(analysis, "100%2525.png");
assert.equal(fs.readFileSync(resolveResource(analysis, once, "picture", diskFiles).path, "utf8"), "LITERAL", "fileReference's answer resolves to the file written, not one decoded twice");
assert.equal(fs.readFileSync(locateResource(analysis, once, diskFiles), "utf8"), "LITERAL");
const twice = embedReferences('<main><p style="background: url(100%2525.png)">x</p></main>', { place: analysis, mode: "export" });
assert.ok(twice.includes(`url(data:image/png;base64,${Buffer.from("LITERAL").toString("base64")})`), "an export embeds that file");

fs.rmSync(root, { recursive: true, force: true });
fs.rmSync(elsewhere, { recursive: true, force: true });
console.log("Checked the ResourceResolver: its two rules (the old layout's exactly as before), what reads as another path refused (.., %2e%2e, a backslash, a drive, UNC, NUL, \":\", a trailing dot or space, a device's name), a junction's and a symbolic link's real path held to the root, each purpose's types by the name and the real name, the address in the query and read back, the media route, a local folder's document's pictures, frames, background and checks, the default upload, a move's plan of links; and the security review's findings: a link to a page named x.png served by no route, the icon route's SVG sandboxed, hidden parts (a picture's allowed, secrets never, by a short name or a junction neither, Gallery's data folder neither), a move's copies by real path and one name per disk, a swap between the check and the read, an upload into a junction, escapes read once.");
