import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// A JSON's tree's 展开层级 (0.5.2: the top bar's 更多 › 展开层级; docs/folders.md "Plain text", "A JSON's tree"): the levels as
// ../../src/shared/json-level.mjs reads them, a file's own level kept in Gallery's data folder (meta.json's jsonLevel, never the
// file: its bytes and time as they were), 应用到全部 as appearance.json's json (a fresh revision passing over each file's own of
// before), each page given its level as it is served (config.levels) and told it as it changes ("json-level <level>"), in every
// folder; appearance.json's other parts kept by each write of one.

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-json-levels-"));
const data = path.join(base, "data");
const mine = path.join(base, "我的文档");
process.env.GALLERY_DATA_DIR = data;
process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
process.env.GALLERY_DEFAULT_WORKSPACE = mine;
process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
const quiet = { log() {}, warn() {}, info() {}, error: console.error };

const EXAMPLE = '{"model":{"layers":[{"name":"A"}]}}\n';
const FILES = { "A.json": EXAMPLE, "B.json": EXAMPLE, "C.json": '{\n  "list": [1, 2, [3]]\n}\n', "说明.txt": "一段字。\n", "数据.jsonl": "{\"x\":{\"y\":1}}\n" };
await fs.mkdir(mine, { recursive: true });
for (const [name, text] of Object.entries(FILES)) await fs.writeFile(path.join(mine, name), text);
const OLD = new Date("2026-01-02T03:04:05Z");
for (const name of Object.keys(FILES)) await fs.utimes(path.join(mine, name), OLD, OLD);
const stateOf = async (name) => {
  const file = path.join(mine, name);
  return { hash: createHash("sha256").update(await fs.readFile(file)).digest("hex"), time: (await fs.stat(file)).mtimeMs };
};
const before = Object.fromEntries(await Promise.all(Object.keys(FILES).map(async (name) => [name, await stateOf(name)])));

const { startProductionServer } = await import("../../src/server/production.mjs");
const { globalLookFile, jsonLook, textLook, writeGlobalLook } = await import("../../src/shared/workspace-look.mjs");
const { JSON_LEVEL_MOST, jsonDepthOf, jsonLevel, jsonLevelOf, levelOpens } = await import("../../src/shared/json-level.mjs");
const { parseJson } = await import("../../src/shared/json-tree.mjs");

// ---------- the levels ----------
assert.deepEqual([1, 2, "3", "all", JSON_LEVEL_MOST].map(jsonLevelOf), [1, 2, 3, "all", JSON_LEVEL_MOST]);
assert.deepEqual([0, -1, 1.5, JSON_LEVEL_MOST + 1, "", "1e1", "huge", null, undefined, "ALL"].map(jsonLevelOf), Array(10).fill(null), "none: past the bounds, no level");
assert.deepEqual([jsonLevel(null), jsonLevel("x"), jsonLevel(3)], [1, 1, 3], "the default: 1");
const tree = (text) => parseJson(text).value;
// The acceptance example (排查记录 7.1): model at 1, layers at 2, its item at 3, name at 4.
assert.equal(jsonDepthOf(tree(EXAMPLE)), 4, "the example opens wholly at level 4");
assert.deepEqual(["1", '"a"', "{}", "[]", '{"a":1}', '{"a":{}}', "[[1]]", '[{"a":[]},{"b":{"c":[1]}}]'].map((text) => jsonDepthOf(tree(text))), [1, 1, 1, 1, 1, 1, 2, 4], "a scalar or an empty one: 1; an empty one nested is not counted");
const deep = `${"[".repeat(300)}1${"]".repeat(300)}`;
assert.equal(jsonDepthOf(tree(deep)), 300, "no recursion: a tree as deep as it may be");
// Level N opens what is less than N from the root; the root always.
assert.deepEqual([[1, 0], [1, 1], [2, 1], [2, 2], ["all", 99], [4, 3], [4, 4]].map(([level, length]) => levelOpens(level, length)), [true, false, true, false, true, true, false]);

const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
const streams = [];
try {
  const port = server.port;
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const folder = JSON.parse(readFileSync(path.join(data, "settings.json"), "utf8")).defaultFolder.id;
  const post = async (route, body, project = folder) => {
    const response = await fetch(`${origin}${project ? "/~" + project : ""}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const idOf = async (file, project = folder) => {
    const answer = await post("/__gallery/folder/locate", { path: file }, project);
    assert.equal(answer.status, 200, `${file} located`);
    return answer.body.doc.id;
  };
  const [a, b, c, txt, jsonl] = [await idOf("A.json"), await idOf("B.json"), await idOf("C.json"), await idOf("说明.txt"), await idOf("数据.jsonl")];
  const configOf = async (docId, project = folder) => {
    const page = await (await fetch(`${origin}/~${project}/generated/${docId}.html`)).text();
    const config = /<script\b[^>]*\bid="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(page)?.[1];
    assert.ok(config, `${docId}: a text page with its config`);
    return JSON.parse(config);
  };
  const levelsOf = async (docId, project) => (await configOf(docId, project)).levels;
  const listen = (docId, project = folder) => new Promise((resolve, reject) => {
    const lines = [];
    const request = http.get({ host: "127.0.0.1", port, path: `/~${project}/__gallery/events?slug=${encodeURIComponent(docId)}` }, (response) => {
      let rest = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        rest += chunk;
        const parts = rest.split("\n");
        rest = parts.pop();
        for (const line of parts) if (line.startsWith("data: ")) lines.push(line.slice(6));
      });
      resolve({ lines, close: () => request.destroy() });
    });
    request.on("error", (error) => (error.code === "ECONNRESET" ? null : reject(error)));
    streams.push(request);
  });
  const waitFor = async (check, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) if (check()) return true;
    return check();
  };
  const levelLines = (stream) => stream.lines.filter((line) => line.startsWith("json-level "));
  const appearance = async () => JSON.parse(await fs.readFile(globalLookFile(), "utf8"));
  const metaOf = async (docId) => JSON.parse(await fs.readFile(path.join(data, "documents", docId, "meta.json"), "utf8").catch(() => "{}"));
  const level = (docId, value, project) => post("/__gallery/folder/json-level", { slug: docId, level: value }, project);
  const levels = (docId, value, project) => post("/__gallery/folder/json-levels", { slug: docId, level: value }, project);

  // ---------- none chosen: level 1 (the tree of before), JSON pages alone ----------
  for (const docId of [a, b, c]) assert.deepEqual(await levelsOf(docId), { level: 1, own: false }, "no level chosen: 1");
  assert.equal(await levelsOf(txt), undefined, "a text file has no tree");
  assert.equal(await levelsOf(jsonl), undefined, "nor a JSONL");
  assert.deepEqual(jsonLook(), { level: 1 });

  // ---------- a file's own: A at 2, B as it was ----------
  const pageA = await listen(a);
  const pageB = await listen(b);
  const pageTxt = await listen(txt);
  assert.ok(await waitFor(() => levelLines(pageA).includes("json-level 1")), `a JSON page greeted with its level: ${JSON.stringify(pageA.lines)}`);
  const chosen = await level(a, 2);
  assert.deepEqual([chosen.status, chosen.body], [200, { ok: true, level: 2 }], JSON.stringify(chosen));
  assert.ok(await waitFor(() => levelLines(pageA).includes("json-level 2")), `its pages told: ${JSON.stringify(pageA.lines)}`);
  assert.deepEqual(await levelsOf(a), { level: 2, own: true }, "served again: its own level");
  assert.deepEqual(await levelsOf(b), { level: 1, own: false }, "B as it was");
  assert.deepEqual(levelLines(pageB), ["json-level 1"], "nor told");
  assert.deepEqual(levelLines(pageTxt), [], "a text page never told a level");
  assert.deepEqual((await metaOf(a)).jsonLevel, 2, "kept as meta.json's jsonLevel");
  assert.equal((await level(a, "all")).body.level, "all");
  assert.ok(await waitFor(() => levelLines(pageA).includes("json-level all")));
  assert.deepEqual(await levelsOf(a), { level: "all", own: true });
  // Refused: a level it does not know, a file with no tree, none.
  for (const [body, status] of [[{ slug: a, level: 0 }, 400], [{ slug: a, level: JSON_LEVEL_MOST + 1 }, 400], [{ slug: a, level: "huge" }, 400], [{ slug: a }, 400], [{ slug: txt, level: 2 }, 404], [{ slug: jsonl, level: 2 }, 404], [{ slug: "nosuchdocument", level: 2 }, 404], [{ level: 2 }, 404]]) {
    const refused = await post("/__gallery/folder/json-level", body);
    assert.equal(refused.status, status, `${JSON.stringify(body)}: ${JSON.stringify(refused)}`);
  }
  for (const [body, status] of [[{ slug: a, level: 0 }, 400], [{ slug: txt, level: 2 }, 404], [{ level: 2 }, 404]]) assert.equal((await post("/__gallery/folder/json-levels", body)).status, status, JSON.stringify(body));
  assert.deepEqual(await levelsOf(a), { level: "all", own: true }, "a refusal changes nothing");
  assert.equal((await level(a, 2)).status, 200);

  // ---------- 应用到全部 at 2: B and a C opened later at 2, in every folder ----------
  const other = path.join(base, "另一目录");
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, "D.json"), EXAMPLE);
  const project = (await post("/__gallery/workspace/folder-add", { path: other, after: null }, null)).body.id;
  assert.ok(project && project !== folder);
  const d = await idOf("D.json", project);
  const pageD = await listen(d, project);
  await writeGlobalLook({ width: "wide" });
  const textSize = await post("/__gallery/folder/text-looks", { slug: txt, font: "sans" });
  assert.equal(textSize.status, 200, "a text page's default size, before");
  const applied = await levels(a, 2);
  assert.deepEqual([applied.status, applied.body], [200, { ok: true, level: 2 }], JSON.stringify(applied));
  const revision = jsonLook().revision;
  assert.ok(revision, "a revision");
  assert.deepEqual(await appearance(), { look: { width: "wide" }, text: textLook(), json: { level: 2, revision } }, "the look and the text's size kept");
  assert.ok(await waitFor(() => levelLines(pageB).includes("json-level 2") && levelLines(pageD).includes("json-level 2")), `open JSON pages told, in both folders: ${JSON.stringify([pageB.lines, pageD.lines])}`);
  assert.deepEqual(levelLines(pageTxt), [], "still no text page told");
  for (const docId of [a, b, c]) assert.deepEqual(await levelsOf(docId), { level: 2, own: false }, "every JSON at 2, A's own passed over");
  assert.deepEqual(await levelsOf(d, project), { level: 2, own: false });
  // Then A alone collapsed: B, C as they were.
  assert.equal((await level(a, 1)).status, 200);
  assert.deepEqual(await levelsOf(a), { level: 1, own: true });
  for (const docId of [b, c]) assert.deepEqual(await levelsOf(docId), { level: 2, own: false }, "B and C as 应用到全部 left them");
  assert.deepEqual((await metaOf(a)).jsonRevision, revision, "A's own of this revision");
  // 应用到全部 again (the same level too): a fresh revision, A's own passed over again.
  assert.equal((await levels(b, 2)).status, 200);
  assert.notEqual(jsonLook().revision, revision);
  assert.deepEqual(await levelsOf(a), { level: 2, own: false });
  assert.ok(await waitFor(() => levelLines(pageA).at(-1) === "json-level 2"), `A told: ${JSON.stringify(pageA.lines)}`);

  // Each other write of appearance.json keeps the JSON trees' default.
  const json = jsonLook();
  await writeGlobalLook({ font: "serif" });
  assert.deepEqual((await appearance()).json, { level: json.level, revision: json.revision }, "the look written: the level kept");
  assert.equal((await post("/__gallery/folder/text-looks", { slug: txt, font: "mono" })).status, 200);
  assert.deepEqual((await appearance()).json, { level: json.level, revision: json.revision }, "the text's size written: the level kept");
  // One that does not read: the default.
  await fs.writeFile(globalLookFile(), JSON.stringify({ json: { level: "huge", revision: "x" } }));
  assert.deepEqual(jsonLook(), { level: 1 });
  await fs.writeFile(globalLookFile(), JSON.stringify({ json: { level: 3 } }));
  assert.deepEqual(jsonLook(), { level: 1 }, "a level with no revision: none");

  // Never the user's files: their bytes and their time.
  for (const [name, was] of Object.entries(before)) assert.deepEqual(await stateOf(name), was, `${name} untouched`);
  assert.equal(await fs.readFile(path.join(other, "D.json"), "utf8"), EXAMPLE);
} finally {
  for (const request of streams) request.destroy();
  await server.close();
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

console.log("Checked JSON tree levels: reading them, a file's own in Gallery's data, 应用到全部 across folders, pages told, files untouched.");
