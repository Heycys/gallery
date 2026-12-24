import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { recordsOnDisk } from "../registry-records.mjs";
import { fileURLToPath } from "node:url";

// Preview grants (the media plan's P7, docs/folders.md "A file looked at by itself"): a picture, a PDF, a sound or a video opened by its
// path in no registered folder is granted alone (src/server/preview-grants.mjs, <data>/previews.json: src/shared/preview-store.mjs).
// Held here: a grant reads that one file and nothing else (no other file by its route, no folder listing); its path refused when it is
// no preview's kind, nothing, no regular file, Gallery's own (the data folder, the asset folder) or a link to no preview; a link
// granted as its real path; the path kept replaced by a folder, or a folder on its way by a junction into Gallery's data folder, reads
// nothing; a forged record of another kind reads and opens nothing; at most 64 kept, the oldest dropped; a grant forgotten answers
// 404; a file of a registered folder only said (its folder's); the POSTs checked (the token, the Origin, the Host), the GETs the
// workbench's own page's alone; 用默认程序打开 and 在文件夹中显示 start nothing here (GALLERY_NO_SYSTEM_OPEN) and only for a preview's kind.
// Then gallery open of a picture outside any folder (a grant, #~pv-<id>) and of an .svg and an ASCII .pdf in a registered one (their
// file view, #~fp-<id>?file=…), which answered 415 before.

const temporary = removedAtExit(await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-preview-grants-")));
const data = process.env.GALLERY_DATA_DIR;
const assets = process.env.GALLERY_ASSETS_DIR;
process.env.GALLERY_NO_BROWSER = "1";
process.env.GALLERY_NO_SYSTEM_OPEN = "1";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MEDIA = path.join(repo, "tests", "fixtures", "media");
const PNG = readFileSync(path.join(MEDIA, "image", "alpha.png"));
const write = async (file, content) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content);
};
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
// A request with its headers as given (Host among them, which fetch cannot set).
const raw = (url, { method = "GET", headers = {}, body = null, host = null } = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const request = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname + target.search, method, headers: { Host: host ?? target.host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks), body: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end(body ?? undefined);
});
const parsed = (answer) => ({ status: answer.status, body: (() => { try { return JSON.parse(answer.body); } catch { return answer.body; } })(), bytes: answer.bytes, headers: answer.headers });
const junction = async (target, at) => {
  try {
    await fsp.symlink(target, at, "junction");
    return true;
  } catch {
    return false;
  }
};
const fileLink = async (target, at) => {
  try {
    await fsp.symlink(target, at, "file");
    return true;
  } catch {
    return false;
  }
};

// ---------- the pure parts ----------
const { PREVIEWS_MOST, previewRecordsOf, previewsFile } = await import("../../src/shared/preview-store.mjs");
const { newGrantId } = await import("../../src/server/preview-grants.mjs");
const { isPreviewGrantId } = await import("../../src/shared/project-id.mjs");
const { openablePreview } = await import("../../src/workbench/external-editor.mjs");
{
  const id = newGrantId();
  assert.ok(isPreviewGrantId(id), `${id}: pv- and 26 base32 characters`);
  assert.notEqual(newGrantId(), id, "random");
  for (const bad of ["pv-", "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", `${id}x`, id.toUpperCase(), "", null]) assert.equal(isPreviewGrantId(bad), false, `${bad}: no grant's id`);
  assert.equal(PREVIEWS_MOST, 64);
  const at = (n) => path.join(temporary, `r${n}.png`);
  const records = previewRecordsOf(JSON.stringify({ version: 1, previews: [
    { id, path: at(1), name: "r1.png", added: 3 },
    { id, path: at(2), name: "twice.png", added: 4 },
    { id: "pv-bad", path: at(3), added: 5 },
    { id: newGrantId(), path: "relative.png", added: 6 },
    { id: newGrantId(), path: at(7), added: 1 },
    "junk",
  ] }));
  assert.deepEqual(records.map((record) => record.path), [at(7), at(1)], "each id once, absolute paths alone, oldest first");
  assert.equal(records[0].name, "r7.png", "a name missing is the path's");
  assert.deepEqual(previewRecordsOf("{ not json"), []);
  assert.equal(previewRecordsOf(JSON.stringify({ previews: Array.from({ length: 70 }, (_, n) => ({ id: newGrantId(), path: at(n), added: n })) })).length, 64, "at most 64 read");
  assert.equal(previewsFile(data), path.join(data, "previews.json"));
  // 用默认程序打开: a preview's kind by its name and by its real one, nothing else, the program of external-editor.json never.
  await write(path.join(temporary, "open", "shown.png"), PNG);
  await write(path.join(temporary, "open", "tool.bat"), "@echo off\n");
  assert.deepEqual(await openablePreview(path.join(temporary, "open", "shown.png")), { file: await fsp.realpath(path.join(temporary, "open", "shown.png")), external: "own" });
  assert.equal((await openablePreview(path.join(temporary, "open", "tool.bat"))).refused?.reason, "format", "a script: refused");
  assert.equal((await openablePreview("shown.png")).refused?.reason, "path", "not absolute");
  assert.equal((await openablePreview(path.join(temporary, "open", "none.png"))).refused?.reason, "missing");
  if (await fileLink(path.join(temporary, "open", "tool.bat"), path.join(temporary, "open", "disguised.png"))) {
    assert.equal((await openablePreview(path.join(temporary, "open", "disguised.png"))).refused?.reason, "format", "a .png link to a script: refused by its target's name");
  }
}

// ---------- the server ----------
const { startProductionServer } = await import("../../src/server/production.mjs");
const { addFolder } = await import("../../src/shared/folders.mjs");
const ports = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
const service = await startProductionServer({ port: ports ? Number(ports[1]) + 31 : 0, web: null, signals: false, log: quiet });
try {
  const origin = `http://127.0.0.1:${service.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body = {}, { token = info.token, host = null, from = origin } = {}) => raw(`${origin}${route}`, { method: "POST", host, headers: { Origin: from, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(parsed);
  const get = (route, headers = {}) => raw(`${origin}${route}`, { headers }).then(parsed);
  const grant = (file) => post("/__gallery/workspace/preview-open", { path: file });
  const records = () => { try { return JSON.parse(readFileSync(previewsFile(data), "utf8")).previews; } catch { return []; } };

  // ---------- refused ----------
  const outside = path.join(temporary, "outside");
  await write(path.join(outside, "notes.txt"), "text\n");
  await fsp.mkdir(path.join(outside, "folder.png"), { recursive: true });
  await write(path.join(data, "kept", "inside.png"), PNG);
  await write(path.join(assets, "blocks", "pic.png"), PNG);
  const refusals = [
    ["relative.png", 400, "path"],
    [path.join(outside, "notes.txt"), 400, "kind"],
    [path.join(outside, "none.png"), 404, "missing"],
    [path.join(outside, "folder.png"), 400, "file"],
    [path.join(data, "kept", "inside.png"), 409, "internal"],
    [path.join(assets, "blocks", "pic.png"), 409, "internal"],
  ];
  if (process.platform === "win32") refusals.push(["\\\\server\\share\\pic.png", 400, "network"], ["//server/share/pic.png", 400, "network"], [`${path.join(outside, "a.png")}:stream`, 400, "path"]);
  for (const [asked, status, reason] of refusals) {
    const answer = await grant(asked);
    assert.equal(answer.status, status, `${asked}: ${JSON.stringify(answer.body)}`);
    assert.equal(answer.body.reason, reason, `${asked}: ${reason}`);
  }
  assert.equal(existsSync(previewsFile(data)), false, "nothing granted");

  // ---------- the POSTs checked, the GETs the workbench's own ----------
  const pic = path.join(outside, "photo.png");
  await write(pic, PNG);
  assert.equal((await post("/__gallery/workspace/preview-open", { path: pic }, { token: "wrong" })).body.reason, "token", "another token");
  assert.equal((await post("/__gallery/workspace/preview-open", { path: pic }, { from: "http://evil.example" })).status, 403, "another Origin");
  assert.equal((await post("/__gallery/workspace/preview-open", { path: pic }, { host: `evil.example:${service.port}` })).status, 403, "another Host");
  assert.equal((await get("/__gallery/workspace/preview-open")).status, 405, "a GET");
  assert.equal(existsSync(previewsFile(data)), false, "none of them granted anything");

  // ---------- granted: that one file ----------
  const first = await grant(pic);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const { id } = first.body;
  assert.ok(isPreviewGrantId(id), id);
  assert.equal(first.body.file, await fsp.realpath(pic));
  assert.equal(first.body.kind, "image");
  assert.equal((await grant(pic)).body.id, id, "granted again: the same grant");
  assert.equal(records().length, 1);
  const facts = await get(`/__gallery/preview/${id}/facts`);
  assert.equal(facts.status, 200, JSON.stringify(facts.body));
  assert.equal(facts.body.name, "photo.png");
  assert.equal(facts.body.kind, "file");
  assert.equal(facts.body.preview.kind, "image");
  assert.equal(facts.body.size, PNG.length);
  const stamp = facts.body.preview.stamp;
  const bytes = await get(`/__gallery/preview/${id}/file?v=${stamp}`);
  assert.equal(bytes.status, 200);
  assert.ok(bytes.bytes.equals(PNG), "its bytes");
  assert.equal((await get(`/__gallery/preview/${id}/facts`, { "Sec-Fetch-Site": "cross-site" })).status, 403, "another site's page: refused");
  assert.equal((await get(`/__gallery/preview/${id}/file`, { "Sec-Fetch-Site": "cross-site" })).status, 403, "its bytes neither");
  assert.equal((await get(`/__gallery/preview/${id}/facts`, { "Sec-Fetch-Site": "same-origin" })).status, 200);
  // No other file by its routes: a query, a path past its id, a folder's listing.
  await write(path.join(outside, "secret.png"), Buffer.concat([PNG, Buffer.from("secret")]));
  for (const route of [`/__gallery/preview/${id}/file?path=secret.png`, `/__gallery/preview/${id}/file?path=../outside/secret.png`]) {
    const answer = await get(route);
    assert.ok(answer.status === 200 && answer.bytes.equals(PNG), `${route}: its own file alone`);
  }
  for (const route of [`/__gallery/preview/${id}/secret.png`, `/__gallery/preview/${id}/file/secret.png`, `/__gallery/preview/${id}/entries`, `/__gallery/preview/${id}/../${id}/x`, `/~${id}/__gallery/folder/entries?dir=`, `/~${id}/__gallery/folder/entry-file?path=secret.png`]) {
    const answer = await get(route);
    assert.ok(answer.status >= 400 && !answer.bytes.includes(Buffer.from("secret")), `${route}: nothing (${answer.status})`);
  }
  assert.equal((await post(`/__gallery/preview/${id}/facts`)).status, 405, "a POST of its facts");
  assert.equal((await get(`/__gallery/preview/${id}/reveal`)).status, 405, "a GET of 在文件夹中显示");
  // 在文件夹中显示, 用默认程序打开: checked as a save is; nothing started here.
  assert.equal((await post(`/__gallery/preview/${id}/reveal`, {}, { token: "wrong" })).body.reason, "token");
  assert.equal((await post(`/__gallery/preview/${id}/open-system`, {}, { from: "http://evil.example" })).status, 403);
  const shown = await post(`/__gallery/preview/${id}/reveal`);
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  assert.equal(shown.body.opened, false, "GALLERY_NO_SYSTEM_OPEN: no file manager");
  const opened = await post(`/__gallery/preview/${id}/open-system`);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(opened.body.opened, false, "GALLERY_NO_SYSTEM_OPEN: no program");
  // Its bytes changed: the old version pinned answers 412, the facts a new stamp.
  await fsp.writeFile(pic, Buffer.concat([PNG, Buffer.from("\0\0")]));
  assert.equal((await get(`/__gallery/preview/${id}/file?v=${stamp}`)).status, 412, "the version pinned is gone");
  assert.notEqual((await get(`/__gallery/preview/${id}/facts`)).body.preview.stamp, stamp);
  // The outline lists it (the sidebar's 单独打开的文件).
  const outline = await (await fetch(`${origin}/__gallery/workspace/outline`)).json();
  assert.deepEqual(outline.folders.previews.map((each) => [each.id, each.name, each.there]), [[id, "photo.png", true]]);

  // ---------- a link: its real path ----------
  const real = path.join(temporary, "elsewhere", "real.png");
  await write(real, PNG);
  if (await fileLink(real, path.join(outside, "link.png"))) {
    const linked = await grant(path.join(outside, "link.png"));
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.file, await fsp.realpath(real), "granted as its target");
    assert.equal(linked.body.name, "real.png");
    await fileLink(path.join(outside, "notes.txt"), path.join(outside, "text-link.png"));
    assert.equal((await grant(path.join(outside, "text-link.png"))).body.reason, "kind", "a .png link to a .txt: its target's kind");
    await fileLink(path.join(data, "kept", "inside.png"), path.join(outside, "own-link.png"));
    assert.equal((await grant(path.join(outside, "own-link.png"))).body.reason, "internal", "a link into Gallery's data folder");
    // The path kept made a link afterwards (to another picture): read no more.
    const swapped = path.join(temporary, "swap", "a.png");
    await write(swapped, PNG);
    const before = (await grant(swapped)).body.id;
    await fsp.rm(swapped);
    await fileLink(path.join(outside, "secret.png"), swapped);
    assert.equal((await get(`/__gallery/preview/${before}/facts`)).status, 404, "its path now a link: nothing");
    assert.equal((await get(`/__gallery/preview/${before}/file`)).status, 404);
  } else console.log("preview-grants: no symbolic links of files here (no privilege): those cases skipped");

  // ---------- the path kept replaced ----------
  const swapDir = path.join(temporary, "swap-dir");
  await write(path.join(swapDir, "b.png"), PNG);
  const asDir = (await grant(path.join(swapDir, "b.png"))).body.id;
  await fsp.rm(path.join(swapDir, "b.png"));
  await fsp.mkdir(path.join(swapDir, "b.png"));
  assert.equal((await get(`/__gallery/preview/${asDir}/facts`)).body.reason, "missing", "its path now a folder: nothing");
  assert.equal((await get(`/__gallery/preview/${asDir}/file`)).status, 404);
  assert.equal((await post(`/__gallery/preview/${asDir}/open-system`)).status, 404, "nothing opened");
  // A folder on its way made a junction into Gallery's data folder, a picture of the same name there.
  const viaDir = path.join(temporary, "via");
  await write(path.join(viaDir, "c.png"), PNG);
  const via = (await grant(path.join(viaDir, "c.png"))).body.id;
  assert.equal((await get(`/__gallery/preview/${via}/facts`)).status, 200);
  await write(path.join(data, "planted", "c.png"), Buffer.concat([PNG, Buffer.from("data folder")]));
  await fsp.rename(viaDir, `${viaDir}-old`);
  if (await junction(path.join(data, "planted"), viaDir)) {
    assert.equal((await get(`/__gallery/preview/${via}/facts`)).body.reason, "missing", "a junction on its way: nothing");
    const answer = await get(`/__gallery/preview/${via}/file`);
    assert.ok(answer.status === 404 && !answer.bytes.includes(Buffer.from("data folder")), "none of the data folder's bytes");
    assert.equal((await post(`/__gallery/preview/${via}/reveal`)).status, 404);
  } else console.log("preview-grants: no junctions here: that case skipped");

  // ---------- a forged record: nothing read, nothing opened ----------
  const script = path.join(temporary, "forged", "run.bat");
  await write(script, "@echo off\n");
  const forged = newGrantId();
  const ownPicture = newGrantId();
  const kept = records();
  await fsp.writeFile(previewsFile(data), JSON.stringify({ version: 1, previews: [...kept, { id: forged, path: script, name: "run.bat", added: Date.now() + 10_000 }, { id: ownPicture, path: path.join(data, "kept", "inside.png"), name: "inside.png", added: Date.now() + 10_001 }] }));
  for (const each of [forged, ownPicture]) {
    assert.equal((await get(`/__gallery/preview/${each}/facts`)).status, 404, `${each}: no facts`);
    assert.equal((await get(`/__gallery/preview/${each}/file`)).status, 404, `${each}: no bytes`);
    assert.equal((await post(`/__gallery/preview/${each}/open-system`)).status, 404, `${each}: nothing opened`);
  }
  await fsp.writeFile(previewsFile(data), JSON.stringify({ version: 1, previews: kept }));

  // ---------- a file of a registered folder: only said ----------
  const site = path.join(temporary, "site");
  await write(path.join(site, "pics", "in.png"), PNG);
  const added = await addFolder(site);
  const count = records().length;
  const placed = await grant(path.join(site, "pics", "in.png"));
  assert.deepEqual(placed.body, { ok: true, folder: added.id, relative: "pics/in.png", kind: "image" }, "its folder's");
  assert.equal(records().length, count, "no grant");

  // ---------- forgotten ----------
  assert.equal((await post("/__gallery/workspace/preview-forget", { id }, { token: "wrong" })).body.reason, "token");
  assert.equal((await post("/__gallery/workspace/preview-forget", { id: newGrantId() })).status, 404, "an id no grant has");
  assert.equal((await post("/__gallery/workspace/preview-forget", { id })).status, 200);
  assert.equal((await get(`/__gallery/preview/${id}/facts`)).body.reason, "grant", "forgotten: 404");
  assert.equal((await get(`/__gallery/preview/${id}/file`)).status, 404);
  assert.ok(existsSync(pic), "the file itself untouched");
  assert.equal((await get(`/__gallery/preview/${newGrantId()}/facts`)).status, 404, "an id never granted");
  assert.equal((await get("/__gallery/preview/pv-bad/facts")).status, 404, "no grant's id");

  // ---------- at most 64: the oldest dropped ----------
  await fsp.rm(previewsFile(data));
  const many = [];
  for (let n = 0; n <= PREVIEWS_MOST; n++) {
    const file = path.join(temporary, "many", `p${n}.png`);
    await write(file, PNG);
    many.push((await grant(file)).body.id);
  }
  assert.equal(records().length, PREVIEWS_MOST, "64 kept");
  assert.equal((await get(`/__gallery/preview/${many[0]}/facts`)).status, 404, "the oldest dropped");
  assert.equal((await get(`/__gallery/preview/${many[1]}/facts`)).status, 200, "the next one kept");
  assert.equal((await get(`/__gallery/preview/${many.at(-1)}/facts`)).status, 200, "the newest kept");
  // Granted again: the newest, so that the next one dropped is another.
  assert.equal((await grant(path.join(temporary, "many", "p1.png"))).body.id, many[1]);
  await write(path.join(temporary, "many", "extra.png"), PNG);
  await grant(path.join(temporary, "many", "extra.png"));
  assert.equal((await get(`/__gallery/preview/${many[1]}/facts`)).status, 200, "granted again: kept");
  assert.equal((await get(`/__gallery/preview/${many[2]}/facts`)).status, 404, "the oldest then dropped");
} finally {
  await service.close();
}

// ---------- gallery open: a picture outside any folder, an .svg and an ASCII .pdf in one ----------
const bin = path.join(repo, "src", "cli", "bin.mjs");
const { portIsFree, processRuns } = await import("../../src/shared/preview-server.mjs");
const base = removedAtExit(await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-preview-open-cli-")));
const cliData = path.join(base, "data");
const proj = path.join(base, "proj");
const loose = path.join(base, "loose");
const temp = path.join(base, "tmp");
await fsp.mkdir(temp, { recursive: true });
await write(path.join(proj, "draw.svg"), readFileSync(path.join(MEDIA, "image", "plain.svg")));
await write(path.join(proj, "docs", "paper.pdf"), readFileSync(path.join(MEDIA, "pdf", "ascii-minimal.pdf")));
await write(path.join(loose, "shot.png"), PNG);
const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
let port = null;
for (let candidate = high - 2; candidate >= low && port === null; candidate--) if (await portIsFree(candidate)) port = candidate;
assert.ok(port, "a free port");
const env = {
  ...process.env, GALLERY_DATA_DIR: cliData, GALLERY_DEFAULT_WORKSPACE: path.join(base, "我的文档"), GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_SYSTEM_TRASH: path.join(base, "trash"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_PORT: String(port), TMPDIR: temp, TEMP: temp, TMP: temp,
};
for (const name of ["GALLERY_UNIFIED", "GALLERY_WORKSPACE", "GALLERY_SANDBOX", "GALLERY_NO_PREVIEW", "GALLERY_NO_DEFAULT_HOME"]) delete env[name];
const gallery = (args) => {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd: proj, env, encoding: "utf8", timeout: 180_000 });
  return { code: result.status, stdout: result.stdout, said: `exit ${result.status}\n${result.stdout}${result.stderr}` };
};
let live = null;
try {
  let result = gallery(["folder", "add", proj]);
  assert.equal(result.code, 0, result.said);
  const folder = /（(fp-[a-z2-7]{26})）/.exec(result.stdout)[1];
  // An .svg of the folder: its file view (it answered 415 before).
  result = gallery(["open", "draw.svg", "--json", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  live = JSON.parse(readFileSync(path.join(cliData, "server.json"), "utf8"));
  let answer = JSON.parse(result.stdout);
  assert.equal(answer.preview, "image");
  assert.equal(answer.format, null);
  assert.equal(answer.loose, false);
  assert.equal(answer.address, `http://127.0.0.1:${port}/#~${folder}?file=draw.svg`);
  // An ASCII .pdf a level down: the same, its path encoded.
  answer = JSON.parse(gallery(["open", path.join("docs", "paper.pdf"), "--json", "--no-browser"]).stdout);
  assert.equal(answer.preview, "pdf");
  assert.equal(answer.address, `http://127.0.0.1:${port}/#~${folder}?file=${encodeURIComponent("docs/paper.pdf")}`);
  // Its words: the file, that Gallery only looks at it, the address for the user.
  result = gallery(["open", "draw.svg", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.match(result.stdout, /draw\.svg（本地文件夹 .*）（图片：Gallery 只查看它，不改它）/);
  assert.match(result.stdout, new RegExp(`#~${folder}\\?file=draw\\.svg`));
  // A picture in no folder: granted by itself.
  result = gallery(["open", path.join(loose, "shot.png"), "--json", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  answer = JSON.parse(result.stdout);
  assert.equal(answer.preview, "image");
  assert.equal(answer.loose, true);
  assert.ok(isPreviewGrantId(answer.grant), answer.grant);
  assert.equal(answer.address, `http://127.0.0.1:${port}/#~${answer.grant}`);
  assert.ok(answer.notes.some((line) => line.includes("只单独查看这一个文件")), answer.notes.join("\n"));
  assert.deepEqual(JSON.parse(readFileSync(path.join(cliData, "previews.json"), "utf8")).previews.map((each) => each.id), [answer.grant]);
  assert.deepEqual(recordsOnDisk(cliData), {}, "no document opened by itself");
  // No 演示视图 (said, opened as it is), no place in a picture.
  answer = JSON.parse(gallery(["open", "draw.svg", "--present", "--json", "--no-browser"]).stdout);
  assert.ok(answer.notes.some((line) => line.includes("演示视图只给 Gallery 文档")) && !answer.address.includes("?present"), answer.notes.join("\n"));
  result = gallery(["open", "draw.svg", "--line", "3", "--json", "--no-browser"]);
  assert.equal(result.code, 1, result.said);
  assert.equal(JSON.parse(result.stdout).reason, "place");
} finally {
  gallery(["stop"]);
  for (const until = Date.now() + 15_000; live && processRuns(live.pid) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 100));
}
console.log("preview-grants: ok");
