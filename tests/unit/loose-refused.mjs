import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends)
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { LOOSE_REFUSED_LONGEST, LOOSE_REFUSED_MOST, createLooseRefused, nearbyPath } from "../../src/server/loose-refused.mjs";

// FA4 of the file associations (docs/folders.md "Files opened by themselves"): a file opened by itself whose page asks for a file
// beside it gets the same 404 as before (the fence as it was), and the refusal is noted (src/server/loose-refused.mjs): its facts
// and its row say looseBlocked (never which file), the workbench told once (folder <id> on its stream). Noted where the fence
// refuses and adding the folder would serve: the content source's (a plain page's sheet, a picture), the folder route's pictures (a
// Markdown file's, a Gallery document's), a link followed; never the file itself, what is under assets/, a path out of its folder,
// one refused by any folder's rules (a secret's folder, a dot name the content source never serves). One path once, LOOSE_REFUSED_MOST at most, nothing read of the files beside it for it
// (no stat, no realpath, no open of them). Its folder added: the folder's runtime, no looseBlocked, the picture served.

const temporary = removedAtExit(await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-loose-refused-")));
const write = async (file, content) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content);
};
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await test()) return true;
  return false;
};
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

// ---------- the record by itself ----------
{
  assert.equal(nearbyPath("pic.png", "note.md"), "pic.png", "a file beside it");
  assert.equal(nearbyPath("images/a.png", "note.md"), "images/a.png", "a file in a folder beside it");
  for (const [asked, why] of [["note.md", "the file itself"], ["assets/ok.png", "under assets/"], ["assets/deep/x.png", "deep under assets/"], ["../x.png", "out of its folder"], ["a/../../x.png", "out of its folder, written round"], ["/x.png", "absolute"], ["a\\b.png", "a backslash"], ["", "nothing"], [null, "none"], ["a//b.png", "an empty part"], ["./a.png", "a dot part (never what the fence is asked)"]]) {
    assert.equal(nearbyPath(asked, "note.md"), null, `${why}: not noted`);
  }
  let told = 0;
  const root = path.join(temporary, "pure");
  const record = createLooseRefused({ root, name: "note.md", told: () => { told += 1; } });
  assert.equal(record.any(), false, "none at first");
  assert.equal(record.asked("assets/ok.png"), false, "assets/: nothing noted");
  assert.equal(record.asked("note.md"), false, "itself: nothing noted");
  assert.equal(told, 0, "the workbench not told of what is no refusal");
  assert.equal(record.asked("style.css"), true, "a sheet beside it");
  assert.equal(record.asked("style.css"), false, "the same one again: once");
  assert.equal(told, 1, "told once, at the first");
  assert.equal(record.reference("./pic.png"), true, "a picture's reference");
  assert.equal(record.reference("pic.png"), false, "the same file written otherwise: once");
  assert.equal(record.reference("/pic.png"), false, "read from its folder, as the route reads \"/…\": the same file");
  assert.equal(record.reference("images%2Fa.png"), true, "its escapes read as the route reads them");
  for (const [ref, why] of [["assets/ok.png", "under assets/"], ["note.md", "the file itself"], ["../other.png", "out of its folder"], ["https://example.com/a.png", "the web"], ["data:image/png;base64,AA==", "a data address"], ["C:/x.png", "a drive"], ["", "nothing"], [null, "none"], ["#top", "a fragment"]]) {
    assert.equal(record.reference(ref), false, `${why}: not noted`);
  }
  assert.deepEqual(record.list().sort(), ["images/a.png", "pic.png", "style.css"], "what it noted, each once");
  assert.equal(told, 1, "still told once");
  // Its most, and the longest path kept.
  for (let at = 0; at < LOOSE_REFUSED_MOST * 2; at += 1) record.asked(`many/${at}.png`);
  assert.equal(record.size, LOOSE_REFUSED_MOST, `${LOOSE_REFUSED_MOST} at most`);
  assert.equal(record.any(), true);
  const long = createLooseRefused({ root, name: "note.md" });
  long.asked(`${"x".repeat(LOOSE_REFUSED_LONGEST * 3)}.png`);
  long.asked(`${"x".repeat(LOOSE_REFUSED_LONGEST * 3)}.css`);
  assert.deepEqual(long.list().map((each) => each.length), [LOOSE_REFUSED_LONGEST], "a long path cut, the two of the same start one");
  // A told that throws is the runtime's: the record goes on.
  const throwing = createLooseRefused({ root, name: "note.md", told: () => { throw new Error("no"); } });
  assert.equal(throwing.asked("a.png"), true);
  assert.equal(throwing.any(), true);
}

// ---------- through a server: the fence as it was, the refusals noted ----------
const { startProductionServer } = await import("../../src/server/production.mjs");
const ports = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
const service = await startProductionServer({ port: ports ? Number(ports[1]) + 21 : 0, web: null, signals: false, log: quiet });
// Every look at the disk from here on, by its path: that a refusal reads nothing of the file it refuses (fs.promises' and fs's).
const looked = [];
const watching = [];
const watch = (object, names) => {
  for (const name of names) {
    const real = object[name];
    if (typeof real !== "function") continue;
    object[name] = function (file, ...rest) {
      looked.push(String(file));
      return real.call(this, file, ...rest);
    };
    watching.push(() => { object[name] = real; });
  }
};
const raw = (url, { method = "GET", headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const request = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname + target.search, method, headers: { Host: target.host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end(body ?? undefined);
});
const json = async (url) => JSON.parse((await raw(url)).body);
let stream = null;
try {
  const origin = `http://127.0.0.1:${service.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body) => raw(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) })
    .then((answer) => ({ status: answer.status, body: (() => { try { return JSON.parse(answer.body); } catch { return answer.body; } })() }));
  // The workbench's stream: what it is told.
  const heard = [];
  await new Promise((resolve) => {
    stream = http.get(`${origin}/__gallery/events?workspace`, (response) => {
      response.setEncoding("utf8");
      response.on("data", (chunk) => heard.push(...chunk.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6))));
      resolve();
    });
    stream.on("error", () => {});
  });

  const place = path.join(temporary, "Downloads");
  await write(path.join(place, "note.md"), "# 笔记\n\n![旁边](./pic.png)\n\n![附件](assets/ok.png)\n\n[别的](./other.md)\n");
  await write(path.join(place, "pic.png"), PNG);
  await write(path.join(place, "assets", "ok.png"), PNG);
  await write(path.join(place, "other.md"), "# 别的\n");
  await write(path.join(place, ".git", "x.png"), PNG);
  await write(path.join(place, "page.html"), '<!doctype html><html><head><meta charset="utf-8"><title>页</title><link rel="stylesheet" href="style.css"></head><body><img src="pic.png"><img src="assets/ok.png"></body></html>\n');
  await write(path.join(place, "style.css"), "p { color: red }\n");

  const opened = await post("/__gallery/workspace/loose", { path: path.join(place, "note.md") });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const looseId = opened.body.id;
  const docId = opened.body.doc.id;
  const factsOf = async (project, id) => (await json(`${origin}/~${project}/__gallery/folder/doc?id=${id}`)).doc;
  const rowOf = async (project) => (await json(`${origin}/~${project}/__gallery/folder/tree?dir=`)).documents.find((each) => each.id === docId);
  assert.equal((await factsOf(looseId, docId)).looseBlocked, undefined, "nothing asked yet: no looseBlocked");
  assert.equal((await rowOf(looseId)).looseBlocked, undefined, "nor in its row");
  // How many times the workbench was told its folder changed (its runtime tells it so as it first reads its file too: counted from here).
  const toldOf = (project) => heard.filter((line) => line === `folder ${project}`).length;
  await new Promise((resolve) => setTimeout(resolve, 500));
  const before = toldOf(looseId);
  const picture = (project, src) => raw(`${origin}/~${project}/__gallery/folder/file/${docId}?src=${encodeURIComponent(src)}`);

  // What is no refusal of the fence: noted nothing.
  watch(fsp, ["stat", "lstat", "realpath", "open", "readFile", "access", "opendir", "readdir"]);
  watch(fs, ["statSync", "lstatSync", "realpathSync", "openSync", "readFileSync", "accessSync", "existsSync", "readdirSync"]);
  if (fs.realpathSync.native) watch(fs.realpathSync, ["native"]);
  assert.equal((await picture(looseId, "assets/ok.png")).status, 200, "its assets/: served");
  assert.equal((await picture(looseId, "assets/none.png")).status, 404, "a picture of its assets/ not there");
  assert.equal((await picture(looseId, "../elsewhere.png")).status, 404, "a picture out of its folder");
  assert.equal((await picture(looseId, ".git/x.png")).status, 404, "a picture in a secret's folder beside it: refused by any folder's rules");
  assert.equal((await factsOf(looseId, docId)).looseBlocked, undefined, "none of these a refusal of the fence's: no looseBlocked");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(toldOf(looseId), before, "the workbench not told");

  // A picture beside it: the same 404 as before, nothing of it read, noted.
  looked.length = 0;
  assert.equal((await picture(looseId, "./pic.png")).status, 404, "a picture beside it: 404 as before");
  assert.ok(!looked.some((file) => path.basename(file) === "pic.png"), `nothing of the picture read for it: ${JSON.stringify(looked.filter((file) => file.includes("pic")))}`);
  assert.ok(await until(() => toldOf(looseId) === before + 1), `the workbench told: ${JSON.stringify(heard)}`);
  assert.equal((await factsOf(looseId, docId)).looseBlocked, true, "its facts: looseBlocked");
  assert.equal((await rowOf(looseId)).looseBlocked, true, "its row too");
  assert.ok(!JSON.stringify(await factsOf(looseId, docId)).includes("pic.png"), "never which file");
  assert.equal((await picture(looseId, "pic.png")).status, 404);
  assert.equal((await picture(looseId, "nowhere.png")).status, 404, "one not there: refused the same, never looked for");
  assert.ok(!looked.some((file) => path.basename(file) === "nowhere.png"), "nothing looked at for it");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(toldOf(looseId), before + 1, "told once: not again for the next ones");

  // A link to a file beside it: refused as before (loose), noted (its record was).
  const led = await json(`${origin}/~${looseId}/__gallery/folder/resolve?from=${docId}&href=${encodeURIComponent("./other.md")}`);
  assert.equal(led.reason, "loose", JSON.stringify(led));

  // Another file of the same folder opened by itself: its own record, nothing of the first's.
  const page = await post("/__gallery/workspace/loose", { path: path.join(place, "page.html") });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  const pageFacts = async () => (await json(`${origin}/~${page.body.id}/__gallery/folder/doc?id=${page.body.doc.id}`)).doc;
  assert.equal((await pageFacts()).looseBlocked, undefined, "another file opened by itself: its own record, none yet");
  await new Promise((resolve) => setTimeout(resolve, 500));
  const pageBefore = toldOf(page.body.id);
  // Its content source: its sheet and its picture beside it 404 as before, noted; itself and its assets/ served.
  const hosted = await raw(`${origin}/~${page.body.id}/generated/${page.body.doc.id}.html`);
  assert.equal(hosted.status, 200, hosted.body.slice(0, 300));
  const src = JSON.parse(/<script type="application\/json" id="gallery-web">([^<]*)<\/script>/.exec(hosted.body)[1]).src;
  const at = (relative) => raw(new URL(relative, src).href);
  assert.equal((await at("page.html")).status, 200, "the page itself");
  assert.equal((await at("assets/ok.png")).status, 200, "its assets/");
  assert.equal((await pageFacts()).looseBlocked, undefined, "itself and its assets/: nothing noted");
  looked.length = 0;
  assert.equal((await at("style.css")).status, 404, "a sheet beside it: 404 as before");
  assert.ok(!looked.some((file) => path.basename(file) === "style.css"), "nothing of the sheet read for it");
  assert.ok(await until(() => toldOf(page.body.id) === pageBefore + 1), "the workbench told of this one");
  assert.equal((await pageFacts()).looseBlocked, true, "its facts: looseBlocked");
  // A hundred and fifty more: the same 404s, its record no larger than its most (the runtime's own: one line, whatever the count).
  for (let each = 0; each < 150; each += 1) assert.equal((await at(`many/${each}.css`)).status, 404);
  assert.equal((await pageFacts()).looseBlocked, true);

  // Its folder added: the folder's runtime (the same file id), no looseBlocked, the picture served.
  for (const undo of watching) undo();
  watching.length = 0;
  const added = await post("/__gallery/workspace/folder-add", { path: place });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.ok(await until(async () => (await factsOf(added.body.id, docId).catch(() => null))?.id === docId), "the same file, in its folder now");
  assert.equal((await factsOf(added.body.id, docId)).looseBlocked, undefined, "its folder added: no looseBlocked");
  assert.equal((await picture(added.body.id, "./pic.png")).status, 200, "the picture beside it served by the folder's rules");
  assert.equal((await factsOf(added.body.id, docId)).looseBlocked, undefined, "and none after");
} finally {
  for (const undo of watching) undo();
  stream?.destroy();
  await service.close();
}

console.log("Checked a file opened by itself asking for the files beside it: the same 404s, each refusal of the fence noted once (its assets/, itself, a path out of its folder and a secret's folder never), a hundred at most, nothing read of them for it; its facts and its row saying looseBlocked and never which, the workbench told once; another file's record its own; its folder added, none.");
