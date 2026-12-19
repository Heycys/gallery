import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// Numeric font sizes in text, source and raw views. Exercise actual routes, initial state and live updates
// across folders, including legacy preferences and independent document rendering.

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-text-look-"));
const data = path.join(base, "data");
const mine = path.join(base, "我的文档");
process.env.GALLERY_DATA_DIR = data;
process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
process.env.GALLERY_DEFAULT_WORKSPACE = mine;
process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
const quiet = { log() {}, warn() {}, info() {}, error: console.error };

const FILES = { "网页.html": "<!doctype html><html><body>Hello</body></html>", "表格.csv": "a,b\n1,2\n", "数据.jsonl": "{\"x\":1}\n", "配置.json": '{\n  "a": 1\n}\n', "说明.txt": "一段字。\n", "运行.log": "10:00 INFO 开始\n", "笔记.md": "# 笔记\n\n一段。\n" };
await fs.mkdir(mine, { recursive: true });
for (const [name, text] of Object.entries(FILES)) await fs.writeFile(path.join(mine, name), text);
const hashOf = async (name) => createHash("sha256").update(await fs.readFile(path.join(mine, name))).digest("hex");
const before = Object.fromEntries(await Promise.all(Object.keys(FILES).map(async (name) => [name, await hashOf(name)])));

const { startProductionServer } = await import("../../src/server/production.mjs");
const { writeGlobalLook, textLook, workspaceLook, globalLookFile } = await import("../../src/shared/workspace-look.mjs");
const { TEXT_STEP_LEAST, TEXT_STEP_MOST, streamLineOf, textLookOf, textSizeSaid, textStepOf } = await import("../../src/shared/text-size.mjs");

// ---------- the steps ----------
assert.deepEqual([textLookOf(0, "sans"), textLookOf(0, "mono")], [{ px: 15.5, line: 27, number: 12 }, { px: 13, line: 20, number: 12 }], "the defaults as before");
assert.deepEqual([textLookOf(-1, "mono"), textLookOf(2, "mono")], [{ px: 12, line: 18, number: 11 }, { px: 15, line: 22, number: 13 }], "小号 and 大号 of before, the monospace's exact");
assert.deepEqual([textLookOf(-1, "sans").px, textLookOf(2, "sans").px], [14.5, 17.5], "the text font's a pixel a step");
assert.deepEqual([streamLineOf(-1), streamLineOf(0), streamLineOf(2)], [18, 20, 22], "a long file's lines as before");
assert.deepEqual([textSizeSaid(0, "sans"), textSizeSaid(3, "mono")], ["15.5", "16"]);
assert.deepEqual(["default", "small", "large", 3, "-2", TEXT_STEP_LEAST, TEXT_STEP_MOST].map(textStepOf), [0, -1, 2, 3, -2, TEXT_STEP_LEAST, TEXT_STEP_MOST]);
assert.deepEqual([TEXT_STEP_LEAST - 1, TEXT_STEP_MOST + 1, 1.5, "huge", null, "", "1e1"].map(textStepOf), [null, null, null, null, null, null, null], "past the bounds or no step: none");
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
  const [json, txt, log, md] = [await idOf("配置.json"), await idOf("说明.txt"), await idOf("运行.log"), await idOf("笔记.md")];
  // The size a text file's page is served with (its config's `look`).
  const pageLook = async (docId, view = "", project = folder) => {
    const page = await (await fetch(`${origin}/~${project}/generated/${docId}.html?view=${view}`)).text();
    const config = /<script\b[^>]*\bid="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(page)?.[1];
    assert.ok(config, `${docId}: a text page with its config`);
    return JSON.parse(config).look;
  };
  // A page's event stream, its `data:` lines kept as they come.
  const listen = (docId, view = "", project = folder) => new Promise((resolve, reject) => {
    const lines = [];
    const request = http.get({ host: "127.0.0.1", port, path: `/~${project}/__gallery/events?slug=${encodeURIComponent(docId)}&view=${view}` }, (response) => {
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
  const said = (stream, prefix) => stream.lines.filter((line) => line.startsWith(prefix));
  const appearance = async () => JSON.parse(await fs.readFile(globalLookFile(), "utf8"));

  // ---------- none chosen: the default ----------
  for (const docId of [json, txt, log]) assert.deepEqual(await pageLook(docId), { size: 0, own: false }, "no size chosen: the default");
  assert.deepEqual(textLook(), { size: 0 });

  // ---------- a file's own ----------
  const jsonPage = await listen(json);
  const txtPage = await listen(txt);
  const mdPage = await listen(md);
  const chosen = await post("/__gallery/folder/text-look", { slug: json, size: 3 });
  assert.deepEqual([chosen.status, chosen.body], [200, { ok: true, look: { size: 3, own: true } }], JSON.stringify(chosen));
  assert.ok(await waitFor(() => said(jsonPage, "text-look ").includes("text-look 3")), `its page told: ${JSON.stringify(jsonPage.lines)}`);
  assert.deepEqual(await pageLook(json), { size: 3, own: true }, "its page made again: its own size");
  assert.deepEqual(await pageLook(txt), { size: 0, own: false }, "another file not");
  assert.deepEqual(said(txtPage, "text-look "), [], "nor told");
  // Kept as meta.json's textSize, beside nothing else of it.
  const metaFile = path.join(data, "documents", json, "meta.json");
  const metaOf = async () => JSON.parse(await fs.readFile(metaFile, "utf8").catch(() => "{}"));
  assert.equal((await metaOf()).textSize, 3, `meta.json: ${JSON.stringify(await metaOf())}`);
  // Refused: a step past the bounds, a size it does not know, a file that is no text, none.
  for (const [body, status] of [[{ slug: json, size: TEXT_STEP_MOST + 1 }, 400], [{ slug: json, size: TEXT_STEP_LEAST - 1 }, 400], [{ slug: json, size: 1.5 }, 400], [{ slug: json, size: "huge" }, 400], [{ slug: json }, 400], [{ slug: "nosuchdocument", size: -1 }, 404], [{ size: -1 }, 404]]) {
    const refused = await post("/__gallery/folder/text-look", body);
    assert.equal(refused.status, status, `${JSON.stringify(body)}: ${JSON.stringify(refused)}`);
  }
  assert.equal((await post("/__gallery/folder/text-looks", { slug: "nosuchdocument" })).status, 404);
  assert.deepEqual(await pageLook(json), { size: 3, own: true }, "a refusal changes nothing");
  // An older page's word: its step.
  assert.deepEqual((await post("/__gallery/folder/text-look", { slug: json, size: "large" })).body, { ok: true, look: { size: 2, own: true } }, "大号 of an older page: +2");
  assert.ok(await waitFor(() => said(jsonPage, "text-look ").includes("text-look 2")));

  // Source and raw pages use the same controls. They never read or overwrite the rendered page's size.
  const mdFile = path.join(data, "documents", md, "meta.json");
  await fs.mkdir(path.dirname(mdFile), { recursive: true });
  const rendered = { size: "large", font: "serif" };
  await fs.writeFile(mdFile, JSON.stringify({ version: 1, look: rendered }));
  const source = await listen(md, "source");
  const use = (slug, size, project) => post("/__gallery/folder/text-look", { slug, size }, project);
  const apply = (slug, font, project) => post("/__gallery/folder/text-looks", { slug, font }, project);
  assert.deepEqual(await pageLook(md, "source"), { size: 0, own: false });
  assert.equal((await use(md, -1)).status, 200);
  assert.ok(await waitFor(() => source.lines.includes("text-look -1")), "open source page told its own choice");
  assert.deepEqual(await pageLook(md, "source"), { size: -1, own: true });
  assert.deepEqual(JSON.parse(await fs.readFile(mdFile, "utf8")).look, rendered);
  for (const [name, face] of [["网页.html", "source"], ["表格.csv", "raw"], ["数据.jsonl", "raw"]]) {
    const slug = await idOf(name);
    assert.equal((await use(slug, 4)).status, 200, name);
    assert.deepEqual(await pageLook(slug, face), { size: 4, own: true });
  }

  // Another folder, same name, a different size. Both open and closed files must follow a global choice.
  const other = path.join(base, "另一目录");
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, "笔记.md"), "# Other\n");
  const project = (await post("/__gallery/workspace/folder-add", { path: other, after: null }, null)).body.id;
  assert.ok(project && project !== folder);
  const foreign = await idOf("笔记.md", project);
  const foreignPage = await listen(foreign, "source", project);
  assert.equal((await use(foreign, 5, project)).status, 200);
  assert.deepEqual(await pageLook(foreign, "source", project), { size: 5, own: true });
  assert.deepEqual(await pageLook(md, "source"), { size: -1, own: true });

  await writeGlobalLook({ width: "wide" });
  assert.ok(await waitFor(() => said(mdPage, "look ").some((line) => line.includes("width=wide"))), "rendered document told its look");
  const made = await apply(json);
  const sync = { size: 2, basis: "mono" };
  assert.deepEqual(made, { status: 200, body: { ok: true, look: sync } });
  const revision = textLook().revision;
  assert.ok(revision);
  assert.deepEqual(await appearance(), { look: { width: "wide" }, text: { ...sync, revision } });
  assert.ok(await waitFor(() => [source, foreignPage, txtPage].every(stream => stream.lines.includes("text-look 2 mono"))), "open text and source pages in both folders told the same size");
  assert.deepEqual(said(mdPage, "text-look "), [], "the rendered page does not get text preferences");
  for (const slug of [txt, json, log]) assert.deepEqual(await pageLook(slug), { ...sync, own: false });
  assert.deepEqual(await pageLook(await idOf("表格.csv"), "raw"), { ...sync, own: false });
  assert.deepEqual(await pageLook(foreign, "source", project), { ...sync, own: false });

  // Reapplying the same displayed number replaces even a later individual adjustment.
  assert.equal((await use(txt, -1)).status, 200);
  assert.deepEqual(await pageLook(txt), { size: -1, basis: "mono", own: true });
  assert.deepEqual(await pageLook(md, "source"), { ...sync, own: false });
  // A delayed click must not apply a different size or invalidate another file's override.
  const applyShown = (shown) => post("/__gallery/folder/text-looks", { slug: md, font: "sans", ...shown });
  for (const stale of [{ ...sync, size: 3 }, { ...sync, basis: "sans" }]) {
    const refused = await applyShown(stale);
    assert.deepEqual([refused.status, refused.body.reason], [409, "changed"], "the displayed size no longer matches");
    assert.equal(textLook().revision, revision);
    assert.deepEqual(await pageLook(txt), { size: -1, basis: "mono", own: true });
  }
  assert.equal((await applyShown(sync)).status, 200);
  assert.notEqual(textLook().revision, revision);
  assert.deepEqual(await pageLook(txt), { ...sync, own: false });
  assert.equal((await use(foreign, 0, project)).status, 200);
  assert.equal((await apply(foreign, "sans", project)).status, 200);
  assert.deepEqual(await pageLook(txt), { size: 0, basis: "mono", own: false }, "zero is an explicit global step");
  assert.deepEqual(JSON.parse(await fs.readFile(mdFile, "utf8")).look, rendered);
  assert.equal(await fs.readFile(path.join(other, "笔记.md"), "utf8"), "# Other\n");

  // An older installation without revisions keeps its explicit size words.
  await fs.writeFile(globalLookFile(), JSON.stringify({ look: { width: "wide" }, text: { size: "small" } }));
  assert.deepEqual(textLook(), { size: -1 }, "an older appearance.json's 小号: −1");
  const txtMeta = path.join(data, "documents", txt, "meta.json");
  await fs.writeFile(txtMeta, JSON.stringify({ version: 1, look: { size: "large" } }));
  assert.deepEqual(await pageLook(txt), { size: 2, own: true });
  assert.equal((await use(txt, 4)).status, 200);
  const rewritten = JSON.parse(await fs.readFile(txtMeta, "utf8"));
  assert.deepEqual([rewritten.textSize, rewritten.look], [4, undefined]);
  assert.equal((await apply(txt, "sans")).status, 200);
  const kept = textLook();
  assert.equal(kept.basis, "sans");
  assert.equal(textLookOf(kept.size, "mono", kept.basis).px, 19.5);
  assert.equal(streamLineOf(kept.size, kept.basis), 30);
  await writeGlobalLook({ font: "serif" });
  assert.deepEqual(await appearance(), { look: { font: "serif" }, text: kept }, "the rendered default preserves the synchronized text size and revision");
  // A file that does not read, or a `text` it does not know: the default.
  await fs.writeFile(globalLookFile(), JSON.stringify({ look: { font: "serif" }, text: { size: "huge" } }));
  assert.deepEqual(textLook(), { size: 0 });
  await fs.writeFile(globalLookFile(), JSON.stringify({ look: { font: "serif" }, text: { size: TEXT_STEP_MOST + 1 } }));
  assert.deepEqual(textLook(), { size: 0 });
  await fs.writeFile(globalLookFile(), "{ not json");
  assert.deepEqual([textLook(), workspaceLook(mine)], [{ size: 0 }, {}]);

  // Never the user's files.
  for (const [name, hash] of Object.entries(before)) assert.equal(await hashOf(name), hash, `${name} untouched`);
} finally {
  for (const request of streams) request.destroy();
  await server.close();
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

// A per-file write has reached the server. Both its echo and another tab's newer choice
// arrive over the stream before the first HTTP response reaches the page.
{
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM();
  const prior = { document: globalThis.document, addEventListener: globalThis.addEventListener };
  globalThis.document = window.document;
  globalThis.addEventListener = window.addEventListener.bind(window);
  try {
    const { createReading } = await import("../../src/editor/page/text-view/reading.mjs");
    const root = document.body;
    const reading = createReading({ config: {}, name: "笔记.md", root, post: async () => {
      reading.toldSize("1");
      reading.toldSize("5 mono");
      return { ok: true, look: { size: 1, own: true } };
    } });
    reading.setSize(1);
    await new Promise(setImmediate);
    assert.deepEqual([reading.size, reading.basis, root.style.getPropertyValue("--tv-size")], [5, "mono", "18px"], "late per-file response cannot undo a global choice");
  } finally {
    window.close();
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
}

console.log("Checked source and plain text font sizes, independent rendering, legacy choices, live sync across folders and unchanged files.");
