import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { findBrowser, closeSharedBrowser } from "../../src/transfer/browser.mjs";
import { boundedState } from "../../src/formats/markdown/bounded.mjs";
import { INLINE, described } from "../fixtures/rich/ctrl-c.mjs";
import { richNotesSaid } from "../../src/shared/rich-notes.mjs";

// POST /__gallery/transfer/rich (src/server/folder-rich.mjs; docs/workbench.md "Import and export"): 复制为富文本 of a whole document
// (a Gallery document, a Markdown file) and of what is selected on its page (the blocks Ctrl+C describes, a block's own words, a
// text's HTML), as { ok, html, text, notes }; the edit service's checks (the token, the Origin, a POST), a body past 16 MB 413, a
// document the folder has not 404, a Markdown file shown as its raw text 422 "costly", a conversion past its time 422 "time"; its
// pictures the document's own alone (as its page has them: its media routes' addresses, its file's references), never another
// document's nor a file out of the folder; nothing of this computer's or of Gallery's in what it answers, nothing written.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-rich-route-")));
const TOKEN = "e".repeat(32);
const NATIVE = "c5250c06-1b2a-4c3d-8e4f-5a6b7c8d9e0f";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const OTHER = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"); // another document's, told apart by its type
const FIXTURE = (await fs.readFile(new URL("../fixtures/rich/all-blocks.html", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const gallery = (body, native = NATIVE) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:id" content="${native}">
<meta name="gallery:format" content="1">
<title>方案</title>
</head>
<body>
<main class="doc-page" data-doc-id="${native}">
  <header class="doc-header"><h1 class="doc-title">方案</h1></header>
${body}
</main>
</body>
</html>
`;
const CHART = `  <figure class="doc-figure"><h3>工时图表</h3><div data-doc-chart="bars"><script type="application/json">[{"名称":"甲","工时":3},{"名称":"乙","工时":5}]</script></div><figcaption>图表的说明</figcaption></figure>`;

const root = path.join(temporary, "project");
for (const folder of ["memos/assets", "others/assets", "figures"]) await fs.mkdir(path.join(root, ...folder.split("/")), { recursive: true });
await fs.mkdir(path.join(temporary, "outside"), { recursive: true });
const written = {
  "memos/doc.html": gallery(`  <p data-block-id="para0001">第一段，有<strong>粗体</strong>。</p>
  <table data-block-id="tabl0001"><thead><tr><th>项</th></tr></thead><tbody><tr><td>甲</td></tr></tbody></table>
  <figure class="doc-image"><img src="assets/image-aaaaaaaaaaaa.png" alt="方块"><figcaption></figcaption></figure>
  <figure class="doc-image"><img src="../../outside/secret.png" alt="外面的"><figcaption></figcaption></figure>
${CHART}`),
  "others/other.html": gallery(`  <figure class="doc-image"><img src="assets/image-bbbbbbbbbbbb.gif" alt=""><figcaption></figcaption></figure>`, "d5250c06-1b2a-4c3d-8e4f-5a6b7c8d9e0f"),
  "others/fixture.html": FIXTURE,
  "plan.md": "# 计划\n\n一段**粗体**，公式 $x^2$。\n\n- [x] 做完的\n- [ ] 没做的\n\n| 项 | 数 |\n| --- | ---: |\n| 甲 | 1 |\n\n![图](figures/a.png)\n\n![外面](../outside/secret.png)\n",
  "busy.md": "# 忙的时候\n\n一段。\n",
};
const browser = Boolean(findBrowser() && existsSync(findBrowser()));
// A document of a chart and a heavy attachment (its charts' page is made only where a browser is).
const ATTACHED = 64 * 1024 * 1024;
if (browser) {
  await fs.mkdir(path.join(root, "heavy", "assets"), { recursive: true });
  written["heavy/light.html"] = gallery(`  <p data-block-id="para0001">一段。</p>
${CHART}`, "f5250c06-1b2a-4c3d-8e4f-5a6b7c8d9e0f");
  written["heavy/heavy.html"] = gallery(`  <p data-block-id="para0001">一段。</p>
${CHART}
  <figure class="doc-file"><a class="doc-file-link" href="assets/big.bin" download="big.bin"><span class="doc-file-name">big.bin</span></a><figcaption></figcaption></figure>`, "e5250c06-1b2a-4c3d-8e4f-5a6b7c8d9e0f");
  const handle = await fs.open(path.join(root, "heavy", "assets", "big.bin"), "w");
  const chunk = Buffer.alloc(8 * 1024 * 1024, 7);
  for (let at = 0; at < ATTACHED; at += chunk.length) await handle.write(chunk);
  await handle.close();
}
for (const [name, text] of Object.entries(written)) await fs.writeFile(path.join(root, ...name.split("/")), text);
await fs.writeFile(path.join(root, "memos", "assets", "image-aaaaaaaaaaaa.png"), PNG);
await fs.writeFile(path.join(root, "others", "assets", "image-bbbbbbbbbbbb.gif"), OTHER);
await fs.writeFile(path.join(root, "figures", "a.png"), PNG);
await fs.writeFile(path.join(temporary, "outside", "secret.png"), OTHER);

const data = path.join(temporary, "data");
const id = "fp-ffffffffffffffffffffffffff";
const warned = [];
const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, watch: false, token: TOKEN, logger: { warn: (said) => warned.push(said), info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const ROUTE = "/__gallery/transfer/rich";
const ask = (body, { method = "POST", token = TOKEN, from = origin, raw = null } = {}) => fetch(`${origin}${ROUTE}`, {
  method,
  headers: { ...(from ? { Origin: from } : {}), ...(token ? { "X-Gallery-Token": token } : {}), ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
  ...(method === "POST" ? { body: raw ?? JSON.stringify(body) } : {}),
}).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const ids = Object.fromEntries(Object.keys(written).map((name) => [name, idOf(name)]));
for (const name of Object.keys(written)) {
  assert.ok(ids[name], `${name} listed`);
  await (await fetch(`${origin}/generated/${ids[name]}.html`)).text(); // opened, as a page that asks was
}
// What nothing it answers may hold: this computer's addresses and folders, Gallery's routes, marks and ids.
const FORBIDDEN = [/127\.0\.0\.1/, /localhost/i, /\/~fp-/, /__gallery/, /data-ge-/, /data-block-id/, /data-doc-/, /gallery[:-]/, /class=/, /<script/i, /[A-Za-z]:\\/, new RegExp(NATIVE), new RegExp(TOKEN), /gallery-rich-route-/, /outside/];
const clean = (said, { html, text }) => {
  const bare = html.replace(/data:image\/[a-z+]+;base64,[^"]*/g, "data:");
  for (const pattern of [...FORBIDDEN, ...Object.values(ids).map((each) => new RegExp(each))]) {
    assert.doesNotMatch(bare, pattern, `${said}: its HTML holds nothing like ${pattern}`);
    assert.doesNotMatch(text, pattern, `${said}: nor its text`);
  }
};

try {
  // ---------- a whole Gallery document ----------
  {
    const { status, body } = await ask({ slug: ids["memos/doc.html"] });
    assert.equal(status, 200, JSON.stringify(body)?.slice(0, 400));
    assert.equal(body.ok, true);
    assert.deepEqual(Object.keys(body).sort(), ["html", "notes", "ok", "text"]);
    clean("a Gallery document", body);
    assert.match(body.html, /^<h1>方案<\/h1><p>第一段，有<strong>粗体<\/strong>。<\/p><table/, "its title and its blocks");
    assert.ok(body.html.includes(`<img src="data:image/png;base64,${PNG.toString("base64")}" alt="方块"`), "its picture's bytes");
    assert.ok(body.html.includes("[图片：外面的]") && !body.html.includes(OTHER.toString("base64")), "a picture out of the folder never read: its name");
    assert.match(body.text, /^方案\n\n第一段，有粗体。/, "its words");
    if (browser) {
      assert.match(body.html, /<p><img src="data:image\/png;base64,[^"]{400,}" alt="工时图表" width="\d+" height="\d+"/, "its chart a picture");
      assert.deepEqual(body.notes, { pictures: 2, overBudget: 0, chartsAsTables: 0, formulasAsText: 0, picturesAsNames: 1, remote: 0, skipped: 0 });
    } else assert.equal(body.notes.chartsAsTables, 1, "its chart its data's table");
  }

  // ---------- a whole page's charts: the page they are taken on holds none of the document's files out of its cards ----------
  // (A chart and 80 MB of attachments once took the server's heap past 2 GB: the page made in its thread with every file of
  // the document in it as a data: address, a Markdown export's the same.)
  if (browser) {
    const MB = 1024 * 1024;
    const peakOf = async (asked) => {
      let peak = 0;
      const sample = () => {
        const { heapUsed, external } = process.memoryUsage();
        peak = Math.max(peak, heapUsed + external);
      };
      sample();
      const timer = setInterval(sample, 5);
      try {
        const answer = await asked();
        sample();
        return { answer, peak };
      } finally {
        clearInterval(timer);
      }
    };
    const exported = (slug) => fetch(`${origin}/__gallery/transfer/export`, { method: "POST", headers: { Origin: origin, "X-Gallery-Token": TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ slug, options: { format: "markdown" } }) })
      .then(async (response) => ({ status: response.status, size: (await response.arrayBuffer()).byteLength }));
    const light = await peakOf(() => ask({ slug: ids["heavy/light.html"] }));
    const heavy = await peakOf(() => ask({ slug: ids["heavy/heavy.html"] }));
    assert.equal(heavy.answer.status, 200, JSON.stringify(heavy.answer.body)?.slice(0, 300));
    assert.equal(heavy.answer.body.notes.pictures, 1, `its chart a picture: ${JSON.stringify(heavy.answer.body.notes)}`);
    assert.ok(heavy.peak - light.peak < ATTACHED, `the server's memory at its peak ${Math.round(heavy.peak / MB)} MB, ${Math.round(light.peak / MB)} MB for a document of no attachment: it reads none of its ${ATTACHED / MB} MB`);
    // Its Markdown export, which zips the attachment: read once, not made a page's text.
    const lightZip = await peakOf(() => exported(ids["heavy/light.html"]));
    const heavyZip = await peakOf(() => exported(ids["heavy/heavy.html"]));
    assert.deepEqual([lightZip.answer.status, heavyZip.answer.status], [200, 200]);
    assert.ok(heavyZip.peak - lightZip.peak < 2 * ATTACHED, `its Markdown export's memory at its peak ${Math.round(heavyZip.peak / MB)} MB, ${Math.round(lightZip.peak / MB)} MB for a document of no attachment`);
  }

  // ---------- a whole Markdown file ----------
  {
    const { status, body } = await ask({ slug: ids["plan.md"] });
    assert.equal(status, 200, JSON.stringify(body)?.slice(0, 400));
    clean("a Markdown file", body);
    assert.match(body.html, /^<h1>计划<\/h1><p>一段<strong>粗体<\/strong>，公式 /);
    assert.ok(body.html.includes("☑ 做完的") && body.html.includes("☐ 没做的"), "its to-dos");
    assert.ok(body.html.includes(`data:image/png;base64,${PNG.toString("base64")}`), "its picture, from beside the file");
    assert.ok(body.html.includes("[图片：外面]") && !body.html.includes(OTHER.toString("base64")), "one out of the folder: its name");
    assert.match(body.html, browser ? /<img src="data:image\/png;base64,[^"]+" alt="x\^2"/ : /\$x\^2\$/, "its formula");
    assert.doesNotMatch(body.text, /\*\*|\|\s*---/, "its text no Markdown");
  }

  // ---------- what is selected ----------
  {
    const slug = ids["memos/doc.html"];
    const served = `${origin}/__gallery/edit/asset/${slug}/assets/image-aaaaaaaaaaaa.png?v=0a1b`;
    const words = { type: "words", words: ["整体块的字"], pictures: [`/~${id}/__gallery/edit/asset/${slug}?src=${encodeURIComponent("../figures/a.png")}`] };
    const blocks = [{ type: "paragraph", html: "选中的一段" }, words, { type: "nothing-of-the-sort" }, { type: "words", words: [{ not: "words" }] }];
    const { status, body } = await ask({ slug, own: { blocks } });
    assert.equal(status, 200, JSON.stringify(body)?.slice(0, 400));
    clean("selected blocks", body);
    assert.ok(body.html.includes("<p>选中的一段</p>") && body.html.includes("整体块的字"), body.html.slice(0, 600));
    assert.ok(!body.html.includes("第一段"), "nothing but what is selected");
    assert.equal(body.notes.skipped, 2, "a block it does not know, words that are none: left out and counted");
    assert.equal(body.notes.pictures, 1, `the picture its page serves by a reference: ${JSON.stringify(body.notes)}`);
    // Its page's own address of a picture; another document's, and one out of the folder by that route: never read.
    for (const [src, read] of [
      [served, true], [`/~${id}${new URL(served).pathname}`, true], ["assets/image-aaaaaaaaaaaa.png", true],
      [`/__gallery/edit/asset/${ids["others/other.html"]}/assets/image-bbbbbbbbbbbb.gif`, false],
      [`/__gallery/edit/asset/${slug}?src=${encodeURIComponent("../../outside/secret.png")}`, false],
      [`/__gallery/folder/file/${ids["plan.md"]}?src=${encodeURIComponent("others/assets/image-bbbbbbbbbbbb.gif")}`, false],
      [path.join(temporary, "outside", "secret.png"), false], ["file:///etc/passwd.png", false], ["\\\\server\\share\\a.png", false],
      [`${origin}/__gallery/workspace/info`, false],
    ]) {
      const answer = await ask({ slug, own: { blocks: [{ type: "words", words: ["字"], pictures: [src] }] } });
      assert.equal(answer.status, 200, `${src}: ${JSON.stringify(answer.body)?.slice(0, 300)}`);
      clean(src, answer.body);
      assert.equal(answer.body.html.includes("data:image/"), read, `${src}: ${read ? "read" : "never read"}: ${answer.body.html.slice(0, 300)}`);
      assert.ok(!answer.body.html.includes(OTHER.toString("base64")), `${src}: no other file's bytes`);
      assert.deepEqual([answer.body.notes.pictures, answer.body.notes.picturesAsNames], read ? [1, 0] : [0, 1], src);
    }
    // A Markdown page's pictures are found by a rule of its own (the folder's root too): the same held to the folder.
    const note = ids["plan.md"];
    const away = path.join(temporary, "outside", "secret.png");
    for (const [src, read] of [
      ["figures/a.png", true], ["/figures/a.png", true], [`/~${id}/__gallery/folder/file/${note}?src=figures%2Fa.png`, true],
      ["../outside/secret.png", false], ["/../outside/secret.png", false], ["%2e%2e/outside/secret.png", false], [`/__gallery/folder/file/${note}?src=..%2Foutside%2Fsecret.png&wiki=1`, false],
      [away, false], [away.replaceAll("\\", "/"), false], [`/${away.replaceAll("\\", "/")}`, false], [`\\\\?\\${away}`, false], [pathToFileURL(away).href, false], ["\\\\server\\share\\a.png", false], ["//server/share/a.png", false],
      ["plan.md", false], ["memos/doc.html", false],
    ]) {
      const answer = await ask({ slug: note, own: { blocks: [{ type: "words", words: ["字"], pictures: [src] }] } });
      assert.equal(answer.status, 200, `${src}: ${JSON.stringify(answer.body)?.slice(0, 300)}`);
      assert.equal(answer.body.html.includes("data:image/"), read, `Markdown, ${src}: ${read ? "read" : "never read"}: ${answer.body.html.slice(0, 300)}`);
      clean(src, answer.body);
    }
    // A whole block's words are never lost for a picture of it, nor for how many they are.
    const inside = `data:image/png;base64,${Buffer.concat([PNG, Buffer.alloc(9000)]).toString("base64")}`;
    const wide = await ask({ slug, own: { blocks: [{ type: "words", words: Array.from({ length: 900 }, (_, at) => `第${at}格`), pictures: [inside, 7, "x".repeat(5000)] }] } });
    assert.deepEqual([wide.body.notes.skipped, wide.body.notes.pictures, wide.body.notes.picturesAsNames], [0, 1, 0], JSON.stringify(wide.body.notes));
    assert.ok(wide.body.text.includes("第899格"), "all its words");
    // Asked many times at once: each answered (two made at a time), the same.
    const many = await Promise.all(Array.from({ length: 5 }, () => ask({ slug, own: { blocks: [{ type: "paragraph", html: "一起问的" }] } })));
    assert.deepEqual(many.map(({ status, body }) => [status, body.html]), Array(5).fill([200, "<p>一起问的</p>"]));
    // A text selected in a block.
    const text = await ask({ slug, own: { html: INLINE[0] } });
    assert.equal(text.status, 200, JSON.stringify(text.body)?.slice(0, 300));
    clean("a selected text", text.body);
    assert.ok(text.body.text.length > 0);
    // Every block of the fixture selected, as Ctrl+C describes them: none refused but for what no page makes.
    const all = await ask({ slug: ids["others/fixture.html"], own: { blocks: (await described(FIXTURE)).blocks } });
    assert.equal(all.status, 200, JSON.stringify(all.body)?.slice(0, 300));
    assert.equal(all.body.notes.skipped, 0, "every block of a page's own selection read");
    // What is none of it.
    for (const own of ["words", 1, [], {}, { blocks: "x" }, { html: 1 }]) assert.deepEqual([(await ask({ slug, own })).status, (await ask({ slug, own })).body.reason], [400, "own"], JSON.stringify(own));
  }

  // ---------- a chart of a selection: the block its page names ----------
  if (browser) {
    const slug = ids["memos/doc.html"];
    const copies = (await described(written["memos/doc.html"])).blocks.filter((block) => block.type === "copy" && block.html.includes("data-doc-chart"));
    assert.equal(copies.length, 1, "the chart described as a copy");
    const charted = await ask({ slug, own: { blocks: [{ ...copies[0], chart: { kind: "figure", index: 99, hash: null } }] } });
    assert.equal(charted.status, 200);
    assert.deepEqual([charted.body.notes.pictures, charted.body.notes.chartsAsTables], [0, 1], "one that is not where the page says: its data's table");
    assert.match(charted.body.html, /<table/);
    // (The one its page names, its picture: the scenario richCopyRoute, whose server answers the picture's page.)
    // A chart's place of no shape the page sends: the block kept, its chart its table.
    const odd = await ask({ slug, own: { blocks: [{ ...copies[0], chart: { kind: "figure\"]", index: -1 } }] } });
    assert.deepEqual([odd.status, odd.body.notes.pictures, odd.body.notes.skipped], [200, 0, 0]);
    assert.match(odd.body.html, /<table/);
  }

  // ---------- a selection's language: what its page says (its <html lang>), else its document's (a Markdown file's its view's) ----------
  // (A Markdown page's selection was read as Chinese whatever its view said: the language was looked for in the file's own text.)
  {
    const away = { type: "words", words: ["字"], pictures: ["../outside/secret.png"] };
    const asked = (lang) => ask({ slug: ids["plan.md"], ...(lang === undefined ? {} : { lang }), own: { blocks: [away] } }).then(({ status, body }) => (assert.equal(status, 200, JSON.stringify(body)?.slice(0, 300)), body.html));
    assert.ok((await asked("en")).includes("[Image: "), "the page says English: English");
    assert.ok((await asked("zh-CN")).includes("[图片："), "the page says Chinese: Chinese");
    assert.ok((await asked(undefined)).includes("[图片："), "none said: the view's (Chinese here)");
    const was = process.env.GALLERY_LANGUAGE;
    process.env.GALLERY_LANGUAGE = "en";
    try {
      assert.ok((await asked(undefined)).includes("[Image: "), "none said, the view English: English");
      for (const odd of ["fr", "en\"><script>", 7, "x".repeat(200)]) assert.ok((await asked(odd)).includes("[Image: "), `${JSON.stringify(odd)}: no language of the two, the view's`);
      const paper = await ask({ slug: ids["memos/doc.html"], own: { blocks: [away] } });
      assert.ok(paper.body.html.includes("[图片："), "a Gallery document none said: its file's (zh-CN), never the view's");
    } finally {
      if (was === undefined) delete process.env.GALLERY_LANGUAGE;
      else process.env.GALLERY_LANGUAGE = was;
    }
  }

  // ---------- no Chrome or Edge: the notes say so (browser: false), which the words after 已复制为富文本 tell (src/shared/rich-notes.mjs) ----------
  {
    const was = process.env.GALLERY_BROWSER;
    process.env.GALLERY_BROWSER = path.join(temporary, "no-browser.exe");
    try {
      const { status, body } = await ask({ slug: ids["memos/doc.html"] });
      assert.equal(status, 200, JSON.stringify(body)?.slice(0, 300));
      assert.deepEqual([body.notes.browser, body.notes.chartsAsTables], [false, 1], JSON.stringify(body.notes));
      assert.match(body.html, /<table/, "its chart its data's table");
      assert.equal(richNotesSaid(body.notes), " · 1 个图表复制成了表格：电脑上没有 Chrome 或 Edge · 1 张图片没有找到，只写了名字", "said after 已复制为富文本");
    } finally {
      if (was === undefined) delete process.env.GALLERY_BROWSER;
      else process.env.GALLERY_BROWSER = was;
    }
    if (browser) assert.ok(!("browser" in (await ask({ slug: ids["memos/doc.html"], own: { blocks: [{ type: "paragraph", html: "一段" }] } })).body.notes), "with one, none said");
  }

  // The words of the notes: each that is not 0, in their order; a picture put in, or left at its address of the web, none.
  assert.equal(richNotesSaid({ pictures: 3, remote: 2, overBudget: 0, skipped: 0 }), "");
  assert.equal(richNotesSaid({ chartsAsTables: 2, overBudget: 1, formulasAsText: 4, picturesAsNames: 1, skipped: 2 }), " · 2 个图表复制成了表格 · 1 张图片太大，没有带上 · 1 张图片没有找到，只写了名字 · 公式复制成了文字 · 2 块没有复制");
  assert.equal(richNotesSaid({ formulasAsText: 1, browser: false }), " · 公式复制成了文字：电脑上没有 Chrome 或 Edge");
  assert.equal(richNotesSaid(null), "");

  // ---------- its checks ----------
  {
    const slug = ids["memos/doc.html"];
    assert.equal((await ask({ slug }, { token: "x".repeat(32) })).status, 403, "another token");
    assert.equal((await ask({ slug }, { from: "http://evil.example" })).status, 403, "another site's request");
    assert.equal((await ask(null, { method: "GET" })).status, 405, "a GET");
    assert.equal((await ask(null, { raw: "null" })).status, 404, "a body of nothing");
    assert.equal((await ask({ slug: "a".repeat(26) })).status, 404, "a document the folder has not");
    assert.equal((await ask({ slug: "../doc" })).status, 404);
    const large = await ask(null, { raw: JSON.stringify({ slug, own: { html: "字".repeat(6 * 1024 * 1024) } }) });
    assert.deepEqual([large.status, large.body?.reason], [413, "body"], "a body past 16 MB");
    const roomy = await ask({ slug, own: { html: "字".repeat(1024 * 1024) } });
    assert.equal(roomy.status, 200, "one of 3 MB is not");
  }

  // ---------- a Markdown file shown as its raw text; a conversion past its time ----------
  process.env.GALLERY_MARKDOWN_PAGE = "1"; // (a page of any weight too large to edit: bounded.mjs pageMost)
  try {
    boundedState({ reset: true });
    await fs.writeFile(path.join(root, "busy.md"), `# 忙的时候\n\n${"- 一项 **粗** `码`\n".repeat(40)}`);
    const busy = await ask({ slug: ids["busy.md"] });
    assert.deepEqual([busy.status, busy.body?.reason], [422, "costly"], JSON.stringify(busy.body)?.slice(0, 300));
    assert.match(busy.body.message, /复制内容/);
  } finally {
    delete process.env.GALLERY_MARKDOWN_PAGE;
    boundedState({ reset: true });
  }
  process.env.GALLERY_RICH_LIMIT = "1";
  try {
    const late = await ask({ slug: ids["memos/doc.html"] });
    assert.deepEqual([late.status, late.body?.reason], [422, "time"], JSON.stringify(late.body)?.slice(0, 300));
    assert.ok(late.body.message, "why, in words");
  } finally {
    delete process.env.GALLERY_RICH_LIMIT;
  }

  // ---------- nothing written ----------
  for (const [name, text] of Object.entries(written)) if (name !== "busy.md") assert.equal(await fs.readFile(path.join(root, ...name.split("/")), "utf8"), text, `${name} as it was`);
  assert.deepEqual((await fs.readdir(path.join(root, "memos", "assets"))), ["image-aaaaaaaaaaaa.png"], "no file beside it");
  assert.deepEqual(warned, [], "nothing said to the log");
  console.log(`rich-route: a Gallery document, a Markdown file and a selection as rich text${browser ? ", a chart its picture" : " (no Chrome or Edge on this machine: no pictures of charts)"}, its own pictures alone, the checks, 413, 404, costly, time, nothing written`);
} finally {
  await closeSharedBrowser();
  server.close();
  await runtime.close?.();
}
