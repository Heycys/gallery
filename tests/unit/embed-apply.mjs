import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { applyRows } from "../../src/editor/page/embed-apply.mjs";
import { applyUnits, applyWords } from "../../src/server/embed-apply.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { HOSTS_ROUTE, HOST_ROUTES_V2, createHostRoutes } from "../../src/server/host-routes.mjs";
import { EMBED_SCRIPT } from "../../src/shared/embed.mjs";
import { wireEnvelope } from "../../src/shared/embed-wire.mjs";
import { EMBED_BUILT, EMBED_LIMITS, effective } from "../../src/shared/host-capabilities.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { unitsProblem, withUnits } from "../../src/shared/text-units.mjs";

// 应用到工作区 (src/server/embed-apply.mjs, src/editor/page/embed-apply.mjs; docs/folders.md "Applying a snapshot"; the multi-host
// plan's H15 and D21), on a folder's runtime and the hosts' routes of temporary roots (workspace-env):
//   - the units of a file's words to a snapshot's: the lines that differ alone, every pair of texts made exactly (its line endings,
//     a last line of no ending), never an edit a surface refuses; the card's rows: the lines alike cut to a few around the changes;
//   - a snapshot's ways: copy where a buffer holds its format, apply where a file of it is written in the embed;
//   - the target: a file grant of the host's that views and commits it, of the panel's origin and the snapshot's format (else 403,
//     400, 404, 415), bound to a snapshot panel of the host's;
//   - the card's page: the file's path, words and the hash of its bytes beside the page's data, its policy fetching its own origin;
//   - the confirm: of an `expect` not the file's bytes' (it changed since the card showed it) nothing written, the file's words now
//     answered; of the right one the snapshot's words written by the file's runtime (its history keeps the version before), the
//     snapshot's bytes untouched, a confirm sent again written once; a byte order mark and CR LF endings of the file kept; a grant
//     withdrawn 403; let go (drop) 404; another origin's and a frame's request 403;
//   - a write of another's between the confirm's read and its write: nothing written, the diff again (a Markdown's, a text's);
//   - past what the embed edits (2 MB): a file or a snapshot never bound (409 too-large), a file grown past it never written;
//   - the client's showApply (src/embed/client.ts, bundled by esbuild as the release bundles it): a frame's panel's card loaded into
//     the frame, a view's of its own (a port) the host's to load (`load`; none a TypeError, the snapshot's page told nothing), the
//     card's page the one counted: versioned by its saved, cancelled as the panel's page comes again, no-feature once it is there.

// ---------- the units ----------
{
  const pairs = [
    ["", ""], ["", "一\n"], ["一\n", ""], ["一\n二\n三\n", "一\n二\n三\n"], ["一\n二\n三\n", "一\n贰\n三\n"], ["一\n二\n三", "一\n二\n三\n"],
    ["一\n二\n三\n", "零\n一\n二\n三\n"], ["一\n二\n三\n", "一\n二\n三\n四\n"], ["一\n二\n三\n", "一\n三\n"], ["a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n"],
    ["a\r\nb\r\nc\r\n", "a\nb\nc\n"], ["a\nb\nc\n", "a\r\nb\r\nc\r\n"], ["a\rb\rc", "a\rx\rc"], ["# 题\n\n段一。\n\n段二。\n", "# 题\n\n段一，改了。\n\n新加一段。\n\n段二。\n"],
    ["x\n".repeat(50), `${"x\n".repeat(20)}y\n${"x\n".repeat(29)}`], ["a\r\n", "a\r\nb"], ["a\r", "a\r\n"], ["a", "a\r\nb\r\n"],
  ];
  for (const [from, to] of pairs) {
    const units = applyUnits(from, to);
    assert.ok(Array.isArray(units), `units of ${JSON.stringify([from, to])}`);
    if (from === to) assert.deepEqual(units, [], "the same text: none");
    else {
      assert.equal(unitsProblem(from, units), null, `an edit a surface takes: ${JSON.stringify([from, to, units])}`);
      assert.equal(withUnits(from, units), to, `exactly the snapshot's: ${JSON.stringify([from, to, units])}`);
    }
  }
  // The lines that differ alone: a line in the middle changed is one unit of that line.
  assert.deepEqual(applyUnits("一\n二\n三\n", "一\n贰\n三\n"), [{ start: 2, end: 4, text: "贰\n" }]);
  assert.equal(applyUnits("# 题\n\n段一。\n\n段二。\n", "# 题\n\n段一，改了。\n\n新加一段。\n\n段二。\n").length, 1);
  // Random pairs: made exactly, every time.
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pieces = ["a", "b", "一", "二", "\n", "\r\n", "\r", "", "x\n"];
  const textOf = () => Array.from({ length: Math.floor(random() * 12) }, () => pieces[Math.floor(random() * pieces.length)]).join("");
  for (let i = 0; i < 400; i++) {
    const from = textOf();
    const to = random() < 0.5 ? textOf() : from.replace(/b/g, "B") + (random() < 0.5 ? "\n" : "");
    const units = applyUnits(from, to);
    assert.ok(Array.isArray(units), `units of ${JSON.stringify([from, to])}`);
    if (units.length) assert.equal(unitsProblem(from, units), null, JSON.stringify([from, to, units]));
    assert.equal(withUnits(from, units), to, JSON.stringify([from, to, units]));
  }
}

// ---------- the card's rows ----------
{
  const from = Array.from({ length: 30 }, (_, i) => `行${i + 1}`).join("\n");
  const to = from.replace("行15", "第十五行").replace("行28\n", "");
  const { rows, added, removed, endings } = applyRows(from, to);
  assert.deepEqual([added, removed, endings], [1, 2, false]);
  assert.deepEqual(rows[0], { kind: "skip", count: 11 }, "the lines alike before the first change cut, three kept");
  assert.deepEqual(rows.slice(1, 4).map((row) => row.text), ["行12", "行13", "行14"]);
  assert.deepEqual(rows.slice(4, 6).map((row) => [row.kind, row.text, row.a ?? null, row.b ?? null]), [["del", "行15", 15, null], ["add", "第十五行", null, 15]]);
  assert.ok(rows.some((row) => row.kind === "skip" && row.count === 6), JSON.stringify(rows));
  assert.deepEqual(rows.at(-1), { kind: "same", a: 30, b: 29, text: "行30" }, "the lines after the last change: as many as there are, up to three");
  assert.deepEqual(applyRows("a\nb\n", "a\nb\n").rows, [{ kind: "skip", count: 2 }], "no change: the lines alike, all cut");
  assert.equal(applyRows("a\r\nb\r\n", "a\nb\n").endings, true, "the line endings alone differ");
  assert.equal(applyRows("﻿a\n", "a\n").added, 0, "a byte order mark is no line");
  const many = applyRows("", Array.from({ length: 30 }, (_, i) => `n${i}`).join("\n"), { most: 10 });
  assert.equal(many.rows.length, 11);
  assert.deepEqual(many.rows.at(-1), { kind: "more", count: 20 });
  // Its words: the server's, in the panel's language.
  assert.equal(applyWords("en").apply, "Apply");
  assert.equal(applyWords("zh").title, "应用到工作区");
}

// ---------- a snapshot's ways ----------
{
  const ways = (name, format) => effective({ name, format, size: 10, provider: "snapshot" }).actions.edit;
  assert.deepEqual(ways("a.md", "markdown").actions, ["copy", "apply"], "a Markdown: a buffer holds it, a file of it writes");
  assert.deepEqual(ways("a.txt", "text").actions, EMBED_BUILT.buffer.includes("text") ? ["copy", "apply"] : ["apply"], "a plain text: a file of it writes");
  assert.deepEqual(ways("a.html", "web-html").actions, [], "a page of HTML: neither");
  assert.ok(HOST_ROUTES_V2.includes("/__gallery/host/v2/apply"));
}

// ---------- a folder's runtime, the hosts' routes ----------
const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-apply-")));
const project = path.join(root, "project");
const write = (relative, text) => {
  const file = path.join(project, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const NOTE = "# 周报\n\n第一段。\n\n第二段。\n";
const note = write("docs/note.md", NOTE);
const memo = write("docs/memo.txt", "一\n二\n三\n");
const bom = write("docs/bom.md", "﻿# 标题\n\n旧的一句。\n");
const crlf = write("docs/crlf.md", "# 题\r\n\r\n旧\r\n\r\n尾\r\n");
const quiet = { warn() {}, info() {} };
const FOLDER = "fp-aaa777";
const runtime = createFolderRuntime({ id: FOLDER, root: project, state: path.join(root, "project-state"), watch: false, token: "a".repeat(32), logger: quiet });
await runtime.ready;
const realProject = fs.realpathSync.native(project);
// A write of another's made between the confirm's read of the file and its write (the race's test, below): the runtime's handlers
// of a file with `between` run first in their edit, once.
let between = null;
const racing = (real) => ({
  ...real,
  embedText(docId) {
    const handlers = real.embedText(docId);
    if (!handlers) return handlers;
    return {
      ...handlers,
      async edit(body) {
        const run = between;
        between = null;
        if (run) await run();
        return handlers.edit(body);
      },
    };
  },
});
const opener = {
  placeOf: (target) => {
    const relative = path.relative(realProject, target);
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? { folder: FOLDER, relative: relative.split(path.sep).join("/") } : null;
  },
  folder: async (id) => (id === FOLDER ? (between ? racing(runtime) : runtime) : null),
  openLoose: async () => [404, { ok: false, reason: "missing" }],
};
const kit = path.join(root, "kit");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js"]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");
const routes = createHostRoutes({ data: path.join(root, "routes"), logger: quiet, embedOptions: { files: { kit, vendor } }, files: opener });
const added = await routes.call(HOSTS_ROUTE, { action: "add", name: "editor" });
const host = added.body.host.id;
const call = (route, body) => routes.call(`/__gallery/host/v2/${route}`, body, { host });
const ORIGIN = "http://127.0.0.1:9";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hash16 = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex").slice(0, 16);

// A snapshot of the host's, `text` as `where` (`format`), shown in a panel of its grant.
async function snapshotPanel(text, where = "docs/note.md", format = "markdown") {
  const source = Buffer.from(text, "utf8");
  const kept = await call("snapshot", { artifact: { id: `doc-${sha256(source).slice(0, 8)}`, sha256: sha256(source) }, path: where, format, source: source.toString("base64"), resources: [] });
  assert.ok(kept.status === 201 || kept.status === 200, JSON.stringify(kept.body));
  const granted = await call("grant", { workspace: "w-1", doc: { provider: "snapshot", id: kept.body.snapshot }, actions: ["view", "quote"], origin: ORIGIN });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  const panel = await call("panel", { grant: granted.body.grant.id, view: "source" });
  assert.equal(panel.status, 201, JSON.stringify(panel.body));
  return { snapshot: kept.body.snapshot, grant: granted.body.grant.id, panel: panel.body.panel, address: panel.body.address, origin: panel.body.origin, source };
}
const fileGrant = async (file, actions = ["view", "commit"], origin = ORIGIN, extra = {}) => {
  const made = await call("grant", { workspace: "w-1", doc: { provider: "file", path: file, ...extra }, actions, origin });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.grant;
};
const request = (address, { method = "GET", body = null, headers = {}, origin } = {}) => new Promise((resolve, reject) => {
  const url = new URL(address);
  const text = body === null ? null : JSON.stringify(body);
  const asked = http.request({ host: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, method, headers: { ...(text === null ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), Origin: origin ?? url.origin }), ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => {
      const bytes = Buffer.concat(chunks);
      let json = null;
      try {
        json = JSON.parse(bytes.toString("utf8"));
      } catch {}
      resolve({ status: response.statusCode, headers: response.headers, bytes, json });
    });
  });
  asked.on("error", reject);
  asked.end(text ?? undefined);
});
const dataOf = (page) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(page.bytes.toString("utf8"))[1]);
let requests = 0;
const confirm = (address, expect, extra = {}) => request(address, { method: "POST", body: { request: `req-apply-${++requests}`, expect, ...extra } });
const versionsOf = async (fileId) => {
  const [, answer] = await runtime.ask("/__gallery/edit/history", { slug: fileId, action: "versions" });
  assert.ok(answer?.ok, JSON.stringify(answer).slice(0, 300));
  return answer.versions;
};

// ---------- the target ----------
const NEW = "# 周报\n\n第一段，改过了。\n\n新加的一段。\n\n第二段。\n";
const shot = await snapshotPanel(NEW);
const viewOnly = await fileGrant(note, ["view", "quote"]);
const writes = await fileGrant(note, ["view", "commit"], ORIGIN, { root: path.join(project, "docs") });
const fileId = writes.doc.id;
{
  const refused = await call("apply", { panel: shot.panel, grant: viewOnly.id });
  assert.deepEqual([refused.status, refused.body.reason], [403, "grant"], "a grant that does not commit: 403");
  const commitOnly = await fileGrant(note, ["commit"]);
  assert.equal((await call("apply", { panel: shot.panel, grant: commitOnly.id })).status, 403, "a grant that does not view the file: 403");
  const otherOrigin = await fileGrant(note, ["view", "commit"], "http://127.0.0.1:10");
  assert.deepEqual([(await call("apply", { panel: shot.panel, grant: otherOrigin.id })).status], [403], "a grant of another origin than the panel's");
  assert.equal((await call("apply", { panel: shot.panel, grant: "g".repeat(24) })).status, 404, "no such grant");
  assert.equal((await call("apply", { panel: "p".repeat(24), grant: writes.id })).status, 404, "no such panel");
  assert.equal((await call("apply", { panel: shot.panel })).status, 400, "its shape");
  // A file's panel is no snapshot's.
  const filePanel = await call("panel", { grant: writes.id, view: "source" });
  assert.deepEqual([(await call("apply", { panel: filePanel.body.panel, grant: writes.id })).status], [400]);
  await call("dispose", { panel: filePanel.body.panel });
  // A plain text's grant for a Markdown's snapshot: 415.
  const memoGrant = await fileGrant(memo);
  assert.deepEqual([(await call("apply", { panel: shot.panel, grant: memoGrant.id })).status, (await call("apply", { panel: shot.panel, grant: memoGrant.id })).body.reason], [415, "unsupported"]);
  // Another host's: as none.
  const other = (await routes.call(HOSTS_ROUTE, { action: "add", name: "other" })).body.host.id;
  assert.equal((await routes.call("/__gallery/host/v2/apply", { panel: shot.panel, grant: writes.id }, { host: other })).status, 404, "another host's panel and grant: none");
}
const bound = await call("apply", { panel: shot.panel, grant: writes.id });
assert.equal(bound.status, 200, JSON.stringify(bound.body));
assert.deepEqual([bound.body.path, bound.body.format], ["note.md", "markdown"], "its path from the grant's root");
const cardAddress = bound.body.address;
assert.equal(cardAddress, `${shot.address}apply`, "the panel's page of the card");

// ---------- the card's page ----------
{
  const page = await request(`${cardAddress}?view=source`);
  assert.equal(page.status, 200);
  assert.match(String(page.headers["content-security-policy"]), /connect-src 'self'/, "its policy fetches its own origin (its confirm)");
  const data = dataOf(page);
  assert.equal(data.view, "source");
  assert.equal(data.md, NEW, "the snapshot's words, the page's own");
  assert.equal(data.apply.path, "note.md");
  assert.equal(data.apply.target.text, NOTE, "the file's words now");
  assert.equal(data.apply.target.sse, hash16(NOTE), "the hash of its bytes");
  assert.equal(data.apply.words.apply, "应用");
  // The panel's own page: no card.
  assert.equal(dataOf(await request(`${shot.address}source`)).apply, undefined);
  // In English, of the language asked.
  assert.equal(dataOf(await request(`${cardAddress}?lang=en`)).apply.words.apply, "Apply");
  await request(`${cardAddress}?lang=zh`);
}

// ---------- the confirm ----------
{
  const before = (await versionsOf(fileId)).length;
  // Of another page or origin: 403. Of a frame: 403.
  assert.equal((await request(cardAddress, { method: "POST", body: { request: "req-apply-x1", expect: hash16(NOTE) }, origin: "http://127.0.0.1:1" })).status, 403);
  assert.equal((await request(cardAddress, { method: "POST", body: { request: "req-apply-x2", expect: hash16(NOTE) }, headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await request(cardAddress, { method: "POST", body: { request: "req-apply-x3", expect: hash16(NOTE) }, headers: { "Sec-Fetch-Dest": "iframe" } })).status, 403);
  assert.equal((await request(cardAddress, { method: "POST", body: { request: "x", expect: hash16(NOTE) } })).status, 400, "its shape");
  assert.equal(fs.readFileSync(note, "utf8"), NOTE);
  // The file changed since the card showed it: nothing written, its words now answered.
  const CHANGED = "# 周报\n\n第一段。\n\n第二段。\n\nAgent 刚加的一段。\n";
  fs.writeFileSync(note, CHANGED);
  const stale = await confirm(cardAddress, hash16(NOTE));
  assert.deepEqual([stale.status, stale.json.reason], [409, "changed"], JSON.stringify(stale.json));
  assert.equal(stale.json.target.text, CHANGED, "the diff again: of the file's words now");
  assert.equal(stale.json.target.sse, hash16(CHANGED));
  assert.equal(fs.readFileSync(note, "utf8"), CHANGED, "nothing written over the other's words");
  // Its page shows the words now too.
  assert.equal(dataOf(await request(cardAddress)).apply.target.text, CHANGED);
  // Confirmed again: the snapshot's words written, by the file's runtime.
  const done = await confirm(cardAddress, stale.json.target.sse);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.wrote, true);
  assert.match(done.json.version, /^h:[0-9a-f]{16}$/, "the DocumentService's version of what it wrote");
  assert.equal(done.json.version, `h:${hash16(NEW)}`);
  assert.equal(fs.readFileSync(note, "utf8"), NEW, "the file is the snapshot's words");
  const versions = await versionsOf(fileId);
  assert.ok(versions.length > before, `the version before kept: ${versions.length} of ${before}`);
  // The snapshot's bytes untouched.
  const shown = dataOf(await request(`${shot.address}source`));
  assert.equal(shown.md, NEW);
  assert.equal(shown.doc.sha256, sha256(shot.source));
  // Sent again: written once (its words the file's already).
  const again = await confirm(cardAddress, stale.json.target.sse);
  assert.deepEqual([again.status, again.json.wrote], [200, false]);
  assert.equal(fs.readFileSync(note, "utf8"), NEW);
  assert.equal((await versionsOf(fileId)).length, versions.length, "no version more");
  // The file's words the snapshot's already: the card says so (nothing to apply).
  assert.equal(dataOf(await request(cardAddress)).apply.target.text, NEW);
}

// ---------- withdrawn, let go ----------
{
  fs.writeFileSync(note, NOTE);
  const page = dataOf(await request(cardAddress));
  assert.equal(page.apply.target.text, NOTE);
  assert.equal((await call("revoke", { grant: writes.id })).status, 200);
  const refused = await confirm(cardAddress, page.apply.target.sse);
  assert.deepEqual([refused.status, refused.json.reason], [403, "grant"], "its grant withdrawn: 403");
  assert.equal(fs.readFileSync(note, "utf8"), NOTE, "nothing written");
  assert.equal((await confirm(cardAddress, page.apply.target.sse)).status, 404, "the target let go with it");
  assert.equal(dataOf(await request(cardAddress)).apply, undefined, "the page: no card");
  // Bound again, then let go (取消): 404 after.
  const next = await fileGrant(note);
  assert.equal((await call("apply", { panel: shot.panel, grant: next.id })).status, 200);
  const drop = await request(cardAddress, { method: "POST", body: { drop: true } });
  assert.deepEqual([drop.status, drop.json.dropped], [200, true]);
  assert.equal((await confirm(cardAddress, page.apply.target.sse)).status, 404);
  assert.equal(fs.readFileSync(note, "utf8"), NOTE);
  // The panel disposed: its confirm 404.
  assert.equal((await call("apply", { panel: shot.panel, grant: next.id })).status, 200);
  assert.equal((await call("dispose", { panel: shot.panel })).status, 200);
  assert.equal((await confirm(cardAddress, page.apply.target.sse)).status, 404);
  assert.equal(fs.readFileSync(note, "utf8"), NOTE);
}

// ---------- a byte order mark, CR LF, a plain text ----------
{
  const bomShot = await snapshotPanel("# 标题\n\n新的一句。\n", "docs/bom.md");
  const bomGrant = await fileGrant(bom);
  const bomBound = await call("apply", { panel: bomShot.panel, grant: bomGrant.id });
  assert.equal(bomBound.status, 200, JSON.stringify(bomBound.body));
  const bomPage = dataOf(await request(bomBound.body.address));
  assert.equal(bomPage.apply.target.text, "# 标题\n\n旧的一句。\n", "shown without its mark");
  const bomDone = await confirm(bomBound.body.address, bomPage.apply.target.sse);
  assert.equal(bomDone.status, 200, JSON.stringify(bomDone.json));
  assert.equal(fs.readFileSync(bom, "utf8"), "﻿# 标题\n\n新的一句。\n", "the file's mark kept");

  const crlfShot = await snapshotPanel("# 题\r\n\r\n新\r\n\r\n尾\r\n", "docs/crlf.md");
  const crlfGrant = await fileGrant(crlf);
  const crlfBound = await call("apply", { panel: crlfShot.panel, grant: crlfGrant.id });
  const crlfPage = dataOf(await request(crlfBound.body.address));
  const crlfDone = await confirm(crlfBound.body.address, crlfPage.apply.target.sse);
  assert.equal(crlfDone.status, 200, JSON.stringify(crlfDone.json));
  assert.equal(fs.readFileSync(crlf, "utf8"), "# 题\r\n\r\n新\r\n\r\n尾\r\n", "its CR LF endings as the snapshot's");

  const memoShot = await snapshotPanel("一\n二\n三\n四\n", "docs/memo.txt", "text");
  const memoGrant = await fileGrant(memo);
  const memoBound = await call("apply", { panel: memoShot.panel, grant: memoGrant.id });
  assert.equal(memoBound.status, 200, JSON.stringify(memoBound.body));
  assert.equal(memoBound.body.format, "text");
  const memoPage = dataOf(await request(memoBound.body.address));
  const memoDone = await confirm(memoBound.body.address, memoPage.apply.target.sse);
  assert.equal(memoDone.status, 200, JSON.stringify(memoDone.json));
  assert.equal(fs.readFileSync(memo, "utf8"), "一\n二\n三\n四\n", "a plain text written by its text face");

  // A CSV (its raw lines' source face) and a JSON (the text face): the same.
  for (const [where, format, was, snap] of [["docs/table.csv", "csv", "名字,数\n甲,1\n乙,2\n", "名字,数\n甲,1\n乙,3\n丙,4\n"], ["docs/config.json", "json", "{\n  \"a\": 1\n}\n", "{\n  \"a\": 2,\n  \"b\": true\n}\n"]]) {
    const file = write(where, was);
    const made = await snapshotPanel(snap, where, format);
    const madeBound = await call("apply", { panel: made.panel, grant: (await fileGrant(file)).id });
    assert.equal(madeBound.status, 200, `${format}: ${JSON.stringify(madeBound.body)}`);
    const madePage = dataOf(await request(madeBound.body.address));
    const madeDone = await confirm(madeBound.body.address, madePage.apply.target.sse);
    assert.equal(madeDone.status, 200, `${format}: ${JSON.stringify(madeDone.json)}`);
    assert.equal(fs.readFileSync(file, "utf8"), snap, `${format}: the snapshot's words`);
  }
}

// ---------- a write between the confirm's read and its write ----------
{
  for (const [where, format, was, snap, other] of [["docs/raced.md", "markdown", "# 赛\n\n一句。\n", "# 赛\n\n两句。\n", "# 赛\n\n一句。\n\n别人刚写的。\n"], ["docs/raced.txt", "text", "甲\n乙\n", "甲\n丙\n", "甲\n别人改的\n"]]) {
    const raced = write(where, was);
    const racedShot = await snapshotPanel(snap, where, format);
    const racedBound = await call("apply", { panel: racedShot.panel, grant: (await fileGrant(raced)).id });
    assert.equal(racedBound.status, 200, JSON.stringify(racedBound.body));
    const racedPage = dataOf(await request(racedBound.body.address));
    between = async () => fs.writeFileSync(raced, other);
    const lost = await confirm(racedBound.body.address, racedPage.apply.target.sse);
    assert.equal(between, null, "the write made between the two");
    assert.deepEqual([lost.status, lost.json.reason], [409, "changed"], `${format}: ${JSON.stringify(lost.json)}`);
    assert.equal(lost.json.target.text, other, "the diff again: of the other's words");
    assert.equal(fs.readFileSync(raced, "utf8"), other, `${format}: nothing written over the other's write`);
    const won = await confirm(racedBound.body.address, lost.json.target.sse);
    assert.equal(won.status, 200, JSON.stringify(won.json));
    assert.equal(fs.readFileSync(raced, "utf8"), snap, `${format}: confirmed again, the snapshot's words`);
  }
  // A plain text another program appended to a moment ago (a log's: written as that program writes it alone for a while): busy, the
  // card's 应用 again a moment later, nothing written.
  const appended = write("docs/appended.txt", "甲\n乙\n");
  const appendedShot = await snapshotPanel("甲\n丙\n", "docs/appended.txt", "text");
  const appendedBound = await call("apply", { panel: appendedShot.panel, grant: (await fileGrant(appended)).id });
  const appendedPage = dataOf(await request(appendedBound.body.address));
  between = async () => fs.appendFileSync(appended, "日志的一行\n");
  const stale = await confirm(appendedBound.body.address, appendedPage.apply.target.sse);
  const held = await confirm(appendedBound.body.address, stale.json.target.sse);
  assert.deepEqual([stale.json.reason, held.status, held.json.reason], ["changed", 409, "busy"], JSON.stringify([stale.json.reason, held.json]));
  assert.equal(fs.readFileSync(appended, "utf8"), "甲\n乙\n日志的一行\n", "nothing written");
}

// ---------- past what the embed edits (2 MB) ----------
{
  const LARGE = `# 大\n\n${"一行字。\n".repeat(Math.ceil(EMBED_LIMITS.edit / 12) + 10)}`;
  assert.ok(Buffer.byteLength(LARGE) > EMBED_LIMITS.edit);
  // A file past it: never bound.
  const big = write("docs/big.md", LARGE);
  const smallShot = await snapshotPanel("# 小\n\n一句。\n", "docs/big.md");
  const bigRefused = await call("apply", { panel: smallShot.panel, grant: (await fileGrant(big)).id });
  assert.deepEqual([bigRefused.status, bigRefused.body.reason], [409, "too-large"], JSON.stringify(bigRefused.body));
  // A snapshot past it: never bound either.
  const small = write("docs/small.md", "# 小\n\n一句。\n");
  const bigShot = await snapshotPanel(LARGE, "docs/small.md");
  const shotRefused = await call("apply", { panel: bigShot.panel, grant: (await fileGrant(small)).id });
  assert.deepEqual([shotRefused.status, shotRefused.body.reason], [409, "too-large"], JSON.stringify(shotRefused.body));
  // A file grown past it after the card showed it: its confirm writes nothing.
  const grows = write("docs/grows.md", "# 长\n\n一句。\n");
  const growShot = await snapshotPanel("# 长\n\n两句。\n", "docs/grows.md");
  const growBound = await call("apply", { panel: growShot.panel, grant: (await fileGrant(grows)).id });
  assert.equal(growBound.status, 200, JSON.stringify(growBound.body));
  const growPage = dataOf(await request(growBound.body.address));
  fs.writeFileSync(grows, LARGE);
  const grown = await confirm(growBound.body.address, growPage.apply.target.sse);
  assert.deepEqual([grown.status, grown.json.reason], [409, "too-large"], JSON.stringify(grown.json));
  assert.equal(fs.readFileSync(grows, "utf8"), LARGE, "nothing written");
  assert.equal(dataOf(await request(growBound.body.address)).apply.problem, "too-large", "the card says so");
}

// ---------- showApply: a frame's panel, and a view's of its own (a port its preload handed) ----------
{
  const bundled = await build({ entryPoints: [path.join(projectRoot, "src", "embed", "client.ts")], bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", target: "es2022" });
  const file = path.join(root, "client.mjs");
  fs.writeFileSync(file, bundled.outputFiles[0].text);
  const { connectPanel, showApply } = await import(pathToFileURL(file).href);
  const AT = "http://127.0.0.1:45001";
  const PANEL = "p".repeat(24);
  const CARD = `${AT}/e/${"c".repeat(24)}/apply`;
  const flush = async (times = 12) => {
    for (let at = 0; at < times; at++) await new Promise((resolve) => setImmediate(resolve));
  };
  const clock = { schedule: () => 0, cancel() {} }; // (no request runs to its time here)
  const ways = { view: true, source: true, locate: true, quote: true, annotate: { no: "host-owned", words: "x", actions: [] }, edit: { no: "read-only-source", words: "x", actions: ["copy", "apply"] }, export: { no: "not-in-embed", words: "x", actions: [] } };
  const READY = { session: "s".repeat(32), view: "source", views: ["rendered", "source"], actions: ways, limits: [], doc: { provider: "snapshot", path: "docs/a.md", format: "markdown", version: "v1" }, lines: 3, keys: ["find"] };
  const saving = { onSave: () => ({ state: "refused" }), onRead: () => ({ text: "", version: "v" }), onAction() {} };
  const SAVED = { state: "versioned", version: "f".repeat(16), editGen: 0, where: "workspace" };
  // A page over a port: of generation `gen`, offering `offers`, answering every hello and open (the snapshot's page answers a
  // hello asked again with its own generation), what it heard kept.
  const portPage = (gen, offers) => {
    const channel = new MessageChannel();
    const heard = [];
    channel.port2.onmessage = (event) => {
      const message = event.data;
      heard.push(message.type);
      if (message.type === "hello") channel.port2.postMessage(wireEnvelope("hello", { panel: PANEL, gen, re: message.id }, { features: offers.filter((each) => message.features.includes(each)) }));
      if (message.type === "open") channel.port2.postMessage(wireEnvelope("ready", { panel: PANEL, gen, re: message.id }, { ...READY, mode: message.mode ?? "read" }));
    };
    return { port: channel.port1, heard, say: (type, fields) => channel.port2.postMessage(wireEnvelope(type, { panel: PANEL, gen }, fields)), close: () => channel.port2.close() };
  };
  const SNAPSHOT = ["quote", "actions"]; // (a snapshot's page offers no save)
  const CARD_PAGE = ["quote", "save", "actions"]; // (the card's page does)
  const portPanel = async (handlers = saving) => {
    const first = portPage(1, SNAPSHOT);
    const panel = connectPanel({ port: first.port, panel: PANEL, origin: AT, clock, ...handlers });
    assert.equal((await panel.open({})).state, "ready");
    return { panel, first };
  };
  let result = null;
  const watch = (promise) => {
    result = null;
    void promise.then((value) => (result = value));
    return promise;
  };

  // A view of its own, no load: refused, the old page told nothing (the card was never loaded anywhere: the reviewer's no-feature).
  {
    const { panel, first } = await portPanel();
    const before = first.heard.length;
    assert.throws(() => showApply(panel, { address: CARD }), TypeError, "a port's panel: the host loads the card");
    await flush();
    assert.equal(first.heard.length, before, "the snapshot's page hello'd again by none");
    panel.dispose();
    first.close();
  }
  // A view of its own, the host loading the card: the snapshot's page left alone, the card's page the one counted (not 'cancelled',
  // never 'no-feature' before it is there), its saved versioned the result.
  {
    const { panel, first } = await portPanel();
    const before = first.heard.length;
    const loaded = [];
    watch(showApply(panel, { address: CARD, load: (address) => loaded.push(address) }));
    await flush();
    assert.deepEqual(loaded, [CARD], "the host told to load the card");
    assert.equal(first.heard.length, before, "the snapshot's page hello'd again by none");
    assert.equal(result, null, "nothing yet: the card's page is not there");
    const card = portPage(2, CARD_PAGE);
    panel.usePort(card.port);
    await flush();
    assert.equal(panel.state.gen, 2);
    assert.equal(panel.state.phase, "ready");
    assert.equal(result, null, "the card's page there: waiting for the reader");
    card.say("saved", SAVED);
    await flush();
    assert.deepEqual(result, { state: "versioned", version: SAVED.version });
    panel.dispose();
    first.close();
    card.close();
  }
  // ... the reader's 取消: the panel's page again (the view loaded again, another port) cancelled.
  {
    const { panel, first } = await portPanel();
    watch(showApply(panel, { address: CARD, load() {} }));
    const card = portPage(2, CARD_PAGE);
    panel.usePort(card.port);
    await flush();
    assert.equal(result, null);
    const back = portPage(3, SNAPSHOT);
    panel.usePort(back.port);
    await flush();
    assert.deepEqual(result, { state: "cancelled" });
    panel.dispose();
    for (const page of [first, card, back]) page.close();
  }
  // ... a panel that agreed no save: no-feature once the card's page is there, not before.
  {
    const { panel, first } = await portPanel({ onAction() {} });
    watch(showApply(panel, { address: CARD, load() {} }));
    await flush();
    assert.equal(result, null, "not before the card's page");
    const card = portPage(2, CARD_PAGE);
    panel.usePort(card.port);
    await flush();
    assert.deepEqual(result, { state: "no-feature" });
    panel.dispose();
    first.close();
    card.close();
  }
  // ... a load that fails before the card's page: its error; one aborted: cancelled; the panel closed: closed.
  {
    const { panel, first } = await portPanel();
    await assert.rejects(showApply(panel, { address: CARD, load() { throw new Error("no view"); } }), /no view/);
    await assert.rejects(showApply(panel, { address: CARD, load: () => Promise.reject(new Error("load failed")) }), /load failed/);
    const stop = new AbortController();
    watch(showApply(panel, { address: CARD, load() {}, signal: stop.signal }));
    stop.abort();
    await flush();
    assert.deepEqual(result, { state: "cancelled" });
    watch(showApply(panel, { address: CARD, load() {} }));
    panel.dispose();
    await flush();
    assert.deepEqual(result, { state: "closed" });
    assert.throws(() => showApply(panel, { address: `${CARD}x` }), TypeError, "an address of no card");
    first.close();
  }

  // A frame's panel: the card loaded into the frame (retarget), its page the one counted.
  const framed = (handlers = saving) => {
    const loads = new Set();
    const listeners = new Set();
    const inbox = [];
    const frame = {
      contentWindow: { postMessage: (message, origin) => (assert.equal(origin, AT), inbox.push(JSON.parse(JSON.stringify(message)))) },
      src: "",
      gen: 1,
      addEventListener: (type, fn) => type === "load" && loads.add(fn),
      removeEventListener: (type, fn) => loads.delete(fn),
    };
    const host = { addEventListener: (type, fn) => type === "message" && listeners.add(fn), removeEventListener: (type, fn) => listeners.delete(fn) };
    const say = (type, head, fields) => [...listeners].forEach((fn) => fn({ data: wireEnvelope(type, { panel: PANEL, gen: frame.gen, ...head }, fields), origin: AT, source: frame.contentWindow }));
    const last = (type) => [...inbox].reverse().find((each) => each.type === type);
    // The page there answers the hello and the open.
    const answer = (offers) => {
      const hello = last("hello");
      say("hello", { re: hello.id }, { features: offers.filter((each) => hello.features.includes(each)) });
    };
    const ready = () => say("ready", { re: last("open").id }, { ...READY, mode: last("open").mode });
    const load = async (offers) => {
      frame.gen += 1;
      for (const fn of [...loads]) fn();
      answer(offers);
      await flush();
      ready();
      await flush();
    };
    const panel = connectPanel({ frame, panel: PANEL, origin: AT, window: host, clock, ...handlers });
    return { frame, panel, say, answer, ready, load };
  };
  {
    const { frame, panel, say, answer, ready, load } = framed();
    const opening = panel.open({});
    answer(SNAPSHOT);
    await flush();
    ready();
    assert.equal((await opening).state, "ready");
    watch(showApply(panel, { address: CARD }));
    await flush();
    assert.equal(frame.src, CARD, "loaded into the frame");
    assert.equal(result, null);
    await load(CARD_PAGE);
    assert.equal(panel.state.phase, "ready");
    assert.equal(result, null, "the card's page there: waiting for the reader");
    say("saved", {}, SAVED);
    await flush();
    assert.deepEqual(result, { state: "versioned", version: SAVED.version });
    // 取消: the card's page left, the panel's page loaded again.
    watch(showApply(panel, { address: CARD }));
    await load(CARD_PAGE);
    assert.equal(result, null);
    await load(SNAPSHOT);
    assert.deepEqual(result, { state: "cancelled" });
    panel.dispose();
  }
  {
    const { panel, answer, ready, load } = framed({ onAction() {} });
    const opening = panel.open({});
    answer(SNAPSHOT);
    await flush();
    ready();
    await opening;
    watch(showApply(panel, { address: CARD }));
    await flush();
    assert.equal(result, null, "not before the card's page");
    await load(CARD_PAGE);
    assert.deepEqual(result, { state: "no-feature" });
    panel.dispose();
  }
  {
    const { panel, first } = await portPanel();
    assert.equal(panel.framed, false, "a view of its own");
    panel.dispose();
    first.close();
    const { panel: inFrame } = framed();
    assert.equal(inFrame.framed, true, "a frame's");
    inFrame.dispose();
  }
}

await routes.close();
await runtime.close?.();
console.log("embed-apply: ok");
