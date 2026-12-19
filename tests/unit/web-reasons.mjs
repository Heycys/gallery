import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { GALLERY_ORIGIN } from "../../src/server/origins.mjs";
import { EDIT_MOST, REFUSALS as PAGE_REFUSALS, readPage } from "../../src/formats/web-html/projection.mjs";
import { REFUSALS as WRITE_REFUSALS } from "../../src/formats/web-html/put.mjs";
import { PARSE_TIME, poolFacts, projectInWorker, stopPool } from "../../src/formats/web-html/parse-pool.mjs";
import { PICTURE_MOST, editReason, pictureReason, targetReason, titleReason } from "../../src/editor/page/web-reasons.mjs";
import { UPLOAD_LIMITS } from "../../src/shared/media.mjs";
import { readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { createTally, judgeWrite } from "./format-corpus-kit.mjs";
import { judgeWritten, operationsFor } from "./fixtures/web-html-judge.mjs";

// A plain page's words changed where they stand, what is left of its writing once the top bar's old edit mode went (docs/folders.md
// "Words changed where they stand", "An element or an area picked"): the reasons the page says (src/editor/page/web-reasons.mjs:
// every code the server answers put in the reader's words, none of them the catch-all), Gallery's origin (src/server/origins.mjs),
// the worker's time limit (src/formats/web-html/parse-pool.mjs), and the folder runtime's routes as the live preview asks them:
// POST /__gallery/folder/web-edit takes `target` and `write` alone (the edit mode's open, edit, state and close: 400 operation),
// the content source answers no /p/ address (the edit projection gone), an upload is the live preview's alone (`live: true`, of
// Gallery's origin: 403 otherwise), the host page's config carries the edit's token up to 2 MB and none past it (the top bar's
// 只读 then), and the corpus's plain pages written through the live preview's write without one silent corruption. Its target
// and write themselves: tests/unit/web-target.mjs.

// ---------- the reasons ----------
{
  assert.equal(PICTURE_MOST, UPLOAD_LIMITS.image, "the largest picture picked: the server's");
  const fallback = editReason("no-such-code");
  assert.equal(fallback, "这次修改没有存", "an unknown code: the catch-all");
  // Every code a write or a page is refused by has words of its own, but those of the edit mode gone (the <title> edited by its
  // bar, a link's data-gallery-href the projection showed) and those no live write meets (a title's own write, an operation's shape).
  const NONE = new Set(["title", "projected", "notitle", "operation", "ordinal"]);
  // A picture's or a link's alone (a link left open made again, a page with a <base>) has them where 换图 says it (pictureReason).
  const pictureFallback = pictureReason("no-such-code");
  for (const code of Object.keys({ ...PAGE_REFUSALS, ...WRITE_REFUSALS })) {
    if (NONE.has(code)) continue;
    const words = editReason(code) !== fallback ? editReason(code) : pictureReason(code);
    assert.ok(typeof words === "string" && words.length > 0 && /[一-鿿]/.test(words), code);
    assert.ok(words !== fallback && words !== pictureFallback, `${code}: words of its own, not the catch-all`);
  }
  // The edit target's own (src/formats/web-html/target.mjs), each of its own; a count said where several look alike.
  for (const code of ["dynamic", "blocks", "mixed", "long", "changed", "unsure", "body", "reshaped"]) assert.ok(targetReason(code).length > 0 && targetReason(code) !== targetReason("other-code"), code);
  assert.match(targetReason("ambiguous", 3), /3 处/);
  // Past 2 MB a double-click says what the top bar's 只读 says (web-page.mjs READ_ONLY): read and noted, never changed (hi-drop's check).
  assert.equal(targetReason("large"), "超过 2 MB 的网页只能看和批注，Gallery 不改它的字", "past 2 MB: the top bar's words");
  const pageSource = await fs.readFile(new URL("../../src/editor/page/web-page.mjs", import.meta.url), "utf8");
  assert.ok(pageSource.includes(`: t("${targetReason("large")}");`) && /^const READ_ONLY = /m.test(pageSource), "the top bar's 只读 the same words");
  // 修改网页标题's refusals (hi-title): each of its own, in the reader's words (no <title>, no 字符引用, no &nbsp;: hi-title's check,
  // the user's of 2026-10-23); a .git file's the words its 只读 says.
  const titleFallback = titleReason("no-such-code");
  for (const code of ["entity", "before", "changed", "notitle", "parser", "attributes", "select", "foreign", "elsewhere", "readonly", "text", "large", "busy", "offline"]) {
    const words = titleReason(code);
    assert.ok(/[一-鿿]/.test(words) && words !== titleFallback, `${code}: words of its own`);
    assert.ok(!/<|>|&|字符引用|title/i.test(words), `${code}: no markup in the reader's words (${words})`);
  }
  assert.ok(pageSource.includes(`t("${titleReason("readonly")}")`), "a .git file's 只读 says what its title's refusal says");
  assert.match(pictureReason("ambiguous", 4), /4 张/);
  for (const code of ["readdressed", "altered", "many", "dynamic"]) assert.ok(pictureReason(code).includes("批注"), `${code}: only a note`);
  // Gallery's origin: 127.0.0.1 or localhost at a port, nothing else.
  assert.ok(GALLERY_ORIGIN.test("http://127.0.0.1:8080") && GALLERY_ORIGIN.test("http://localhost:1"));
  for (const bad of ["null", "https://127.0.0.1:8080", "http://127.0.0.1.evil:80", "http://127.0.0.1:8080/", "http://example.com"]) assert.equal(GALLERY_ORIGIN.test(bad), false, bad);
}

// ---------- the worker's time limit ----------
{
  assert.equal(PARSE_TIME, 8000);
  const bytes = new TextEncoder().encode(`<!doctype html><title>t</title>${"<p>一段字</p>".repeat(20000)}`);
  const first = await projectInWorker(bytes);
  assert.equal(first.ok, true, "read in the worker");
  const started = poolFacts().started;
  const past = await projectInWorker(bytes, { time: 1 });
  assert.deepEqual(past, { ok: false, reason: "costly" }, "past its time: a page too costly, never a server held");
  assert.equal(poolFacts().running, false, "the worker ended");
  const again = await projectInWorker(bytes);
  assert.equal(again.ok, true, "the next job: another worker");
  assert.equal(poolFacts().started, started + 1);
  assert.deepEqual(await projectInWorker(new Uint8Array(EDIT_MOST + 1)), { ok: false, reason: "large" }, "past 2 MB: never parsed");
  // A worker of each folder, a lane (MF-5b's review, its eighth): one folder's page that runs long holds that folder's jobs
  // alone, and one past its time ends that folder's worker alone.
  const heavy = new TextEncoder().encode(`<!doctype html><title>t</title>${"<p>一段字</p>".repeat(120000)}`);
  const done = [];
  const slow = projectInWorker(heavy, { lane: "fp-slow" }).then((answer) => done.push(["slow", answer.ok]));
  const quick = projectInWorker(new TextEncoder().encode("<!doctype html><title>q</title><p>快</p>"), { lane: "fp-quick" }).then((answer) => done.push(["quick", answer.ok]));
  await Promise.all([slow, quick]);
  assert.deepEqual(done, [["quick", true], ["slow", true]], "another folder's page is not held behind it");
  assert.deepEqual(await projectInWorker(bytes, { lane: "fp-slow", time: 1 }), { ok: false, reason: "costly" });
  assert.deepEqual([poolFacts("fp-slow").running, poolFacts("fp-quick").running], [false, true], "the other folder's worker runs on");
  stopPool();
  assert.equal(poolFacts().lanes, 0);
}

// ---------- the routes ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-web-reasons-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const TOKEN = "e".repeat(32);
const root = path.join(temporary, "site");
const state = path.join(temporary, "state");
const PAGE = `<!doctype html>\n<html><head><meta charset="utf-8"><title>报表</title></head>\n<body><h1>一月</h1><p onclick="steal()">收入 <b>12</b> 万</p><script>document.title = "ran"</script></body></html>\n`;
await write(path.join(root, "page.html"), PAGE);
await write(path.join(root, "big.html"), `<!doctype html><title>大</title><p>${"x".repeat(EDIT_MOST)}</p>`);
const PICTURES = '<!doctype html>\n<html><head><meta charset="utf-8"><title>图</title></head><body><p><a href="old.html">旧链接</a></p><img src=\'one.png\' alt="一"><img src="two.png" srcset="two@2x.png 2x"></body></html>\n';
await write(path.join(root, "pictures.html"), PICTURES);
await write(path.join(root, "based.html"), '<!doctype html><html><head><meta charset="utf-8"><base href="../"><title>基</title></head><body><p>字</p><img src="a.png"></body></html>');
await write(path.join(root, "sub", "nested.html"), '<!doctype html><html><head><meta charset="utf-8"><title>里</title></head><body><img src="../one.png"></body></html>');
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-ddd444", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;
// A request as a browser would not send it (its Host among the headers given): http.request.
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
const posted = async (route, body, { token = TOKEN, originHeader = origin } = {}) => {
  const answer = await raw(`${origin}${route}`, { method: "POST", headers: { Origin: originHeader, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  let parsed = null;
  try {
    parsed = JSON.parse(answer.body);
  } catch {}
  return { status: answer.status, body: parsed };
};
const edit = (body, options) => posted("/__gallery/folder/web-edit", body, options);
const upload = (body, options) => posted("/__gallery/edit/upload", body, options);
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const file = (relative) => fs.readFile(path.join(root, relative), "utf8");
const configOf = async (id) => JSON.parse(/<script type="application\/json" id="gallery-web">([^<]*)<\/script>/.exec((await raw(`${origin}/generated/${id}.html`)).body)[1]);
// The version the live preview writes at: the target's answer for the version its page is served at (any words: a refusal says it too).
const versionOf = async (id) => {
  const shown = (await configOf(id)).notes.version;
  const answer = await edit({ slug: id, action: "target", shown, anchor: { quote: "·", prefix: "", suffix: "", hint: null } });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.version;
};
let request = 0;
const nextRequest = () => `req-${String(++request).padStart(6, "0")}`;

try {
  const doc = idOf("page.html");
  assert.ok(doc);
  // The host page: the edit's config up to 2 MB (the token, the name its words not saved are given back by), none past it (the
  // top bar's 只读 then); its notes' token whatever its size.
  assert.deepEqual((await configOf(doc)).edit, { token: TOKEN, name: "page" });
  const bigConfig = await configOf(idOf("big.html"));
  assert.equal(bigConfig.edit, null, "past 2 MB: no edit");
  assert.equal(bigConfig.notes.token, TOKEN, "its notes' token, whatever its size");
  const hostPage = (await raw(`${origin}/generated/${doc}.html`)).body;
  assert.ok(!/role="toolbar"/.test(hostPage), "no edit mode's bar on the host page");
  const source = runtime.content(); // started by the host page
  assert.equal(source.project, undefined, "the content source makes no edit projection");

  // The edit mode's actions are gone: 400 operation, the file untouched; the route's own checks before them as before.
  const version = await versionOf(doc);
  for (const action of ["open", "edit", "state", "close", "projection", undefined]) {
    const answer = await edit({ slug: doc, action, session: "s".repeat(24), version, request: nextRequest(), op: "text", ordinal: 3, before: "收入 ", after: "伪造 " });
    assert.deepEqual([answer.status, answer.body?.reason], [400, "operation"], String(action));
  }
  assert.equal((await edit({ slug: doc, action: "open" }, { token: "x" })).status, 403, "the token first");
  assert.equal((await edit({ slug: "fp-ddd444/nope", action: "open" })).status, 404);
  assert.equal(await file("page.html"), PAGE, "untouched");
  // The content source's /p/ address: nothing there (a page, a sheet, to a frame or another site's request alike).
  const capability = source.capability;
  for (const [address, headers] of [
    [`/p/${capability}/fp-ddd444/page.html`, { "Sec-Fetch-Dest": "iframe" }],
    [`/p/${"A".repeat(24)}/fp-ddd444/page.html`, { "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "same-site" }],
    [`/p/${capability}/fp-ddd444/page.html`, {}],
  ]) assert.equal((await raw(`${source.origin}${address}`, { headers })).status, 404, address);
  assert.equal((await raw(`${source.origin}/p/${capability}/fp-ddd444/page.html`, { headers: { "Sec-Fetch-Site": "cross-site", Origin: "null" } })).status, 403, "another site's: refused as /c/ refuses it");
  assert.equal((await raw(`${source.origin}/c/${capability}/fp-ddd444/page.html`, { headers: { "Sec-Fetch-Dest": "iframe" } })).status, 200, "the live preview's /c/ as before");

  // A text written by the live preview: its words alone, its markup escaped; the history keeps the reader's write.
  const ordinal = readPage(PAGE).texts.find((each) => each.value === "收入 ").ordinal;
  const wrote = await edit({ slug: doc, action: "write", version, request: nextRequest(), edits: [{ op: "text", ordinal, before: "收入 ", after: "支出 <&> " }] });
  assert.equal(wrote.body?.wrote, true, JSON.stringify(wrote.body));
  assert.equal(await file("page.html"), PAGE.replace("收入 <b>", "支出 &lt;&amp;> <b>"), "the text's bytes alone; the handler and the script as they were");
  assert.deepEqual(Object.keys(wrote.body).sort(), ["ok", "sse", "version", "wrote"], "the live preview's answer: no table, no projection");
  const stale = await edit({ slug: doc, action: "write", version, request: nextRequest(), edits: [{ op: "text", ordinal: 1, before: "一月", after: "二月" }] });
  assert.deepEqual([stale.body.wrote, stale.body.conflicts?.[0]?.reason], [false, "changed"], "an old version: a conflict, nothing written");
  const listed = await posted("/__gallery/edit/history", { slug: doc, action: "versions" });
  assert.ok(listed.body.versions.some((each) => each.by === "reader"), "the reader's write among the versions");

  // ---------- 换图's upload (W5): the live preview's alone ----------
  {
    const id = idOf("pictures.html");
    const assets = async (dir = "assets") => (await fs.readdir(path.join(root, dir)).catch(() => [])).sort();
    const data = PNG.toString("base64");
    // Without `live: true` (the edit mode's session gone with it), with a session named, of another origin: nothing put anywhere.
    for (const body of [{ slug: id, kind: "image", name: "a.png", data }, { slug: id, kind: "image", session: "x".repeat(24), name: "a.png", data }, { slug: id, kind: "image", live: true, session: "x".repeat(24), name: "a.png", data }, { slug: id, kind: "image", live: "yes", name: "a.png", data }]) {
      const answer = await upload(body);
      assert.deepEqual([answer.status, answer.body?.reason], [403, "live"], JSON.stringify(body).slice(0, 80));
    }
    for (const originHeader of [source.origin, "null", "http://example.com"]) assert.equal((await upload({ slug: id, kind: "image", live: true, name: "a.png", data }, { originHeader })).status, 403, originHeader);
    assert.equal((await upload({ slug: id, kind: "image", live: true, url: "https://example.com/a.png", data })).status, 400, "a download: never");
    assert.equal((await upload({ slug: id, kind: "image", live: true, name: "a.txt", data: Buffer.from("not a picture").toString("base64") })).status, 422, "no picture");
    assert.deepEqual(await assets(), [], "nothing put anywhere yet");
    // Put beside the page, named by its content; the same picture again the same file, never written again.
    const put = await upload({ slug: id, kind: "image", live: true, name: "新 图#1.png", data });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.match(put.body.address, /^assets\/image-[0-9a-f]{12}\.png$/);
    assert.deepEqual(await assets(), [put.body.name]);
    const time = (await fs.stat(path.join(root, put.body.path))).mtimeMs;
    assert.equal((await upload({ slug: id, kind: "image", live: true, name: "again.png", data })).body.address, put.body.address);
    assert.equal((await fs.stat(path.join(root, put.body.path))).mtimeMs, time, "not written again");
    assert.equal(await file("pictures.html"), PICTURES, "the page untouched by an upload");
    // Its address written by the live preview's write: the src's value alone, its quotes kept.
    const swapped = await edit({ slug: id, action: "write", version: await versionOf(id), request: nextRequest(), edits: [{ op: "attribute", kind: "image", ordinal: 0, before: "one.png", after: put.body.address }] });
    assert.equal(swapped.body?.wrote, true, JSON.stringify(swapped.body));
    assert.equal(await file("pictures.html"), PICTURES.replace("src='one.png'", `src='${put.body.address}'`));
    // A title must still match the original words.
    {
      const before = await file("pictures.html");
      const title = await edit({ slug: id, action: "write", version: await versionOf(id), request: nextRequest(), edits: [{ op: "title", before: "不是这个", after: "新图" }] });
      assert.deepEqual([title.status, title.body?.wrote, title.body?.conflicts?.[0]?.reason], [200, false, "before"], JSON.stringify(title.body));
      assert.equal(await file("pictures.html"), before, "a title of other words: nothing written");
    }
    const linked = await edit({ slug: id, action: "write", version: await versionOf(id), request: nextRequest(), edits: [{ op: "attribute", kind: "link", ordinal: 0, before: "old.html", after: "new.html" }] });
    assert.equal(linked.body?.wrote, true, JSON.stringify(linked.body));
    assert.equal(await file("pictures.html"), PICTURES.replace("src='one.png'", `src='${put.body.address}'`).replace('href="old.html"', 'href="new.html"'), "the href's value alone");
    // A page in a folder: its pictures beside it.
    const nestedId = idOf("sub/nested.html");
    const nestedPut = await upload({ slug: nestedId, kind: "image", live: true, name: "x.png", data });
    assert.deepEqual([nestedPut.body.address, nestedPut.body.path], [put.body.address, `sub/${put.body.address}`]);
    // A page with a <base href>: refused before a picture is put anywhere.
    const before = await assets();
    const basedPut = await upload({ slug: idOf("based.html"), kind: "image", live: true, name: "x.png", data });
    assert.deepEqual([basedPut.status, basedPut.body.reason], [409, "based"], JSON.stringify(basedPut.body));
    assert.deepEqual(await assets(), before, "nothing put");
  }

  // The corpus's plain pages (MF-0's: tests/fixtures/formats/) through the live preview's write: each page put in the folder as it
  // is, each operation the live preview sends (a text, a picture's address: of tests/unit/fixtures/web-html-judge.mjs
  // operationsFor) posted one at a time with the file's version and judged on the bytes on the disk, the file put back before the
  // next. Silent corruption none.
  {
    const tally = createTally();
    const reasons = {};
    for (const sample of samplesOf("html")) {
      const bytes = readSample(sample);
      const relative = `corpus/${sample.id}.html`;
      await write(path.join(root, relative), bytes);
      await runtime.noticed([relative]);
      const id = idOf(relative);
      assert.ok(id, relative);
      const live = operationsFor(bytes, { seed: 11 + sample.id.length, count: 4, perText: 1 }).filter((operation) => operation.op === "text" || (operation.op === "attribute" && operation.kind === "image"));
      for (const operation of live) {
        if (Buffer.compare(await fs.readFile(path.join(root, relative)), bytes) !== 0) {
          await fs.writeFile(path.join(root, relative), bytes);
          await runtime.noticed([relative]);
        }
        const shown = (await configOf(id)).notes.version;
        const target = await edit({ slug: id, action: "target", shown, anchor: { quote: "·", prefix: "", suffix: "", hint: null } });
        const at = target.body?.version ?? { source: "h:0", interpretation: "", location: "", grant: "" };
        const answer = await edit({ slug: id, action: "write", version: at, request: nextRequest(), edits: [operation] });
        const after = await fs.readFile(path.join(root, relative));
        const wrote = answer.status === 200 && answer.body?.wrote === true;
        if (!wrote) {
          const reason = answer.body?.conflicts?.[0]?.reason ?? answer.body?.reason ?? (answer.body?.wrote === false ? "unchanged" : String(answer.status));
          reasons[reason] = (reasons[reason] ?? 0) + 1;
        }
        // A page of corpus/: a picture's address may go up one folder (the folder's root), never two.
        tally.add(sample, wrote ? judgeWritten(bytes, operation, after, { depth: 1 }) : judgeWrite({ before: bytes, after, edits: [], accepted: false }), JSON.stringify(operation).slice(0, 160));
      }
    }
    tally.assertNoSilentCorruption({ minimum: 100 });
    assert.ok(tally.rates().correct > 0.4, `most of what a reader edits written: ${tally.line()}`);
    console.log(`web-reasons, the corpus's plain pages through the live preview's write: ${tally.line()} (refused: ${Object.entries(reasons).map(([code, count]) => `${code} ${count}`).join(", ")})`);
  }

  // The watcher's news after Gallery's own write leaves the detection sure only while the file holds the very bytes written
  // (MF-5b's recheck, its eighth): another program's Gallery document of the same size, its old time put back, is one, never
  // written as a plain page; made a plain page again so, a plain page.
  {
    const plainPage = `<!doctype html><html><head><meta charset="utf-8"><title>报表</title></head><body><p>收入</p><p>支出</p></body></html>\n${" ".repeat(200)}`;
    const sized = (size, head, tail, fill) => `${head}${fill.repeat(size - Buffer.byteLength(head) - Buffer.byteLength(tail))}${tail}`;
    const formatOf = (id) => runtime.store().list().find((each) => each.id === id)?.format;
    const swap = async (relative, text) => {
      const target = path.join(root, relative);
      const was = await fs.stat(target);
      const swapped = text(was.size);
      await fs.writeFile(target, swapped);
      await fs.utimes(target, was.atime, was.mtime);
      assert.equal((await fs.stat(target)).size, was.size);
      await runtime.noticed([relative]);
      await raw(`${origin}/generated/${idOf(relative)}.html`); // opened again: detected
      return swapped;
    };
    await write(path.join(root, "swap.html"), plainPage);
    await runtime.noticed(["swap.html"]);
    const swapId = idOf("swap.html");
    const at = readPage(plainPage).texts.find((each) => each.value === "支出").ordinal;
    assert.equal((await edit({ slug: swapId, action: "write", version: await versionOf(swapId), request: nextRequest(), edits: [{ op: "text", ordinal: at, before: "支出", after: "支出啊" }] })).body.wrote, true);
    await runtime.noticed(["swap.html"]); // the watcher's news of Gallery's own write
    assert.equal(formatOf(swapId), "web-html");
    const galleryDoc = await swap("swap.html", (size) => sized(size, '<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>G</title></head><body><main class="doc-page"><p>', "</p></main></body></html>\n", "x"));
    assert.equal(formatOf(swapId), "gallery-html", "another program's Gallery document of the same size and time: one");
    const refused = await edit({ slug: swapId, action: "write", version: { source: "h:0", interpretation: "", location: "", grant: "" }, request: nextRequest(), edits: [{ op: "text", ordinal: at, before: "x", after: "y" }] });
    assert.deepEqual([refused.status, refused.body?.reason], [409, "format"]);
    assert.equal(await file("swap.html"), galleryDoc, "never written");
    const plainAgain = await swap("swap.html", (size) => sized(size, '<!doctype html><html><head><meta charset="utf-8"><title>别的网页</title></head><body><p>', "</p></body></html>\n", "y"));
    assert.equal(formatOf(swapId), "web-html", "and back: a plain page");
    assert.equal(await file("swap.html"), plainAgain);
  }
} finally {
  stopPool();
  await new Promise((resolve) => server.close(resolve));
  server.closeAllConnections?.();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log("web-reasons: the reasons, the worker's time limit, the live preview's routes alone (no edit mode, no /p/, an upload of its own)");
