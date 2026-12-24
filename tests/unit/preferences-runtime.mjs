import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { recordsOnDisk } from "../registry-records.mjs";
import { execFileSync } from "node:child_process";
import { JSDOM } from "jsdom";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { instrument } from "../../src/editor/source.mjs";

// 写作偏好's page (5a-E; src/server/preferences-runtime.mjs, docs/workbench.md "Writing preferences"): the dialog's page edits
// the preference's own file, ~/.gallery/preferences/<名字>.md; a fixed project id, none of
// the FolderRegistry's or the main FileRegistry's; no review; a rename keeps the page on its file; and it reads and writes
// the preference files and the pictures beside them alone (a route of no preference's page, a path out of the folder, a
// junction, a hard link: refused); the folder made again at its path is mounted afresh.

const { changePreferenceDocuments, listPreferenceDocuments, preferencesFolder } = await import("../../src/shared/preference-documents.mjs");
const { createPreferencesRuntime, preferencesDataDirectory } = await import("../../src/server/preferences-runtime.mjs");
const { PREFERENCES_PROJECT, preferencePage } = await import("../../src/shared/writing-preferences.mjs");
const { dataDirectory, globalPlaces } = await import("../../src/shared/gallery-paths.mjs");
const { isFolderId } = await import("../../src/core/ids.mjs");
const { isFolderId: isFolderProject } = await import("../../src/shared/project-id.mjs");
const { readFolders } = await import("../../src/shared/folders.mjs");
const { withOutlineLock } = await import("../../src/shared/outline.mjs");

assert.ok(isFolderProject(PREFERENCES_PROJECT) && isFolderId(PREFERENCES_PROJECT.slice(3)), "a folder id's shape, canonical");
assert.equal(preferencePage("preferences/通用写作.md"), `/~${PREFERENCES_PROJECT}/preference?id=preferences%2F%E9%80%9A%E7%94%A8%E5%86%99%E4%BD%9C.md&solo`);

const TOKEN = "c".repeat(32);
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
const items = await listPreferenceDocuments();
const folder = preferencesFolder();
assert.equal(folder, globalPlaces().preferences, "the asset folder's preferences/");
const first = items[0];
const fileOf = (id) => path.join(folder, path.basename(id));

const runtime = createPreferencesRuntime({ data: dataDirectory(), token: TOKEN, watch: false, logger: { warn() {}, info() {} } });
const server = http.createServer(async (request, response) => {
  if (!(await runtime.handle(request, response))) { response.statusCode = 418; response.end(); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const base = `/~${PREFERENCES_PROJECT}`;
const get = (route, init = {}) => fetch(`${origin}${route}`, { redirect: "manual", ...init });
const post = (route, body, token = TOKEN) => fetch(`${origin}${base}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });

// ---------- the page of a preference: by its file id ----------
assert.equal((await get("/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/x.html")).status, 418, "another project's: not its own");
const asked = await get(preferencePage(first.id));
assert.equal(asked.status, 302);
const [, docId] = /^\/~fp-gallerywritingpreferencesa\/generated\/([a-z2-7]{26})\.html\?solo$/.exec(asked.headers.get("location")) ?? [];
assert.ok(docId, asked.headers.get("location"));
const page = await (await get(asked.headers.get("location"))).text();
assert.match(page, new RegExp(`<h1 class="doc-title"[^>]*>[^<]*${first.name}`), "the preference's heading its big title");
assert.equal((await get(`${base}/preference?id=preferences%2F..%2Fsecret.md`)).status, 404, "no other path");
assert.equal((await get(`${base}/preference?id=${encodeURIComponent("preferences/没有这份.md")}`)).status, 404, "no preference of that name");

// None of the FolderRegistry's, none of the main FileRegistry's: its own, in <data>/writing-preferences/.
assert.ok(!readFolders().folders.some((entry) => entry.id === PREFERENCES_PROJECT.slice(3)), "never registered");
assert.ok((await fs.readdir(preferencesDataDirectory(dataDirectory()))).length > 0, "what it keeps in its own data folder");

// ---------- a commit of its page writes the .md itself ----------
const engine = runtime.mounted().edits();
async function opened(slug) {
  const report = await engine.read(slug);
  const { html, map } = instrument(report.text);
  map.profile = "markdown";
  engine.opened(report.text);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  return { document, map, commits, known: report.version };
}
await fs.writeFile(fileOf(first.id), `# ${first.name}\n\n先写结论。\n`);
await runtime.mounted().noticed([path.basename(first.id)]);
const edited = await opened(docId);
[...edited.document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes("先写结论")).innerHTML = "先写结论，再写依据。";
const built = edited.commits.build();
assert.equal((await post("/__gallery/edit/commit", { slug: docId, opening: edited.map.version, known: edited.known, ...built.request }, "d".repeat(32))).status, 403, "the server's token alone");
const answer = await (await post("/__gallery/edit/commit", { slug: docId, opening: edited.map.version, known: edited.known, ...built.request })).json();
assert.equal(answer.ok, true, JSON.stringify(answer));
assert.equal(await fs.readFile(fileOf(first.id), "utf8"), `# ${first.name}\n\n先写结论，再写依据。\n`, "the .md changed in that paragraph");
const [, review] = await engine.changesAction({ slug: docId, action: "read" });
assert.equal(review.pending, false, "no review");
await fs.writeFile(fileOf(first.id), `# ${first.name}\n\n先写结论，再写依据。\n\nAgent 加的一句。\n`);
await runtime.mounted().noticed([path.basename(first.id)]);
const [, after] = await engine.changesAction({ slug: docId, action: "read" });
assert.equal(after.pending, false, "another program's write under no review either");
// None of it on the 编辑热力图 (createFolderRuntime's recordEdits false): neither its page served, its commit nor another
// program's write is seen or counted, in its own data folder or the main one (5a-I: the folders' test of it opened a folder of
// its own with that option, never this runtime).
{
  const { sharedActivity } = await import("../../src/workbench/activity.mjs");
  await new Promise((resolve) => setTimeout(resolve, 500)); // the announcement of the write (120ms) and what would record it
  for (const where of [preferencesDataDirectory(dataDirectory()), dataDirectory()]) {
    const kept = sharedActivity({ data: where });
    await kept.load();
    assert.equal(kept.seen(docId), null, `写作偏好's page recorded nowhere (${where})`);
  }
}

// ---------- a rename: the same file, the same page ----------
const listed = (await listPreferenceDocuments()).find((item) => item.id === first.id);
const renamed = await changePreferenceDocuments({ action: "rename", id: first.id, name: "改过的名字", revision: listed.revision });
assert.equal(renamed.selected, "preferences/改过的名字.md");
assert.equal(await fs.readFile(path.join(folder, "改过的名字.md"), "utf8"), "# 改过的名字\n\n先写结论，再写依据。\n\nAgent 加的一句。\n", "its heading the new name's, the rest as it was");
assert.equal((await fs.lstat(path.join(folder, "改过的名字.md"))).nlink, 1, "one name of it left");
const again = await get(preferencePage(renamed.selected));
assert.equal(again.headers.get("location"), asked.headers.get("location"), "the page of the renamed file the same: its file id kept");
await changePreferenceDocuments({ action: "create", name: "第二份" });
const fresh = (await listPreferenceDocuments()).find((item) => item.id === renamed.selected);
await assert.rejects(changePreferenceDocuments({ action: "rename", id: fresh.id, name: "第二份", revision: fresh.revision }), /已有同名的写作偏好/, "never over another preference");
assert.ok(await fs.stat(path.join(folder, "改过的名字.md")), "and the file left where it was");
// Its page asked for while the file is between a rename's two names (in the writers' lock: linked, the old name dropped, the
// runtime told): answered once that is done, not "missing" (the dialog's page of a new preference, renamed as it loads).
let during = null;
const moveAs = async (from, to, ask) => withOutlineLock(async () => {
  await fs.link(path.join(folder, from), path.join(folder, to));
  if (ask) during = get(asked.headers.get("location"));
  await new Promise((resolve) => setTimeout(resolve, 150));
  await fs.unlink(path.join(folder, from));
  await runtime.mounted().noticed([from, to]);
});
await moveAs("改过的名字.md", "又改的名字.md", true);
assert.equal((await during).status, 200, "a page asked for between a rename's two names: answered once it is done");
await moveAs("又改的名字.md", "改过的名字.md", false);
// A rename that changes the case alone (abc to Abc, the dialog's or the big title's) with the runtime mounted: the page open
// on the file answers by its id still, /preference sends Abc to that id, its edits are taken (the second review of 5a-E: told
// the two names, a disk of no case kept the record on abc and made another for Abc, the page 404 and its edits refused).
await changePreferenceDocuments({ action: "create", name: "abc" });
const caseAsked = await get(preferencePage("preferences/abc.md"));
const caseId = /generated\/([a-z2-7]{26})\.html/.exec(caseAsked.headers.get("location") ?? "")?.[1];
assert.ok(caseId, caseAsked.headers.get("location"));
assert.equal((await get(`${base}/generated/${caseId}.html`)).status, 200);
const lower = (await listPreferenceDocuments()).find((item) => item.id === "preferences/abc.md");
assert.equal((await changePreferenceDocuments({ action: "rename", id: lower.id, name: "Abc", revision: lower.revision })).selected, "preferences/Abc.md");
assert.ok((await fs.readdir(folder)).includes("Abc.md") && !(await fs.readdir(folder)).includes("abc.md"), "the file named Abc.md");
assert.equal((await get(`${base}/generated/${caseId}.html`)).status, 200, "its page by the id it had: still answered");
assert.equal(/generated\/([a-z2-7]{26})\.html/.exec((await get(preferencePage("preferences/Abc.md"))).headers.get("location") ?? "")?.[1], caseId, "/preference of Abc: the same id");
assert.equal((await post("/__gallery/edit/changes", { slug: caseId, action: "read" })).status, 200, "its edits taken");
assert.equal(runtime.mounted().store().list().filter((doc) => doc.path.toLowerCase() === "abc.md").length, 1, "one record of it");

// ---------- pictures beside it ----------
await fs.mkdir(path.join(folder, "assets"), { recursive: true });
await fs.writeFile(path.join(folder, "assets", "dot.png"), PNG);
await fs.writeFile(path.join(path.dirname(folder), "secret.png"), PNG);
assert.equal((await get(`${base}/__gallery/folder/file/${docId}?src=${encodeURIComponent("assets/dot.png")}`)).status, 200, "a picture beside it");
assert.notEqual((await get(`${base}/__gallery/folder/file/${docId}?src=${encodeURIComponent("../secret.png")}`)).status, 200, "none out of the folder");
assert.notEqual((await get(`${base}/__gallery/folder/file/${docId}?src=${encodeURIComponent("..%2Fsecret.png")}`)).status, 200, "nor escaped");
const uploaded = await (await post("/__gallery/edit/upload", { slug: docId, kind: "image", name: "p.png", data: PNG.toString("base64") })).json();
assert.equal(uploaded.ok, true, JSON.stringify(uploaded));
assert.match(uploaded.path, /^assets\/image-[0-9a-f]{12}\.png$/, "a pasted picture into assets/ beside it");

// ---------- what it never answers ----------
// "@" and the link box: an empty list, never the folder runtime's (which reads every registered folder's documents).
const mentions = await get(`${base}/__gallery/folder/mentions?from=${docId}`);
assert.deepEqual([mentions.status, await mentions.json()], [200, { ok: true, pages: [] }], "no mentions");
// Another site's request, another name of this computer, a case of a name: refused before the folder is looked at or a body
// read, no record made (the security review of 5a-E: case variants and 8.3 names each made a record of their own).
const early = (method, route, headers) => new Promise((resolve) => {
  const socket = net.connect(server.address().port, "127.0.0.1");
  let text = "";
  const timer = setTimeout(() => { socket.destroy(); resolve("no answer"); }, 4000);
  socket.on("data", (chunk) => {
    text += chunk;
    const status = /^HTTP\/1\.1 (\d+)/.exec(text)?.[1];
    if (status) { clearTimeout(timer); socket.destroy(); resolve(Number(status)); }
  });
  socket.on("error", () => {});
  socket.write(`${method} ${base}${route} HTTP/1.1\r\n${Object.entries({ Host: `127.0.0.1:${server.address().port}`, ...headers }).map(([key, value]) => `${key}: ${value}\r\n`).join("")}\r\n`);
});
const right = { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN };
assert.equal(await early("POST", "/__gallery/edit/commit", { ...right, Origin: "http://evil.example", "Content-Length": 62914560 }), 403, "another origin's POST: refused, its body never waited for");
assert.equal(await early("POST", "/__gallery/edit/commit", { ...right, "X-Gallery-Token": "d".repeat(32), "Content-Length": 62914560 }), 403, "no token: refused before its body");
assert.equal(await early("POST", "/__gallery/edit/commit", { ...right, Host: "evil.example", Origin: "http://evil.example", "Content-Length": 62914560 }), 403, "another host name: refused before its body");
assert.equal(await early("POST", "/__gallery/edit/commit", { ...right, "Content-Length": 3 * 1024 * 1024 }), 413, "a write over 2 MB: refused by its length");
assert.equal(await early("GET", `/preference?id=${encodeURIComponent(renamed.selected)}`, { Host: "evil.example" }), 403, "/preference by another host name");
assert.equal(await early("GET", `/preference?id=${encodeURIComponent(renamed.selected)}`, { "Sec-Fetch-Site": "cross-site" }), 403, "/preference from another site");
assert.equal(await early("GET", `/__gallery/folder/mentions?from=${docId}`, { "Sec-Fetch-Site": "same-site" }), 403, "mentions from another port's page");
assert.equal(await early("GET", `/__gallery/folder/mentions?from=${docId}`, { Host: `localhost:${server.address().port}` }), 200, "this computer's other name with the port: answered");
assert.equal(await early("GET", `/preference?id=${encodeURIComponent(renamed.selected)}`, { "Sec-Fetch-Site": "same-origin" }), 302, "its own page's");
assert.equal(await early("GET", `/preference?id=${encodeURIComponent(renamed.selected)}`, { "Sec-Fetch-Site": "none" }), 302, "typed in");
await changePreferenceDocuments({ action: "create", name: "Weekly Notes Of A Long Name" });
assert.equal((await get(preferencePage("preferences/Weekly Notes Of A Long Name.md"))).status, 302);
const recordsBefore = runtime.mounted().store().list().length;
for (const name of ["weekly notes of a long name", "WEEKLY NOTES OF A LONG NAME", "Weekly Notes Of A Long Name "]) {
  assert.equal((await get(`${base}/preference?id=${encodeURIComponent(`preferences/${name}.md`)}`)).status, 404, `another spelling of a name: ${name}`);
}
let short = null;
if (process.platform === "win32") {
  try { short = execFileSync("cmd", ["/d", "/c", `for %I in ("${path.join(folder, "Weekly Notes Of A Long Name.md")}") do @echo %~snxI`], { encoding: "utf8" }).trim(); } catch {}
}
if (short && short !== "Weekly Notes Of A Long Name.md") assert.equal((await get(`${base}/preference?id=${encodeURIComponent(`preferences/${short.replace(/\.[^.]*$/, "")}.md`)}`)).status, 404, `its 8.3 name ${short}`);
assert.equal(runtime.mounted().store().list().length, recordsBefore, "no record made of any of them");
for (const route of ["/__gallery/folder/tree?dir=", "/__gallery/folder/settings", `/generated/${docId}.html?version=1&key=x`, `/generated/${docId}.html?isolated&key=x`, `/generated/${docId}.html?review=x`, "/__gallery/workspace/query?kind=docs"]) {
  assert.equal((await get(`${base}${route}`)).status, 404, route);
}
for (const route of ["/__gallery/folder/new", "/__gallery/folder/rename", "/__gallery/folder/trash", "/__gallery/folder/mkdir", "/__gallery/folder/move", "/__gallery/folder/settings", "/__gallery/edit/history", "/__gallery/folder/import", "/__gallery/workspace/destroy", "/__gallery/folder/titled", "/__gallery/transfer/export"]) {
  assert.equal((await post(route, { slug: docId, dir: "", name: "x.md" })).status, 404, route);
}
assert.equal((await post("/__gallery/edit/commit", { slug: "a".repeat(26) })).status, 404, "a document of none of its preferences");

// A hard link of a preference (another name of the same file, maybe outside): no page, no write.
const linked = path.join(folder, "链接.md");
await fs.link(path.join(folder, "改过的名字.md"), linked);
await runtime.mounted().noticed(["链接.md", "改过的名字.md"]);
const linkedId = runtime.mounted().store().idOf(linked);
assert.ok(linkedId);
assert.equal((await get(`${base}/generated/${linkedId}.html`)).status, 404, "a hard link: no page");
assert.equal((await get(`${base}/generated/${docId}.html`)).status, 404, "nor its other name's, while it has two");
await fs.unlink(linked);
await runtime.mounted().noticed(["链接.md"]);
assert.equal((await get(`${base}/generated/${docId}.html`)).status, 200, "one name again: its page");

// assets/ a junction out of the folder: no picture written or read through it.
const outside = path.join(path.dirname(folder), "outside");
await fs.mkdir(outside, { recursive: true });
await fs.rm(path.join(folder, "assets"), { recursive: true, force: true });
await fs.symlink(outside, path.join(folder, "assets"), "junction");
assert.equal((await post("/__gallery/edit/upload", { slug: docId, kind: "image", name: "p.png", data: PNG.toString("base64") })).status, 404, "assets/ a junction: refused");
assert.deepEqual(await fs.readdir(outside), [], "nothing written through it");
assert.equal((await get(`${base}/generated/${docId}.html`)).status, 404, "nothing of the folder while it holds one");
await fs.rm(path.join(folder, "assets"), { recursive: true, force: true }).catch(() => fs.unlink(path.join(folder, "assets")));

// A symbolic link named as a preference: never a document (the scan follows no link), a file one where the system lets one be made.
try {
  await fs.symlink(path.join(path.dirname(folder), "secret.png"), path.join(folder, "偷看.md"), "file");
  await runtime.mounted().noticed(["偷看.md"]);
  assert.equal((await get(`${base}/preference?id=${encodeURIComponent("preferences/偷看.md")}`)).status, 404, "a symbolic link: no page");
  await fs.unlink(path.join(folder, "偷看.md"));
} catch (error) {
  if (error.code !== "EPERM") throw error; // Windows with no right to make one: nothing to try
}

// The preferences folder itself a junction: nothing answered.
const kept = `${folder}-kept`;
await fs.rename(folder, kept);
await fs.symlink(kept, folder, "junction");
assert.equal((await get(preferencePage(renamed.selected))).status, 404, "the folder a junction: refused");
await fs.unlink(folder).catch(() => fs.rmdir(folder));
await fs.rename(kept, folder);

// The folder removed and made again (another folder at its path, as a test's reset makes it): mounted afresh, so that its
// watcher is the new folder's (the one gone hears nothing of it), its page answered from it.
assert.equal((await get(preferencePage(renamed.selected))).status, 302);
const mountedBefore = runtime.mounted();
assert.ok(mountedBefore);
const gone = `${folder}-gone`;
await fs.rename(folder, gone);
await fs.mkdir(folder);
await fs.copyFile(path.join(gone, "改过的名字.md"), path.join(folder, "改过的名字.md"));
assert.equal((await get(preferencePage(renamed.selected))).status, 302, "the page of the folder made again");
const afresh = runtime.mounted();
assert.ok(afresh && afresh !== mountedBefore, "mounted afresh");
assert.equal((await get(preferencePage(renamed.selected))).status, 302);
assert.equal(runtime.mounted(), afresh, "the same folder still there: kept mounted, not mounted again by each request");
await fs.rm(gone, { recursive: true, force: true });

server.close();
await runtime.close();
const bare = PREFERENCES_PROJECT.slice(3);
assert.ok(Object.keys(recordsOnDisk(preferencesDataDirectory(dataDirectory()), bare)).length > 0, "its records in its own data folder");
assert.deepEqual(recordsOnDisk(dataDirectory(), bare), {}, "none among the main FileRegistry's");
assert.equal(await fs.stat(path.join(dataDirectory(), "folders", bare)).catch(() => null), null, "none in the main FileRegistry (<data>/folders/)");
console.log("preferences-runtime: ok");
