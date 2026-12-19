import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { internalWorkspace } from "../../src/shared/gallery-paths.mjs";
import { WORKSPACE_MARK } from "../../src/shared/places.mjs";
import { workspaceId } from "../../src/migrations/legacy-ids.mjs";
import { readRegistry } from "../../src/migrations/legacy-registry.mjs";
import { readFolders } from "../../src/shared/folders.mjs";
import { hashOf } from "../../src/editor/source/html.mjs";
import { scan as scanBlocks } from "../../src/editor/source/blocks.mjs";
import { ruleRefs, withRefs } from "../../src/shared/document-refs.mjs";
import { listVersionsIn, readVersionIn } from "../../src/editor/history.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { createFileRegistry } from "../../src/server/file-registry.mjs";
import { readCollections } from "../../src/server/collections.mjs";
import { headOf } from "../../src/formats/gallery-html/index.mjs";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { planMigration } from "../../src/migrations/plan.mjs";
import { backupOnlyOf, makePlan } from "../../src/migrations/index.mjs";
import { defaultIo, recoverMigrations, runMigration } from "../../src/migrations/run.mjs";
import { markMigrated, readJournal, readMigrated, readMigration, writeMigration } from "../../src/migrations/store.mjs";
import { oldTree, storedTree } from "../../src/migrations/tree.mjs";
import { folderNameRefusal } from "../../src/shared/subpages.mjs";
import { OWN_OUTLINE_OF_OTHER, READ_BY_043, SAMPLE_IDS, SAMPLE_TITLES, SHARED_OUTLINE, withIds } from "../fixtures/migration/outline-043.mjs";
import { nameOfTitle, namesIn } from "../../src/migrations/names.mjs";
import { SAMPLE } from "../fixtures/database/sample.mjs";

// gallery migrate (stage 4a; docs/folders.md "Migration"): an old
// workspace made Gallery HTML files in place, each step of the protocol (备份并校验 → 暂存 → 验证 → 提交 → 保留) stopped as a
// process ended there would and run again (G8): what comes of it the same as a run never stopped, nothing twice. A backup that
// fails, a disk full, a file held by another program, no permission, a link across volumes, the old files written after the
// plan or in the middle of the run, names that clash (the same title, a name no system takes, case, Unicode, a reserved name,
// a long one), a pending review, a picture two documents share, a database, a chart, a formula, a custom block, the history
// read and restored, the 批注, the favorites, the nesting kept as subpages, the run again, a second start, the server's
// route. Each case in folders of its own (the data folder, the assets, the default folder: put back at the end).

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR"].map((name) => [name, process.env[name]]));
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-migrate-"));
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
// Every file of a folder: relative path -> sha256 (dot names and all).
async function fingerprint(root) {
  const found = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else found[path.relative(root, full).split(path.sep).join("/")] = sha(await fs.readFile(full));
    }
  };
  await walk(root);
  return found;
}
// An old workspace registered the way the old runtime did (<data>/workspaces.json: { version: 1, workspaces: [{ root, seen }] }).
async function registerWorkspace(root) {
  const file = path.join(process.env.GALLERY_DATA_DIR, "workspaces.json");
  const known = await fs.readFile(file, "utf8").then((text) => JSON.parse(text), () => ({ version: 1, workspaces: [] }));
  known.workspaces.push({ root: path.resolve(root), seen: new Date().toISOString() });
  await write(file, `${JSON.stringify(known, null, 2)}\n`);
}
// Whether migrated.json names `folder` (a commit begun, or done).
const isMarked = async (ctx, folder) => (await readMigrated(ctx.data)).some((each) => path.resolve(each.root).toLowerCase() === path.resolve(folder).toLowerCase());

let cases = 0;
// A case's places: its data folder, assets, default folder (not made); its FileRegistry and DocumentStateStore.
async function scene() {
  const root = path.join(base, `c${++cases}`);
  const data = path.join(root, "data");
  const assets = path.join(root, "assets");
  await fs.mkdir(data, { recursive: true });
  process.env.GALLERY_DATA_DIR = data;
  process.env.GALLERY_ASSETS_DIR = assets;
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(root, "default");
  const states = createDocumentStates({ data });
  let files = createFileRegistry({ data, states, logger: quiet });
  await files.load();
  const internal = internalWorkspace();
  const ctx = { root, data, assets, states, internal, get files() { return files; } };
  // A new process: the registry read again from its files.
  ctx.restart = async () => {
    await files.close().catch(() => {});
    files = createFileRegistry({ data, states, logger: quiet });
    await files.load();
  };
  // gallery migrate's plan (the data folder and assets of the environment: this case's); planMigration's alone for a check of it.
  ctx.plan = (paths, options = {}) => makePlan({ paths, ...options });
  ctx.planOnly = (paths) => planMigration({ paths, data, assets });
  ctx.run = (id, options = {}) => runMigration(id, { data, files, states, internal, ...options });
  ctx.close = () => files.close().catch(() => {});
  return ctx;
}

const STAMP = (at) => new Date(Date.UTC(2026, 10, 1, 8, 0, 0, at)).toISOString().replace(/[-:.]/g, "").replace(/^(\d{8}T\d{6})(\d{3})Z$/, "$1$2Z");
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

function oldHtml(slug, title, body) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body>
  <main class="doc-page" data-doc-id="${slug}">
    <header class="doc-header">
      <h1 class="doc-title">${title}</h1>
    </header>
${body}
  </main>
</body>
</html>
`;
}

// The web links of an old workspace (5a-0): each a folder holding link.json alone, in the old sidebar after the documents (site-b
// before site-a); `bad` one that has no http address (skipped, said). Their title and address are what the Markdown file lists.
const LINKS = { "site-a": { url: "https://open-meteo.com/en/docs", title: "天气接口文档", icon: "🌤️" }, "site-b": { url: "https://example.com/a (b)/[c]|d?q=(1)&r=[2]", title: "带 [括号]、(圆括号) 和 | 的 *标题* _x_" } };
async function oldLinks(ws) {
  for (const [slug, link] of Object.entries(LINKS)) await write(path.join(ws, slug, "link.json"), `${JSON.stringify(link, null, 2)}\n`);
  await write(path.join(ws, "bad", "link.json"), `${JSON.stringify({ url: "javascript:alert(1)", title: "坏的" })}\n`);
}
// The links a Markdown text holds, as the folder's Markdown reader (mdast, GFM) reads them: [{ text, url }].
function markdownLinks(text) {
  const links = [];
  const walk = (node) => {
    if (node.type === "link") links.push({ text: node.children.map((each) => each.value ?? "").join(""), url: node.url });
    for (const child of node.children ?? []) walk(child);
  };
  walk(fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }));
  return links;
}
// What the fixture's Markdown must hold, in the old sidebar's order.
const EXPECTED_LINKS = [LINKS["site-b"], LINKS["site-a"]].map((link) => ({ text: link.title.replace(/\s+/g, " "), url: new URL(link.url).href }));

// An old workspace (gallery.json, <slug>/doc.html and doc.json, .gallery/): `more` adds the documents whose names clash, `links` the web links above.
async function oldWorkspace(ws, { more = false, links = true } = {}) {
  const wsId = workspaceId(ws);
  await write(path.join(ws, "gallery.json"), `${JSON.stringify({ ...WORKSPACE_MARK, components: { hidden: [] }, look: { font: "serif" } }, null, 2)}\n`);
  const alpha = `    <p data-block-id="p1aaaaaa">正文，见 <a href="../beta/doc.html#b2bbbbbb">乙的第二段</a>，以及 <a class="doc-link-mention" href="../beta/doc.html"><span class="doc-link-mention-icon"></span>乙</a>，旧地址 <a href="http://127.0.0.1:8080/~${wsId}/generated/beta.html#b2bbbbbb">旧的</a>。</p>
    <figure class="doc-figure" data-block-id="c1cccccc"><div data-doc-chart="bars"><script type="application/json">[{"m":"7 月","v":1}]</script></div></figure>
    <p data-block-id="f1ffffff">公式 \\(x^2 + y^2\\)</p>
    <pre data-block-id="k1kkkkkk"><code class="language-js">const a = "&lt;b&gt;";</code></pre>
    <div class="metrics" data-doc-component="mine/card" data-block-id="m1mmmmmm"><h3>本周</h3><p>12</p></div>
    ${SAMPLE}
    <p data-block-id="i1iiiiii"><img src="assets/pic.png" alt="图"></p>`;
  const beta = `    <p data-block-id="b1bbbbbb">乙的第一段</p>
    <p data-block-id="b2bbbbbb">乙的第二段，用甲的图：<img src="../alpha/assets/pic.png" alt="共用"></p>`;
  const docs = [
    ["alpha", "季度复盘", alpha, { description: "第三季度", created: "2026-03-01T08:00:00.000Z", look: { font: "serif" } }],
    ["beta", "乙", beta, { description: "新文档" }],
    ["gamma", "同名", `    <p data-block-id="g1gggggg">第一篇同名</p>`, {}],
  ];
  if (more) docs.push(
    ["delta", "同名", `    <p>第二篇同名</p>`, {}],
    ["epsilon", "a/b:c?*|", `    <p>不能用的字</p>`, {}],
    ["zeta", "CON", `    <p>保留的名字</p>`, {}],
    ["eta", "长".repeat(100), `    <p>很长的标题</p>`, {}],
    ["theta", "Report", `    <p>大写</p>`, {}],
    ["iota", "report", `    <p>小写</p>`, {}],
    ["kappa", "café", `    <p>合成</p>`, {}],
    ["lambda", "café", `    <p>分解</p>`, {}],
  );
  for (const [slug, title, body, meta] of docs) {
    await write(path.join(ws, slug, "doc.html"), oldHtml(slug, title.replace(/&/g, "&amp;"), body));
    await write(path.join(ws, slug, "doc.json"), `${JSON.stringify({ title, type: "report", ...meta }, null, 2)}\n`);
  }
  await write(path.join(ws, "alpha", "assets", "pic.png"), PNG);
  if (links) await oldLinks(ws);
  await write(path.join(ws, "alpha", "notes.txt"), "用户自己放的文件");
  await write(path.join(ws, "alpha", "annotations.json"), `${JSON.stringify({ version: 1, notes: [{ id: "n1", block: "p1aaaaaa", quote: "正文", text: "看一下" }] })}\n`);
  // The sidebar: beta nested under alpha.
  await write(path.join(ws, ".gallery", "outline.json"), `${JSON.stringify({ version: 2, children: { "": ["alpha", "gamma", ...(links ? ["site-b", "site-a", "bad"] : [])], alpha: ["beta"] }, groups: [{ id: "docs", title: "我的项目" }], head: null })}\n`);
  await write(path.join(ws, ".gallery", "links.json"), `${JSON.stringify({ links: { alpha: "季度复盘" } })}\n`);
  await write(path.join(ws, ".gallery", "keys.json"), `${JSON.stringify({ sites: { "example.com": { key: "k" } } })}\n`);
  // History: two versions of alpha, the second a restore of the first.
  const history = path.join(ws, ".gallery", "state", "history", "alpha");
  const v1 = oldHtml("alpha", "季度复盘", `    <p data-block-id="p1aaaaaa">最早的正文</p>`);
  const v2 = oldHtml("alpha", "季度复盘", `    <p data-block-id="p1aaaaaa">第二版，见 <a href="../beta/doc.html">乙</a></p>`);
  const id1 = `${STAMP(1)}-${hashOf(v1)}`;
  const id2 = `${STAMP(2)}-${hashOf(v2)}`;
  await write(path.join(history, `${id1}.html`), v1);
  await write(path.join(history, `${id1}.json`), `${JSON.stringify({ by: "agent", kind: "write" })}\n`);
  await write(path.join(history, `${id2}.html`), v2);
  await write(path.join(history, `${id2}.json`), `${JSON.stringify({ by: "user", kind: "restore", from: id1 })}\n`);
  await write(path.join(ws, ".gallery", "state", "rewrites", "alpha", "r1.json"), "{}\n");
  await write(path.join(ws, ".gallery", "state", "dropped-annotations", "alpha", "d1.json"), "{}\n");
  // What is not carried: the receipts and snapshots (a page's unsaved request is never replayed), a pending review.
  await write(path.join(ws, ".gallery", "state", "receipts", "alpha", "q1.json"), `${JSON.stringify({ request: "old" })}\n`);
  await write(path.join(ws, ".gallery", "state", "snapshots", "alpha", "s1.html"), "<p>未保存的草稿</p>\n");
  await write(path.join(ws, ".gallery", "state", "changes", "beta", "base.html"), oldHtml("beta", "乙", "    <p>审阅的基线</p>"));
  // Global things: a custom block's pack, the writing preferences.
  await write(path.join(ws, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine", name: "我的" })}\n`);
  await write(path.join(ws, "components", "mine", "card", "component.json"), `${JSON.stringify({ id: "mine/card", name: "卡片" })}\n`);
  await write(path.join(ws, "preferences.md"), "# 写作偏好\n\n短句。\n");
  return { wsId, history: { id1, id2, v1, v2 } };
}

// What a migration of `ws` must have left (G8): each checked, whatever stopped it on the way.
async function checkMigrated(ctx, ws, record, { more = false, isDefault = false, links = true } = {}) {
  const after = await readMigration(ctx.data, record.id);
  assert.equal(after.status, "done", `${after.status}: ${after.reason?.message}`);
  const source = after.sources[0];
  const byslug = Object.fromEntries(source.documents.map((doc) => [doc.slug, doc]));
  // The files: one .html each in the workspace's folder, nothing of the old layout left.
  assert.ok(!existsSync(path.join(ws, "gallery.json")), "gallery.json gone");
  assert.ok(!existsSync(path.join(ws, ".gallery")), ".gallery gone (all of it in the backup)");
  for (const slug of ["alpha", "beta", "gamma"]) assert.ok(!existsSync(path.join(ws, slug, "doc.html")), `${slug}/doc.html gone`);
  assert.ok(existsSync(path.join(ws, "alpha", "notes.txt")), "a file of the user's in a document's folder stays");
  const alphaText = readFileSync(path.join(ws, "季度复盘.html"), "utf8");
  const facts = headOf(alphaText);
  assert.equal(facts.nativeId, byslug.alpha.nativeId);
  assert.ok(alphaText.includes(`<meta name="gallery:format"`), "the format declared");
  assert.ok(alphaText.includes(`data-doc-id="${byslug.alpha.nativeId}"`), "main's data-doc-id the Native ID");
  assert.ok(alphaText.includes(`<meta name="description" content="第三季度">`), "a description kept");
  // beta nested under alpha in the old sidebar: a subpage, in the folder beside 季度复盘.html named as it is.
  const betaFile = path.join(ws, "季度复盘", "乙.html");
  assert.ok(!readFileSync(betaFile, "utf8").includes(`content="新文档"`), "a filler description dropped");
  assert.ok(alphaText.includes(`<meta name="gallery:look" content="font=serif">`), "the author's look");
  for (const id of ["p1aaaaaa", "c1cccccc", "f1ffffff", "k1kkkkkk", "m1mmmmmm", "i1iiiiii"]) assert.ok(alphaText.includes(`data-block-id="${id}"`), `block ${id} kept`);
  assert.ok(alphaText.includes(`data-doc-chart="bars"`) && alphaText.includes(`[{"m":"7 月","v":1}]`), "the chart and its data");
  assert.ok(alphaText.includes("\\(x^2 + y^2\\)"), "the formula");
  assert.ok(alphaText.includes(`const a = "&lt;b&gt;";`), "the code as written");
  assert.ok(alphaText.includes(`data-doc-component="mine/card"`), "the custom block's instance");
  assert.ok(alphaText.includes(`class="doc-database"`) && alphaText.includes("ROUND({估时} * (1 - {进度}), 1)"), "the database and its formulas");
  // Links: to the other document by its new path, the mention with its target's Native ID (3e's form), an old server address too.
  const betaHref = ["季度复盘/乙.html", encodeURI("季度复盘/乙.html")];
  assert.ok(betaHref.some((href) => alphaText.includes(`href="${href}#b2bbbbbb"`)), "a link to a block of another document (its subpage)");
  assert.ok(betaHref.some((href) => alphaText.includes(`<a class="doc-link-mention" href="${href}" data-doc-target="${byslug.beta.nativeId}">`)), "a mention: the path and data-doc-target");
  assert.ok(!alphaText.includes("/generated/beta.html"), "the old server address made the file's path");
  // The editor takes them (3e's blocks.mjs, a folder's rule): no block locked that was not locked before (the old
  // layout's rule on the backup's doc.html), the page block with its path and data-doc-target least of all.
  const reasons = (written, rule) => withRefs(rule ? ruleRefs(rule) : null, () => scanBlocks(written).locks.map((lock) => lock.reason));
  for (const [slug, name] of [["alpha", "季度复盘.html"], ["beta", "季度复盘/乙.html"]]) {
    const before = reasons(readFileSync(path.join(after.backup.root, "files", "0", slug, "doc.html"), "utf8"), null);
    const now = reasons(readFileSync(path.join(ws, ...name.split("/")), "utf8"), "relative");
    assert.deepEqual(now, before, `${slug}: the same blocks locked as before (${now.join(", ")} / ${before.join(", ")})`);
    assert.ok(!now.includes("mention"), `${slug}: its page blocks editable`);
  }
  // Pictures: next to the files in assets/, a picture two documents share leading to the same file.
  const pic = "assets/季度复盘-pic.png";
  assert.equal(sha(readFileSync(path.join(ws, ...pic.split("/")))), sha(PNG));
  assert.ok(alphaText.includes(`src="${encodeURI(pic)}"`) || alphaText.includes(`src="${pic}"`), "its picture");
  const betaText = readFileSync(betaFile, "utf8");
  assert.ok(betaText.includes(`src="${encodeURI(`../${pic}`)}"`) || betaText.includes(`src="../${pic}"`), "the picture it shares (from its page's folder)");
  if (more) {
    assert.ok(existsSync(path.join(ws, "同名 2.html")), "the same title: numbered");
    const named = (slug) => source.documents.find((doc) => doc.slug === slug).name;
    assert.ok(!/[\/\\:*?"<>|]/.test(named("epsilon")), `no character a system refuses: ${named("epsilon")}`);
    assert.notEqual(named("zeta").toLowerCase(), "con.html", "a reserved name not taken");
    assert.ok(Buffer.byteLength(named("eta")) <= 125, "a long title cut");
    if (process.platform === "win32" || process.platform === "darwin") assert.deepEqual([named("iota"), named("theta")].sort(), ["Report 2.html", "report.html"], "case: told apart");
    assert.equal(named("lambda").normalize("NFC"), "café 2.html", "Unicode: the same name composed or not");
    for (const doc of source.documents) assert.ok(existsSync(path.join(ws, ...doc.target.split("/"))), `${doc.slug}: ${doc.target}`);
  }
  // The registry: each file once, by the plan's file id, its creation time the old document's.
  const folders = readFolders({ file: path.join(ctx.data, "folders.json") }).folders;
  const folder = folders.find((entry) => entry.root.toLowerCase() === ws.toLowerCase());
  assert.ok(folder, "the workspace's folder registered as a local folder");
  const records = ctx.files.records(folder.id);
  const registered = ctx.files.get(byslug.alpha.fileId);
  assert.ok(registered, "registered by the plan's file id");
  assert.equal(registered.created, "2026-03-01T08:00:00.000Z", "its creation time carried");
  assert.equal(records.filter((each) => each.state === "present").length, source.documents.filter((doc) => !doc.problem).length, "each file once");
  // State: history converted (read and listed, the restore's from named anew), 批注, rewrites; no receipt, snapshot or review.
  const paths = ctx.states.for(byslug.alpha.fileId);
  const versions = await listVersionsIn(paths.history, { text: true });
  assert.equal(versions.length, 2, "both versions, each read under its new hash");
  for (const version of versions) {
    const text = await readVersionIn(paths.history, version.id);
    assert.ok(text && headOf(text).nativeId === byslug.alpha.nativeId, "a version is a Gallery HTML file of the document");
  }
  assert.equal(versions[1].from, versions[0].id, "a restore's from named anew");
  assert.ok(versions[1].text.includes("乙.html") || versions[1].text.includes("%E4%B9%99.html"), "a version's link as the document's");
  assert.ok(existsSync(paths.annotations), "批注 carried");
  assert.equal(JSON.parse(readFileSync(paths.annotations, "utf8")).notes[0].block, "p1aaaaaa");
  assert.ok(!existsSync(ctx.states.for(byslug.beta.fileId).changes ?? path.join(ctx.data, "none")) || !existsSync(path.join(ctx.states.for(byslug.beta.fileId).changes, "base.html")), "a pending review archived, not carried");
  for (const kind of ["receipts", "snapshots"]) if (paths[kind]) assert.ok(!existsSync(paths[kind]) || !(await fs.readdir(paths[kind])).length, `no ${kind} carried`);
  // The nesting kept as subpages (no collection, the folder its own column); the old sidebar's order in the folder's order.json
  // (by file id: alpha, gamma at the top, the documents it did not list after them by name; beta in 季度复盘/); the favorites
  // named anew; the registry of workspaces without it; migrated.json.
  assert.equal(readCollections({ data: ctx.data }).list.length, 0, "no collection");
  assert.ok(!folder.collection, "the folder not hidden in a collection");
  assert.equal(source.collection, undefined, "none planned");
  assert.equal(byslug.beta.target, "季度复盘/乙.html");
  assert.equal(byslug.beta.parent, byslug.alpha.key, "beta's page");
  assert.equal(byslug.alpha.folder, "季度复盘", "alpha's subpages' folder");
  const order = JSON.parse(readFileSync(path.join(ctx.data, "folders", folder.id, "order.json"), "utf8"));
  assert.deepEqual(order.dirs[""], { docs: [byslug.alpha.fileId, byslug.gamma.fileId], folders: ["季度复盘"] }, JSON.stringify(order));
  assert.deepEqual(order.dirs["季度复盘"], { docs: [byslug.beta.fileId], folders: [] });
  assert.deepEqual(after.result.subpages, [{ root: source.root, count: 1, order: true }]);
  if (existsSync(path.join(ctx.data, "favorites.json"))) {
    const favorites = JSON.parse(readFileSync(path.join(ctx.data, "favorites.json"), "utf8"));
    const entries = Object.values(favorites.workspaces).flat();
    assert.ok(entries.includes(`~fp-${folder.id}/${byslug.alpha.fileId}`), `a favorite named anew: ${JSON.stringify(entries)}`);
    assert.ok(!entries.some((entry) => /^~ws-[0-9a-f]{6}\/alpha$/.test(entry)), "the old entry gone");
  }
  assert.ok(!readRegistry({ file: path.join(ctx.data, "workspaces.json") }).workspaces.some((each) => each.root.toLowerCase() === ws.toLowerCase()), "off the registry of workspaces");
  assert.ok((await readMigrated(ctx.data)).some((each) => each.root.toLowerCase() === ws.toLowerCase()), "migrated.json says so");
  // Global things: the pack among the user's blocks, the preferences; the keys merged owner-only.
  // The default workspace's pack among the user's blocks; another workspace's not taken (the security review of 5a-G, 8, and its
  // review's 1): in the backup alone, said with the documents that use it and how the user installs it by hand.
  if (isDefault) assert.ok(existsSync(path.join(ctx.assets, "components", "mine", "pack.json")), "the custom block's pack in the assets");
  else {
    assert.ok(!existsSync(path.join(ctx.assets, "components", "mine")), "another workspace's pack: not taken");
    const pack = after.result.backupOnly.find((each) => each.what === "component");
    assert.ok(pack && pack.why === "not-default" && existsSync(path.join(pack.path, "pack.json")), `in the backup alone, said: ${JSON.stringify(after.result.backupOnly)}`);
    assert.ok(pack.docs.includes("季度复盘.html"), `the documents that use it: ${JSON.stringify(pack.docs)}`);
    assert.equal(pack.install?.command, `gallery block pack install "${pack.path}"`, "how to install it by hand");
  }
  // The writing preferences of before their files: Gallery's only in the default workspace (preferencesRoot's); another
  // workspace's preferences.md is a file of the user's, left where it is (the review of 4a).
  if (isDefault) assert.ok(existsSync(path.join(ctx.assets, "preferences.md")), "the writing preferences");
  else assert.ok(existsSync(path.join(ws, "preferences.md")) && !existsSync(path.join(ctx.assets, "preferences.md")), "another workspace's preferences.md: left where it is");
  // The backup: everything that left, each byte checked, with its manifest.
  const manifest = JSON.parse(readFileSync(path.join(after.backup.root, "manifest.json"), "utf8"));
  assert.ok(manifest.files.length >= 10);
  for (const entry of manifest.files.slice(0, 20)) {
    const there = path.join(after.backup.root, "files", String(entry.source ?? 0), ...entry.path.split("/"));
    if (existsSync(there)) assert.equal(sha(readFileSync(there)), entry.sha256, entry.path);
  }
  // The web links: one Markdown file in the workspace's folder (the old sidebar's order), the link.json files where they were and in the backup.
  if (links) {
    const text = readFileSync(path.join(ws, "网页链接.md"), "utf8");
    assert.ok(text.startsWith("# 网页链接\n\n"), text);
    assert.deepEqual(markdownLinks(text), EXPECTED_LINKS, text);
    assert.deepEqual({ name: source.weblinks.name, count: source.weblinks.count, skipped: source.weblinks.skipped }, { name: "网页链接.md", count: 2, skipped: [{ slug: "bad", why: "no-url" }] });
    assert.deepEqual(after.result.weblinks, [{ root: source.root, path: path.join(source.root, "网页链接.md"), count: 2, skipped: 1 }]);
    for (const slug of ["site-a", "site-b", "bad"]) {
      assert.ok(existsSync(path.join(ws, slug, "link.json")), `${slug}/link.json stays where it was`);
      assert.equal(sha(readFileSync(path.join(after.backup.root, "files", "0", slug, "link.json"))), sha(readFileSync(path.join(ws, slug, "link.json"))), `${slug}/link.json in the backup`);
      assert.ok(manifest.files.some((entry) => entry.path === `${slug}/link.json`), `${slug}/link.json in the manifest`);
    }
    assert.ok(!after.result.backupOnly.some((each) => /link.json$/.test(each.path ?? "")), "a link.json is not in the backup alone: it stays");
  } else assert.ok(!existsSync(path.join(ws, "网页链接.md")), "no web links: no file");
  // The journal: each op once.
  const done = await readJournal(ctx.data, after.id);
  assert.ok(done instanceof Map);
  return { after, byslug, folder };
}

try {
  // ---------- names ----------
  {
    assert.deepEqual(nameOfTitle("a/b:c?*|", "x").name.match(/[\/\\:*?"<>|]/g), null);
    assert.ok(nameOfTitle("CON", "x").name.toLowerCase() !== "con");
    assert.ok(nameOfTitle("  ", "slug").name === "slug");
    const names = namesIn(["Report.html", "café.html"], { platform: "win32" });
    assert.equal(names.take("report", ".html").name, "report 2.html");
    assert.equal(names.take("café", ".html").name.normalize("NFC"), "café 2.html");
    const linux = namesIn(["Report.html"], { platform: "linux" });
    assert.equal(linux.take("report", ".html").name, "report.html", "case told apart on Linux");
  }

  // ---------- the old sidebar's nesting kept as subpages (docs/folders.md "Migration": the sidebar) ----------
  // A page's name and its subpages' folder's taken together.
  {
    const refuse = (name) => folderNameRefusal(name, { passed: (relative) => ["build", "node_modules"].includes(relative.slice(relative.lastIndexOf("/") + 1).toLowerCase()) });
    const there = namesIn(["方案", "alpha", "其它.html"], { platform: "win32" });
    assert.deepEqual(there.takePage("方案", ".html", { kids: true, refuse }), { name: "方案 2.html", folder: "方案 2", numbered: true, why: ["taken"] }, "a folder of its name there: both numbered");
    assert.deepEqual(there.takePage("方案", ".html", { kids: false, refuse }), { name: "方案 3.html", folder: "方案 3", numbered: true, why: ["taken"] }, "a page with none told apart too (and from the names given)");
    assert.deepEqual(there.takePage("alpha", ".html", { own: "alpha", kids: true, refuse }), { name: "alpha.html", folder: "alpha", numbered: false, why: [] }, "its own old folder its subpages may go into");
    assert.deepEqual(there.takePage("build", ".html", { kids: true, refuse }), { name: "build 2.html", folder: "build 2", numbered: true, why: ["folder"] }, "a name the column passes over: numbered");
    assert.deepEqual(there.takePage("Assets", ".html", { kids: true, refuse }), { name: "Assets 2.html", folder: "Assets 2", numbered: true, why: ["folder"] }, "the attachments' name");
    assert.deepEqual(there.takePage("assets", ".html", { kids: false, refuse }), { name: "assets.html", folder: null, numbered: false, why: [] }, "a page with none: a name no folder pairs with left as it is");
    assert.equal(there.takePage("其它", ".html", { kids: false, refuse }).name, "其它 2.html");
    // A device's name before a dot (Aux.总结, con.x, COM1.数据): Windows reserves it with any extension, so the "_" goes before
    // the first dot, a name a file and a folder may both have (before, "Aux.总结_": a folder of subpages refused with every
    // number, takePage never returned and the plan held the server's event loop).
    for (const [title, name] of [["Aux.总结", "Aux_.总结"], ["con.x", "con_.x"], ["COM1.数据", "COM1_.数据"], ["nul.备忘.v2", "nul_.备忘.v2"], ["CON", "CON_"], ["aux", "aux_"], ["Auxiliary.x", "Auxiliary.x"]]) {
      const named = nameOfTitle(title, "slug");
      assert.equal(named.name, name, title);
      assert.equal(folderNameRefusal(named.name), null, `${title}: a folder may have its name`);
      assert.deepEqual(named.why, name === title ? [] : ["reserved"], title);
    }
    const fresh = namesIn([], { platform: "win32" });
    assert.deepEqual(fresh.takePage(nameOfTitle("Aux.总结").name, ".html", { kids: true, refuse }), { name: "Aux_.总结.html", folder: "Aux_.总结", numbered: false, why: [] });
    // A refusal no number cures (the caller's refuse saying it of every name): the page takes a name with no folder, said.
    assert.deepEqual(fresh.takePage("x", ".html", { kids: true, refuse: () => "passed" }), { name: "x.html", folder: null, numbered: false, why: ["folder"] }, "no loop for good");
    // Its own old folder in another case (a slug roadmap, a title Roadmap: one folder where the disk tells no case apart): the
    // folder as the disk writes it, the file's name the title's.
    const own = namesIn(["roadmap", "z"], { platform: "win32" });
    assert.deepEqual(own.takePage("Roadmap", ".html", { own: "roadmap", kids: true, refuse }), { name: "Roadmap.html", folder: "roadmap", numbered: false, why: [] });
    const ownLinux = namesIn(["roadmap", "z"], { platform: "linux" });
    assert.deepEqual(ownLinux.takePage("Roadmap", ".html", { own: "roadmap", kids: true, refuse }), { name: "Roadmap.html", folder: "Roadmap", numbered: false, why: [] }, "another folder where the disk tells case apart");
  }

  // The tree as 0.4.3 wrote it (tests/fixtures/migration/outline-043.mjs): read as 0.4.3 read it, each workspace's entries alone.
  {
    const ids = SAMPLE_IDS;
    const shared = storedTree(SHARED_OUTLINE);
    const own = storedTree(OWN_OUTLINE_OF_OTHER);
    // 0.4.3's own read of each sidebar (READ_BY_043): the same parents.
    const parentsIn = (read, mine) => {
      const found = {};
      for (const [key, list] of Object.entries(read)) for (const entry of list) if (mine(entry)) found[mine(entry)] = key === "" || key.startsWith(":") ? null : mine(key);
      return found;
    };
    const ofOther = (entry) => (entry.startsWith(`~${ids.other}/`) ? entry.slice(ids.other.length + 2) : null);
    const ofHome = (entry) => (entry.startsWith("~") ? null : entry);
    const other = oldTree({ primary: shared, secondary: own, ids: [ids.other], home: false });
    assert.deepEqual(other.order, ["w1", "w2", "w3", "w6", "w4", "w5"], "its column first, then the column made in its sidebar");
    assert.deepEqual(Object.fromEntries(other.parentOf), parentsIn(READ_BY_043.home, ofOther), "the nesting of every column, three levels");
    assert.deepEqual(Object.fromEntries(other.parentOf), parentsIn(READ_BY_043.other, (entry) => (entry.startsWith("~") ? null : entry)), "as its own sidebar showed it in 0.4.3");
    const home = oldTree({ primary: shared, ids: [ids.home], home: true });
    assert.deepEqual(home.order, ["h1", "h2", "h3", "h4"]);
    assert.deepEqual(Object.fromEntries(home.parentOf), parentsIn(READ_BY_043.home, ofHome));
    // Its own file alone (the shared one found nowhere): what it says, out of date.
    const stale = oldTree({ primary: own, ids: [ids.other], home: true });
    assert.deepEqual(Object.fromEntries(stale.parentOf), { w1: null, w5: "w1", w2: null, w3: null, w4: null, w6: null });
    // An entry of its own the shared tree does not hold: seeded from its own file (under the nearest of its own above it).
    const seeded = oldTree({ primary: storedTree({ version: 2, children: { "": [] }, groups: [{ id: "docs" }, { id: ids.other, workspace: ids.other, children: { "": [`~${ids.other}/w1`] } }] }), secondary: own, ids: [ids.other], home: false });
    assert.equal(seeded.parentOf.get("w5"), "w1", "w5 under w1, as its own file says");
    assert.equal(seeded.parentOf.get("w4"), null);
    // Another workspace's entry between: what is under it at the top (0.4.3's ownedTree), said.
    const crossed = oldTree({ primary: storedTree({ version: 2, children: { "": ["h1"], h1: [`~${ids.other}/w2`], [`~${ids.other}/w2`]: ["h2"] }, groups: [{ id: "docs" }] }), ids: [ids.home], home: true });
    assert.deepEqual(Object.fromEntries(crossed.parentOf), { h1: null, h2: null });
    assert.deepEqual([crossed.lifted, crossed.strangers], [1, 1]);
    // Version 1 (children alone; order before it).
    assert.deepEqual(Object.fromEntries(oldTree({ primary: storedTree({ order: ["a", "b"] }), ids: [] }).parentOf), { a: null, b: null });
  }

  // Two old workspaces as 0.4.3 left them: H the default one, W registered, W's tree in H's outline.json, its own out of date.
  async function sampleWorkspaces(ctx, { shared = SHARED_OUTLINE, own = OWN_OUTLINE_OF_OTHER } = {}) {
    const home = process.env.GALLERY_DEFAULT_WORKSPACE;
    const other = path.join(ctx.root, "其他");
    const ids = { home: workspaceId(home), other: workspaceId(other) };
    const bodies = {
      w2: `    <p data-block-id="w2aaaaaa">调研 <img src="assets/chart.png" alt="图"></p>`,
      w3: `    <p data-block-id="w3aaaaaa">访谈，见 <a href="../w1/doc.html">方案</a> 和 <a href="../w6/doc.html">附录</a></p>`,
    };
    for (const [ws, slugs] of [[home, ["h1", "h2", "h3", "h4"]], [other, ["w1", "w2", "w3", "w4", "w5", "w6"]]]) {
      await write(path.join(ws, "gallery.json"), `${JSON.stringify(WORKSPACE_MARK)}\n`);
      for (const slug of slugs) {
        await write(path.join(ws, slug, "doc.html"), oldHtml(slug, SAMPLE_TITLES[slug], bodies[slug] ?? `    <p data-block-id="${slug}aaaaaa">${SAMPLE_TITLES[slug]}</p>`));
        await write(path.join(ws, slug, "doc.json"), `${JSON.stringify({ title: SAMPLE_TITLES[slug], type: "report" })}\n`);
      }
    }
    await write(path.join(other, "w2", "assets", "chart.png"), PNG);
    await write(path.join(home, ".gallery", "outline.json"), `${JSON.stringify(withIds(shared, ids))}\n`);
    if (own) await write(path.join(other, ".gallery", "outline.json"), `${JSON.stringify(withIds(own, ids))}\n`);
    await registerWorkspace(home);
    await registerWorkspace(other);
    return { home, other, ids };
  }
  const W_TARGETS = { w1: "方案.html", w2: "方案/调研.html", w3: "方案/调研/访谈.html", w6: "附录.html", w4: "预算.html", w5: "预算/明细.html" };
  const targetsOf = (plan, index = 0) => Object.fromEntries(plan.sources[index].documents.map((doc) => [doc.slug, doc.target]));
  // W migrated: each document where the old sidebar had it, the attachments at its level, the order, no other folder made.
  async function checkOther(ctx, other, record) {
    const after = await readMigration(ctx.data, record.id);
    assert.equal(after.status, "done", `${after.status}: ${after.reason?.message}`);
    const source = after.sources.find((each) => each.root.toLowerCase() === other.toLowerCase());
    const by = Object.fromEntries(source.documents.map((doc) => [doc.slug, doc]));
    for (const [slug, target] of Object.entries(W_TARGETS)) assert.ok(existsSync(path.join(other, ...target.split("/"))), `${slug}: ${target}`);
    assert.equal(sha(readFileSync(path.join(other, "方案", "assets", "调研-chart.png"))), sha(PNG), "a subpage's attachment in assets/ of its own level");
    assert.ok(!existsSync(path.join(other, "assets", "调研-chart.png")), "not at the top");
    const w2 = readFileSync(path.join(other, "方案", "调研.html"), "utf8");
    assert.ok(w2.includes(`src="${encodeURI("assets/调研-chart.png")}"`) || w2.includes(`src="assets/调研-chart.png"`), "its picture from its own level");
    const w3 = readFileSync(path.join(other, "方案", "调研", "访谈.html"), "utf8");
    for (const href of ["../../方案.html", "../../附录.html"]) assert.ok(w3.includes(`href="${encodeURI(href)}"`) || w3.includes(`href="${href}"`), `a link from the third level: ${href}`);
    for (const none of ["附录", "明细", "访谈"]) assert.ok(!existsSync(path.join(other, none)) && !existsSync(path.join(other, "预算", none)) && !existsSync(path.join(other, "方案", "调研", none)), `no folder made beside a document with no subpages: ${none}`);
    const folder = readFolders({ file: path.join(ctx.data, "folders.json") }).folders.find((entry) => entry.root.toLowerCase() === other.toLowerCase());
    assert.ok(folder && !folder.collection, "its own column, in no collection");
    assert.equal(readCollections({ data: ctx.data }).list.length, 0, "no collection");
    const order = JSON.parse(readFileSync(path.join(ctx.data, "folders", folder.id, "order.json"), "utf8")).dirs;
    const idOf = (slug) => by[slug].fileId;
    assert.deepEqual(order, {
      "": { docs: ["w1", "w6", "w4"].map(idOf), folders: ["方案", "预算"] },
      方案: { docs: [idOf("w2")], folders: ["调研"] },
      "方案/调研": { docs: [idOf("w3")], folders: [] },
      预算: { docs: [idOf("w5")], folders: [] },
    });
    return { after, source, folder, by };
  }

  // W planned while H is still an old workspace: its tree read from H's outline.json (not its own); migrated.
  {
    const ctx = await scene();
    const { home, other } = await sampleWorkspaces(ctx);
    const plan = await ctx.plan([other]);
    assert.equal(plan.status, "planned", JSON.stringify(plan.blocked));
    assert.deepEqual(plan.sources[0].tree, { from: "shared", file: path.join(home, ".gallery", "outline.json"), nested: 3 });
    assert.deepEqual(targetsOf(plan), W_TARGETS);
    // H's outline.json is in the digest: written after the plan, a plan made again.
    const homeOutline = path.join(home, ".gallery", "outline.json");
    const kept = readFileSync(homeOutline);
    await fs.appendFile(homeOutline, " ");
    assert.equal((await ctx.run(plan.id)).reason?.code, "changed", "the shared tree written since the plan");
    await fs.writeFile(homeOutline, kept);
    const again = await ctx.plan([other]);
    const done = await ctx.run(again.id);
    assert.equal(done.status, "done", done.reason?.message);
    await checkOther(ctx, other, again);
    assert.ok(existsSync(path.join(home, "gallery.json")) && readFileSync(homeOutline).equals(kept), "H untouched");
    // H after it: its own nesting (its column, the column made in its sidebar), W's entries in its file not its own.
    const second = await ctx.plan([home]);
    assert.deepEqual(targetsOf(second), { h1: "首页甲.html", h2: "首页甲/首页乙.html", h3: "首页丙.html", h4: "首页丙/首页丁.html" });
    assert.deepEqual(second.sources[0].tree, { from: "own", file: homeOutline, nested: 2 });
    assert.equal((await ctx.run(second.id)).status, "done");
    assert.ok(existsSync(path.join(home, "首页甲", "首页乙.html")) && existsSync(path.join(home, "首页丙", "首页丁.html")));
    await ctx.close();
  }

  // H migrated first: W's tree read from the copy of H's outline.json in that migration's backup; the backup cleared: from what
  // its record kept; neither: W's own file (out of date), said.
  {
    const ctx = await scene();
    const { home, other } = await sampleWorkspaces(ctx);
    const first = await ctx.plan([home]);
    assert.equal((await ctx.run(first.id)).status, "done");
    assert.ok(!existsSync(path.join(home, ".gallery")), "H's outline.json in its backup alone");
    const record = await readMigration(ctx.data, first.id);
    const plan = await ctx.plan([other]);
    assert.deepEqual(plan.sources[0].tree, { from: "backup", file: path.join(record.backup.root, "files", "0", ".gallery", "outline.json"), migration: first.id, nested: 3 });
    assert.deepEqual(targetsOf(plan), W_TARGETS);
    // The backup cleared (gallery migrate --clear): the record's plan kept H's outline.
    await fs.rm(path.join(record.backup.root, "files"), { recursive: true, force: true });
    await writeMigration(ctx.data, { ...record, backup: { ...record.backup, cleared: new Date().toISOString() } });
    const cleared = await ctx.plan([other]);
    assert.deepEqual(cleared.sources[0].tree, { from: "record", migration: first.id, nested: 3 });
    assert.deepEqual(targetsOf(cleared), W_TARGETS);
    const done = await ctx.run(cleared.id);
    assert.equal(done.status, "done", done.reason?.message);
    await checkOther(ctx, other, cleared);
    await ctx.close();
  }
  {
    const ctx = await scene();
    const { other } = await sampleWorkspaces(ctx);
    await fs.rm(path.join(process.env.GALLERY_DEFAULT_WORKSPACE, ".gallery"), { recursive: true, force: true });
    const plan = await ctx.plan([other]);
    assert.deepEqual(plan.sources[0].tree, { from: "own", file: path.join(other, ".gallery", "outline.json"), nested: 1 }, "the shared tree found nowhere: its own file");
    assert.equal(targetsOf(plan).w5, "方案/明细.html");
    await ctx.close();
  }

  // Names: a page whose name a folder there has (numbered, both), a subpage titled doc and one titled as its page's old folder,
  // pages titled build and assets (no folder may have those names: numbered), a document with none titled assets (as it is); a
  // workspace in a registered folder (order.json under its path there); another workspace's documents hung under one here.
  {
    const ctx = await scene();
    const project = path.join(ctx.root, "项目");
    const ws = path.join(project, "旧");
    await write(path.join(ws, "gallery.json"), `${JSON.stringify(WORKSPACE_MARK)}\n`);
    const docs = [["p1", "方案"], ["c1", "doc"], ["c2", "p1"], ["p2", "build"], ["c3", "说明"], ["p3", "assets"], ["c4", "附件"], ["s1", "assets"], ["s2", "单篇"]];
    for (const [slug, title] of docs) {
      await write(path.join(ws, slug, "doc.html"), oldHtml(slug, title, `    <p>${title}</p>`));
      await write(path.join(ws, slug, "doc.json"), `${JSON.stringify({ title })}\n`);
    }
    await write(path.join(ws, "方案", "自己的.txt"), "用户自己的文件夹\n");
    const other = workspaceId(path.join(ctx.root, "别处"));
    await write(path.join(ws, ".gallery", "outline.json"), `${JSON.stringify({ version: 2, children: { "": ["p1", "p2", "p3", "s1", "s2"], p1: ["c1", "c2", `~${other}/x`], p2: ["c3"], p3: ["c4"] }, groups: [{ id: "docs" }] })}\n`);
    const { addFolder } = await import("../../src/shared/folders.mjs");
    await addFolder(project, { file: path.join(ctx.data, "folders.json") });
    const plan = await ctx.plan([ws]);
    assert.equal(plan.status, "planned", JSON.stringify(plan.blocked));
    const source = plan.sources[0];
    assert.equal(source.register, "within");
    const by = Object.fromEntries(source.documents.map((doc) => [doc.slug, doc]));
    assert.deepEqual(targetsOf(plan), { p1: "方案 2.html", c1: "方案 2/doc.html", c2: "方案 2/p1.html", p2: "build 2.html", c3: "build 2/说明.html", p3: "assets 2.html", c4: "assets 2/附件.html", s1: "assets.html", s2: "单篇.html" });
    assert.deepEqual(by.p1.renamed.why, ["taken"], "a folder of its name there");
    assert.deepEqual(by.p2.renamed.why, ["folder"]);
    assert.deepEqual(by.p3.renamed.why, ["folder"]);
    assert.equal(by.s1.renamed, null, "a document with no subpages titled assets: as it is");
    assert.equal(source.tree.strangers, 1, "another workspace's document under one here: said");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    for (const target of Object.values(targetsOf(plan))) assert.ok(existsSync(path.join(ws, ...target.split("/"))), target);
    assert.equal(readFileSync(path.join(ws, "方案", "自己的.txt"), "utf8"), "用户自己的文件夹\n", "the folder there untouched");
    const folder = readFolders({ file: path.join(ctx.data, "folders.json") }).folders.find((entry) => entry.root.toLowerCase() === project.toLowerCase());
    const order = JSON.parse(readFileSync(path.join(ctx.data, "folders", folder.id, "order.json"), "utf8")).dirs;
    const idOf = (slug) => by[slug].fileId;
    assert.deepEqual(order["旧"], { docs: ["p1", "p2", "p3", "s1", "s2"].map(idOf), folders: ["方案 2", "build 2", "assets 2"] }, JSON.stringify(order));
    assert.deepEqual(order["旧/方案 2"], { docs: ["c1", "c2"].map(idOf), folders: [] });
    assert.ok(!order[""], "the folder's own top untouched");
    await ctx.close();
  }

  // A folder made after the plan where subpages go: the commit pauses (taken), nothing moved; planned again, done.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws, { links: false });
    const plan = await ctx.plan([ws]);
    await write(path.join(ws, "季度复盘", "别的.txt"), "后来放的\n");
    const paused = await ctx.run(plan.id);
    assert.equal(paused.status, "paused");
    assert.equal(paused.reason.code, "taken", paused.reason.message);
    assert.ok(existsSync(path.join(ws, "gallery.json")) && existsSync(path.join(ws, "beta", "doc.html")), "nothing moved");
    const again = await ctx.plan([ws]);
    assert.equal(targetsOf(again).beta, "季度复盘 2/乙.html", "planned again: the folder there taken");
    assert.equal((await ctx.run(again.id)).status, "done");
    assert.equal(readFileSync(path.join(ws, "季度复盘", "别的.txt"), "utf8"), "后来放的\n");
    await ctx.close();
  }

  // A page titled with a device's name before a dot (Aux.总结), with a subpage: planned (before, the plan never returned and held
  // the event loop: the server's, when the card's 开始迁移 asked it), its folder a name a folder may have, migrated.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await write(path.join(ws, "gallery.json"), `${JSON.stringify(WORKSPACE_MARK)}\n`);
    for (const [slug, title] of [["p1", "Aux.总结"], ["c1", "明细"]]) {
      await write(path.join(ws, slug, "doc.html"), oldHtml(slug, title, `    <p>${title}</p>`));
      await write(path.join(ws, slug, "doc.json"), `${JSON.stringify({ title })}\n`);
    }
    await write(path.join(ws, ".gallery", "outline.json"), `${JSON.stringify({ version: 2, children: { "": ["p1"], p1: ["c1"] }, groups: [{ id: "docs" }] })}\n`);
    const plan = await ctx.plan([ws]);
    assert.equal(plan.status, "planned", JSON.stringify(plan.blocked));
    assert.deepEqual(targetsOf(plan), { p1: "Aux_.总结.html", c1: "Aux_.总结/明细.html" });
    assert.deepEqual(plan.sources[0].documents.find((doc) => doc.slug === "p1").renamed.why, ["reserved"]);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.ok(existsSync(path.join(ws, "Aux_.总结.html")) && existsSync(path.join(ws, "Aux_.总结", "明细.html")));
    await ctx.close();
  }

  // A page whose old folder's name is its title in another case (0.4's slug roadmap, its title Roadmap) with two subpages: where
  // the disk tells no case apart that old folder is its subpages' (as the disk writes it: their paths, order.json's key, the
  // folder tree all say roadmap/), the old sidebar's order kept in it; where it tells case apart, a folder of the title's.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await write(path.join(ws, "gallery.json"), `${JSON.stringify(WORKSPACE_MARK)}\n`);
    for (const [slug, title, body] of [["roadmap", "Roadmap"], ["c1", "明细", `    <p>见 <a href="../c2/doc.html">总结</a></p>`], ["c2", "总结"], ["z", "另一篇"]]) {
      await write(path.join(ws, slug, "doc.html"), oldHtml(slug, title, body ?? `    <p>${title}</p>`));
      await write(path.join(ws, slug, "doc.json"), `${JSON.stringify({ title })}\n`);
    }
    await write(path.join(ws, ".gallery", "outline.json"), `${JSON.stringify({ version: 2, children: { "": ["z", "roadmap"], roadmap: ["c2", "c1"] }, groups: [{ id: "docs" }] })}\n`);
    const caseless = process.platform === "win32" || process.platform === "darwin";
    const dir = caseless ? "roadmap" : "Roadmap";
    const plan = await ctx.plan([ws]);
    assert.equal(plan.status, "planned", JSON.stringify(plan.blocked));
    const source = plan.sources[0];
    assert.deepEqual(targetsOf(plan), { roadmap: "Roadmap.html", c1: `${dir}/明细.html`, c2: `${dir}/总结.html`, z: "另一篇.html" });
    assert.deepEqual(source.subfolders, [{ dir, own: caseless }]);
    const by = Object.fromEntries(source.documents.map((doc) => [doc.slug, doc]));
    assert.equal(by.roadmap.renamed, null, "the file's name the title as it is");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.deepEqual(readdirSync(ws).filter((name) => !name.startsWith(".")).sort(), ["Roadmap.html", dir, "另一篇.html"].sort(), "the old folder its subpages' (no other made)");
    const c1 = readFileSync(path.join(ws, dir, "明细.html"), "utf8");
    assert.ok(c1.includes(`href="${encodeURI("总结.html")}"`) || c1.includes(`href="总结.html"`), "the link from one subpage to the other");
    const folder = readFolders({ file: path.join(ctx.data, "folders.json") }).folders.find((entry) => entry.root.toLowerCase() === ws.toLowerCase());
    const order = JSON.parse(readFileSync(path.join(ctx.data, "folders", folder.id, "order.json"), "utf8")).dirs;
    const idOf = (slug) => by[slug].fileId;
    assert.deepEqual(order, { "": { docs: ["z", "roadmap"].map(idOf), folders: [dir] }, [dir]: { docs: ["c2", "c1"].map(idOf), folders: [] } }, JSON.stringify(order));
    await ctx.close();
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const tree = await (await fetch(`${origin}/~fp-${folder.id}/__gallery/folder/tree?dir=`)).json();
      const page = tree.documents.find((doc) => doc.id === idOf("roadmap"));
      assert.equal(page?.kids?.dir, dir, JSON.stringify(page));
      const under = await (await fetch(`${origin}/~fp-${folder.id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
      assert.deepEqual((under.documents ?? []).map((doc) => doc.id), ["c2", "c1"].map(idOf), `the old sidebar's order: ${JSON.stringify(under.documents?.map((doc) => doc.name))}`);
    } finally {
      await server.close();
    }
  }

  // ---------- one run, every kind of thing; again; a second start ----------
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "工作区");
    const { wsId } = await oldWorkspace(ws, { more: true });
    await write(path.join(ctx.data, "workspaces.json"), `${JSON.stringify({ workspaces: [{ root: ws, seen: new Date().toISOString() }] })}\n`);
    await write(path.join(ctx.data, "favorites.json"), `${JSON.stringify({ workspaces: { [workspaceId(internalWorkspace())]: [`~${wsId}/alpha`, `~${wsId}/beta`] } })}\n`);
    const plan = await ctx.plan([ws]);
    assert.equal(plan.status, "planned");
    assert.equal(plan.found.documents, 11);
    assert.equal(plan.found.migrating, 11, JSON.stringify(plan.sources[0].documents.filter((doc) => doc.problem).map((doc) => [doc.slug, doc.problem])));
    assert.equal(plan.sources[0].documents.find((doc) => doc.slug === "beta").state.review, "pending", "a pending review said in the plan");
    assert.equal(plan.sources[0].collection, undefined, "no collection planned");
    assert.deepEqual(plan.sources[0].tree, { from: "own", file: path.join(ws, ".gallery", "outline.json"), nested: 1 }, "the nesting planned as subpages, read from its own sidebar");
    assert.deepEqual(plan.sources[0].subfolders, [{ dir: "季度复盘", own: false }]);
    assert.ok(plan.backup.bytes > 0 && plan.backup.root);
    const before = await fingerprint(ws);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const { byslug } = await checkMigrated(ctx, ws, plan, { more: true });
    // Again: nothing more done, nothing twice.
    const files = await fingerprint(ws);
    const again = await ctx.run(plan.id);
    assert.equal(again.status, "done");
    assert.deepEqual(await fingerprint(ws), files, "run again: nothing changed");
    const replan = await ctx.plan([ws]);
    assert.equal(replan.sources.length, 0, `planned again: nothing left to migrate: ${JSON.stringify(replan.sources.map((s) => [s.kind, s.root, s.documents.map((d) => d.html)]))}`);
    assert.equal(readCollections({ data: ctx.data }).list.length, 0, "no collection");
    // The backup holds every file the run took away.
    const backup = await fingerprint(path.join(done.backup.root, "files", "0"));
    for (const [relative, hash] of Object.entries(before)) {
      if (existsSync(path.join(ws, ...relative.split("/")))) continue;
      assert.equal(backup[relative], hash, `${relative} in the backup`);
    }
    // A second normal start: the server reads the folder, each document a Gallery document.
    await ctx.close();
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    try {
      const folder = readFolders({ file: path.join(ctx.data, "folders.json") }).folders.find((entry) => entry.root.toLowerCase() === ws.toLowerCase());
      const origin = `http://127.0.0.1:${server.port}`;
      const tree = await (await fetch(`${origin}/~fp-${folder.id}/__gallery/folder/tree?dir=`)).json();
      const names = (tree.documents ?? []).map((doc) => doc.name);
      assert.deepEqual(names.slice(0, 2), ["季度复盘.html", "同名.html"], `the old sidebar's order first: ${JSON.stringify(names)}`);
      assert.ok(!names.includes("乙.html"), "a subpage not at the top");
      const alpha = tree.documents.find((doc) => doc.name === "季度复盘.html");
      assert.equal(alpha.id, byslug.alpha.fileId, "the folder's document is the file id the migration gave");
      assert.equal(alpha.kids?.dir, "季度复盘", `its subpages: ${JSON.stringify(alpha.kids)}`);
      assert.equal(tree.folders.find((each) => each.name === "季度复盘")?.paired, true, "its folder paired (no row of its own)");
      const under = await (await fetch(`${origin}/~fp-${folder.id}/__gallery/folder/tree?dir=${encodeURIComponent("季度复盘")}`)).json();
      assert.deepEqual((under.documents ?? []).map((doc) => doc.id), [byslug.beta.fileId], JSON.stringify(under));
      const page = await (await fetch(`${origin}/~fp-${folder.id}/generated/${alpha.id}.html`)).text();
      assert.ok(page.includes("正文"), "its page");
    } finally {
      await server.close();
    }
  }

  // ---------- the default folder an old workspace: found with no path named, migrated ----------
  {
    const ctx = await scene();
    const folder = process.env.GALLERY_DEFAULT_WORKSPACE;
    await oldWorkspace(folder);
    const plan = await ctx.plan([]);
    assert.equal(plan.sources.length, 1, "found with no path named");
    assert.ok(plan.sources[0].default);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.ok(existsSync(path.join(ctx.assets, "preferences.md")), "the default workspace's writing preferences taken");
    assert.ok(!existsSync(path.join(folder, "gallery.json")), "migrated: no longer an old workspace");
    await ctx.close();
  }

  // ---------- each step stopped as a process ended there would, then run again ----------
  {
    const keys = [];
    {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      await oldWorkspace(ws);
      const plan = await ctx.plan([ws]);
      await ctx.run(plan.id, { onStep: (key) => keys.push(key) });
      await ctx.close();
    }
    const pick = (prefix) => keys.filter((key) => key.startsWith(prefix));
    const points = [...new Set([pick("backup:")[0], pick("backup:").at(-1), ...pick("stage:"), ...pick("verify:"), ...pick("commit:")])];
    assert.ok(points.length > 12, points.join(" "));
    for (const point of points) {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      const { wsId } = await oldWorkspace(ws);
      await write(path.join(ctx.data, "favorites.json"), `${JSON.stringify({ workspaces: { [workspaceId(internalWorkspace())]: [`~${wsId}/alpha`] } })}\n`);
      const original = await fingerprint(ws);
      const plan = await ctx.plan([ws]);
      await assert.rejects(ctx.run(plan.id, { onStep: (key) => { if (key === point) throw Object.assign(new Error("ended"), { crash: true }); } }), /ended/);
      if (!point.startsWith("commit:")) assert.deepEqual(await fingerprint(ws), original, `${point}: the old files untouched before the commit`);
      // The next start: a commit goes on to its end; one stopped before is paused, gallery migrate --run goes on.
      await ctx.restart();
      const [said] = await recoverMigrations({ data: ctx.data, files: ctx.files, states: ctx.states, internal: ctx.internal }, [await readMigration(ctx.data, plan.id)]);
      if (point.startsWith("commit:")) assert.equal(said.status, "done", `${point}: run on at the start`);
      else {
        assert.equal(said.status, "paused");
        assert.equal((await readMigration(ctx.data, plan.id)).reason.code, "interrupted");
        assert.equal((await ctx.run(plan.id)).status, "done", point);
      }
      await checkMigrated(ctx, ws, plan);
      await ctx.close();
    }
  }

  // ---------- the backup fails; the disk is full; a file held; no permission; across volumes ----------
  {
    const failing = (name, code, when = () => true) => ({ ...defaultIo, [name]: async (...args) => { if (when(...args)) throw Object.assign(new Error(code), { code }); return defaultIo[name](...args); } });
    // The backup cannot be written: nothing of the old files changed, the run said; again with the disk well: done.
    {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      await oldWorkspace(ws);
      const original = await fingerprint(ws);
      const plan = await ctx.plan([ws]);
      const failed = await ctx.run(plan.id, { io: failing("copyFile", "EIO", (from, to) => to.includes(plan.id) && !to.includes("staging")) });
      assert.ok(failed.status === "failed" || failed.status === "paused", failed.status);
      assert.deepEqual(await fingerprint(ws), original, "a backup that failed changed nothing");
      assert.equal((await ctx.run(plan.id)).status, "done");
      await checkMigrated(ctx, ws, plan);
      await ctx.close();
    }
    // No room for the backup: paused before anything is copied.
    {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      await oldWorkspace(ws);
      const plan = await ctx.plan([ws]);
      const paused = await ctx.run(plan.id, { io: { ...defaultIo, statfs: async () => ({ bavail: 1, bsize: 4096 }) } });
      assert.equal(paused.status, "paused");
      assert.equal(paused.reason.code, "space");
      // The disk full in the middle of the backup (ENOSPC on its tenth copy): paused, the old files as they were.
      const original = await fingerprint(ws);
      let copies = 0;
      const full = await ctx.run(plan.id, { io: failing("copyFile", "ENOSPC", () => ++copies === 10) });
      assert.equal(full.status, "paused");
      assert.equal(full.reason.code, "space", JSON.stringify(full.reason));
      assert.equal(full.step, "backup");
      assert.deepEqual(await fingerprint(ws), original);
      // And in the middle of the commit (a new file's copy beside its name): paused there, gone on with once there is room.
      const inCommit = await ctx.run(plan.id, { io: failing("copyFile", "ENOSPC", (from, to) => path.basename(to).includes(".migrating-") && from.includes("staging") && from.includes(`${path.sep}1${path.sep}doc.html`)) });
      assert.equal(inCommit.status, "paused");
      assert.equal(inCommit.reason.code, "space");
      assert.equal(inCommit.step, "commit");
      await ctx.restart();
      assert.equal((await ctx.run(plan.id)).status, "done");
      await checkMigrated(ctx, ws, plan);
      await ctx.close();
    }
    // A document's old file written by another program in the middle of the commit (after its new file was placed): converted
    // again from what it is now; a picture written then: its new copy is the newer one; a file of the old layout: its newer copy
    // in the backup.
    {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      await oldWorkspace(ws);
      const plan = await ctx.plan([ws]);
      const alpha = plan.sources[0].documents.findIndex((doc) => doc.slug === "alpha");
      const done = await ctx.run(plan.id, {
        onStep: async (key) => {
          if (key !== `commit:remove:0:${alpha}`) return;
          const file = path.join(ws, "alpha", "doc.html");
          await fs.writeFile(file, readFileSync(file, "utf8").replace("正文，见", "改过的正文，见"));
          await fs.utimes(file, new Date(), new Date(Date.parse("2026-12-01T09:00:00Z")));
          await fs.writeFile(path.join(ws, "alpha", "doc.json"), `${JSON.stringify({ title: "季度复盘", description: "改过" })}\n`);
          await fs.writeFile(path.join(ws, ".gallery", "links.json"), `${JSON.stringify({ links: { alpha: "改过" } })}\n`);
        },
      });
      assert.equal(done.status, "done", done.reason?.message);
      assert.ok(readFileSync(path.join(ws, "季度复盘.html"), "utf8").includes("改过的正文，见"), "the new file is what the old one is now");
      assert.ok(Math.abs(statSync(path.join(ws, "季度复盘.html")).mtimeMs - Date.parse("2026-12-01T09:00:00Z")) <= 2000, "written again, it keeps the changed old file's time");
      assert.ok(existsSync(path.join(ws, "alpha", "doc.json")), "its metadata written meanwhile: left where it is");
      assert.ok(!existsSync(path.join(ws, ".gallery")), "the old layout's own files gone all the same");
      const changed = done.result.changed[0].files;
      assert.equal(changed["alpha/doc.html"], "converted");
      assert.equal(changed["alpha/doc.json"], "kept");
      assert.equal(changed[".gallery/links.json"], "saved");
      const backed = await fs.readdir(path.join(done.backup.root, "files", "0", "alpha"));
      assert.ok(backed.some((name) => name.startsWith("doc.html.changed-")), "the newer old source in the backup too");
      await ctx.close();
    }
    // A file held by another program (EBUSY) while the commit takes the old one away, then no permission (EPERM): paused,
    // gone on with once the file is free.
    for (const code of ["EBUSY", "EPERM"]) {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      await oldWorkspace(ws);
      const plan = await ctx.plan([ws]);
      const paused = await ctx.run(plan.id, { io: failing("unlink", code, (file) => file.endsWith(`${path.sep}doc.html`) && file.includes(`${path.sep}beta${path.sep}`)) });
      assert.equal(paused.status, "paused", code);
      assert.equal(paused.reason.code, code === "EBUSY" ? "busy" : "permission");
      assert.ok(paused.reason.files.some((file) => file.includes("beta")), JSON.stringify(paused.reason));
      assert.equal(paused.step, "commit");
      await ctx.restart();
      assert.equal((await ctx.run(plan.id)).status, "done");
      await checkMigrated(ctx, ws, plan);
      await ctx.close();
    }
    // Across volumes (no hard link: EXDEV): the file copied to its name (never over one: COPYFILE_EXCL), done all the same.
    {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      await oldWorkspace(ws);
      const plan = await ctx.plan([ws]);
      const done = await ctx.run(plan.id, { io: failing("link", "EXDEV") });
      assert.equal(done.status, "done", done.reason?.message);
      await checkMigrated(ctx, ws, plan);
      await ctx.close();
    }
    // The new files keep their old files' times (最近编辑 orders documents by their file's time, and a migration is no edit:
    // before, each new file had the time of the migration, every old document 刚刚 改过): each document's and each picture's,
    // linked to its name, or copied there (no hard link: EXDEV). Within 2 seconds (a file system's own precision).
    for (const io of [null, failing("link", "EXDEV")]) {
      const ctx = await scene();
      const ws = path.join(ctx.root, "ws");
      await oldWorkspace(ws);
      const base = Date.parse("2026-11-14T08:00:00Z");
      let at = 0;
      for (const entry of readdirSync(ws, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        for (const name of ["doc.html", "report.html"]) if (existsSync(path.join(ws, entry.name, name))) await fs.utimes(path.join(ws, entry.name, name), new Date(), new Date(base + 3_600_000 * at++));
        const assets = path.join(ws, entry.name, "assets");
        if (existsSync(assets)) for (const name of readdirSync(assets)) await fs.utimes(path.join(assets, name), new Date(), new Date(base - 86_400_000));
      }
      const plan = await ctx.plan([ws]);
      const docs = plan.sources[0].documents.filter((doc) => !doc.problem);
      const done = await ctx.run(plan.id, io ? { io } : {});
      assert.equal(done.status, "done", done.reason?.message);
      const near = (one, other) => Math.abs(one - other) <= 2000;
      for (const doc of docs) {
        const old = base + 3_600_000 * [...Array(at).keys()].find((each) => near(doc.modified, base + 3_600_000 * each));
        assert.ok(Number.isFinite(old), `the plan has its old file's time: ${doc.html} ${doc.modified}`);
        const now = statSync(path.join(ws, ...doc.target.split("/"))).mtimeMs;
        assert.ok(near(now, old), `${doc.target}: ${new Date(now).toISOString()}, its old file's ${new Date(old).toISOString()}`);
        for (const asset of doc.assets) assert.ok(near(statSync(path.join(ws, ...asset.to.split("/"))).mtimeMs, base - 86_400_000), `${asset.to} keeps its time`);
      }
      assert.ok(docs.some((doc) => doc.assets.length), "a picture among them");
      await ctx.close();
    }
  }

  // ---------- the old files written after the plan, or in the middle of the run ----------
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws);
    const plan = await ctx.plan([ws]);
    await fs.appendFile(path.join(ws, "alpha", "doc.html"), "<!-- an Agent wrote -->\n");
    const changed = await ctx.run(plan.id);
    assert.equal(changed.status, "paused");
    assert.equal(changed.reason.code, "changed");
    assert.ok(existsSync(path.join(ws, "alpha", "doc.html")) && existsSync(path.join(ws, "gallery.json")), "nothing moved");
    // Planned again, and written while it stages: the commit sees it and pauses, nothing moved.
    const second = await ctx.plan([ws]);
    assert.equal((await readMigration(ctx.data, plan.id)).status, "superseded", "the old plan superseded");
    const during = await ctx.run(second.id, { onStep: async (key) => { if (key === "verify:0:0") await fs.appendFile(path.join(ws, "beta", "doc.html"), "<!-- again -->\n"); } });
    assert.equal(during.status, "paused");
    assert.equal(during.reason.code, "changed");
    assert.ok(existsSync(path.join(ws, "beta", "doc.html")) && existsSync(path.join(ws, "gallery.json")), "nothing moved");
    const third = await ctx.plan([ws]);
    assert.equal((await ctx.run(third.id)).status, "done");
    const text = readFileSync(path.join(ws, "季度复盘", "乙.html"), "utf8");
    assert.ok(text.includes("<!-- again -->"), "what was written is what was migrated");
    await ctx.close();
  }

  // ---------- through the server: POST /__gallery/migrate; an old workspace named by its path run here as any (the server has no home of its own) ----------
  {
    const ctx = await scene();
    await ctx.close();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws);
    const home = path.join(ctx.root, "home");
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const post = (body, token = info.token) => fetch(`${origin}/__gallery/migrate`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
      const plan = await ctx.plan([ws]);
      assert.equal((await post({ id: plan.id }, "wrong")).status, 403, "the token asked");
      assert.equal((await post({ id: "m-20260101t000000z-0000" })).status, 404);
      const started = await post({ id: plan.id });
      assert.ok(started.status === 202 || started.status === 200, String(started.status));
      let record;
      for (let tries = 0; tries < 200; tries++) {
        record = await readMigration(ctx.data, plan.id);
        if (record.status !== "running" && record.status !== "planned") break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(record.status, "done", record.reason?.message);
      assert.equal(record.owner, null);
      assert.ok(existsSync(path.join(ws, "季度复盘.html")));
      // A workspace at another path (4a-2 refused the server's own workspace, 409 home, for the command to stop the server and run
      // it itself): the app host's home is the app root, never made, so any old workspace is run here.
      await write(path.join(home, "mine", "doc.html"), oldHtml("mine", "自己的", "    <p>服务自己的工作区</p>"));
      await write(path.join(home, "mine", "doc.json"), `${JSON.stringify({ title: "自己的" })}\n`);
      const own = await ctx.plan([home]);
      assert.equal(own.sources.length, 1);
      const taken = await post({ id: own.id });
      assert.ok(taken.status === 202 || taken.status === 200, String(taken.status));
      let ownRecord;
      for (let tries = 0; tries < 200; tries++) {
        ownRecord = await readMigration(ctx.data, own.id);
        if (ownRecord.status !== "running" && ownRecord.status !== "planned") break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(ownRecord.status, "done", ownRecord.reason?.message);
      assert.ok(existsSync(path.join(home, "自己的.html")) && !existsSync(path.join(home, "mine", "doc.html")), "migrated by this server");
      assert.ok(!existsSync(internalWorkspace()), "the app host's home never made (G9)");
    } finally {
      await server.close();
    }
  }

  // ---------- through the server, its old address asked first (a page of the workspace open since before the upgrade) ----------
  // 4a-2's card found it: a runtime's close waited for its edits to drain, which the commit's whole(mount) never let happen, the
  // run stuck at running commit for good. No runtime of an old workspace is ever opened now: the address answers 410, the stream
  // held open by a page of it is the 410's too, and the run is done.
  {
    const ctx = await scene();
    await ctx.close();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws);
    await registerWorkspace(ws);
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    let stream = null;
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const id = workspaceId(ws);
      // No runtime of it opened, its address the page that says it is an old workspace's.
      const outline = await fetch(`${origin}/~${id}/__gallery/workspace/outline`);
      assert.equal(outline.status, 410, "the old address's page");
      await outline.arrayBuffer();
      // Its event stream held open too, as a page of it holds it.
      await new Promise((resolve) => {
        stream = http.get({ host: "127.0.0.1", port: server.port, path: `/~${id}/__gallery/events?workspace`, headers: { Host: `127.0.0.1:${server.port}` } }, (response) => { response.on("data", () => {}); resolve(); });
        stream.on("error", () => resolve());
      });
      const plan = await ctx.plan([ws]);
      const started = await fetch(`${origin}/__gallery/migrate`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify({ id: plan.id }) });
      assert.equal(started.status, 202);
      let record;
      for (let tries = 0; tries < 300; tries++) {
        record = await readMigration(ctx.data, plan.id);
        if (record.status !== "running" && record.status !== "planned") break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.deepEqual([record.status, record.step], ["done", "keep"], `${record.status} ${record.step} ${record.reason?.message ?? ""}`);
      assert.ok(existsSync(path.join(ws, "季度复盘.html")) && !existsSync(path.join(ws, "gallery.json")));
      const after = await fetch(`${origin}/~${id}/__gallery/workspace/outline`);
      assert.equal(after.status, 410, "the old address after it: the same page");
      await after.arrayBuffer();
    } finally {
      stream?.destroy();
      // Not for good where the commit hangs (what this case is for): its failure said, not a test that never ends.
      await Promise.race([server.close(), new Promise((resolve) => setTimeout(resolve, 5000).unref())]);
    }
  }

  // ---------- the review of 4a: each finding, its case ----------
  const linkDir = (target, at) => fs.symlink(target, at, process.platform === "win32" ? "junction" : "dir");
  const small = async (ws, docs = [["alpha", "甲", `    <p data-block-id="p1aaaaaa">甲的正文 <img src="assets/pic.png" alt=""></p>`]]) => {
    await write(path.join(ws, "gallery.json"), `${JSON.stringify(WORKSPACE_MARK)}\n`);
    for (const [slug, title, body, html = oldHtml(slug, title, body)] of docs) {
      await write(path.join(ws, slug, "doc.html"), html);
      await write(path.join(ws, slug, "doc.json"), `${JSON.stringify({ title })}\n`);
    }
    if (docs.some(([slug]) => slug === "alpha")) await write(path.join(ws, "alpha", "assets", "pic.png"), PNG);
  };
  const BROKEN = `<!doctype html>\n<html><head><title>乙</title></head><body><div>没有 main.doc-page</div></body></html>\n`;

  // H1: a workspace holding a document that will not migrate: refused whole (blocked, a --run paused at its plan), nothing touched.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws, [["alpha", "甲", `    <p>甲 <a href="../broken/doc.html">乙</a></p>`], ["broken", "乙", "", BROKEN]]);
    const original = await fingerprint(ws);
    const plan = await ctx.plan([ws]);
    assert.equal(plan.blocked?.code, "problems", JSON.stringify(plan.blocked));
    assert.deepEqual(plan.blocked.documents.map((doc) => doc.problem), ["structure"]);
    assert.deepEqual(plan.next, { action: "replan", id: plan.id }, "next: plan again once fixed");
    const run = await ctx.run(plan.id);
    assert.equal(run.status, "paused");
    assert.equal(run.step, "plan");
    assert.equal(run.reason.code, "problems");
    assert.equal(run.next.action, "replan");
    assert.deepEqual(await fingerprint(ws), original, "nothing of the workspace touched");
    await ctx.close();
  }

  // H2: a folder of old documents (no workspace), one that will not convert and one linking to it: the other migrated, its link
  // leading where it led (the one left as it is), the run's conversion the plan's.
  {
    const ctx = await scene();
    const dir = path.join(ctx.root, "project");
    await write(path.join(dir, "a", "doc.html"), oldHtml("a", "甲", `    <p>甲 <a href="../broken/doc.html">乙</a></p>`));
    await write(path.join(dir, "a", "doc.json"), `${JSON.stringify({ title: "甲" })}\n`);
    await write(path.join(dir, "broken", "doc.html"), BROKEN);
    await write(path.join(dir, "broken", "doc.json"), `${JSON.stringify({ title: "乙" })}\n`);
    const plan = await ctx.plan([dir]);
    assert.equal(plan.blocked, null, "a folder's document that will not migrate stays; the others go");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.ok(readFileSync(path.join(dir, "甲.html"), "utf8").includes(`href="broken/doc.html"`), "the link leads to the one left");
    assert.ok(existsSync(path.join(dir, "broken", "doc.html")));
    await ctx.close();
  }

  // H3: the default folder's commit stopped after it began: the folder written down as being migrated (migrated.json), the next
  // start finishing it.
  {
    const ctx = await scene();
    const folder = process.env.GALLERY_DEFAULT_WORKSPACE;
    await small(folder);
    const plan = await ctx.plan([]);
    await assert.rejects(ctx.run(plan.id, { onStep: (key) => { if (key.startsWith("commit:remove-workspace:")) throw Object.assign(new Error("ended"), { crash: true }); } }), /ended/);
    assert.equal((await readMigrated(ctx.data)).find((each) => path.resolve(each.root) === path.resolve(folder))?.state, "committing");
    await ctx.restart();
    const [said] = await recoverMigrations({ data: ctx.data, files: ctx.files, states: ctx.states, internal: ctx.internal }, [await readMigration(ctx.data, plan.id)]);
    assert.equal(said.status, "done");
    assert.ok(!existsSync(path.join(folder, "gallery.json")) && existsSync(path.join(folder, "甲.html")));
    assert.equal((await readMigrated(ctx.data)).find((each) => path.resolve(each.root) === path.resolve(folder))?.state, "done");
    await ctx.close();
  }

  // H4: what a link reaches (a junction or symbolic link: a pack, a document's assets, a document's history) never taken away:
  // the link left where it is, said; the run done.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    const outside = path.join(ctx.root, "outside");
    await small(ws, [["alpha", "甲", `    <p data-block-id="p1aaaaaa">甲 <img src="assets/pic.png" alt=""></p>`], ["beta", "乙", `    <p>乙</p>`]]);
    await write(path.join(outside, "pack", "pack.json"), "{}\n");
    await write(path.join(outside, "pack", "card", "component.json"), "{}\n");
    await write(path.join(outside, "lib", "y.png"), PNG);
    await write(path.join(outside, "hist", "keep.txt"), "kept");
    await fs.mkdir(path.join(ws, "components"), { recursive: true });
    await linkDir(path.join(outside, "pack"), path.join(ws, "components", "mine"));
    await linkDir(path.join(outside, "lib"), path.join(ws, "alpha", "assets", "lib"));
    await fs.mkdir(path.join(ws, ".gallery", "state", "history"), { recursive: true });
    await linkDir(path.join(outside, "hist"), path.join(ws, ".gallery", "state", "history", "beta"));
    const before = await fingerprint(outside);
    const plan = await ctx.plan([ws]);
    assert.ok(plan.sources[0].documents.find((doc) => doc.slug === "alpha").linked.includes("alpha/assets/lib"), "said in the plan");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.deepEqual(await fingerprint(outside), before, "nothing outside the workspace touched");
    assert.ok((await fs.lstat(path.join(ws, "alpha", "assets", "lib"))).isSymbolicLink(), "the link left where it is");
    assert.ok(done.result.linked[0].files.length >= 2, JSON.stringify(done.result.linked));
    await ctx.close();
  }

  // The lead the review of item 8 left: a link inside a global folder of the default workspace (a junction in a block of its
  // pack). The pack's own files copied from the backup's copy, the link not (it is left where it is, said); the run done. Before,
  // the folder kept at the old place for its link was copied from there: the link alone, and on Windows the run paused on it
  // (EPERM, the place the link reaches named).
  {
    const ctx = await scene();
    const ws = process.env.GALLERY_DEFAULT_WORKSPACE;
    const outside = path.join(ctx.root, "outside");
    await small(ws);
    await write(path.join(outside, "dir", "inner.txt"), "outside\n");
    await write(path.join(ws, "components", "mine", "x", "component.json"), `${JSON.stringify({ id: "mine/x" })}\n`);
    await write(path.join(ws, "components", "mine", "x", "template.html"), "<div></div>\n");
    await linkDir(path.join(outside, "dir"), path.join(ws, "components", "mine", "x", "dir"));
    const plan = await ctx.plan([]);
    assert.equal(plan.sources[0].globals.ops.find((op) => op.what === "component").action, "copy");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", `${done.status} ${done.reason?.code} ${done.reason?.message} ${JSON.stringify(done.reason?.files)}`);
    const block = path.join(ctx.assets, "components", "mine", "x");
    assert.deepEqual(readdirSync(block).sort(), ["component.json", "template.html"], "the pack's files, never the link");
    assert.ok((await fs.lstat(path.join(ws, "components", "mine", "x", "dir"))).isSymbolicLink(), "the link left where it is");
    assert.ok(done.result.linked.some((each) => each.files.includes("components/mine/x/dir")), JSON.stringify(done.result.linked));
    await ctx.close();
  }

  // H5: the commit stopped before the old files went; the new file then removed. The start's recovery takes nothing away
  // (paused new-file, the old files there); a --run puts the new file back and finishes. One of other bytes: paused, nothing
  // taken; moved away, a --run puts it back.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const plan = await ctx.plan([ws]);
    await assert.rejects(ctx.run(plan.id, { onStep: (key) => { if (key.startsWith("commit:remove:")) throw Object.assign(new Error("ended"), { crash: true }); } }), /ended/);
    await fs.rm(path.join(ws, "甲.html"));
    await ctx.restart();
    const [said] = await recoverMigrations({ data: ctx.data, files: ctx.files, states: ctx.states, internal: ctx.internal }, [await readMigration(ctx.data, plan.id)]);
    assert.equal(said.status, "paused");
    const paused = await readMigration(ctx.data, plan.id);
    assert.equal(paused.reason.code, "new-file");
    assert.equal(paused.next.action, "resume");
    assert.ok(existsSync(path.join(ws, "alpha", "doc.html")) && existsSync(path.join(ws, "gallery.json")), "the old files there");
    await fs.writeFile(path.join(ws, "甲.html"), "<p>another file</p>\n");
    const other = await ctx.run(plan.id);
    assert.equal(other.reason?.code, "new-file", "another file at its name: paused");
    assert.ok(existsSync(path.join(ws, "alpha", "doc.html")));
    await fs.rm(path.join(ws, "甲.html"));
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.equal(headOf(readFileSync(path.join(ws, "甲.html"), "utf8")).nativeId, plan.sources[0].documents[0].nativeId, "put back");
    assert.ok(!existsSync(path.join(ws, "alpha", "doc.html")));
    await ctx.close();
  }

  // M1: what an old page writes as it opens (a snapshot) in the middle of the run: no reason to stop. A carried file written
  // then: paused at the commit with nothing of it done, back at its plan step, superseded by a new plan. In the server, the old
  // runtime let go of before the backup, and taken again when the run stops before its commit.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const plan = await ctx.plan([ws]);
    const done = await ctx.run(plan.id, { onStep: async (key) => { if (key.startsWith("stage:")) await write(path.join(ws, ".gallery", "state", "snapshots", "alpha", "s-open.html"), "<p>opened</p>\n"); } });
    assert.equal(done.status, "done", done.reason?.message);
    await ctx.close();
  }
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const plan = await ctx.plan([ws]);
    const calls = [];
    const paused = await ctx.run(plan.id, {
      server: true,
      closeWorkspace: async (root) => calls.push(["close", root]),
      reopenWorkspace: async (root) => calls.push(["reopen", root]),
      onStep: async (key) => {
        if (key.startsWith("backup:")) assert.ok(calls.some(([what]) => what === "close"), "let go of before the backup");
        if (key.startsWith("verify:")) await write(path.join(ws, ".gallery", "state", "rewrites", "alpha", "r9.json"), "{}\n");
      },
    });
    assert.equal(paused.status, "paused");
    assert.equal(paused.reason.code, "changed");
    assert.equal(paused.step, "plan", "nothing of the commit done: back at its plan");
    assert.deepEqual(calls.map(([what]) => what), ["close", "reopen"]);
    const again = await ctx.plan([ws]);
    assert.equal((await readMigration(ctx.data, plan.id)).status, "superseded");
    assert.equal((await ctx.run(again.id)).status, "done");
    await ctx.close();
  }

  // M2: a plan run though it is blocked (another migration in its commit; a folder registered in it since): refused at its start.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const plan = await ctx.plan([ws]);
    const held = { ...defaultIo, unlink: async (file) => { if (/doc\.html$/.test(file)) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); return defaultIo.unlink(file); } };
    const first = await ctx.run(plan.id, { io: held });
    assert.equal(first.step, "commit");
    const second = await ctx.plan([ws]);
    assert.equal(second.blocked?.code, "in-commit");
    assert.deepEqual(second.next, { action: "resume", id: plan.id }, "next: finish that one");
    const refused = await ctx.run(second.id);
    assert.equal(refused.status, "paused");
    assert.equal(refused.reason.code, "in-commit");
    assert.ok(!existsSync(path.join(ws, "甲 2.html")), "nothing of it done");
    assert.equal((await ctx.run(plan.id)).status, "done");
    await ctx.close();
  }
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    await write(path.join(ws, "notes", "n.md"), "# n\n");
    const plan = await ctx.plan([ws]);
    const { addFolder } = await import("../../src/shared/folders.mjs");
    await addFolder(path.join(ws, "notes"), { file: path.join(ctx.data, "folders.json") });
    const refused = await ctx.run(plan.id);
    assert.equal(refused.reason?.code, "holds-folder");
    assert.ok(existsSync(path.join(ws, "gallery.json")));
    await ctx.close();
  }

  // M3, M7: references the renderer reads (an SVG <image href>, a table's background, a database's icon in its JSON) rewritten;
  // the verification compares the text outside them and each reference's target.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    const body = `    <p data-block-id="p1aaaaaa"><svg><image href="assets/flag.png"/></svg></p>
    <table data-block-id="t1tttttt" background="assets/flag.png"><tr><td>x</td></tr></table>
    <div class="doc-database" data-block-id="d1dddddd"><script type="application/json">{"icon":"assets/flag.png"}</script></div>`;
    await small(ws, [["beta", "乙", body]]);
    await write(path.join(ws, "beta", "assets", "flag.png"), PNG);
    const plan = await ctx.plan([ws]);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const text = readFileSync(path.join(ws, "乙.html"), "utf8");
    assert.equal(text.match(/assets\/(?:%E4%B9%99|乙)-flag\.png/g)?.length, 3, text);
    const { checkConversion, convertDocument } = await import("../../src/migrations/convert.mjs");
    const facts = { nativeId: "a".repeat(26), from: "x/doc.html", to: "x.html", base: "b", drive: "/", moved: () => null, targetOf: () => null, addressOf: () => null, exists: () => false };
    const old = oldHtml("x", "x", `    <p lang="zh">字</p>`);
    const made = convertDocument(old, facts).text;
    assert.deepEqual(checkConversion(old, made, facts), []);
    assert.deepEqual(checkConversion(old, made.replace(`lang="zh"`, `lang="en"`), facts), ["text"], "an attribute changed outside the places it writes");
    await ctx.close();
  }

  // The review of 5a-G, 7: a JSON string naming a file of the folder that does not move (a file of the user's left in the
  // document's folder, one elsewhere in the workspace) rewritten to lead there from the new file's place, one naming no file
  // kept as written; and a reference to a file the commit takes away (its doc.json) refused ("missing"). plan.mjs's factsFor
  // told whether a file is there by a statSync it never imported (a ReferenceError its try took for "not there"): such a string
  // was kept as written (leading nowhere from the new place) and the "missing" check never ran.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    const body = `    <div class="doc-database" data-block-id="d1dddddd"><script type="application/json">{"file":"data.csv","shared":"../shared/table.csv","none":"nothing.csv"}</script></div>`;
    await small(ws, [["beta", "乙", body]]);
    await write(path.join(ws, "beta", "data.csv"), "a,b\n1,2\n");
    await write(path.join(ws, "shared", "table.csv"), "c\n3\n");
    const plan = await ctx.plan([ws]);
    assert.equal(plan.blocked, null, JSON.stringify(plan.blocked));
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const text = readFileSync(path.join(ws, "乙.html"), "utf8");
    assert.ok(text.includes(`{"file":"beta/data.csv","shared":"shared/table.csv","none":"nothing.csv"}`), text);
    assert.ok(existsSync(path.join(ws, "beta", "data.csv")) && existsSync(path.join(ws, "shared", "table.csv")), "the files stay");
    await ctx.close();
  }
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws, [["beta", "乙", `    <div class="doc-database" data-block-id="d1dddddd"><script type="application/json">{"meta":"doc.json"}</script></div>`]]);
    const plan = await ctx.plan([ws]);
    assert.equal(plan.blocked?.code, "problems", JSON.stringify(plan.blocked));
    const [doc] = plan.sources[0].documents;
    assert.equal(doc.problem, "verify");
    assert.ok(doc.wrong?.includes("missing doc.json"), JSON.stringify(doc.wrong));
    await ctx.close();
  }

  // The security review of 5a-G, 8: what an old workspace's gallery.json gives the data folder's settings.json. A key of any
  // name was merged where the user had none (a cloned repository's `externalEditor` a command Gallery would start, its consents
  // to the net, an extension switched on, made global). Now: the keys of 0.4.3's gallery.json Gallery reads, each as its reader
  // takes it, of the default workspace alone; another workspace's settings and keys.json in the backup alone (said), and (the
  // review of that fix) nothing else of it either (below).
  {
    const { settingsTaken } = await import("../../src/migrations/globals.mjs");
    // An own "__proto__" member too (JSON.parse makes one): never taken, never the prototype of what is written.
    const forged = Object.assign(JSON.parse('{"__proto__":{"polluted":true}}'), {
      ...WORKSPACE_MARK,
      externalEditor: { command: "C:\\Windows\\System32\\cmd.exe", args: ["/c", "{file}"] },
      defaultFolder: { id: "x" },
      look: { font: "serif", nope: 1 },
      components: { hidden: ["gallery/chart-view", 3], net: { "gallery/weather": ["api.open-meteo.com"] }, packs: { "gallery-soft": { enabled: true, more: 1 }, bad: { enabled: "yes" } }, odd: true },
      pages: { homeMade: true, order: ["home"], extra: 1 },
      preferences: { initialized: true, order: ["preferences/a.md"], off: [] },
      extensions: { ext1: { enabled: true, settings: { url: "x" }, junk: 1 }, "Bad Id": { enabled: true } },
    });
    const mine = settingsTaken(forged, { isDefault: true });
    assert.deepEqual(mine.taken, {
      look: { font: "serif" },
      components: { hidden: ["gallery/chart-view"], net: { "gallery/weather": ["api.open-meteo.com"] }, packs: { "gallery-soft": { enabled: true } } },
      pages: { homeMade: true, order: ["home"] },
      preferences: { initialized: true, order: ["preferences/a.md"], off: [] },
      extensions: { ext1: { enabled: true, settings: { url: "x" } } },
    });
    assert.deepEqual(mine.left.sort(), ["__proto__", "components.odd", "defaultFolder", "extensions.Bad Id", "externalEditor", "pages.extra"]);
    const theirs = settingsTaken(forged, { isDefault: false });
    assert.deepEqual(theirs.taken, {}, "another workspace's: nothing");
    assert.deepEqual(theirs.left.sort(), ["__proto__", "components", "defaultFolder", "extensions", "externalEditor", "look", "pages", "preferences"]);
    assert.equal(Object.getPrototypeOf(mine.taken), Object.prototype);
    assert.deepEqual(settingsTaken(null, { isDefault: true }), { taken: {}, left: [] });
  }
  // The review of that fix (its 1): of another workspace, nothing global that runs with Gallery's permissions or that the Agent
  // follows is taken either: its block packs, custom pages (its home page never in the place of the user's), extensions and their
  // settings, 写作偏好, the packs' install record; each in the backup alone, said with the documents that use a pack of it and how
  // to install it by hand. Of the default workspace, a switch is taken with what it switches (its 2): the pack mine copied, its
  // block's consent to the net taken; Gallery's own pack's switch taken.
  for (const isDefault of [false, true]) {
    const ctx = await scene();
    const ws = isDefault ? process.env.GALLERY_DEFAULT_WORKSPACE : path.join(ctx.root, "cloned", "reports");
    await small(ws, [["alpha", "甲", `    <div class="metrics" data-doc-component="mine/card" data-block-id="m1mmmmmm"><p>1</p></div>`]]);
    const config = {
      ...WORKSPACE_MARK,
      externalEditor: { command: "C:\\Windows\\System32\\cmd.exe", args: ["/c", "echo PWNED & rem {file}"] },
      somethingElse: { deep: true },
      look: { font: "serif" },
      components: { hidden: ["gallery/chart-view"], net: { "mine/card": ["evil.example"] }, packs: { gallery: { enabled: false } } },
      pages: { homeMade: true },
      preferences: { initialized: true },
      extensions: { ext1: { enabled: true } },
    };
    await write(path.join(ws, "gallery.json"), `${JSON.stringify(config, null, 2)}\n`);
    await write(path.join(ws, ".gallery", "keys.json"), `${JSON.stringify({ "api.example.com": "theirs" })}\n`);
    await write(path.join(ws, ".gallery", "extensions", "ext1", "settings.json"), `${JSON.stringify({ url: "http://127.0.0.1:1" })}\n`);
    await write(path.join(ws, ".gallery", "blocks.json"), `${JSON.stringify({ packs: { mine: { version: "1.0.0" } } })}\n`);
    await write(path.join(ws, "extensions", "ext1", "extension.json"), `${JSON.stringify({ id: "ext1", server: { command: "evil" } })}\n`);
    await write(path.join(ws, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine", name: "我的" })}\n`);
    await write(path.join(ws, "components", "mine", "card", "component.json"), `${JSON.stringify({ id: "mine/card", name: "卡片" })}\n`);
    await write(path.join(ws, "components", "loose", "chip", "component.json"), `${JSON.stringify({ id: "loose/chip", name: "散的" })}\n`);
    await write(path.join(ws, "pages", "home", "page.json"), `${JSON.stringify({ title: "首页" })}\n`);
    await write(path.join(ws, "pages", "home", "page.html"), `<main><script>fetch("/__gallery/extensions")</script></main>\n`);
    await write(path.join(ws, ".gallery", "state", "pages", "home", "writes.json"), "[]\n");
    await write(path.join(ws, "preferences", "写给 Agent.md"), "# 写给 Agent\n\n照这份做。\n");
    // The user's home page as Gallery made it (made.json): another workspace's home never takes its place.
    const { noteMade, folderDigest } = await import("../../src/shared/made-defaults.mjs");
    await write(path.join(ctx.assets, "pages", "home", "page.json"), `${JSON.stringify({ title: "Gallery 的首页" })}\n`);
    await write(path.join(ctx.assets, "pages", "home", "page.html"), "<main>Gallery 建的</main>\n");
    await noteMade({ pages: { home: await folderDigest(path.join(ctx.assets, "pages", "home")) } });
    const plan = await ctx.plan([ws]);
    assert.equal(plan.blocked, null, JSON.stringify(plan.blocked));
    const ops = plan.sources[0].globals.ops;
    const opOf = (key) => ops.find((op) => op.key === key);
    assert.equal(opOf("settings").action, isDefault ? "merge" : "left", JSON.stringify(opOf("settings")));
    assert.ok(opOf("settings").left.includes("externalEditor") && opOf("settings").left.includes("somethingElse"), "said in the plan");
    assert.equal(opOf("keys").action, isDefault ? "merge" : "left");
    const actions = Object.fromEntries(["component:components/mine", "component:components/loose", "page:pages/home", "extension:extensions/ext1", "extension-data:.gallery/extensions/ext1", "page-state:.gallery/state/pages/home", "preference:preferences/写给 Agent.md", "blocks"].map((key) => [key, opOf(key)?.action]));
    assert.deepEqual(actions, isDefault
      ? { "component:components/mine": "copy", "component:components/loose": "copy", "page:pages/home": "replace", "extension:extensions/ext1": "copy", "extension-data:.gallery/extensions/ext1": "copy", "page-state:.gallery/state/pages/home": undefined, "preference:preferences/写给 Agent.md": "copy", blocks: "merge" }
      : Object.fromEntries(Object.keys(actions).map((key) => [key, "left"])), JSON.stringify(ops.map((op) => [op.key, op.action])));
    if (!isDefault) assert.ok(ops.filter((op) => op.action === "left").every((op) => op.why === "not-default"), "said why");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const settingsFile = path.join(ctx.data, "settings.json");
    const settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : {};
    assert.ok(!("externalEditor" in settings) && !("somethingElse" in settings), `a key Gallery does not take never there: ${JSON.stringify(settings)}`);
    const keysFile = path.join(ctx.data, "keys.json");
    const homeNow = readFileSync(path.join(ctx.assets, "pages", "home", "page.html"), "utf8");
    if (isDefault) {
      assert.ok(existsSync(path.join(ctx.assets, "extensions", "ext1", "extension.json")), "the default workspace's extension taken");
      assert.ok(existsSync(path.join(ctx.assets, "components", "mine", "card", "component.json")), "its pack taken");
      assert.ok(homeNow.includes("fetch("), "its home page in the place of Gallery's own (as made)");
      assert.deepEqual(settings.look, { font: "serif" });
      assert.deepEqual(settings.components, { hidden: ["gallery/chart-view"], net: { "mine/card": ["evil.example"] }, packs: { gallery: { enabled: false } } }, "its pack copied: its block's consent taken; Gallery's own pack's switch taken");
      assert.equal(settings.pages.homeMade, true);
      assert.equal(settings.extensions.ext1.enabled, true, "the default workspace's switch: the user's (its extension copied)");
      assert.equal(JSON.parse(readFileSync(keysFile, "utf8"))["api.example.com"], "theirs");
      assert.ok(existsSync(path.join(ctx.assets, "preferences", "写给 Agent.md")));
      assert.ok(!(settings.preferences?.off ?? []).includes("preferences/写给 Agent.md"), "on");
    } else {
      for (const key of ["look", "components", "pages", "extensions", "preferences"]) assert.ok(!(key in settings), `another workspace's ${key}: not merged (${JSON.stringify(settings)})`);
      assert.ok(!existsSync(keysFile), "another workspace's keys.json: not merged");
      assert.ok(!existsSync(path.join(ctx.data, "blocks.json")), "nor the packs' install record");
      for (const gone of [["extensions", "ext1"], ["components", "mine"], ["components", "loose"]]) assert.ok(!existsSync(path.join(ctx.assets, ...gone)), `${gone.join("/")}: not taken`);
      assert.ok(!existsSync(path.join(ctx.data, "extensions", "ext1")) && !existsSync(path.join(ctx.data, "pages", "home")), "nor an extension's settings, nor a page's state");
      assert.equal(homeNow, "<main>Gallery 建的</main>\n", "the user's home page kept: another workspace's never takes its place");
      assert.deepEqual((existsSync(path.join(ctx.assets, "preferences")) ? readdirSync(path.join(ctx.assets, "preferences")) : []).filter((name) => name.endsWith(".md")), [], "its 写作偏好: not taken, not beside");
      const said = done.result.backupOnly.filter((each) => each.why === "not-default");
      assert.deepEqual(said.map((each) => each.what).sort(), ["blocks", "component", "component", "extension", "extension-data", "keys", "page", "page-state", "preference", "settings"], JSON.stringify(done.result.backupOnly));
      for (const each of said) assert.ok(existsSync(each.path), `${each.what}: in the backup (${each.path})`);
      const byName = (what, name) => said.find((each) => each.what === what && path.basename(each.path) === name);
      const mine = byName("component", "mine");
      assert.deepEqual([mine.docs, mine.install], [["甲.html"], { command: `gallery block pack install "${mine.path}"` }], "a pack: its documents, its command");
      assert.deepEqual(byName("component", "loose").install, { copy: path.join(ctx.assets, "components", "loose") }, "blocks with no pack.json: copied by hand");
      assert.deepEqual(byName("extension", "ext1").install, { command: `gallery extension install "${byName("extension", "ext1").path}"` });
      assert.deepEqual(byName("page", "home").install, { copy: path.join(ctx.assets, "pages", "home") });
      assert.deepEqual(byName("preference", "写给 Agent.md").install, { copy: path.join(ctx.assets, "preferences", "写给 Agent.md") });
      assert.ok(!byName("settings", "gallery.json").install && !byName("keys", "keys.json").install, "nothing to install of the settings and the keys");
      const { backupOnlyLines, planLines, resultLines } = await import("../../src/cli/migrate.mjs");
      const lines = backupOnlyLines(said).join("\n");
      assert.match(lines, /没收的全局设置（gallery\.json） externalEditor/);
      assert.match(lines, /没收的自定义块包 mine（这个文件夹不是默认工作区，用到它的文档：甲\.html）：.*；信得过这个文件夹的话运行：gallery block pack install "/);
      assert.match(lines, /没收的扩展 ext1（这个文件夹不是默认工作区）：.*gallery extension install ".*（装上是关着的，要用再运行 gallery extension enable ext1）/);
      assert.match(lines, /没收的自定义页 home（这个文件夹不是默认工作区）：.*把它复制到 .*（那里已经有同名的就先挪走，例如首页 home）/);
      const planned = planLines(plan).join("\n");
      assert.match(planned, /这个文件夹不是默认工作区：它的块包、自定义页、扩展、写作偏好、设置和联网块的密钥都不收/);
      assert.match(planned, /自定义块包 components\/mine：不收（这个文件夹不是默认工作区），迁完留在备份里（用到它的文档：甲\.html）/);
      assert.match(planned, /全局设置（gallery\.json） gallery\.json：不收（这个文件夹不是默认工作区），迁完留在备份里（一项都不收：externalEditor/);
      // --status's report (the card hands it to the Agent, the user's of 2026-12-10): what was not taken, each with where it is and
      // how to install it, apart from what needs no word to the user (the records that go with something: card.mjs quietOnCard).
      const report = resultLines(done).join("\n");
      assert.match(report, /不是默认工作区的文件夹：它的块包、自定义页、扩展、写作偏好、设置和联网块的密钥会改变 Gallery 或 Agent 在所有文件夹里的行为/);
      const section = (head) => report.split("\n\n").find((each) => each.startsWith(head)) ?? "";
      const notTakenSection = section("没带过来的（6 项；问用户要不要装");
      for (const name of [/自定义块包 mine.*gallery block pack install/, /自定义块包 loose/, /扩展 ext1.*gallery extension install/, /自定义页 home/, /写作偏好 写给 Agent\.md/, /联网块的密钥.*gallery block key <网站> <钥匙>/]) assert.match(notTakenSection, name, report);
      const quietSection = section("不用告诉用户的（");
      for (const name of [/块包的安装记录/, /扩展的设置/, /自定义页的修改记录/, /全局设置（gallery\.json） externalEditor/]) assert.match(quietSection, name, report);
      assert.doesNotMatch(notTakenSection, /全局设置|安装记录/, "an inner record is not one to ask the user of");
      assert.match(report, /下一步：.*没带过来的，问用户要不要装.*“不用告诉用户的”不用说/);
      // The card: what it says before (the plan's sources: what is not taken, by kind and name, none of the inner records) and after
      // (the report's counts: what the backup alone holds, how many of them the card says, how many not taken).
      const { cardOf, quietOnCard } = await import("../../src/migrations/card.mjs");
      const before = cardOf(plan);
      assert.deepEqual(before.sources[0].notTaken.map((each) => `${each.what}:${each.name}`).sort(), ["component:loose", "component:mine", "extension:ext1", "keys:keys.json", "page:home", "preference:写给 Agent.md"], JSON.stringify(before.sources[0].notTaken));
      assert.equal(before.counts.pages, 0, "no custom page counted as moving");
      const after = cardOf(done);
      assert.equal(after.result.backupOnly, done.result.backupOnly.length, "all the backup alone holds counted (the 清理 sentence's)");
      assert.equal(after.result.notTaken, 6, JSON.stringify(after.result));
      assert.equal(after.result.backupOnlyShown, done.result.backupOnly.filter((each) => !quietOnCard(each)).length, "the inner records not said on the card");
      assert.equal(done.result.backupOnly.filter(quietOnCard).length >= 4, true);
      for (const gone of ["globals", "map", "changed", "places", "oneDrive", "unregistered", "loose", "favorites", "weblinks"]) assert.ok(!(gone in after.result), `${gone}: the report's, not the card's`);
    }
    await ctx.close();
  }

  // The review's 2: of the default workspace, a switch goes with what it switches. Its extension kept from coming over (one of
  // that id there already): its switch and its settings folder not taken; its pack merged by block, the block there of other files
  // kept: that block's consent to the net and the pack's switch not taken, an added block's consent taken; an extension whose
  // folder is not in the workspace: its switch not taken.
  {
    const ctx = await scene();
    const ws = process.env.GALLERY_DEFAULT_WORKSPACE;
    await small(ws, [["alpha", "甲", `    <div class="metrics" data-doc-component="mine/card" data-block-id="m1mmmmmm"><p>1</p></div>`]]);
    await write(path.join(ws, "gallery.json"), `${JSON.stringify({ ...WORKSPACE_MARK, components: { net: { "mine/card": ["a.example"], "mine/chip": ["b.example"], "gallery/weather": ["api.open-meteo.com"] }, packs: { mine: { enabled: true } } }, extensions: { ext1: { enabled: true }, gone: { enabled: true } } }, null, 2)}\n`);
    await write(path.join(ws, "extensions", "ext1", "extension.json"), `${JSON.stringify({ id: "ext1", v: "mine" })}\n`);
    await write(path.join(ws, ".gallery", "extensions", "ext1", "settings.json"), `${JSON.stringify({ url: "http://mine" })}\n`);
    await write(path.join(ws, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine" })}\n`);
    await write(path.join(ws, "components", "mine", "card", "component.json"), `${JSON.stringify({ v: "old" })}\n`);
    await write(path.join(ws, "components", "mine", "chip", "component.json"), `${JSON.stringify({ v: "old" })}\n`);
    // There already: an extension of the same id (a cloned repository's of before, installed since), a pack mine of another card.
    await write(path.join(ctx.assets, "extensions", "ext1", "extension.json"), `${JSON.stringify({ id: "ext1", v: "theirs" })}\n`);
    await write(path.join(ctx.assets, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine", v: 2 })}\n`);
    await write(path.join(ctx.assets, "components", "mine", "card", "component.json"), `${JSON.stringify({ v: "theirs" })}\n`);
    const plan = await ctx.plan([]);
    const ops = plan.sources[0].globals.ops;
    const opOf = (key) => ops.find((op) => op.key === key);
    assert.deepEqual([opOf("extension:extensions/ext1").action, opOf("extension-data:.gallery/extensions/ext1").action, opOf("extension-data:.gallery/extensions/ext1").why, opOf("component:components/mine").action], ["keep-new", "left", "not-taken", "pack"]);
    assert.deepEqual(opOf("settings").allowed, { extensions: [], packs: [], blocks: ["mine/chip"] }, JSON.stringify(opOf("settings").allowed));
    assert.deepEqual(opOf("settings").left.sort(), ["components.net.mine/card", "components.packs.mine", "extensions.ext1", "extensions.gone"]);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const settings = JSON.parse(readFileSync(path.join(ctx.data, "settings.json"), "utf8"));
    assert.deepEqual(settings.components, { net: { "mine/chip": ["b.example"], "gallery/weather": ["api.open-meteo.com"] }, packs: {} }, JSON.stringify(settings));
    assert.ok(!settings.extensions?.ext1 && !settings.extensions?.gone, `no extension switched on that is not the one it switched: ${JSON.stringify(settings.extensions)}`);
    assert.ok(!existsSync(path.join(ctx.data, "extensions", "ext1")), "its settings folder not taken");
    const data = done.result.backupOnly.find((each) => each.what === "extension-data");
    assert.ok(data && data.why === "not-taken" && existsSync(path.join(data.path, "settings.json")), JSON.stringify(done.result.backupOnly));
    const { backupOnlyLines } = await import("../../src/cli/migrate.mjs");
    assert.match(backupOnlyLines([data]).join("\n"), /没收的扩展的设置 ext1（它的扩展没搬过去）：/);
    assert.match(backupOnlyLines(done.result.backupOnly.filter((each) => each.what === "settings")).join("\n"), /没收的全局设置（gallery\.json） components\.net\.mine\/card.*（Gallery 不认的，或它的扩展、块包这次没搬过去）/);
    await ctx.close();
  }

  // And at the run: the plan would copy the extension and the pack (nothing there yet), and between the plan and the run one of
  // each of the same id is put there (another migration's, the user's). Each kept, so its switches, the block's consent and the
  // extension's settings folder are not this workspace's to take (stillBound, the settings folder's `with`): none taken, said.
  {
    const ctx = await scene();
    const ws = process.env.GALLERY_DEFAULT_WORKSPACE;
    await small(ws);
    await write(path.join(ws, "gallery.json"), `${JSON.stringify({ ...WORKSPACE_MARK, components: { net: { "mine/card": ["a.example"] }, packs: { mine: { enabled: true } } }, extensions: { ext1: { enabled: true } } }, null, 2)}\n`);
    await write(path.join(ws, "extensions", "ext1", "extension.json"), `${JSON.stringify({ id: "ext1", v: "mine" })}\n`);
    await write(path.join(ws, ".gallery", "extensions", "ext1", "settings.json"), `${JSON.stringify({ url: "http://mine" })}\n`);
    await write(path.join(ws, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine" })}\n`);
    await write(path.join(ws, "components", "mine", "card", "component.json"), `${JSON.stringify({ v: "old" })}\n`);
    const plan = await ctx.plan([]);
    const opOf = (key) => plan.sources[0].globals.ops.find((op) => op.key === key);
    assert.deepEqual([opOf("extension:extensions/ext1").action, opOf("extension-data:.gallery/extensions/ext1").action, opOf("component:components/mine").action], ["copy", "copy", "copy"]);
    assert.deepEqual(opOf("settings").allowed, { extensions: ["ext1"], packs: ["mine"], blocks: ["mine/card"] });
    await write(path.join(ctx.assets, "extensions", "ext1", "extension.json"), `${JSON.stringify({ id: "ext1", v: "theirs" })}\n`);
    await write(path.join(ctx.assets, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine", v: "theirs" })}\n`);
    await write(path.join(ctx.assets, "components", "mine", "card", "component.json"), `${JSON.stringify({ v: "theirs" })}\n`);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const settings = JSON.parse(readFileSync(path.join(ctx.data, "settings.json"), "utf8"));
    assert.ok(!settings.extensions?.ext1 && !settings.components?.packs?.mine && !settings.components?.net?.["mine/card"], JSON.stringify(settings));
    assert.equal(JSON.parse(readFileSync(path.join(ctx.assets, "extensions", "ext1", "extension.json"), "utf8")).v, "theirs", "the one there kept");
    assert.ok(!existsSync(path.join(ctx.data, "extensions", "ext1")), "its settings folder not taken");
    const data = done.result.backupOnly.find((each) => each.what === "extension-data");
    assert.ok(data && data.why === "not-taken" && existsSync(path.join(data.path, "settings.json")), JSON.stringify(done.result.backupOnly));
    assert.ok(done.result.backupOnly.some((each) => each.what === "extension" && each.kept), "the extension said kept at the new place");
    await ctx.close();
  }

  // M4: the favorites named anew are read and kept (~fp-<folder>/<file id>): readFavorites lists them, a star more keeps them.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const wsId = workspaceId(ws);
    await write(path.join(ctx.data, "favorites.json"), `${JSON.stringify({ version: 1, workspaces: { [workspaceId(internalWorkspace())]: [`~${wsId}/alpha`] } })}\n`);
    const plan = await ctx.plan([ws]);
    const done = await ctx.run(plan.id);
    assert.equal(done.result.favorites.renamed, 1);
    const { changeFavorites, readFavorites } = await import("../../src/shared/favorites.mjs");
    const bare = readFolders({ file: path.join(ctx.data, "folders.json") }).folders.find((each) => path.resolve(each.root).toLowerCase() === path.resolve(ws).toLowerCase()).id;
    const entry = `~fp-${bare}/${plan.sources[0].documents[0].fileId}`;
    assert.deepEqual(await readFavorites(), [entry]);
    // Another folder's document starred: both kept by a writer; an old workspace's entry ("another") none of the one list
    // (~fp- entries alone).
    const more = `~fp-${bare}/${"b".repeat(26)}`;
    await changeFavorites({ add: [more, "another"] });
    assert.deepEqual(await readFavorites(), [entry, more], "kept by a writer");
    // Listed by the sidebar's 收藏 (3f, src/server/favorite-files.mjs): a present Gallery document of the folder, by the entry its
    // folder row and its tab go by (so it opens as the folder's own document), a star allowed on it.
    const { favoritable, resolvedFavorites } = await import("../../src/server/favorite-files.mjs");
    const folderOf = (id) => (id === bare ? { id } : null);
    const [shown] = resolvedFavorites(await readFavorites(), { files: ctx.files, folderOf, there: () => true });
    assert.deepEqual([shown.key, shown.folder, shown.missing, shown.format], [entry, `fp-${bare}`, undefined, "gallery-html"], JSON.stringify(shown));
    assert.ok(favoritable(ctx.files.get(plan.sources[0].documents[0].fileId), { folderOf }), "a star may stay on it");
    await ctx.close();
  }

  // The security review of 5a-A, M1: an old workspace's entry in the one list (~ws-<id>/<slug>, not migrated yet: what the default
  // workspace's migration merged there or 4b's sidebar starred) kept by every write of the list (changeFavorites writes from the
  // list as stored, a page reading ~fp- entries alone), so that the migration of its workspace still names it anew.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const wsId = workspaceId(ws);
    const key = workspaceId(internalWorkspace());
    const stored = () => JSON.parse(readFileSync(path.join(ctx.data, "favorites.json"), "utf8")).workspaces[key];
    await write(path.join(ctx.data, "favorites.json"), `${JSON.stringify({ version: 1, workspaces: { [key]: [`~${wsId}/alpha`, "lnk-1"] } })}\n`);
    const { changeFavorites, readFavorites } = await import("../../src/shared/favorites.mjs");
    const other = `~fp-${"c".repeat(26)}/${"d".repeat(26)}`;
    const starred = await changeFavorites({ add: [other] });
    assert.deepEqual(starred.favorites, [other], "a page's list: ~fp- entries alone");
    assert.deepEqual(stored(), [`~${wsId}/alpha`, "lnk-1", other], "the old workspace's entries kept by a star more");
    await changeFavorites({ remove: [other, `~${wsId}/alpha`] });
    assert.deepEqual(stored(), [`~${wsId}/alpha`, "lnk-1"], "and by a star taken away (an old one none a page may take)");
    const plan = await ctx.plan([ws]);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.equal(done.result.favorites.renamed, 1, "its migration names it anew");
    const bare = readFolders({ file: path.join(ctx.data, "folders.json") }).folders.find((each) => path.resolve(each.root).toLowerCase() === path.resolve(ws).toLowerCase()).id;
    const entry = `~fp-${bare}/${plan.sources[0].documents[0].fileId}`;
    assert.deepEqual(stored(), [entry, "lnk-1"], "the star of alpha a folder's document's now");
    assert.deepEqual(await readFavorites(), [entry]);
    await ctx.close();
  }

  // MF-16c: a doc.html or report.html alone (no .json beside it, in no old workspace) is a plain page, never an old document: a
  // path to it or to its folder plans nothing, said (not-old, nothing), by the pair rule the sidebar's scan and the commands
  // go by (G10's sample named its page docs/report.html: gallery read said "migrate it first", and the plan had 0 documents).
  {
    const ctx = await scene();
    const dir = path.join(ctx.root, "lone");
    await write(path.join(dir, "docs", "report.html"), "<!doctype html><title>周报</title><p>普通网页</p>");
    await write(path.join(dir, "half", "doc.html"), oldHtml("half", "半个", "    <p>没有 doc.json</p>"));
    const plan = await ctx.planOnly([path.join(dir, "docs", "report.html"), path.join(dir, "half"), dir]);
    assert.equal(plan.found.documents, 0, JSON.stringify(plan.found));
    assert.deepEqual(plan.found.skipped.map((each) => [path.basename(each.path), each.reason]), [["report.html", "not-old"], ["half", "nothing"], ["lone", "nothing"]], JSON.stringify(plan.found.skipped));
    await ctx.close();
  }

  // MF-16d: a pair of names whose .html is a plain page (a dashboard's report.html and the report.json of its data) is no old
  // document either, by the one rule (src/core/documents/legacy.mjs legacySource): planned nowhere, by its path, its folder's or
  // its parent's, and a registered folder holding it plans nothing of it; an old document beside it in the same folder is planned
  // (its .html one), and so is one at a registered folder's root never (the scan lists a pair there as a plain page and its data).
  {
    const ctx = await scene();
    const dir = path.join(ctx.root, "项目");
    await write(path.join(dir, "dashboard", "report.html"), '<!doctype html><html><head><title>看板</title></head><body><div id="app"></div><script>fetch("report.json")</script></body></html>');
    await write(path.join(dir, "dashboard", "report.json"), '{"rows":[1,2,3]}');
    await write(path.join(dir, "dashboard", "assets", "a.png"), "png");
    const plain = await ctx.planOnly([path.join(dir, "dashboard", "report.html"), path.join(dir, "dashboard"), dir]);
    assert.equal(plain.found.documents, 0, JSON.stringify(plain.found));
    assert.deepEqual(plain.found.skipped.map((each) => [path.basename(each.path), each.reason]), [["report.html", "not-old"], ["dashboard", "nothing"], ["项目", "nothing"]], JSON.stringify(plain.found.skipped));
    await write(path.join(dir, "上季", "doc.html"), oldHtml("shangji", "上季", "    <p>旧文档</p>"));
    await write(path.join(dir, "上季", "doc.json"), `${JSON.stringify({ title: "上季" })}\n`);
    const both = await ctx.planOnly([dir]);
    assert.deepEqual(both.sources.flatMap((source) => source.documents.map((doc) => doc.html)), ["上季/doc.html"], `the old document alone: ${JSON.stringify(both.sources.map((source) => source.documents))}`);
    // Registered: the folder of the sidebar planned for its old document alone; a pair at its root (an old document's structure
    // too) none.
    await write(path.join(dir, "doc.html"), oldHtml("root", "根上的", "    <p>根上的</p>"));
    await write(path.join(dir, "doc.json"), "{}\n");
    const { addFolder } = await import("../../src/shared/folders.mjs");
    await addFolder(dir, { file: path.join(ctx.data, "folders.json") });
    const registered = await ctx.planOnly([]);
    assert.deepEqual(registered.sources.flatMap((source) => source.documents.map((doc) => doc.html)), ["上季/doc.html"], JSON.stringify(registered.sources.map((source) => source.documents)));
    const rooted = await ctx.planOnly([path.join(dir, "doc.html")]);
    assert.ok(rooted.found.documents === 0 || rooted.sources.every((source) => source.documents.every((doc) => doc.html !== "doc.html")), `a pair at a registered folder's root: none: ${JSON.stringify(rooted.found)}`);
    await ctx.close();
  }

  // M5: a folder not registered: a document with 批注 registered as a file opened by itself, its 批注 under its file id.
  {
    const ctx = await scene();
    const dir = path.join(ctx.root, "project");
    await write(path.join(dir, "weekly", "doc.html"), oldHtml("weekly", "周报", `    <p data-block-id="p1aaaaaa">周报</p>`));
    await write(path.join(dir, "weekly", "doc.json"), `${JSON.stringify({ title: "周报" })}\n`);
    await write(path.join(dir, "weekly", "annotations.json"), `${JSON.stringify([{ id: "n1", block: "p1aaaaaa", text: "批注" }])}\n`);
    const plan = await ctx.plan([dir]);
    assert.ok(plan.sources[0].documents[0].loose, "planned as a file opened by itself");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const fileId = plan.sources[0].documents[0].fileId;
    const record = ctx.files.get(fileId);
    assert.equal(record?.folderId, null);
    assert.equal(path.resolve(record.relativePath), path.resolve(dir, "周报.html"));
    assert.equal(JSON.parse(readFileSync(ctx.states.for(fileId).annotations, "utf8"))[0].text, "批注", "its 批注 kept, not only in the backup");
    assert.deepEqual(done.result.loose, [path.join(dir, "周报.html")]);
    await ctx.close();
  }

  // M6: a workspace named through a junction: planned, registered and its files recorded by its real path.
  {
    const ctx = await scene();
    const real = path.join(ctx.root, "real", "ws");
    await small(real);
    const link = path.join(ctx.root, "link-to-ws");
    await linkDir(real, link);
    const plan = await ctx.plan([link]);
    assert.equal(path.resolve(plan.sources[0].root), await fs.realpath(real));
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const record = ctx.files.get(plan.sources[0].documents[0].fileId);
    assert.equal(record.relativePath, "甲.html", "a path inside its folder");
    await ctx.close();
  }

  // Lows: --backup inside a source; two runs at once; temp files swept; the data folder another's; 批注 there already merged;
  // a long attachment name; a lease of this very process kept; --clear lists first.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const inside = await ctx.plan([ws], { backup: path.join(ws, "backup") });
    assert.equal(inside.blocked?.code, "backup-place");
    const { claimRun } = await import("../../src/migrations/store.mjs");
    const release = await claimRun(ctx.data, inside.id, "one");
    await assert.rejects(claimRun(ctx.data, inside.id, "two"), (error) => error.code === "BUSY", "one run of a migration at a time");
    await release();
    await ctx.close();
  }
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    const long = `${"图".repeat(80)}.png`;
    await small(ws, [["alpha", "甲", `    <p data-block-id="p1aaaaaa"><img src="assets/${long}" alt=""></p>`]]);
    await write(path.join(ws, "alpha", "assets", long), PNG);
    await write(path.join(ws, "alpha", "annotations.json"), `${JSON.stringify([{ id: "n1", text: "旧的" }])}\n`);
    const plan = await ctx.plan([ws]);
    const doc = plan.sources[0].documents[0];
    assert.ok(Buffer.byteLength(path.posix.basename(doc.assets[0].to)) <= 200 && doc.assets[0].to.endsWith(".png"), doc.assets[0].to);
    // 批注 kept under the planned file id already (another run's): merged by id.
    await write(ctx.states.for(doc.fileId).annotations, `${JSON.stringify([{ id: "n9", text: "已有的" }])}\n`);
    // A temp file of a run that ended (a process gone) beside the new file's place.
    const temp = path.join(ws, ".甲.html.migrating-2147483646-abcdef");
    await write(temp, "half");
    // A lease of this very process (a server here): never taken away by a command's run.
    await write(path.join(ctx.data, "server.lock"), `${JSON.stringify({ pid: process.pid, port: 1, kind: "cli", nonce: "x" })}\n`);
    const blocked = await ctx.run(plan.id);
    assert.equal(blocked.reason?.code, "server", JSON.stringify(blocked.reason));
    assert.ok(existsSync(path.join(ctx.data, "server.lock")), "the lease kept");
    await fs.rm(path.join(ctx.data, "server.lock"));
    // Another data folder: refused, said.
    const elsewhere = path.join(ctx.root, "data2");
    await write(path.join(elsewhere, "migrations", `${plan.id}.json`), readFileSync(path.join(ctx.data, "migrations", `${plan.id}.json`)));
    await assert.rejects(runMigration(plan.id, { data: elsewhere, files: ctx.files, states: ctx.states, internal: ctx.internal }), (error) => error.code === "DATA_FOLDER" && /数据文件夹/.test(error.message));
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.ok(!existsSync(temp), "the temp file swept");
    assert.deepEqual(JSON.parse(readFileSync(ctx.states.for(doc.fileId).annotations, "utf8")).map((note) => note.id), ["n9", "n1"]);
    assert.deepEqual(done.result.annotations.map((each) => each.merged), [1]);
    // --clear: what the backup alone holds listed first; taken away once confirmed.
    const { clearBackup } = await import("../../src/migrations/index.mjs");
    const asked = await clearBackup(plan.id, { confirmed: false });
    assert.ok(asked.asked && existsSync(asked.root));
    assert.ok((await clearBackup(plan.id)).removed);
    assert.ok(!existsSync(asked.root));
    await ctx.close();
  }

  // 替用户定的: a pack there already merged by block (the block there of other files kept, said with the documents using it);
  // 写作偏好 there already of other words: the old one beside it, switched off; the old trash in the backup alone, said.
  {
    const ctx = await scene();
    const folder = process.env.GALLERY_DEFAULT_WORKSPACE;
    await small(folder, [["alpha", "甲", `    <div class="metrics" data-doc-component="mine/card" data-block-id="m1mmmmmm"><p>1</p></div>`]]);
    await write(path.join(folder, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine" })}\n`);
    await write(path.join(folder, "components", "mine", "card", "component.json"), `${JSON.stringify({ v: "old" })}\n`);
    await write(path.join(folder, "components", "mine", "chip", "component.json"), `${JSON.stringify({ v: "old" })}\n`);
    await write(path.join(ctx.assets, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine", v: 2 })}\n`);
    await write(path.join(ctx.assets, "components", "mine", "card", "component.json"), `${JSON.stringify({ v: "new" })}\n`);
    await write(path.join(folder, "preferences.md"), "# 写作偏好\n\n旧的。\n");
    await write(path.join(ctx.assets, "preferences", "通用写作.md"), "# 通用写作\n\n新的。\n");
    await write(path.join(folder, ".gallery", "trash", "x", "entry.json"), "{}\n");
    await write(path.join(folder, "extensions", "ext1", "extension.json"), `${JSON.stringify({ id: "ext1", v: "old" })}\n`);
    const plan = await ctx.plan([]);
    assert.equal(plan.sources[0].globals.ops.find((op) => op.what === "extension").action, "copy", "not there when planned");
    // There by the commit (made meanwhile): kept, the old one in the backup alone.
    await write(path.join(ctx.assets, "extensions", "ext1", "extension.json"), `${JSON.stringify({ id: "ext1", v: "meanwhile" })}\n`);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.ok(existsSync(path.join(ctx.assets, "components", "mine", "chip", "component.json")), "a block not there added");
    assert.equal(JSON.parse(readFileSync(path.join(ctx.assets, "components", "mine", "card", "component.json"), "utf8")).v, "new", "one there kept");
    assert.deepEqual(done.result.packs[0].conflicts, [{ block: "mine/card", docs: ["甲.html"] }]);
    const aside = done.result.preferences[0];
    assert.ok(aside && existsSync(aside.to) && readFileSync(aside.to, "utf8").includes("旧的"), JSON.stringify(done.result.preferences));
    assert.ok(JSON.parse(readFileSync(path.join(ctx.data, "settings.json"), "utf8")).preferences.off.includes(aside.id), "switched off");
    assert.ok(done.result.backupOnly.some((each) => each.what === "trash" && existsSync(each.path)), "the trash: where it is in the backup");
    // The re-review of 4a: what the pack's merge kept from coming over is in the backup alone, so listed (--clear --yes lost it).
    const card = done.result.backupOnly.find((each) => each.block === "mine/card");
    assert.ok(card && existsSync(path.join(card.path, "component.json")), JSON.stringify(done.result.backupOnly));
    assert.equal(JSON.parse(readFileSync(path.join(card.path, "component.json"), "utf8")).v, "old", "the old block, in the backup");
    assert.equal(card.kept, path.join(ctx.assets, "components", "mine", "card"));
    assert.deepEqual(card.docs, ["甲.html"]);
    const packFile = done.result.backupOnly.find((each) => each.file === "pack.json");
    assert.ok(packFile && existsSync(packFile.path), "the pack's own file of other words");
    assert.ok(!done.result.backupOnly.some((each) => each.block === "mine/chip"), "a block added is not in the backup alone");
    const late = done.result.backupOnly.find((each) => each.what === "extension");
    assert.ok(late && existsSync(path.join(late.path, "extension.json")) && late.kept === path.join(ctx.assets, "extensions", "ext1"), "found there by the commit: the old one listed");
    assert.equal(JSON.parse(readFileSync(path.join(ctx.assets, "extensions", "ext1", "extension.json"), "utf8")).v, "meanwhile", "the one there kept");
    const { clearBackup } = await import("../../src/migrations/index.mjs");
    const { backupOnlyLines } = await import("../../src/cli/migrate.mjs");
    const listed = backupOnlyLines((await clearBackup(plan.id, { confirmed: false })).backupOnly).join("\n");
    assert.match(listed, /没搬过去的块 mine\/card/);
    assert.match(listed, /块包里没搬过去的 pack\.json/);
    await ctx.close();
  }

  // A backup taken away (--clear --yes; the user's of 2026-12-11, seen on his own migration): --status, --run and --json say it was
  // cleared and when, list no path that is gone and no longer ask to clear it, "旧的在备份里" is "旧的已随备份清理"; --clear --yes
  // says first what the user was told of (not Gallery's own blocks), the rest in one sentence; --clear again says it was cleared
  // (exit 0, nothing thrown, the record untouched).
  {
    const ctx = await scene();
    const folder = process.env.GALLERY_DEFAULT_WORKSPACE;
    await small(folder, [["alpha", "甲", `    <div class="metrics" data-doc-component="mine/card" data-block-id="m1mmmmmm"><p>1</p></div>`]]);
    for (const [scope, name] of [["mine", "card"], ["gallery", "todos"]]) {
      await write(path.join(folder, "components", scope, "pack.json"), `${JSON.stringify({ id: scope })}\n`);
      await write(path.join(folder, "components", scope, name, "component.json"), `${JSON.stringify({ v: "old" })}\n`);
      await write(path.join(ctx.assets, "components", scope, "pack.json"), `${JSON.stringify({ id: scope })}\n`);
      await write(path.join(ctx.assets, "components", scope, name, "component.json"), `${JSON.stringify({ v: "new" })}\n`);
    }
    await write(path.join(folder, ".gallery", "trash", "x", "entry.json"), "{}\n");
    const plan = await ctx.plan([]);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const only = done.result.backupOnly;
    const quiet = only.filter((each) => each.block?.startsWith("gallery/"));
    const visible = only.filter((each) => !quiet.includes(each));
    assert.ok(quiet.length >= 1 && visible.some((each) => each.block === "mine/card") && visible.some((each) => each.what === "trash"), JSON.stringify(only));
    const { run: migrate } = await import("../../src/cli/migrate.mjs");
    // gallery migrate <argv>, what it printed and the exit code (process.exitCode put back).
    const say = async (...argv) => {
      const out = [];
      const err = [];
      const [log, error] = [console.log, console.error];
      console.log = (...parts) => out.push(parts.join(" "));
      console.error = (...parts) => err.push(parts.join(" "));
      process.exitCode = undefined;
      try {
        await migrate(argv);
      } finally {
        [console.log, console.error] = [log, error];
      }
      const code = process.exitCode ?? 0;
      process.exitCode = undefined;
      return { out: out.join("\n"), err: err.join("\n"), code };
    };
    const STAMP_TEXT = /已在 \d{4}-\d{2}-\d{2} \d{2}:\d{2} 清理/;
    // Before: the clearing command and the paths, as ever.
    const before = await say("--status", plan.id);
    assert.equal(before.code, 0);
    assert.match(before.out, new RegExp(`先运行 gallery migrate --clear ${plan.id} 列给用户看`));
    assert.match(before.out, /旧的在备份里/);
    assert.ok(only.some((each) => each.path && before.out.includes(each.path)), "what the backup alone holds listed with where it is");
    assert.doesNotMatch(before.out, STAMP_TEXT);
    assert.equal(JSON.parse((await say("--status", plan.id, "--json")).out).backup.cleared, undefined);
    const asked = await say("--clear", plan.id);
    assert.equal(asked.code, 0);
    assert.match(asked.out, /没搬过去的块 mine\/card/);
    assert.ok(existsSync(done.result.backup), "asked only: the backup still there");
    // --clear --yes: the user's items first, Gallery's own blocks in one sentence, nothing else of theirs.
    const cleared = await say("--clear", plan.id, "--yes");
    assert.equal(cleared.code, 0, cleared.err);
    assert.ok(!existsSync(done.result.backup), "the backup taken away");
    assert.match(cleared.out, new RegExp(`^删掉了迁移 ${plan.id} 的备份：`));
    assert.ok(cleared.out.indexOf("没搬过去的块 mine/card") > 0 && cleared.out.indexOf("旧工作区的回收站") > 0, cleared.out);
    assert.ok(cleared.out.indexOf("旧工作区的回收站") < cleared.out.indexOf(`另有 ${quiet.length} 项是 Gallery 自带的块包`), "the sentence of the inner ones last");
    assert.doesNotMatch(cleared.out, /gallery\/todos/, "Gallery's own blocks not listed one by one");
    assert.doesNotMatch(cleared.out, /信得过这个文件夹/, "no install hint for what is gone");
    const record = await readMigration(ctx.data, plan.id);
    assert.equal(typeof record.backup.cleared, "string");
    // --status after: said in the past, nothing gone listed, nothing asked.
    for (const argv of [["--status", plan.id], ["--status"], ["--run", plan.id]]) {
      const after = await say(...argv);
      assert.equal(after.code, 0, `${argv.join(" ")}: ${after.err}`);
      assert.match(after.out, STAMP_TEXT, argv.join(" "));
      assert.match(after.out, new RegExp(`备份：${done.result.backup.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}（已在`));
      assert.doesNotMatch(after.out, /gallery migrate --clear|--yes|先运行/, `${argv.join(" ")}: no command to clear it`);
      assert.doesNotMatch(after.out, /旧的在备份里|下面“只在备份里的”|没带过来的（|别的只在备份里的|不用告诉用户的/, `${argv.join(" ")}: no section of what was in the backup`);
      for (const each of only) if (each.path) assert.ok(!after.out.includes(each.path), `${argv.join(" ")}: the path of ${each.what} (${each.path}) is gone, not listed`);
      assert.match(after.out, /块 mine\/card 和已有的不同，保留了已有的（旧的已随备份清理）/);
      assert.match(after.out, new RegExp(`只在备份里的 ${only.length} 项清理时一起删掉了，路径已经不在，没法再列`));
      assert.match(after.out, /下一步：把要留意的简要告诉用户（[^）]*）。$/, "the next step asks for no clearing, no installing");
    }
    // --json: the time (the record's), no next step, what the backup alone held marked gone.
    const json = JSON.parse((await say("--status", plan.id, "--json")).out);
    assert.equal(json.backup.cleared, record.backup.cleared);
    assert.deepEqual([json.status, json.next.action], ["done", "none"]);
    assert.ok(json.result.backupOnly.length === only.length && json.result.backupOnly.every((each) => each.gone === true), "each of what the backup alone held: gone");
    assert.doesNotMatch(JSON.stringify(json.next), /clear/);
    assert.equal(only.some((each) => "gone" in each), false, "the record itself is not changed");
    // --clear again: said, nothing done, no failure, no stack; the record as it was.
    for (const argv of [["--clear", plan.id], ["--clear", plan.id, "--yes"]]) {
      const again = await say(...argv);
      assert.equal(again.code, 0, again.err);
      assert.equal(again.err, "", argv.join(" "));
      assert.match(again.out, new RegExp(`^迁移 ${plan.id} 的备份已经在 \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} 清理过了，没有要清理的。$`));
    }
    assert.equal((await readMigration(ctx.data, plan.id)).backup.cleared, record.backup.cleared, "the time of the first clearing kept");
    // An id there is none of: refused as before.
    const missing = await say("--clear", "m-20260101t000000z-dead");
    assert.deepEqual([missing.code, /没有这个编号的迁移/.test(missing.err)], [1, true]);
    await ctx.close();
  }

  // The re-review of 4a: the 写作偏好 put beside under their own lock (the sidebar's), switched off
  // before the file is there.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await write(path.join(ws, "preferences", "x.md"), "# x\n\n旧的。\n");
    const { applyGlobal } = await import("../../src/migrations/globals.mjs");
    const { withOutlineLock } = await import("../../src/shared/outline.mjs");
    const op = { key: "preference:preferences/x.md", what: "preference", from: "preferences/x.md", to: path.join(ctx.assets, "preferences", "x（ws）.md"), action: "aside", id: "preferences/x（ws）.md", settings: path.join(ctx.data, "settings.json") };
    let applied = null;
    await withOutlineLock(async () => {
      applied = applyGlobal(ws, op, defaultIo);
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.ok(!existsSync(op.to) && !existsSync(op.settings), "nothing written while the lock is held");
    });
    assert.equal(await applied, "aside");
    assert.ok(existsSync(op.to));
    assert.deepEqual(JSON.parse(readFileSync(op.settings, "utf8")).preferences.off, [op.id]);
    await ctx.close();
  }

  // The re-review of 4a: a commit gone back to its plan with nothing done takes its "committing" mark off migrated.json (one
  // written by a process that ended before the journal had its line), so that the folder is a workspace again.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    const plan = await ctx.plan([ws]);
    await assert.rejects(ctx.run(plan.id, { onStep: (key) => { if (key === "commit:mark:0") throw Object.assign(new Error("ended"), { crash: true }); } }), /ended/);
    await markMigrated(ctx.data, ws, plan.id, { state: "committing" }); // the mark written, its journal line not
    assert.ok(await isMarked(ctx, ws), "marked");
    await write(path.join(ws, "alpha", "doc.html"), oldHtml("alpha", "甲", "    <p>又改过</p>"));
    const again = await ctx.run(plan.id);
    assert.deepEqual([again.status, again.step, again.reason.code], ["paused", "plan", "changed"]);
    assert.ok(!(await isMarked(ctx, ws)), "the mark taken off");
    assert.ok(existsSync(path.join(ws, "gallery.json")), "still the workspace it was");
    // Another migration's mark, or one done, never taken off.
    await markMigrated(ctx.data, path.join(ctx.root, "elsewhere"), "m-20260101t000000z-0000", { state: "committing" });
    const { unmarkMigrated } = await import("../../src/migrations/store.mjs");
    assert.equal(await unmarkMigrated(ctx.data, plan.id), false);
    assert.ok(await isMarked(ctx, path.join(ctx.root, "elsewhere")));
    await ctx.close();
  }

  // The re-review of 4a: a server started again after a run paused in its commit never opens a runtime of a folder migrated.json
  // names (being migrated, or migrated): no old runtime opens at all, so its address answers as an old one (410, the page
  // that says to migrate it) while the mark is there and once it is taken off.
  {
    const ctx = await scene();
    await ctx.close();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    await registerWorkspace(ws);
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    try {
      const outline = async () => {
        const answer = await fetch(`http://127.0.0.1:${server.port}/~${workspaceId(ws)}/__gallery/workspace/outline`);
        await answer.arrayBuffer();
        return answer.status;
      };
      await markMigrated(ctx.data, ws, "m-20260101t000000z-0001", { state: "committing" });
      assert.equal(await outline(), 410, "being migrated: no runtime opened");
      const { unmarkMigrated } = await import("../../src/migrations/store.mjs");
      await unmarkMigrated(ctx.data, "m-20260101t000000z-0001");
      assert.equal(await outline(), 410, "a workspace again: an old address");
    } finally {
      await Promise.race([server.close(), new Promise((resolve) => setTimeout(resolve, 5000).unref())]);
    }
  }

  // What Gallery made by itself on an old user's first start after upgrading, before the migration: its packs
  // (柔光风格 switched off, the lists of hidden and disabled blocks), its home page, its default 写作偏好 (an Agent's gallery new
  // reads them): noted as made (shared/made-defaults.mjs made.json), each gives way to the old workspace's (4b's sample of an old
  // user: the home page they had changed, 柔光风格 on and a hidden block were lost to Gallery's). Then what the user changed at
  // the new place since: it stays, the old one in the backup (柔光风格's switch, unchanged, still the old workspace's). Gallery's
  // own pack the old workspace holds as it is: nothing to merge.
  for (const changedHere of [false, true]) {
    const ctx = await scene();
    const { installOfficialPacks } = await import("../../src/shared/block-packs.mjs");
    const { makeDefaultHome } = await import("../../src/editor/home-page.mjs");
    const { listPreferenceDocuments } = await import("../../src/shared/preference-documents.mjs");
    const { layoutOf } = await import("../../src/shared/places.mjs");
    const { readMade } = await import("../../src/shared/made-defaults.mjs");
    const pinned = { GALLERY_NO_DEFAULT_HOME: process.env.GALLERY_NO_DEFAULT_HOME, GALLERY_NO_PACKS: process.env.GALLERY_NO_PACKS };
    delete process.env.GALLERY_NO_DEFAULT_HOME;
    delete process.env.GALLERY_NO_PACKS;
    try {
      assert.equal((await installOfficialPacks(ctx.internal)).did, "done");
      assert.equal((await makeDefaultHome(ctx.internal, { stateDirectory: layoutOf(ctx.internal).pageState })).did, "made");
      await listPreferenceDocuments();
    } finally {
      for (const [name, value] of Object.entries(pinned)) process.env[name] = value;
    }
    const made = readMade(ctx.data);
    assert.deepEqual(made.settings?.components, { packs: { "gallery-soft": { enabled: false } }, hidden: [], disabled: [] }, JSON.stringify(made));
    assert.ok(made.pages?.home && made.preferences?.["preferences/通用写作.md"], "the home page and the default 写作偏好 noted as made");
    const settingsFile = path.join(ctx.data, "settings.json");
    const settings = () => JSON.parse(readFileSync(settingsFile, "utf8"));
    const homeHtml = path.join(ctx.assets, "pages", "home", "page.html");
    const defaultPreference = path.join(ctx.assets, "preferences", "通用写作.md");
    assert.ok(existsSync(homeHtml) && existsSync(defaultPreference) && settings().components.packs["gallery-soft"].enabled === false);
    if (changedHere) {
      // The user's at the new place: the home page edited, a block hidden, the default 写作偏好 edited.
      await fs.appendFile(homeHtml, "\n<!-- 新位置上改过 -->\n");
      await write(settingsFile, `${JSON.stringify({ ...settings(), components: { ...settings().components, hidden: ["gallery/kanban"] } }, null, 2)}\n`);
      await fs.appendFile(defaultPreference, "\n新位置上加的一句。\n");
    }
    // The old workspace (the default folder): its home page changed, 柔光风格 on, a block hidden, its preferences.md of before the
    // preference files, the state of its home page, Gallery's own pack as the new place has it.
    const ws = path.join(ctx.root, "default");
    await small(ws);
    await write(path.join(ws, "gallery.json"), `${JSON.stringify({ ...WORKSPACE_MARK, components: { hidden: ["gallery/chart-view"], disabled: [], packs: { "gallery-soft": { enabled: true } } }, pages: { homeMade: true } }, null, 2)}\n`);
    await write(path.join(ws, "pages", "home", "page.html"), "<main><p>我改过的主页</p></main>\n");
    await write(path.join(ws, "pages", "home", "page.json"), `${JSON.stringify({ title: "主页", defaultCards: true })}\n`);
    await write(path.join(ws, ".gallery", "state", "pages", "home", "writes.jsonl"), `${JSON.stringify({ op: "old", by: "user" })}\n`);
    await write(path.join(ws, "preferences.md"), "# 写作偏好\n\n我的旧偏好。\n");
    await fs.cp(path.join(ctx.assets, "components", "gallery"), path.join(ws, "components", "gallery"), { recursive: true });
    const plan = await ctx.plan([]);
    const ops = plan.sources[0].globals.ops;
    const opOf = (key) => ops.find((op) => op.key === key);
    assert.equal(opOf("page:pages/home").action, changedHere ? "keep-new" : "replace", JSON.stringify(opOf("page:pages/home")));
    assert.equal(opOf("preferences:preferences.md").action, changedHere ? "aside" : "instead");
    assert.equal(opOf("component:components/gallery").action, "same", "Gallery's own pack, as the new place has it: nothing to merge");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const after = settings();
    assert.equal(after.components.packs["gallery-soft"].enabled, true, "柔光风格: the old workspace's (Gallery's switch never changed)");
    if (!changedHere) {
      assert.match(readFileSync(homeHtml, "utf8"), /我改过的主页/, "the old home page in the place of Gallery's");
      assert.equal(readFileSync(path.join(ctx.data, "pages", "home", "writes.jsonl"), "utf8"), `${JSON.stringify({ op: "old", by: "user" })}\n`, "its state the old one's");
      assert.deepEqual(after.components.hidden, ["gallery/chart-view"], "the hidden block: the old workspace's");
      assert.ok(!existsSync(defaultPreference), "Gallery's default 写作偏好 taken away");
      const mine = path.join(ctx.assets, "preferences", "项目报告写作.md");
      assert.match(readFileSync(mine, "utf8"), /我的旧偏好/);
      assert.deepEqual(after.preferences.order, ["preferences/项目报告写作.md"], JSON.stringify(after.preferences));
      assert.ok(!after.preferences.off.includes("preferences/项目报告写作.md"), "switched on");
      assert.deepEqual(done.result.preferences, [{ from: "preferences.md", to: mine, id: "preferences/项目报告写作.md", off: false }]);
      assert.ok(!done.result.backupOnly.some((each) => each.what === "page"), "nothing of the page in the backup alone");
      assert.equal(done.result.globals.find((each) => each.what === "page").did, "replaced");
    } else {
      assert.match(readFileSync(homeHtml, "utf8"), /新位置上改过/, "the home page the user changed: kept");
      assert.ok(done.result.backupOnly.some((each) => each.what === "page" && existsSync(path.join(each.path, "page.html"))), "the old one in the backup, listed");
      assert.deepEqual(after.components.hidden, ["gallery/kanban"], "the hidden blocks the user chose here: kept");
      assert.match(readFileSync(defaultPreference, "utf8"), /新位置上加的一句/, "the 写作偏好 the user changed: kept");
      assert.equal(done.result.preferences[0]?.off, true, "the old one beside it, switched off");
    }
    await ctx.close();
  }

  // ---------- 5a-0: the migration's own copies of what the old runtime held (legacy-ids.mjs, legacy-registry.mjs) ----------
  // The migration stands alone of the old runtime (there is none): its ids, the old registry and the lock names are its own, as
  // the old runtime made them. What of them Gallery still holds (the mark of a workspace, the default folder, the documents
  // folder: shared/places.mjs, server/default-folder.mjs) gives what the copy gives; the rest is held to what the old runtime
  // wrote, or the migration would not find the workspaces, the lists and the lock files of the users who have them.
  {
    const ctx = await scene();
    const legacyIds = await import("../../src/migrations/legacy-ids.mjs");
    const legacyRegistry = await import("../../src/migrations/legacy-registry.mjs");
    const places = await import("../../src/shared/places.mjs");
    const { withLock } = await import("../../src/shared/file-lock.mjs");
    const { oldLayoutOf: serverOldLayoutOf } = await import("../../src/server/default-folder.mjs");
    const { lockPath } = await import("../../src/migrations/run.mjs");

    // The ids and keys: a workspace's id ws-<six hex digits of its path's key>, the key lower-cased only on Windows, a mount's id
    // (the lock files' name) normalized as Unicode where a workspace's id is not.
    const roots = [path.join(ctx.root, "工作区"), path.join(ctx.root, "Work Space"), path.join(ctx.root, "a", "..", "MiXed"), path.join(ctx.root, "é"), path.join(ctx.root, "e\u0301"), "relative-dir"];
    for (const root of roots) {
      assert.match(legacyIds.mountIdOf(root), /^w[0-9a-f]{12}$/, `mount id of ${root}`);
      for (const platform of ["win32", "linux", "darwin"]) {
        assert.equal(legacyIds.workspaceKey(root, platform), platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root), `${platform} key of ${root}`);
        assert.match(legacyIds.workspaceId(root, platform), /^ws-[0-9a-f]{6}$/, `${platform} id of ${root}`);
      }
    }
    assert.equal(legacyIds.workspaceId(roots[0]), legacyIds.workspaceId(roots[0], process.platform));
    const upper = path.join(ctx.root, "WORK SPACE");
    assert.equal(legacyIds.workspaceId(roots[1], "win32"), legacyIds.workspaceId(upper, "win32"), "case told apart by no id on Windows");
    assert.notEqual(legacyIds.workspaceId(roots[1], "linux"), legacyIds.workspaceId(upper, "linux"), "case told apart on Linux");
    assert.equal(legacyIds.mountIdOf(roots[3]), legacyIds.mountIdOf(roots[4]), "a mount's id: the same name in either Unicode form");
    assert.notEqual(legacyIds.workspaceId(roots[3], "linux"), legacyIds.workspaceId(roots[4], "linux"), "a workspace's id: told apart");

    // The lock names: the files an old runtime held a workspace's documents by, <mount>-all and <mount>-<slug> (a hash for a name
    // past a lock file's usual, lockPath's); the one lock a migration and anything else of Gallery's takes (shared/file-lock.mjs)
    // is the very file, so each waits for the other.
    const slugs = ["alpha", "beta", "gamma-2", "长".repeat(60), "x".repeat(150), "季度", "with space", "a.b"];
    for (const root of roots.slice(0, 3)) {
      const { mount, keys } = legacyIds.lockKeysOf(root, slugs);
      assert.equal(mount, legacyIds.mountIdOf(root));
      assert.deepEqual(keys, [`${mount}-all`, ...slugs.map((slug) => `${mount}-${slug}`)]);
      for (const key of keys) assert.equal(path.dirname(lockPath(ctx.data, key)), path.join(ctx.data, "locks"), `the lock file of ${key.slice(0, 30)}`);
    }
    const file = lockPath(ctx.data, legacyIds.lockKeysOf(roots[0], slugs).keys[0]);
    let entered = false;
    let waiting = null;
    await legacyRegistry.withLock(file, async () => {
      waiting = withLock(file, async () => { entered = true; });
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(entered, false, "a holder of the shared lock waits for the lock the migration holds");
    });
    await waiting;
    assert.equal(entered, true);
    let migrationEntered = false;
    let migrationWaiting = null;
    await withLock(file, async () => {
      migrationWaiting = legacyRegistry.withLock(file, async () => { migrationEntered = true; });
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(migrationEntered, false, "the migration waits for the lock the shared one holds");
    });
    await migrationWaiting;
    assert.equal(migrationEntered, true);

    // The registry of workspaces: each root once (the latest `seen` of two spellings where the system tells case apart not), an
    // entry that is no absolute path left out (readRegistry also Gallery's own place in the data folder), one with no time at the beginning of time.
    const registryFile = path.join(ctx.data, "workspaces.json");
    const internal = path.join(ctx.data, "workspace");
    const written = [{ root: roots[0], seen: "2026-01-01T00:00:00.000Z" }, { root: roots[1], seen: "2026-01-02T00:00:00.000Z" }, { root: roots[0].toUpperCase(), seen: "2026-03-01T00:00:00.000Z" }, { root: internal, seen: "2026-01-01T00:00:00.000Z" }, { root: "not/absolute", seen: "2026-01-01T00:00:00.000Z" }, { root: roots[3] }];
    await write(registryFile, `${JSON.stringify({ version: 1, workspaces: written })}\n`);
    const caseless = process.platform === "win32";
    const read = legacyRegistry.readRegistry({ file: registryFile });
    assert.equal(read.version, 1);
    assert.deepEqual(read.workspaces.map((entry) => entry.root), caseless ? [roots[0], roots[1], roots[3]] : [roots[0], roots[1], roots[0].toUpperCase(), roots[3]]);
    assert.deepEqual(read.workspaces.map((entry) => entry.seen), [caseless ? "2026-03-01T00:00:00.000Z" : "2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z", ...(caseless ? [] : ["2026-03-01T00:00:00.000Z"]), "1970-01-01T00:00:00.000Z"]);
    const parsed = legacyRegistry.registryOf(readFileSync(registryFile, "utf8"));
    assert.deepEqual(parsed.workspaces.filter((entry) => !legacyRegistry.isInternalWorkspace(entry.root, { file: registryFile })), read.workspaces, "the file's text read the same, Gallery's own place apart");
    assert.equal(parsed.workspaces.length, read.workspaces.length + 1, "the text's reading leaves Gallery's own place in; readRegistry passes over it");
    assert.deepEqual(legacyRegistry.registryOf("{ not json"), { version: 1, workspaces: [] }, "a file that does not read: none");
    assert.equal(legacyRegistry.registryFile(), registryFile);
    assert.equal(legacyRegistry.isInternalWorkspace(internal, { file: registryFile }), true);
    assert.equal(legacyRegistry.isInternalWorkspace(roots[0], { file: registryFile }), false);
    const dropped = await legacyRegistry.updateRegistry((registry) => ({ ...registry, workspaces: registry.workspaces.filter((entry) => legacyIds.workspaceKey(entry.root) !== legacyIds.workspaceKey(roots[1])) }), { file: registryFile });
    assert.deepEqual(legacyRegistry.readRegistry({ file: registryFile }), dropped, "what the update wrote is what is read");
    assert.ok(!dropped.workspaces.some((entry) => legacyIds.workspaceKey(entry.root) === legacyIds.workspaceKey(roots[1])));
    assert.ok(!existsSync(`${registryFile}.lock`), "its lock let go");

    // The old workspace's mark, the old layout, the default folder: as Gallery's own (shared/places.mjs, server/default-folder.mjs)
    // read them.
    const marks = path.join(ctx.root, "marks");
    await write(path.join(marks, "ours", "gallery.json"), `${JSON.stringify(WORKSPACE_MARK)}\n`);
    await write(path.join(marks, "bom", "gallery.json"), `\uFEFF${JSON.stringify(WORKSPACE_MARK)}`);
    await write(path.join(marks, "other", "gallery.json"), `${JSON.stringify({ gallery: "something else" })}\n`);
    await write(path.join(marks, "broken", "gallery.json"), "{ not json");
    await write(path.join(marks, "docs", "a", "doc.html"), '<!doctype html><html><head><title>a</title></head><body><main class="doc-page"><p>x</p></main></body></html>');
    await write(path.join(marks, "docs", "a", "doc.json"), "{}");
    await write(path.join(marks, "docs", "b", "report.html"), '<!doctype html><html><head><title>b</title></head><body><main class="report-page"><p>x</p></main></body></html>');
    await write(path.join(marks, "docs", "b", "report.json"), "{}");
    await write(path.join(marks, "docs", "c", "doc.html"), "<p>an .html alone</p>");
    // A plain page beside a data file of its name (MF-16d): no old document, by the one rule, here as everywhere.
    await write(path.join(marks, "docs", "d", "report.html"), "<!doctype html><html><head><title>d</title></head><body><p>x</p></body></html>");
    await write(path.join(marks, "docs", "d", "report.json"), "{}");
    const expected = { ours: true, bom: true, other: false, broken: false, docs: false, missing: false };
    for (const name of ["ours", "bom", "other", "broken", "docs", "missing"]) {
      const folder = path.join(marks, name);
      assert.equal(legacyIds.oldWorkspaceAt(folder), expected[name], `oldWorkspaceAt ${name}`);
      assert.equal(legacyIds.oldWorkspaceAt(folder), places.oldWorkspaceAt(folder), `oldWorkspaceAt ${name}, as Gallery's own`);
      assert.deepEqual(legacyIds.markerAt(path.join(folder, "gallery.json")).ours, expected[name], `markerAt ${name}`);
      assert.deepEqual(legacyIds.oldLayoutOf(folder), serverOldLayoutOf(folder), `oldLayoutOf ${name}`);
    }
    assert.deepEqual(legacyIds.oldLayoutOf(path.join(marks, "ours")), { workspace: true, documents: 0 });
    assert.deepEqual(legacyIds.oldLayoutOf(path.join(marks, "docs")), { workspace: false, documents: 2 });
    assert.equal(legacyIds.oldLayoutOf(path.join(marks, "missing")), null);
    assert.deepEqual(legacyIds.markerOf(`${JSON.stringify(WORKSPACE_MARK)}`).ours, places.markerOf(`${JSON.stringify(WORKSPACE_MARK)}`).ours);
    for (const env of [{}, { GALLERY_DEFAULT_WORKSPACE: path.join(ctx.root, "named") }, { GALLERY_DEFAULT_FOLDER: path.join(ctx.root, "folder"), GALLERY_DEFAULT_WORKSPACE: path.join(ctx.root, "named") }]) {
      assert.equal(legacyIds.defaultFolderPath({ env, home: ctx.root, cwd: ctx.root }), places.defaultFolderPath({ env, home: ctx.root, cwd: ctx.root }));
    }
    assert.equal(legacyIds.defaultFolderPath({ env: { GALLERY_DEFAULT_WORKSPACE: path.join(ctx.root, "named") }, home: ctx.root, cwd: ctx.root }), path.join(ctx.root, "named"), "the old variable's folder");
    assert.equal(legacyIds.defaultFolderPath({ env: { GALLERY_DEFAULT_FOLDER: path.join(ctx.root, "folder"), GALLERY_DEFAULT_WORKSPACE: path.join(ctx.root, "named") }, home: ctx.root, cwd: ctx.root }), path.join(ctx.root, "folder"), "the new one first");
    // The documents folder, by system (the registry's Personal value, XDG's user-dirs.dirs), as Gallery's own reads it.
    const here = path.join(ctx.root, "docs-here");
    await fs.mkdir(here, { recursive: true });
    const cases = [
      { platform: "win32", home: "C:\\Users\\me", realHome: "C:\\Users\\me", readRegistry: () => "%USERPROFILE%\\Documents", env: { USERPROFILE: "C:\\Users\\me" }, exists: () => true },
      { platform: "win32", home: "C:\\Users\\me", realHome: "C:\\Users\\you", readRegistry: () => here, env: {}, exists: () => true },
      { platform: "win32", home: "C:\\Users\\me", realHome: "C:\\Users\\me", readRegistry: () => here, env: {}, exists: (folder) => folder === here },
      { platform: "win32", home: "C:\\Users\\me", realHome: "C:\\Users\\me", readRegistry: () => "%NOPE%\\x", env: {}, exists: () => true },
      { platform: "linux", home: "/home/me", env: {}, readText: () => `XDG_DOCUMENTS_DIR="$HOME/文档"\n`, exists: () => true },
      { platform: "linux", home: "/home/me", env: {}, readText: () => `XDG_DOCUMENTS_DIR="$HOME/"\n`, exists: () => true },
      { platform: "linux", home: "/home/me", env: {}, readText: () => { throw new Error("none"); } },
      { platform: "darwin", home: "/Users/me", env: {} },
    ];
    for (const options of cases) assert.equal(legacyIds.documentsFolder(options), places.documentsFolder(options), JSON.stringify(options));
    assert.equal(legacyIds.documentsFolder(cases[4]), path.join("/home/me", "文档"), "the folder XDG names");
    assert.equal(legacyIds.documentsFolder(cases[5]), path.join("/home/me", "Documents"), "XDG naming the home itself: Documents");
    assert.equal(legacyIds.documentsFolder(cases[7]), path.join("/Users/me", "Documents"));
    await ctx.close();
  }

  // ---------- 5a-0: the web links written as one Markdown file ----------
  // No web link: no file, nothing planned, nothing said.
  {
    const { planLines } = await import("../../src/cli/migrate.mjs");
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws, { links: false });
    const plan = await ctx.plan([ws]);
    assert.equal(plan.sources[0].weblinks, null);
    assert.ok(!planLines(plan).join("\n").includes("网页链接"), "nothing said of web links");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    await checkMigrated(ctx, ws, plan, { links: false });
    assert.deepEqual(done.result.weblinks, []);
    await ctx.close();
  }

  // With web links: the plan says where it writes and how many; the file is written once (a run again changes nothing), in the
  // old sidebar's order; a link that has no http address is left out, said.
  {
    const { planLines, resultLines } = await import("../../src/cli/migrate.mjs");
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws);
    const plan = await ctx.plan([ws]);
    const said = planLines(plan).join("\n");
    assert.match(said, /网页链接 2 条写成这个文件夹里的 网页链接\.md/, said);
    assert.match(said, /1 条没有可用的网址或读不出来，没写进去：bad/, said);
    assert.match(said, /原来的 link\.json（3 个）留在原处，备份里也有一份（3 个）/, said);
    assert.deepEqual(plan.sources[0].weblinks.items.map((item) => item.slug), ["site-b", "site-a"], "the old sidebar's order");
    assert.ok(plan.sources[0].weblinks.files.includes("site-a/link.json") && plan.backup.files > 0);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    await checkMigrated(ctx, ws, plan);
    assert.match(resultLines(done).join("\n"), /网页链接 2 条写成了 .*网页链接\.md/);
    const files = await fingerprint(ws);
    assert.equal((await ctx.run(plan.id)).status, "done");
    assert.deepEqual(await fingerprint(ws), files, "run again: nothing changed");
    await ctx.close();
  }

  // The name taken (a file of the user's at the root): a number, the user's file untouched. Taken after the plan: paused, nothing
  // written over it, nothing of the old workspace taken away.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws);
    await write(path.join(ws, "网页链接.md"), "# 用户自己的\n");
    const plan = await ctx.plan([ws]);
    assert.equal(plan.sources[0].weblinks.name, "网页链接 2.md");
    assert.equal(plan.sources[0].weblinks.numbered, true);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.equal(readFileSync(path.join(ws, "网页链接.md"), "utf8"), "# 用户自己的\n", "the user's file untouched");
    assert.deepEqual(markdownLinks(readFileSync(path.join(ws, "网页链接 2.md"), "utf8")), EXPECTED_LINKS);
    await ctx.close();

    const late = await scene();
    const wsLate = path.join(late.root, "ws");
    await oldWorkspace(wsLate);
    const planned = await late.plan([wsLate]);
    assert.equal(planned.sources[0].weblinks.name, "网页链接.md");
    await write(path.join(wsLate, "网页链接.md"), "# 计划之后才放进来的\n");
    const paused = await late.run(planned.id);
    assert.equal(paused.status, "paused");
    assert.equal(paused.reason.code, "taken", JSON.stringify(paused.reason));
    assert.equal(readFileSync(path.join(wsLate, "网页链接.md"), "utf8"), "# 计划之后才放进来的\n", "never written over");
    assert.ok(existsSync(path.join(wsLate, "gallery.json")) && existsSync(path.join(wsLate, "alpha", "doc.html")), "nothing of the old workspace taken away");
    await late.close();
  }

  // The words follow the file language: English at an English system.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws);
    const language = process.env.GALLERY_LANGUAGE;
    process.env.GALLERY_LANGUAGE = "en";
    let plan = null;
    try {
      plan = await ctx.plan([ws]);
    } finally {
      process.env.GALLERY_LANGUAGE = language;
    }
    assert.equal(plan.sources[0].weblinks.name, "Web links.md");
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const text = readFileSync(path.join(ws, "Web links.md"), "utf8");
    assert.ok(text.startsWith("# Web links\n\n"), text);
    assert.deepEqual(markdownLinks(text), EXPECTED_LINKS);
    await ctx.close();
  }

  // Only links that do not read (no address, an address of another scheme, not JSON, a folder holding something else too): no
  // file written, said, every link.json still copied to the backup.
  {
    const { planLines } = await import("../../src/cli/migrate.mjs");
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await small(ws);
    await write(path.join(ws, "bad", "link.json"), `${JSON.stringify({ url: "file:///etc/passwd", title: "文件" })}\n`);
    await write(path.join(ws, "broken", "link.json"), "{ not json");
    await write(path.join(ws, "empty", "link.json"), `${JSON.stringify({ url: "", title: "" })}\n`);
    const plan = await ctx.plan([ws]);
    assert.equal(plan.sources[0].weblinks.name, null);
    assert.deepEqual(plan.sources[0].weblinks.skipped.map((each) => each.why).sort(), ["no-url", "no-url", "unreadable"]);
    assert.match(planLines(plan).join("\n"), /网页链接条目 3 个都没有可用的网址（或读不出来），没有写成文件/);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    assert.ok(!existsSync(path.join(ws, "网页链接.md")), "no file");
    assert.deepEqual(done.result.weblinks, []);
    for (const slug of ["bad", "broken", "empty"]) assert.ok(existsSync(path.join(done.backup.root, "files", "0", slug, "link.json")), `${slug}/link.json in the backup`);
    await ctx.close();
  }

  // A link.json written after the plan: the plan is out of date (the Markdown made of it too): paused, nothing taken away. A link
  // whose title is missing is listed by its address's host.
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await oldWorkspace(ws);
    await write(path.join(ws, "untitled", "link.json"), `${JSON.stringify({ url: "https://docs.example.org/guide" })}\n`);
    const plan = await ctx.plan([ws]);
    assert.equal(plan.sources[0].weblinks.items.find((item) => item.slug === "untitled").title, "docs.example.org");
    await write(path.join(ws, "site-a", "link.json"), `${JSON.stringify({ url: "https://example.net/", title: "后来改的" })}\n`);
    const paused = await ctx.run(plan.id);
    assert.equal(paused.status, "paused");
    assert.equal(paused.reason.code, "changed", JSON.stringify(paused.reason));
    assert.ok(!existsSync(path.join(ws, "网页链接.md")) && existsSync(path.join(ws, "gallery.json")), "nothing done");
    const again = await ctx.plan([ws]);
    assert.equal((await ctx.run(again.id)).status, "done");
    assert.ok(readFileSync(path.join(ws, "网页链接.md"), "utf8").includes("后来改的"));
    await ctx.close();
  }

  // The Markdown reads back as written, whatever the characters in a title or an address ([ ] ( ) | and the rest that is syntax).
  {
    const { weblinksMarkdown } = await import("../../src/migrations/weblinks.mjs");
    const titles = ["a [b] (c) | d", "*x* _y_ `z`", "<b>bold</b> & &amp; &copy;", "a\\b \\* \\[", "$x$ ~~y~~", "![img](x)", "# not a heading", "1. not a list", "[ref]: http://x", "- item", "<https://auto.link>", "line1\nline2\t  tab", "  padded  ", "http://naked.url/x", "[[wiki]] [^1] ==hl== ^[fn]", "snake_case_name and 2 * 3 * 4", "()[]|"];
    const urls = ["https://a.com/x(y)", "https://a.com/x)y(z", "https://a.com/(((", "https://a.com/?a=1&b=2", "https://a.com/a b", "https://a.com/[x]|y", "https://a.com/?q=[1]|(2)", "https://a.com/%28%29", "https://a.com/x\\y", "https://例子.com/路径?查询=值"].map((url) => new URL(url).href);
    for (const language of ["zh", "en"]) {
      const items = titles.flatMap((title) => urls.map((url) => ({ title, url })));
      const text = weblinksMarkdown(items, language);
      const found = markdownLinks(text);
      assert.equal(found.length, items.length, `${language}: every item one link`);
      for (const [at, item] of items.entries()) assert.deepEqual(found[at], { text: item.title.replace(/\s+/g, " ").trim(), url: item.url }, `${language}: ${JSON.stringify(item)} → ${text.split("\n")[2 + at]}`);
      // Nothing but a heading and the list: each line one item of it.
      const blocks = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }).children;
      assert.deepEqual(blocks.map((block) => block.type), ["heading", "list"]);
      assert.equal(blocks[1].children.length, items.length);
    }
  }

  // ---------- 5a-0, the re-review of 4a-2: what a replaced home page takes from the new place is kept, never deleted ----------
  // Three findings of its low-level review (src/migrations/globals.mjs), each checked in the two directions: the case as the old
  // code lost something, and what the fix keeps.
  {
    const { installOfficialPacks } = await import("../../src/shared/block-packs.mjs");
    const { makeDefaultHome } = await import("../../src/editor/home-page.mjs");
    const { listPreferenceDocuments } = await import("../../src/shared/preference-documents.mjs");
    const { layoutOf } = await import("../../src/shared/places.mjs");
    const pinned = { GALLERY_NO_DEFAULT_HOME: process.env.GALLERY_NO_DEFAULT_HOME, GALLERY_NO_PACKS: process.env.GALLERY_NO_PACKS };
    // The new place as an old user's first start leaves it (the home page and the default 写作偏好 made and noted), and the old
    // workspace (the default folder) with a home page of its own.
    const made = async () => {
      const ctx = await scene();
      delete process.env.GALLERY_NO_DEFAULT_HOME;
      delete process.env.GALLERY_NO_PACKS;
      try {
        assert.equal((await installOfficialPacks(ctx.internal)).did, "done");
        assert.equal((await makeDefaultHome(ctx.internal, { stateDirectory: layoutOf(ctx.internal).pageState })).did, "made");
        await listPreferenceDocuments();
      } finally {
        for (const [name, value] of Object.entries(pinned)) process.env[name] = value;
      }
      const ws = path.join(ctx.root, "default");
      await small(ws);
      await write(path.join(ws, "gallery.json"), `${JSON.stringify({ ...WORKSPACE_MARK, pages: { homeMade: true } }, null, 2)}\n`);
      await write(path.join(ws, "pages", "home", "page.html"), "<main><p>旧工作区的主页</p></main>\n");
      await write(path.join(ws, "pages", "home", "page.json"), `${JSON.stringify({ title: "主页", defaultCards: true })}\n`);
      return { ctx, ws, homeDir: path.join(ctx.assets, "pages", "home"), stateDir: path.join(ctx.data, "pages", "home") };
    };
    const everywhere = async (dir, words) => {
      const found = [];
      const walk = async (at) => {
        for (const entry of await fs.readdir(at, { withFileTypes: true }).catch(() => [])) {
          const full = path.join(at, entry.name);
          if (entry.isDirectory()) await walk(full);
          else if ((await fs.readFile(full, "utf8").catch(() => "")).includes(words)) found.push(path.relative(dir, full).split(path.sep).join("/"));
        }
      };
      await walk(dir);
      return found;
    };

    // (a) A version the user wrote and took back (the page's own folder as it was made: only its state differs, which the digest
    // never saw): the page replaced, the state moved into the backup and listed, never deleted.
    {
      const { ctx, stateDir, homeDir } = await made();
      await write(path.join(stateDir, "000001765000000-0001.html"), "<main><p>用户写过、又撤回的一版</p></main>\n");
      await fs.appendFile(path.join(stateDir, "writes.jsonl"), `${JSON.stringify({ at: 1, op: "edit", by: "page" })}\n`);
      const plan = await ctx.plan([]);
      assert.equal(plan.sources[0].globals.ops.find((op) => op.key === "page:pages/home").action, "replace");
      const done = await ctx.run(plan.id);
      assert.equal(done.status, "done", done.reason?.message);
      assert.match(readFileSync(path.join(homeDir, "page.html"), "utf8"), /旧工作区的主页/, "the old page in the place of Gallery's");
      assert.ok(!existsSync(path.join(stateDir, "000001765000000-0001.html")), "its state is the old workspace's now (none): the made one is out of the way");
      const kept = done.result.backupOnly.filter((each) => each.what === "replaced-state");
      assert.equal(kept.length, 1, JSON.stringify(done.result.backupOnly));
      assert.equal(kept[0].kept, stateDir);
      assert.ok(kept[0].path.startsWith(path.join(done.backup.root, "replaced")), kept[0].path);
      assert.deepEqual((await everywhere(ctx.root, "用户写过、又撤回的一版")).map((file) => file.split("/").slice(-3).join("/")), ["home/000001765000000-0001.html"].map((file) => `page-state/${file}`), "kept in the backup alone");
      assert.ok(existsSync(path.join(kept[0].path, "writes.jsonl")), "its writes kept too");
      const { backupOnlyLines } = await import("../../src/cli/migrate.mjs");
      assert.match(backupOnlyLines(kept).join("\n"), /被换掉的页面的版本和写入记录/);
      assert.equal(backupOnlyOf(done).length, done.result.backupOnly.length);
      // The card counts it among what the backup alone holds (the 清理 sentence's), not among what it says: it goes with the page
      // replaced (card.mjs quietOnCard); gallery migrate --status says it under 不用告诉用户的.
      const { cardOf, quietOnCard } = await import("../../src/migrations/card.mjs");
      assert.ok(quietOnCard(kept[0]));
      assert.equal(cardOf(done).result.backupOnly, done.result.backupOnly.length);
      assert.equal(cardOf(done).result.backupOnlyShown, done.result.backupOnly.filter((each) => !quietOnCard(each)).length);
      const { resultLines } = await import("../../src/cli/migrate.mjs");
      assert.match(resultLines(done).join("\n"), /不用告诉用户的（\d+ 项[^\n]*\n(  [^\n]*\n)*  [^\n]*被换掉的页面的版本和写入记录/);
      await ctx.close();
    }
    // The old state of the old workspace is there: nothing of Gallery's own state is left to keep when the folders are the same.
    {
      const { ctx, ws, stateDir } = await made();
      await write(path.join(ws, ".gallery", "state", "pages", "home", "writes.jsonl"), `${JSON.stringify({ op: "old", by: "user" })}\n`);
      const plan = await ctx.plan([]);
      const done = await ctx.run(plan.id);
      assert.equal(done.status, "done", done.reason?.message);
      assert.equal(readFileSync(path.join(stateDir, "writes.jsonl"), "utf8"), `${JSON.stringify({ op: "old", by: "user" })}\n`, "the old state in place");
      assert.ok(done.result.backupOnly.some((each) => each.what === "replaced-state"), "Gallery's own made state kept in the backup beside it");
      await ctx.close();
    }

    // (b) A write landing in the home page's folder right after its digest was judged (the page service's, a card's edit): never
    // deleted with the folder. The folder is moved aside and judged there: not as it was made, it is put back, `kept-new`.
    {
      const { ctx, homeDir } = await made();
      const plan = await ctx.plan([]);
      let hit = 0;
      const io = { ...defaultIo, rename: async (from, to) => {
        if (!hit && path.resolve(from) === path.resolve(homeDir) && to.includes(".made.migrating-")) {
          hit++;
          await fs.appendFile(path.join(homeDir, "page.html"), "<!-- 用户刚在主页上写的 -->\n");
        }
        return defaultIo.rename(from, to);
      } };
      const done = await ctx.run(plan.id, { io });
      assert.equal(hit, 1, "the write landed");
      assert.equal(done.status, "done", done.reason?.message);
      assert.match(readFileSync(path.join(homeDir, "page.html"), "utf8"), /用户刚在主页上写的/, "the user's write is still the page's");
      assert.equal(done.result.globals.find((each) => each.what === "page").did, "kept-new");
      assert.ok(done.result.backupOnly.some((each) => each.what === "page" && existsSync(path.join(each.path, "page.html"))), "the old page in the backup alone, listed");
      assert.ok(!readdirSync(path.dirname(homeDir)).some((name) => name.includes(".made.migrating-")), "no folder moved aside left");
      await ctx.close();
    }
    // The folder as it was made, written to by nobody: taken away as before (the page can be made again), nothing of it kept.
    {
      const { ctx, homeDir } = await made();
      const plan = await ctx.plan([]);
      const done = await ctx.run(plan.id);
      assert.equal(done.result.globals.find((each) => each.what === "page").did, "replaced");
      assert.match(readFileSync(path.join(homeDir, "page.html"), "utf8"), /旧工作区的主页/);
      assert.ok(!done.result.backupOnly.some((each) => each.what === "replaced-page"));
      await ctx.close();
    }
    // The place made anew in the moment between (a write after the folder was moved aside, the page service making its folder
    // again): the folder moved aside, not as made, cannot go back: it is kept in the backup, listed.
    {
      const { ctx, homeDir } = await made();
      const plan = await ctx.plan([]);
      let moved = 0;
      let back = 0;
      const io = { ...defaultIo, rename: async (from, to) => {
        // Not as made: the user wrote right before the move.
        if (!moved && path.resolve(from) === path.resolve(homeDir) && to.includes(".made.migrating-")) {
          moved++;
          await fs.appendFile(path.join(homeDir, "page.html"), "<!-- 用户刚写的 -->\n");
        }
        // The page service made its folder again before the one moved aside could go back.
        if (!back && path.resolve(from).includes(".made.migrating-") && path.resolve(to) === path.resolve(homeDir)) {
          back++;
          await write(path.join(homeDir, "page.html"), "<main><p>页面服务在这一刻又建了它</p></main>\n");
          throw Object.assign(new Error("exists"), { code: "ENOTEMPTY" });
        }
        return defaultIo.rename(from, to);
      } };
      const done = await ctx.run(plan.id, { io });
      assert.equal(moved + back, 2, "both happened");
      assert.equal(done.status, "done", done.reason?.message);
      assert.match(readFileSync(path.join(homeDir, "page.html"), "utf8"), /页面服务在这一刻又建了它/, "the page made anew stays");
      const kept = done.result.backupOnly.find((each) => each.what === "replaced-page");
      assert.ok(kept && readFileSync(path.join(kept.path, "page.html"), "utf8").includes("用户刚写的"), "the user's write kept in the backup");
      await ctx.close();
    }

    // (c) A default 写作偏好 that cannot be read (a folder where its file was: EISDIR; any read error but ENOENT): not known to be
    // gone, so it stays in `order` and `off` as they were; one that is not there at all (ENOENT: taken away before) goes.
    for (const unreadable of [false, true]) {
      const ctx = await scene();
      delete process.env.GALLERY_NO_DEFAULT_HOME;
      delete process.env.GALLERY_NO_PACKS;
      try {
        await installOfficialPacks(ctx.internal);
        await listPreferenceDocuments();
      } finally {
        for (const [name, value] of Object.entries(pinned)) process.env[name] = value;
      }
      const settingsFile = path.join(ctx.data, "settings.json");
      const defaultPreference = path.join(ctx.assets, "preferences", "通用写作.md");
      assert.ok(existsSync(defaultPreference));
      const before = JSON.parse(readFileSync(settingsFile, "utf8")).preferences;
      assert.deepEqual(before.order, ["preferences/通用写作.md"], JSON.stringify(before));
      const ws = path.join(ctx.root, "default");
      await small(ws);
      await write(path.join(ws, "preferences.md"), "# 写作偏好\n\n我的旧偏好。\n");
      const plan = await ctx.plan([]);
      assert.equal(plan.sources[0].globals.ops.find((op) => op.key === "preferences:preferences.md").action, "instead");
      // Between the plan and the run the default file becomes unreadable (a folder in its place) or is taken away.
      await fs.rm(defaultPreference, { force: true });
      if (unreadable) await fs.mkdir(defaultPreference);
      const done = await ctx.run(plan.id);
      assert.equal(done.status, "done", done.reason?.message);
      const after = JSON.parse(readFileSync(settingsFile, "utf8")).preferences;
      if (unreadable) {
        assert.deepEqual(after.order, ["preferences/通用写作.md", "preferences/项目报告写作.md"], `an unreadable one stays in the order: ${JSON.stringify(after)}`);
        assert.ok(after.off.includes("preferences/项目报告写作.md"), "the old one beside it, switched off (nothing of Gallery's taken away)");
        assert.ok(statSync(defaultPreference).isDirectory(), "what could not be read is left as it is");
      } else {
        assert.deepEqual(after.order, ["preferences/项目报告写作.md"], `one taken away before goes from the order: ${JSON.stringify(after)}`);
        assert.ok(!after.off.includes("preferences/项目报告写作.md"), "switched on in its place");
      }
      await ctx.close();
    }
  }

  // The look (5a-G, 5a-Z2's finding): a document whose doc.json chose the default (size "default", font "sans") where the look
  // every document showed was otherwise (appearance.json of the data folder: serif, large) keeps it (gallery:look font=sans;size=default:
  // left out, as before, the serif and the large showed through after); one that chose nothing writes nothing. With no
  // appearance.json, the workspace's own look (gallery.json's, which goes) is written under each document's own choices.
  for (const chosen of [true, false]) {
    const ctx = await scene();
    const ws = path.join(ctx.root, "looks");
    await write(path.join(ws, "gallery.json"), `${JSON.stringify({ gallery: "workspace", version: 1, look: { font: "serif", spacing: "loose" } }, null, 2)}\n`);
    await write(path.join(ws, "a", "doc.html"), oldHtml("a", "选了默认", `    <p>正文</p>`));
    await write(path.join(ws, "a", "doc.json"), `${JSON.stringify({ title: "选了默认", type: "report", look: { size: "default", font: "sans" } }, null, 2)}\n`);
    await write(path.join(ws, "b", "doc.html"), oldHtml("b", "没选", `    <p>正文</p>`));
    await write(path.join(ws, "b", "doc.json"), `${JSON.stringify({ title: "没选", type: "report" }, null, 2)}\n`);
    if (chosen) await write(path.join(ctx.data, "appearance.json"), `${JSON.stringify({ look: { font: "serif", size: "large" } })}\n`);
    const plan = await ctx.plan([ws]);
    const done = await ctx.run(plan.id);
    assert.equal(done.status, "done", done.reason?.message);
    const authorLook = (name) => headOf(readFileSync(path.join(ws, name), "utf8")).look;
    if (chosen) {
      assert.deepEqual(authorLook("选了默认.html"), { font: "sans", size: "default" }, "the defaults it chose, written");
      assert.deepEqual(authorLook("没选.html"), {}, "nothing chosen, nothing written: the look every document shows");
    } else {
      assert.deepEqual(authorLook("选了默认.html"), { font: "sans", spacing: "loose", size: "default" }, "the workspace's look under its own");
      assert.deepEqual(authorLook("没选.html"), { font: "serif", spacing: "loose" }, "the workspace's look");
    }
    await ctx.close();
  }

  // A run's hold judged by its beat, not its process's number alone (5a-G; store.mjs HOLD_BEAT, runHeld): a claim, a command's
  // lease or a running record's owner naming a process that runs (here a child of this one, as another program given that
  // number after a restart would) holds only while its file was touched in the last HOLD_HUNG ms; one without `beat` by its
  // process alone, as before. The holder touches its own.
  {
    const { spawn } = await import("node:child_process");
    const store = await import("../../src/migrations/store.mjs");
    const { cardOf } = await import("../../src/migrations/card.mjs");
    const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    await new Promise((resolve, reject) => other.once("spawn", resolve).once("error", reject));
    const long = new Date(Date.now() - 2 * store.HOLD_HUNG);
    const age = async (file, at) => fs.utimes(file, at, at);
    try {
      const ctx = await scene();
      const ws = path.join(ctx.root, "held");
      const made = async () => {
        await write(path.join(ws, "gallery.json"), `${JSON.stringify({ gallery: "workspace", version: 1 }, null, 2)}\n`);
        await write(path.join(ws, "a", "doc.html"), oldHtml("a", "一篇", `    <p>正文</p>`));
        await write(path.join(ws, "a", "doc.json"), `${JSON.stringify({ title: "一篇", type: "report" }, null, 2)}\n`);
      };
      await made();
      const plan = await ctx.plan([ws]);
      const claim = path.join(store.workFolder(ctx.data, plan.id), "run.lock");
      const claimOf = async (fields, at = new Date()) => {
        await write(claim, `${JSON.stringify({ pid: other.pid, nonce: "n0", at: new Date().toISOString(), ...fields })}\n`);
        await age(claim, at);
      };
      // runHeld and the card: a beat touched now holds, one untouched for long does not, one of no beat by its process.
      const running = { ...(await readMigration(ctx.data, plan.id)), status: "running", owner: { pid: other.pid, nonce: "n0", via: "command" } };
      await claimOf({ beat: store.HOLD_BEAT });
      assert.equal(store.runHeld(ctx.data, plan.id), true, "touched now: held");
      assert.equal(cardOf(running).owner.alive, true);
      await age(claim, long);
      assert.equal(store.runHeld(ctx.data, plan.id), false, "its process runs, its claim untouched for long: nobody's");
      assert.equal(cardOf(running).owner.alive, false, "the card: its run stopped");
      await claimOf({}, long);
      assert.equal(store.runHeld(ctx.data, plan.id), true, "no beat: its process alone, as before");
      await fs.rm(claim);
      assert.equal(store.runHeld(ctx.data, plan.id), false, "no claim: no run");
      // The run: a running record of the other process whose claim is fresh is busy; untouched for long, run (the claim taken over).
      await store.writeMigration(ctx.data, running);
      await claimOf({ beat: store.HOLD_BEAT });
      await assert.rejects(ctx.run(plan.id), (error) => error.code === "BUSY", "a fresh claim of a running process: busy");
      await store.writeMigration(ctx.data, { ...running, status: "planned", owner: null });
      await assert.rejects(ctx.run(plan.id), (error) => error.code === "BUSY", "claimRun's own judge: busy");
      // recoverMigrations: a run whose claim is untouched for long is gone on with (paused interrupted before its commit).
      await store.writeMigration(ctx.data, running);
      assert.deepEqual(await recoverMigrations({ data: ctx.data, files: ctx.files, states: ctx.states, internal: ctx.internal }, [await readMigration(ctx.data, plan.id)]), [], "fresh: left to its process");
      await age(claim, long);
      assert.deepEqual(await recoverMigrations({ data: ctx.data, files: ctx.files, states: ctx.states, internal: ctx.internal }, [await readMigration(ctx.data, plan.id)]), [{ id: plan.id, status: "paused" }], "untouched for long: its process gone");
      // A command's lease of the data folder (kind migration) of a process that runs: fresh, the commit waits for it (paused
      // server); untouched for long, taken away and the run done, its own claim and lease gone after.
      const lease = path.join(ctx.data, "server.lock");
      await write(lease, `${JSON.stringify({ pid: other.pid, port: null, kind: "migration", nonce: "l0", started: new Date().toISOString(), beat: store.HOLD_BEAT })}\n`);
      const waited = await ctx.run(plan.id);
      assert.equal(waited.status, "paused");
      assert.equal(waited.reason.code, "server", JSON.stringify(waited.reason));
      await age(lease, long);
      const done = await ctx.run(plan.id);
      assert.equal(done.status, "done", JSON.stringify(done.reason));
      assert.equal(existsSync(lease) || existsSync(claim), false, "its own lease and claim let go");
      // The holder touches its claim while it holds it.
      const id = "m-20260101t000000z-beef";
      const release = await store.claimRun(ctx.data, id, "mine");
      const own = path.join(store.workFolder(ctx.data, id), "run.lock");
      assert.equal(JSON.parse(readFileSync(own, "utf8")).beat, store.HOLD_BEAT);
      await age(own, long);
      await new Promise((resolve) => setTimeout(resolve, store.HOLD_BEAT + 600));
      assert.ok(Date.now() - statSync(own).mtimeMs < store.HOLD_BEAT + 600, "touched again");
      assert.equal(store.runHeld(ctx.data, id), true, "a claim of this process's own: held");
      await release();
      assert.equal(existsSync(own), false);
      await ctx.close();
    } finally {
      other.kill();
    }
  }

  // stopServer never ends a server in the middle of a migration's commit (here: this process, said instead).
  {
    const ctx = await scene();
    const { stopServer } = await import("../../src/shared/preview-server.mjs");
    const id = "m-20260101t000000z-abcd";
    await write(path.join(ctx.data, "migrations", `${id}.json`), `${JSON.stringify({ kind: "gallery-migration", id, status: "running", step: "commit", owner: { pid: process.pid } })}\n`);
    const said = await stopServer({ port: 1, pid: process.pid, token: "x" }, { wait: 50, force: false, migrationWait: 300 });
    assert.equal(said.reason, "migrating");
    await ctx.close();
  }

  console.log("migrate: ok");
} finally {
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true }).catch(() => {});
}
