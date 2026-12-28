import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parseFragment } from "parse5";
import { chooseTarget, readReference, referenceHref, referencePath } from "../../src/core/documents/references.mjs";
import { newFolderId, newNativeId } from "../../src/core/ids.mjs";
import { createDocumentLibrary } from "../../src/server/document-library.mjs";
import { SHADOW_IDS_FILE, createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { beyondRoots, mentionsOf, movesOf, relinkHtml, relinkMarkdown } from "../../src/server/folder-relink.mjs";
import { MENTIONS_WAIT, createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { documentLinksOf, withoutDocumentLinks } from "../../src/server/gallery-export.mjs";
import { createIndex } from "../../src/workbench/index.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { cssReferences } from "../../src/shared/css-references.mjs";
import { ruleRefs, withRefs } from "../../src/shared/document-refs.mjs";
import { mentionTakes } from "../../src/shared/resource-rules.mjs";

// 3e (docs/folders.md "References between documents", "Cards across folders"):
// the reference one document writes to another (a path from its folder, the target's Native ID beside it: the core's rules,
// src/core/documents/references.mjs), the library of every registered folder's documents that reads it
// (src/server/document-library.mjs: a page block across folders, its target found again after a rename and a move by its
// Native ID, two copies of one document candidates and never a guess), and what a folder's runtime makes of it on a Gallery
// document's page (its page blocks drawn across folders, "@"'s list, the resolve route, the cards' query of every folder's
// documents, a card's to-do checked in another folder), an export keeping a block's words alone, and the heading a Markdown document's #fragment names across folders (052-across-read).

// ---------- the core's rules, pure ----------
{
  const win = path.win32;
  assert.deepEqual(readReference("../工作/计划.html#b1"), { kind: "path", path: "../工作/计划.html", rooted: false, fragment: "b1" });
  assert.deepEqual(readReference("%E8%AE%A1%E5%88%92.html"), { kind: "path", path: "计划.html", rooted: false, fragment: "" });
  assert.deepEqual(readReference("#b2"), { kind: "self", fragment: "b2" });
  assert.deepEqual(readReference("file:///D:/%E7%AC%94%E8%AE%B0/a.html#x"), { kind: "file", path: "D:/笔记/a.html", fragment: "x" });
  assert.equal(readReference("https://example.com/a.html").kind, "web");
  assert.equal(readReference("//example.com/a.html").kind, "web");
  assert.equal(readReference("javascript:alert(1)").kind, "other");
  assert.equal(referencePath("C:\\f\\a", readReference("../b/c.html"), { pathApi: win }), "C:\\f\\b\\c.html");
  assert.equal(referencePath("C:\\f\\a", readReference("/b/c.html"), { root: "C:\\f", pathApi: win }), "C:\\f\\b\\c.html", "from the folder's root");
  assert.equal(referencePath("C:\\f\\a", readReference("/b/c.html"), { pathApi: win }), null, "a root-relative path with no root: none");
  assert.equal(referenceHref("C:\\f\\a", "C:\\f\\a\\计划.html", { pathApi: win }), "计划.html");
  assert.equal(referenceHref("C:\\f\\a", "C:\\g\\工作\\一#二?.html", { block: "b1", pathApi: win }), "../../g/工作/一%23二%3F.html#b1", "another folder: a relative path, its # and ? escaped");
  assert.equal(referenceHref("C:\\f\\a", "D:\\g\\x 1.html", { pathApi: win }), "file:///D:/g/x 1.html", "another drive: a file: URL");
  assert.equal(referencePath("C:\\f", readReference(referenceHref("C:\\f", "D:\\g\\一#.html", { pathApi: win })), { pathApi: win }), "D:\\g\\一#.html", "read back as written");
  const doc = (folder, nativeId) => ({ folder, nativeId });
  const [a, b, c] = [doc("fp-a", "n1"), doc("fp-b", "n1"), doc("fp-b", null)];
  assert.deepEqual(chooseTarget({ nativeId: null, atPath: c }), { found: c }, "no Native ID: the path alone");
  assert.deepEqual(chooseTarget({ nativeId: null }), { gone: true });
  assert.deepEqual(chooseTarget({ nativeId: "n1", atPath: a, matches: [a, b] }), { found: a }, "the one at the path with that id");
  assert.deepEqual(chooseTarget({ nativeId: "n1", atPath: null, matches: [b] }), { found: b }, "moved: found by its id");
  assert.deepEqual(chooseTarget({ nativeId: "n1", matches: [a, b], hintFolder: "fp-b" }), { found: b }, "copies: the one of the folder the path leads into");
  assert.deepEqual(chooseTarget({ nativeId: "n1", matches: [a, b], hintFolder: "fp-c" }), { candidates: [a, b] }, "copies, none there: candidates");
  assert.deepEqual(chooseTarget({ nativeId: "n1", matches: [a, b, { folder: "fp-b", nativeId: "n1" }], hintFolder: "fp-b" }).candidates.length, 3, "two in that folder: candidates");
  assert.deepEqual(chooseTarget({ nativeId: "n9", atPath: c }), { found: c }, "none of that id: one at the path with no id of its own");
  assert.deepEqual(chooseTarget({ nativeId: "n9", atPath: a }), { candidates: [a] }, "one with another id: a candidate, never opened as the one");
  assert.deepEqual(chooseTarget({ nativeId: "n9" }), { gone: true });
}

// ---------- what a page block may hold, by the document's rule (shared/resource-rules.mjs mentionTakes) ----------
{
  const ID = "3e3e3e3e-0000-4000-8000-00000000000a";
  // The old layout's: exactly as before, no target.
  assert.equal(mentionTakes("assets", "../target/doc.html"), true);
  assert.equal(mentionTakes("assets", "../target/doc.html#b1"), true);
  assert.equal(mentionTakes("assets", "#b1"), true);
  assert.equal(mentionTakes("assets", "https://example.com/"), true);
  assert.equal(mentionTakes("assets", "../target/doc.html", ID), false, "the old layout takes no target");
  assert.equal(mentionTakes("assets", "../工作/计划.html"), false, "nor a folder's path");
  // A folder's: a path to a document from the document's folder, its target a Native ID; a file: address on another drive.
  for (const href of ["../家/清单.html", "./计划.html", "计划.html#b1", "笔记/随手.md", "../../a%23b/x.html", "file:///D:/别处/计划.html", "#b1"]) assert.equal(mentionTakes("relative", href, ID), true, href);
  assert.equal(mentionTakes("relative", "../家/清单.html"), true, "no target: the path alone");
  assert.equal(mentionTakes("relative", "https://example.com/"), true);
  assert.equal(mentionTakes("relative", "https://example.com/", ID), false, "a web page has no target");
  assert.equal(mentionTakes("relative", "../家/清单.html", "01kfolderfileidaaaaaaaaaaa"), false, "a target is a Native ID, never a file id");
  for (const href of ["../家/图.png", "/工作/计划.html", "C:/x/计划.html", "file:///D:/别处/图.png", "javascript:alert(1)", "//host/x.html", ""]) assert.equal(mentionTakes("relative", href, ID), false, href);
  // A backslash, written or %-escaped, refused: "/" between a path's parts (3e's review); the lock tells the Agent so.
  for (const href of ["..\\家\\清单.html", "..\\..\\x.html", "\\\\server\\share\\x.html", "..%5C家%5C清单.html", "file:///D:\\别处\\计划.html"]) assert.equal(mentionTakes("relative", href, ID), false, href);
  assert.equal(mentionTakes("relative", "..\\家\\清单.html"), false, "no target either");
  // The scan of a document by its rule: a folder's form locks nothing in a folder's document, and locks its block in the old layout's.
  const page = `<!DOCTYPE html><html><head><title>x</title></head><body><main class="doc-page" data-doc-id="x"><header class="doc-header"><h1 class="doc-title">x</h1></header>
<p>甲 <a class="doc-link-mention" href="../家/清单.html" data-doc-target="${ID}"><span class="doc-link-mention-icon"></span>清单</a> 乙</p>
</main></body></html>`;
  const reasons = (rule) => withRefs(rule ? ruleRefs(rule) : null, () => scan(page).locks.map((lock) => lock.reason));
  assert.deepEqual(reasons("relative"), [], "a folder's document: the block editable");
  assert.deepEqual(reasons(null), ["mention"], "the old layout's: its block read-only, as before");
}

// ---------- a new name with a space, where the address stands without quotes or in a srcset (0.5.5) ----------
{
  const again = (html, from, to, reader = "首页.html") => relinkHtml(html, { from: reader, moved: movesOf([{ from, to }]) }).text;
  assert.equal(again("<a href=目标.md title=x>去</a>", "目标.md", "新 名(1).md"), "<a href=\"新 名(1).md\" title=x>去</a>", "without quotes: they are written round a value that needs them");
  assert.equal(again("<a href=目标.md title=x>去</a>", "目标.md", "新名.md"), "<a href=新名.md title=x>去</a>", "one that does not need them stays as it was written");
  assert.equal(again("<a href=目标.md#节 title=x>去</a>", "目标.md", "它's 名.md"), "<a href=\"它&#39;s 名.md#节\" title=x>去</a>", "its fragment inside them");
  assert.equal(again("<img src=图/a.png alt=x>", "图", "图 片"), "<img src=\"图 片/a.png\" alt=x>", "a picture's folder");
  assert.equal(again("<img srcset=\"图/a.png 1x, 图/b.png 2x\">", "图", "图 片,新"), "<img srcset=\"图%20片%2C新/a.png 1x, 图%20片%2C新/b.png 2x\">", "a srcset: a space ends an address there and a comma a candidate, so both are escaped");
  assert.equal(again("<img srcset=图/a.png>", "图", "图 片"), "<img srcset=图%20片/a.png>", "a srcset without quotes");
  assert.equal(again("<img srcset=\"图%20片/a.png 1x\">", "图 片", "图"), "<img srcset=\"图/a.png 1x\">", "and one written so is read back");
  assert.equal(again("<p style=background:url(图/a.png)>x</p>", "图", "图 片"), "<p style=background:url(图%20片/a.png)>x</p>", "a style without quotes: no space either");
  assert.equal(again("<p style=\"background:url(图/a.png)\">x</p>", "图", "图 片"), "<p style=\"background:url(图%20片/a.png)\">x</p>", "nor behind a backslash in one with quotes, which the next rename would not read back");
  for (const name of ["图　片", "图\u00a0片"]) {
    assert.equal(again("<img srcset=\"图/a.png 1x, 图/b.png 2x\">", "图", name), `<img srcset="${name}/a.png 1x, ${name}/b.png 2x">`, "white space that is not ASCII's ends no address: as it is");
    assert.equal(again("<img srcset=图/a.png>", "图", name), `<img srcset=${name}/a.png>`);
    assert.equal(again(`<img srcset="${name}/a.png 1x">`, name, "图"), "<img srcset=\"图/a.png 1x\">", "and read back");
    assert.equal(again("<p style=background:url(图/a.png) id=k>x</p>", "图", name), `<p style=background:url(${encodeURIComponent(name).replaceAll("%E5%9B%BE", "图").replaceAll("%E7%89%87", "片")}/a.png) id=k>x</p>`, "a style without quotes: escaped as UTF-8, an export's reader ends an address at any white space");
  }
  // A style's address follows one rename after another, whatever the names hold, and the last one, back, gives the bytes again: written so
  // that this reads it (relinkHtml), the look for who names a file (mentionsOf) and an export (cssReferences).
  for (const html of ["<p style=background:url(图/a.png) id=k>x</p>", "<p style=\"background:url(图/a.png)\">x</p>", "<p style=\"background:url('图/a.png')\">x</p>", "<p style=\"background:url(&quot;图/a.png&quot;)\">x</p>", "<style>p { background: url(图/a.png) }</style>", "<style>p { background: url(\"图/a.png\") }</style>"]) {
    let text = html;
    let last = "图";
    for (const name of ["图 片", "图　片", "图\u00a0片", "　图", "图 (1)", "它's", "a&b", "50%", "图"]) {
      assert.ok(mentionsOf([last])(text, { html: true }), `${last} looked for in ${text}`);
      const next = again(text, last, name);
      assert.notEqual(next, text, `${last} to ${name}: ${text}`);
      [text, last] = [next, name];
      const css = /^<style>([\s\S]*)<\/style>$/.exec(text)?.[1] ?? parseFragment(text).childNodes[0].attrs.find((at) => at.name === "style").value;
      assert.deepEqual(cssReferences(css).map((reference) => decodeURIComponent(reference.value)), [`${name}/a.png`], text);
    }
    assert.equal(text, html, "back as it was");
  }
  // A picture's tag in a Markdown document: its crop note names the address itself, without the quotes the tag got.
  const cropped = (tag, src) => `${tag}\n\n<!-- gallery\n{"image":1,"src":"${src}","original":"p.png","crop":"10 0 80 100"}\n-->\n`;
  assert.equal(relinkMarkdown(cropped("<p align=\"center\"><img src=图/a.png></p>", "图/a.png"), { from: "笔记.md", moved: movesOf([{ from: "图", to: "图=片" }]), html: true }).text, cropped("<p align=\"center\"><img src=\"图=片/a.png\"></p>", "图=片/a.png"), "a tag in Markdown the same, its crop's line with it");
  assert.equal(relinkMarkdown(cropped("<p align=\"center\"><img src=图/a.png></p>", "图/a.png"), { from: "笔记.md", moved: movesOf([{ from: "图", to: "图 片" }]), html: true }).text, cropped("<p align=\"center\"><img src=图%20片/a.png></p>", "图%20片/a.png"), "a space there as in a Markdown link");
}

// ---------- an address that is no path (data:, blob:, https:, //, #), in a srcset and in a style, never touched (0.5.5) ----------
{
  const away = (html) => relinkHtml(html, { from: "a.html", to: "子/a.html" }).text;
  const png = "data:image/png;base64,iVBORw0KGgo/AA+B==";
  const svg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill='url(%23g)'/%3E%3C/svg%3E";
  for (const html of [
    `<img srcset="${png}">`, `<img srcset="${png} 1x, ${png} 2x">`, `<img srcset='${png}, ${png} 2x'>`, `<img srcset=${png}>`,
    "<picture><source srcset=\"data:image/svg+xml,%3Csvg%20viewBox='0,0,1,1'%3E 2x\"></picture>",
    "<img srcset=\"blob:https://x.example/1,2 1x, https://x.example/w_1,h_2/a.png 2x, HTTP://x.example/a,b.png 3x, //x.example/c,d.png 4x, #e,f 5x\">",
    `<video poster="${png}"></video>`, `<img src="data&#58;image/png;base64,AA/B">`, `<object data="${png}"></object>`,
    `<p style="background:url(${png})">x</p>`, `<p style="background:url(&quot;${png}&quot;)">x</p>`, `<p style='background:url(&#39;${png}&#39;)'>x</p>`, `<p style='background:url("${png}")'>x</p>`,
    `<p style="background:url(&quot;${svg}&quot;)">x</p>`, `<style>p { background: url("${svg}") } q { mask: url(#m) }</style>`,
    `<svg><image href="${png}"/></svg>`, `<link rel="preload" as="image" imagesrcset="${png} 1x" imagesizes="1px">`,
  ]) assert.equal(away(html), html, html);
  // Beside them the files' addresses follow, each candidate's comma and descriptors as they stood.
  assert.equal(away(`<img srcset="${png} 1x, 图/a.png 2x,\n  b.png 300w , ./c.png">`), `<img srcset="${png} 1x, ../图/a.png 2x,\n  ../b.png 300w , ../c.png">`);
  assert.equal(away(`<img srcset="${png}, a.png 2x">`), `<img srcset="${png}, ../a.png 2x">`, "the comma an address ends in ends its candidate");
  assert.equal(away("<img srcset=\"a,b.png 1x, R&amp;D/图　片.png 2x\">"), "<img srcset=\"../a,b.png 1x, ../R&amp;D/图　片.png 2x\">", "a comma in an address its own; white space is ASCII's alone; its entities as they stood");
  assert.equal(away("<img srcset=\"a.png&#10;1x,&#10;b.png 2x\">"), "<img srcset=\"../a.png&#10;1x,&#10;../b.png 2x\">", "white space written as a reference");
  assert.equal(away("<p style=\"background:url(&quot;a.png&quot;), url(&#39;图 (1).png&#39;)\">x</p>"), "<p style=\"background:url(&quot;../a.png&quot;), url(&#39;../图 (1).png&#39;)\">x</p>", "a style's quotes as the attribute writes them: the address inside them");
  assert.equal(relinkHtml("<p style=\"background:url(&quot;R&amp;D/a.png&quot;)\">x</p>", { from: "a.html", moved: movesOf([{ from: "R&D", to: "它's&新" }]) }).text, "<p style=\"background:url(&quot;它%27s&amp;新/a.png&quot;)\">x</p>", "and read and written as an attribute's text");
  // A picture of megabytes inside: neither slow nor past the stack.
  const large = `data:image/png;base64,${"iVBORw0KGgo/".repeat(1_000_000)}`;
  for (const html of [`<img srcset="${large} 1x">`, `<p style="background:url(&quot;${large}&quot;)">x</p>`, `<style>p{background:url(${large})}</style>`]) assert.ok(away(html) === html, html.slice(0, 40));
}

// ---------- a moved document's links into another registered folder (folder-relink.mjs `beyond`, 3e's review) ----------
{
  const beyond = beyondRoots("C:\\f\\工作", ["C:\\f\\工作", "C:\\F\\家"], { platform: "win32" });
  assert.deepEqual([beyond("../家/笔记.md"), beyond("../别处/x.md"), beyond("../工作/a.md"), beyond("家/a.md")], [true, false, false, false], "into another registered folder alone");
  assert.equal(beyondRoots("C:\\f\\工作", ["C:\\f\\工作"], { platform: "win32" }), null, "none other: none");
  const moved = movesOf([{ from: "首页.html", to: "归档/首页.html" }]);
  const html = '<p><a class="doc-link-mention" href="../家/%E7%AC%94%E8%AE%B0.md">笔记</a> <a class="doc-link-mention" href="../家/计划.html#b1" data-doc-target="x">计划</a> <a href="../别处/a.html">别处</a> <a href="同.html">同</a></p>';
  const pairs = (out) => out.changes.map((change) => [change.before, change.after]);
  assert.deepEqual(pairs(relinkHtml(html, { from: "首页.html", to: "归档/首页.html", moved, beyond })), [["../家/%E7%AC%94%E8%AE%B0.md", "../../家/%E7%AC%94%E8%AE%B0.md"], ["../家/计划.html#b1", "../../家/计划.html#b1"], ["同.html", "../同.html"]], "its links into 家 written for its new place, as written; one out of every registered folder left");
  assert.deepEqual(pairs(relinkHtml(html, { from: "首页.html", to: "归档/首页.html", moved })), [["同.html", "../同.html"]], "no beyond: as before");
  assert.deepEqual(pairs(relinkHtml(html, { from: "首页.html", moved, beyond })), [], "a document that stays: none");
  const md = "# 首页\n\n[笔记](../家/笔记.md) [计划](<../家/计 划.html>) [别处](../别处/x.md)\n";
  assert.deepEqual(pairs(relinkMarkdown(md, { from: "首页.md", to: "归档/首页.md", moved: movesOf([{ from: "首页.md", to: "归档/首页.md" }]), beyond })), [["../家/笔记.md", "../../家/笔记.md"], ["../家/计 划.html", "../../家/计 划.html"]], "a Markdown document's the same");
  assert.deepEqual(pairs(relinkMarkdown(md, { from: "归档/首页.md", to: "首页.md", moved: movesOf([{ from: "归档/首页.md", to: "首页.md" }]), beyond })), [["../家/笔记.md", "家/笔记.md"], ["../家/计 划.html", "家/计 划.html"], ["../别处/x.md", "别处/x.md"]], "from a subfolder those were the folder's own: as before");
}

// ---------- the cards' one reading shared, and put by once a change is told (document-library.mjs all(), told(); 3e's second review) ----------
{
  // A folder of two documents: 笔记 read at once, 长文 held until `release` (a reading of thousands still running).
  const done = new Map([["note", 0], ["long", 0]]);
  let release = null;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let holding = true;
  const reads = { note: 0, long: 0 };
  const fake = {
    root: path.join(os.tmpdir(), "gallery-fake-folder"),
    everyFacts: () => Promise.all(["note", "long"].map((fileId) => fake.documentFacts(fileId))),
    async documentFacts(fileId) {
      reads[fileId] += 1;
      const facts = { slug: fileId, done: done.get(fileId) };
      if (fileId === "long" && holding) await held;
      return facts;
    },
  };
  const shared = createDocumentLibrary({ folderIds: () => ["fp-fake"], runtimeOf: async () => fake, rootOf: () => null, logger: { warn() {} } });
  const heard = [];
  shared.listen((kinds) => heard.push(kinds));
  const cold = shared.all();
  while (reads.note === 0 || reads.long === 0) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shared.all(), cold, "an ask while it runs shares the reading");
  done.set("note", 1); // a to-do of 笔记, read already, checked
  holding = false;
  shared.told(["todos", "stats"]);
  assert.deepEqual(heard, [["todos", "stats"]], "the pages told");
  const after = shared.all();
  assert.notEqual(after, cold, "the ask the telling brings reads anew");
  assert.equal((await after).find((facts) => facts.slug === "note").done, 1, "and has the to-do checked");
  release();
  assert.equal((await cold).find((facts) => facts.slug === "note").done, 0, "the reading put by answers what it read");
  assert.equal((await shared.all()).find((facts) => facts.slug === "note").done, 1, "and finishing overwrote nothing: an ask after it reads what is now");
  shared.told([]);
  const quietAsk = shared.all();
  assert.equal(shared.all(), quietAsk, "a telling of nothing puts no reading by");
  await quietAsk;
}

// ---------- two registered folders, their runtimes and the library ----------
const temporary =await fs.mkdtemp(path.join(os.tmpdir(), "gallery-references-"));
const TOKEN = "d".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const files = sharedFileRegistry();
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
// A Gallery document of title `title`, its Native ID `nativeId`, with `body` after its header.
const withBody = (text, body) => text.replace("</header>", `</header>\n${body}`);
async function galleryFile(file, title, nativeId, body = "") {
  const text = await galleryStarter({ title, nativeId, language: "zh" });
  await write(file, body ? withBody(text, body) : text);
}
const runtimes = new Map();
let shown = [];
const library = createDocumentLibrary({ folderIds: () => shown, runtimeOf: async (id) => runtimes.get(id) ?? null, files, logger: quiet });
async function folder(name, contents) {
  const root = path.join(temporary, name);
  for (const [relative, make] of Object.entries(contents)) await make(path.join(root, ...relative.split("/")));
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(temporary, `${name}-state`), watch: false, token: TOKEN, logger: quiet, library });
  await runtime.ready;
  runtimes.set(id, runtime);
  shown = [...runtimes.keys()];
  const server = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 404; response.end(); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: await response.json() }));
  const page = (docId) => fetch(`${origin}/generated/${docId}.html`).then((response) => response.text());
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  return { root, id, runtime, server, idAt, get, page, post };
}

const PLAN = newNativeId();
const NOTE = newNativeId();
const work = await folder("工作", {
  "计划.html": (file) => galleryFile(file, "季度计划", PLAN, '<ul class="doc-todo"><li>写周报</li><li data-checked="true">开会</li></ul>'),
  "笔记/随手.md": (file) => write(file, "# 随手\n\n- [ ] 买菜\n\n## 结论\n\n完毕。\n"),
});
const home = await folder("家", {
  "首页.html": (file) => galleryFile(file, "家里", NOTE, [
    `<p>同一文件夹外的：<a class="doc-link-mention" href="../工作/计划.html" data-doc-target="${PLAN}"><span class="doc-link-mention-icon"></span>旧标题</a></p>`,
    '<p>Markdown 的：<a class="doc-link-mention" href="../工作/笔记/随手.md"><span class="doc-link-mention-icon"></span>随手</a></p>',
    '<p>没有的：<a class="doc-link-mention" href="../工作/没有.html"><span class="doc-link-mention-icon"></span>没有的</a></p>',
  ].join("\n")),
  // Attachments the migration put beside it (5a-D: "@" leaves an assets/ folder's documents out).
  "assets/附件.md": (file) => write(file, "# 附件\n"),
  "assets/旧附件.html": (file) => galleryFile(file, "旧附件", newNativeId()),
});
const planId = work.idAt("计划.html");
const homeId = home.idAt("首页.html");
try {
  assert.ok(planId && homeId, "the two Gallery documents listed");

  // What each folder says may be referred to: its Gallery and Markdown documents, a Gallery one with its Native ID.
  const referable = await work.runtime.referable();
  assert.deepEqual(referable.map((doc) => [doc.path, doc.format, doc.nativeId]).sort(), [["笔记/随手.md", "markdown", null], ["计划.html", "gallery-html", PLAN]]);

  // ---------- a page block across folders, as the page draws it ----------
  const drawn = await home.page(homeId);
  const chip = (words) => drawn.match(new RegExp(`<a class="doc-link-mention"[^>]*>(?:(?!</a>).)*${words}(?:(?!</a>).)*</a>`, "s"))?.[0] ?? "";
  assert.match(chip("季度计划"), /data-doc-target=/, "the title the target has now, not the one written (旧标题)");
  assert.ok(!chip("旧标题"), "the old title replaced on the page (the edit map keeps the file's words, which a commit compares)");
  assert.ok(/"[^"]*旧标题[^"]*"/.test(drawn), "the edit map holds the block as written: the block editable");
  assert.match(chip("随手"), /href="\.\.\/工作\/笔记\/随手\.md"/, "a Markdown document of the other folder: its file's name");
  assert.ok(!/data-doc-gone/.test(chip("随手")) && !/data-doc-gone/.test(chip("季度计划")), "neither gone");
  assert.match(chip("没有的"), /data-doc-gone/, "one not there: gone");
  assert.match(drawn, /globalThis\.__galleryWorkspace = /, "a Gallery document's page has the cards' query route");

  // ---------- "@"'s list: every registered folder's documents, this folder's first ----------
  const mentions = await home.get(`/__gallery/folder/mentions?from=${homeId}`);
  assert.equal(mentions.status, 200, JSON.stringify(mentions.body));
  const listed = mentions.body.pages;
  assert.equal(listed[0].slug, homeId, "its own folder's first");
  const plan = listed.find((page) => page.slug === planId);
  assert.deepEqual([plan.title, plan.href, plan.target, plan.folder, plan.parent], ["季度计划", "../工作/计划.html", PLAN, work.id, "工作"], JSON.stringify(plan));
  const note = listed.find((page) => page.title === "随手");
  assert.deepEqual([note.href, note.target, note.parent], ["../工作/笔记/随手.md", undefined, "工作 / 笔记"], "a Markdown document: its path alone");
  assert.ok(!listed.some((page) => page.title === "附件" || page.title === "旧附件"), "an assets/ folder's documents not offered (5a-D)");
  assert.equal(home.runtime.store().list().filter((doc) => doc.path.startsWith("assets/")).length, 2, "though the folder holds them");
  // 搜索文档 leaves them out too, as the sidebar does (5a-D: attachmentsOf); the folder's own pages found as before.
  const searched = async (words) => {
    for (let tries = 0; ; tries++) {
      const read = await home.runtime.search(words);
      if (!read.pending || tries > 50) return read.results.map((result) => result.doc.path);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  assert.deepEqual(await searched("附件"), [], "no document of an assets/ folder found (5a-D)");
  assert.deepEqual(await searched("家里"), ["首页.html"], "the folder's own page found");
  assert.equal((await home.get("/__gallery/folder/mentions?from=nothing")).status, 404);
  assert.equal(mentions.body.slow, undefined, "no folder slow: nothing said of one");

  // ---------- "@"'s list with a folder slow to read (4b): the others at once, the slow one said ----------
  {
    let release = null;
    const gate = new Promise((resolve) => { release = resolve; });
    const slowId = `fp-${newFolderId()}`;
    runtimes.set(slowId, { root: path.join(temporary, "慢"), referable: () => gate.then(() => []), describe: async () => null });
    shown = [...runtimes.keys()];
    try {
      const started = Date.now();
      const late = await home.get(`/__gallery/folder/mentions?from=${homeId}`);
      const took = Date.now() - started;
      assert.equal(late.status, 200, JSON.stringify(late.body));
      assert.ok(took >= MENTIONS_WAIT - 100 && took < MENTIONS_WAIT + 2500, `answered once the wait ran out (${took} ms)`);
      assert.deepEqual(late.body.slow?.map((each) => each.folder), [slowId], "the slow folder said");
      assert.equal(typeof late.body.slow[0].name, "string");
      assert.deepEqual(late.body.pages.map((page) => page.slug).sort(), listed.map((page) => page.slug).sort(), "every other folder's documents, as before");
      release();
      const again = await home.get(`/__gallery/folder/mentions?from=${homeId}`);
      assert.equal(again.body.slow, undefined, "read by the next ask: nothing slow");
      for (const reply of [late, again]) assert.deepEqual([...reply.body.folderIds].sort(), [...shown].sort(), "the full list for compact links also names slow and empty folders");
    } finally {
      release();
      runtimes.delete(slowId);
      shown = [...runtimes.keys()];
    }
  }

  // ---------- the resolve route: across folders, by the Native ID ----------
  const resolve = (href, target = null) => home.get(`/__gallery/folder/resolve?${new URLSearchParams({ from: homeId, href, ...(target ? { target } : {}) })}`);
  let answer = await resolve("../工作/计划.html#b1", PLAN);
  assert.deepEqual([answer.status, answer.body.kind, answer.body.doc?.id, answer.body.folder, answer.body.block], [200, "doc", planId, work.id, "b1"], JSON.stringify(answer.body));
  answer = await resolve("../工作/笔记/随手.md");
  assert.deepEqual([answer.body.kind, answer.body.folder], ["doc", work.id], "a plain link out of the folder into another registered one: followed");
  answer = await resolve("../别处/x.md");
  assert.deepEqual([answer.status, answer.body.reason], [404, "outside"], "out of every registered folder: outside, as before");

  // A Markdown document's #fragment of a link out of the folder is a heading's anchor of it, found as the folder it is in finds one (052-across-read: it
  // was handed to the page as it was written, "结论", which no block of the page has: 这个块已经不在了。). The same block a link inside that folder
  // names, "top" for the title, none (anchor: "missing") for a heading not there; a Gallery document's fragment a block id as it is written.
  {
    const noteId = work.idAt("笔记/随手.md");
    const inside = (href) => work.get(`/__gallery/folder/resolve?${new URLSearchParams({ from: noteId, href })}`);
    const own = await inside("#结论");
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.ok(own.body.block && own.body.block !== "结论" && own.body.block !== "top" && own.body.anchor === undefined, `the folder's own: a heading's block id: ${JSON.stringify(own.body)}`);
    for (const href of ["../工作/笔记/随手.md#结论", "../工作/笔记/随手.md#%E7%BB%93%E8%AE%BA", "../工作/笔记/%E9%9A%8F%E6%89%8B.md#结论"]) {
      answer = await resolve(href);
      assert.deepEqual([answer.status, answer.body.kind, answer.body.doc?.id, answer.body.folder, answer.body.block, answer.body.anchor], [200, "doc", noteId, work.id, own.body.block, undefined], `${href}: the same block as a link inside the folder: ${JSON.stringify(answer.body)}`);
    }
    const title = await inside("#随手");
    assert.equal(title.body.block, "top", "the title: top");
    answer = await resolve("../工作/笔记/随手.md#随手");
    assert.deepEqual([answer.body.block, answer.body.anchor], ["top", undefined], "the title across folders: top too");
    answer = await resolve("../工作/笔记/随手.md#没有的标题");
    assert.deepEqual([answer.status, answer.body.kind, answer.body.doc?.id, answer.body.block, answer.body.anchor], [200, "doc", noteId, null, "missing"], `a heading not there: the document, no block, said missing: ${JSON.stringify(answer.body)}`);
    assert.equal(answer.body.doc.format, "markdown", "the page words it as a heading not there");
    answer = await resolve("../工作/笔记/随手.md");
    assert.deepEqual([answer.body.block, answer.body.anchor], [null, undefined], "no fragment: the document alone, as before");
    // From a document of that very folder, by a path that leaves it and comes back (../工作/…): the folder's own answer, the same block.
    const back = await inside("../../工作/笔记/随手.md#结论");
    assert.deepEqual([back.status, back.body.doc?.id, back.body.block, back.body.anchor], [200, noteId, own.body.block, undefined], JSON.stringify(back.body));
    answer = await resolve("../工作/计划.html#b1", PLAN);
    assert.equal(answer.body.block, "b1", "a Gallery document's fragment: as written, as before");
    // What the folder says of a heading by its own (the answer a link out of another's gets): a Markdown document's alone.
    assert.deepEqual(await work.runtime.anchorOf(noteId, "结论"), { block: own.body.block });
    assert.deepEqual(await work.runtime.anchorOf(noteId, "没有"), { block: null, anchor: "missing" });
    assert.equal(await work.runtime.anchorOf(planId, "b1"), null, "a Gallery document: none (its fragment is its block's)");
    assert.equal(await work.runtime.anchorOf("nothing", "结论"), null, "a document not there");
    assert.equal(await work.runtime.anchorOf(noteId, ""), null, "no fragment");
  }

  // Renamed and moved within its folder (by another program: the folder read again): found by its Native ID, its path hint stale.
  await fs.mkdir(path.join(work.root, "归档"), { recursive: true });
  await fs.rename(path.join(work.root, "计划.html"), path.join(work.root, "归档", "旧计划.html"));
  await work.runtime.refresh();
  assert.equal(work.idAt("归档/旧计划.html"), planId, "its file id followed it");
  answer = await resolve("../工作/计划.html", PLAN);
  assert.deepEqual([answer.body.kind, answer.body.doc?.id, answer.body.doc?.path], ["doc", planId, "归档/旧计划.html"], JSON.stringify(answer.body));
  const again = await home.page(homeId);
  assert.ok(again.includes("季度计划") && !/doc-link-mention"[^>]*data-doc-gone[^>]*>(?:(?!<\/a>).)*季度计划/s.test(again), "the page block still shows it");
  answer = await resolve("../工作/计划.html");
  assert.equal(answer.status, 404, "without its Native ID: the path alone, which leads nowhere now");

  // Moved into another registered folder: found there.
  await fs.rename(path.join(work.root, "归档", "旧计划.html"), path.join(home.root, "计划副本.html"));
  await work.runtime.refresh();
  await home.runtime.refresh();
  const movedId = home.idAt("计划副本.html");
  answer = await resolve("../工作/计划.html", PLAN);
  assert.deepEqual([answer.body.kind, answer.body.doc?.id, answer.body.folder], ["doc", movedId, home.id], JSON.stringify(answer.body));

  // Two copies of one document (the same Native ID in both folders): candidates, unless the path leads into exactly one's folder.
  await fs.copyFile(path.join(home.root, "计划副本.html"), path.join(work.root, "计划.html"));
  await work.runtime.refresh();
  const copyId = work.idAt("计划.html");
  answer = await resolve("../工作/计划.html", PLAN);
  assert.deepEqual([answer.body.kind, answer.body.doc?.id], ["doc", copyId], "the one at the path: chosen");
  answer = await resolve("../工作/别的名字.html", PLAN);
  assert.deepEqual([answer.body.kind, answer.body.doc?.id], ["doc", copyId], "the path leads into one copy's folder: that one");
  answer = await resolve("../第三处/计划.html", PLAN);
  assert.deepEqual([answer.status, answer.body.reason, answer.body.candidates?.map((each) => each.id).sort()], [409, "ambiguous", [copyId, movedId].sort()], JSON.stringify(answer.body));
  assert.ok(answer.body.candidates.every((each) => each.title === "季度计划" && each.folder && each.place), "each candidate with its title, folder and folder's name");
  // The page block of a path no copy is at: drawn as not told for sure.
  await fs.writeFile(path.join(home.root, "另一页.html"), withBody(await galleryStarter({ title: "另一页", nativeId: newNativeId(), language: "zh" }), `<p><a class="doc-link-mention" href="../第三处/计划.html" data-doc-target="${PLAN}"><span class="doc-link-mention-icon"></span>计划</a></p>`));
  await home.runtime.refresh();
  const otherPage = await home.page(home.idAt("另一页.html"));
  assert.match(otherPage, /<a class="doc-link-mention"[^>]*data-doc-unsure[^>]*>/, "candidates: marked unsure");

  // ---------- the cards: every registered folder's documents ----------
  const recent = await home.get(`/__gallery/workspace/query?kind=recent&options=${encodeURIComponent(JSON.stringify({ limit: 20 }))}`);
  assert.equal(recent.status, 200, JSON.stringify(recent.body));
  const recentIds = recent.body.data.map((entry) => entry.slug);
  for (const docId of [homeId, copyId, movedId, work.idAt("笔记/随手.md")]) assert.ok(recentIds.includes(docId), `${docId} among the recent: ${JSON.stringify(recent.body.data)}`);
  assert.ok(recent.body.data.every((entry) => typeof entry.folder === "string" && entry.folder.startsWith("fp-")), "each with its folder");
  const todos = await work.get(`/__gallery/workspace/query?kind=todos&options=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`);
  const texts = todos.body.data.map((todo) => `${todo.text}:${todo.done}:${todo.folder === home.id ? "家" : "工作"}`).sort();
  assert.ok(texts.includes("写周报:false:工作") && texts.includes("写周报:false:家") && texts.includes("买菜:false:工作"), JSON.stringify(texts));
  const documentFacts = await home.get(`/__gallery/workspace/query?kind=document&options=${encodeURIComponent(JSON.stringify({ slug: homeId }))}`);
  assert.deepEqual([documentFacts.body.data.title, documentFacts.body.data.folder], ["家里", home.id], "a block's own document by its file id");
  // A to-do of the other folder's document checked from a card here: written there, as the reader's commit.
  const item = todos.body.data.find((todo) => todo.text === "写周报" && todo.folder === work.id);
  const checked = await home.post("/__gallery/workspace/todo", { slug: item.slug, items: [{ ref: item.ref, done: true }] });
  assert.equal(checked.status, 200, JSON.stringify(checked.body));
  assert.deepEqual(checked.body.results.map((result) => [result.ok, result.changed]), [[true, true]], JSON.stringify(checked.body));
  assert.match(await fs.readFile(path.join(work.root, "计划.html"), "utf8"), /<li[^>]*data-checked(?:="true")?[^>]*>写周报/, "written in the other folder's file");
  assert.equal((await home.post("/__gallery/workspace/todo", { slug: newFolderId(), items: [{ ref: item.ref, done: true }] })).status, 404);

  // The home's index: a folder's document's facts by its file id whatever the switch; the lists across folders with it alone.
  const homeIndex = createIndex({ root: path.join(temporary, "none"), read: async () => null, library });
  assert.equal((await homeIndex.query("document", { slug: homeId }))[1].data.title, "家里");
  assert.deepEqual((await homeIndex.query("recent", { limit: 5 }))[1].data, [], "the switch off: the workspace's own alone");
  const across = createIndex({ root: path.join(temporary, "none"), read: async () => null, library, across: true });
  assert.ok((await across.query("recent", { limit: 50 }))[1].data.length >= 4, "the switch on: every folder's");

  // ---------- an export carries nothing of another folder, and no file id or folder id at all (3e's review) ----------
  // The ids a file must never hold (a file id is this computer's alone; a folder's id is its registration), and the words of
  // the other folder's documents.
  const secrets = (text) => {
    const ids = [homeId, copyId, movedId, planId, work.idAt("笔记/随手.md"), work.id, home.id].filter(Boolean);
    return [...ids.filter((id) => text.includes(id)), ...["写周报", "开会", "买菜"].filter((words) => text.includes(words))];
  };
  // The home's export with the switch on (routes.mjs: createIndex({ across: true }), its snapshot what the offline file embeds):
  // the workspace's own documents alone, though its cards list every folder's.
  const oldRoot = path.join(temporary, "旧工作区");
  await write(path.join(oldRoot, "a", "doc.html"), '<!DOCTYPE html><html><body><main class="doc-page" data-doc-id="a"><header class="doc-header"><h1 class="doc-title">本页</h1></header><ul class="doc-todo"><li>本页的事</li></ul></main></body></html>');
  const readOld = async (slug) => {
    const source = await fs.readFile(path.join(oldRoot, slug, "doc.html"), "utf8").catch(() => null);
    return source === null ? null : { source, text: source };
  };
  const homeFacts = createIndex({ root: oldRoot, read: readOld, library, across: true });
  assert.ok((await homeFacts.query("todos", { limit: 50 }))[1].data.some((todo) => todo.folder === work.id), "its cards: every folder's");
  const snapshot = JSON.stringify(await homeFacts.snapshot("a"));
  assert.match(snapshot, /本页的事/, "its own to-do embedded");
  assert.deepEqual(secrets(snapshot), [], `nothing of the folders: ${snapshot}`);
  assert.ok(!/fp-/.test(snapshot), "no folder's id");
  // A folder's document exported (its 导出 route): no file id, its own neither, and nothing of the other folder (its page
  // block's words alone).
  const homeOrigin = `http://127.0.0.1:${home.server.address().port}`;
  const offline = await fetch(`${homeOrigin}/__gallery/transfer/export`, {
    method: "POST", headers: { Origin: homeOrigin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN },
    body: JSON.stringify({ slug: homeId, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } }),
  });
  const offlineText = Buffer.from(await offline.arrayBuffer()).toString("utf8");
  assert.equal(offline.status, 200, offlineText.slice(0, 300));
  assert.match(offlineText, /家里/, "the document itself");
  assert.deepEqual(secrets(offlineText), [], "no file id, no folder's id, nothing of the other folder");
  assert.ok(!/fp-[a-z0-9]{26}/.test(offlineText), "no folder's id");

  // ---------- one too large for its page to edit: no card lists it, none checks its to-do (3e's review) ----------
  await galleryFile(path.join(home.root, "大.html"), "大", newNativeId(), `<ul class="doc-todo"><li>大文件里的</li></ul>\n<p>${"字".repeat(800_000)}</p>`);
  await write(path.join(home.root, "大笔记.md"), `# 大笔记\n\n- [ ] 大笔记里的\n\n${"字".repeat(800_000)}\n`);
  await home.runtime.refresh();
  const bigIds = [home.idAt("大.html"), home.idAt("大笔记.md")];
  assert.equal((await fetch(`${homeOrigin}/generated/${bigIds[0]}.html`)).status, 200, "its page opened (read-only)");
  const bigTodos = (await home.get(`/__gallery/workspace/query?kind=todos&options=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`)).body.data;
  assert.ok(!bigTodos.some((todo) => bigIds.includes(todo.slug)), "past FOLDER_READ_LIMIT: none of the cards'");
  for (const [at, docId] of bigIds.entries()) {
    const file = path.join(home.root, at === 0 ? "大.html" : "大笔记.md");
    const was = await fs.readFile(file, "utf8");
    const words = at === 0 ? "大文件里的" : "大笔记里的";
    const refused = await work.post("/__gallery/workspace/todo", { slug: docId, items: [{ ref: { slug: docId, block: null, text: words, path: [], nth: 0 }, done: true }] });
    assert.deepEqual([refused.status, refused.body.reason], [409, "large"], JSON.stringify(refused.body));
    assert.equal(await fs.readFile(file, "utf8"), was, "nothing written");
  }

  // ---------- a registered folder slow to read holds up no page (3e's review) ----------
  // A page block to a document of its own folder answered by the folder alone; one to another folder waited for CHIPS_WAIT at
  // most, then drawn as written.
  const slow = `fp-${newFolderId()}`;
  runtimes.set(slow, new Promise((resolve) => setTimeout(resolve, 6000, null).unref()));
  shown = [...shown, slow];
  try {
    await galleryFile(path.join(home.root, "本地.html"), "本地", newNativeId(), `<p><a class="doc-link-mention" href="首页.html" data-doc-target="${NOTE}"><span class="doc-link-mention-icon"></span>写下的</a></p>`);
    await home.runtime.refresh();
    let started = Date.now();
    const local = await home.page(home.idAt("本地.html"));
    assert.ok(Date.now() - started < 1200, `its own folder's: no wait (${Date.now() - started} ms)`);
    assert.match(local, /<a class="doc-link-mention"[^>]*>(?:(?!<\/a>).)*家里/s, "drawn with its title now");
    started = Date.now();
    const crossing = await home.page(homeId);
    const took = Date.now() - started;
    assert.ok(took >= 1000 && took < 4500, `another folder's: waited at most CHIPS_WAIT (${took} ms)`);
    assert.match(crossing, /<a class="doc-link-mention"[^>]*>(?:(?!<\/a>).)*旧标题/s, "not answered in time: drawn as written");
  } finally {
    shown = shown.filter((each) => each !== slow);
    runtimes.delete(slow);
  }

  // ---------- moved by Gallery: its links into another registered folder written for its new place (3e's review) ----------
  await write(path.join(home.root, "子", "占位.md"), "# 占位\n");
  await galleryFile(path.join(home.root, "外链.html"), "外链", newNativeId(), `<p><a class="doc-link-mention" href="../工作/笔记/随手.md"><span class="doc-link-mention-icon"></span>随手</a> <a class="doc-link-mention" href="../工作/计划.html" data-doc-target="${PLAN}"><span class="doc-link-mention-icon"></span>计划</a> <a href="../别处/x.html">别处</a></p>`);
  await home.runtime.refresh();
  const outward = home.idAt("外链.html");
  const movedOut = await home.post("/__gallery/folder/move", { slug: outward, to: "子", links: "keep" });
  assert.equal(movedOut.status, 200, JSON.stringify(movedOut.body));
  const relinked = await fs.readFile(path.join(home.root, "子", "外链.html"), "utf8");
  assert.match(relinked, /href="\.\.\/\.\.\/工作\/笔记\/随手\.md"/, "its link into 工作 written for its new place (never opened before: said a Gallery document first)");
  assert.match(relinked, /href="\.\.\/\.\.\/工作\/计划\.html" data-doc-target=/, "a page block's path hint too");
  assert.match(relinked, /href="\.\.\/别处\/x\.html"/, "one out of every registered folder left as written");

  // ---------- a card's read in the middle of an edit changes nothing of the page's (3e's review) ----------
  // A Markdown document and a Gallery one open on their pages, each just written by a commit of the reader's (a card's check
  // of a to-do), then by someone else whose write no announcement told yet (no watcher here): a card's query of every folder's
  // documents reads the file as it is, and leaves what the engine took of it, its pages' takes and the shadow ids as they were.
  const workOrigin = `http://127.0.0.1:${work.server.address().port}`;
  const noteId = work.idAt("笔记/随手.md");
  const opened = [{ docId: noteId, file: path.join(work.root, "笔记", "随手.md"), engine: work.runtime.edits(), add: "\n- [ ] 外面加的事\n" }, { docId: copyId, file: path.join(work.root, "计划.html"), engine: work.runtime.galleryEdits() }];
  const streams = [];
  for (const each of opened) {
    assert.equal((await fetch(`${workOrigin}/generated/${each.docId}.html`)).status, 200, "its page opened");
    const stream = new AbortController();
    const reader = (await fetch(`${workOrigin}/__gallery/events?slug=${each.docId}`, { signal: stream.signal })).body.getReader();
    const heard = { text: "", reading: null };
    each.hear = async (ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        heard.reading ??= reader.read();
        const next = await Promise.race([heard.reading, new Promise((resolve) => setTimeout(resolve, 100, null))]);
        if (next === null) continue;
        heard.reading = null;
        if (next.value) heard.text += new TextDecoder().decode(next.value);
      }
      return (heard.text.match(/data: report /g) ?? []).length;
    };
    streams.push(stream);
  }
  const ask = (kind, options) => home.get(`/__gallery/workspace/query?kind=${kind}&options=${encodeURIComponent(JSON.stringify(options))}`);
  const checkable = (await ask("todos", { limit: 50 })).body.data;
  for (const each of opened) {
    const item = checkable.find((todo) => todo.slug === each.docId);
    assert.ok(item, `a to-do of ${each.docId} to check`);
    const done = await work.post("/__gallery/workspace/todo", { slug: each.docId, items: [{ ref: item.ref, done: !item.done }] });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  }
  // Then someone else's writes, no card asked between them and what is kept below.
  for (const each of opened) {
    const text = await fs.readFile(each.file, "utf8");
    await fs.writeFile(each.file, each.add ? `${text}${each.add}` : text.replace("</main>", '<ul class="doc-todo"><li>外面加的事</li></ul>\n</main>'));
  }
  const idsFile = path.join(createDocumentStates().for(noteId).ids, SHADOW_IDS_FILE);
  const kept = async () => Promise.all(opened.map(async (each) => ({ state: JSON.stringify(each.engine.settleState(each.docId)), takes: await each.hear(400) })));
  const before = { ids: await fs.readFile(idsFile, "utf8"), kept: await kept() };
  assert.ok(before.kept.every((each) => JSON.parse(each.state).last), "each taken by its engine before");
  const asked = await ask("todos", { limit: 50 });
  for (const docId of [noteId, copyId]) assert.ok(asked.body.data.some((todo) => todo.slug === docId && todo.text === "外面加的事"), "the cards read the file as it is now");
  await ask("recent", { limit: 50 });
  await ask("stats", {});
  for (const each of opened) await ask("document", { slug: each.docId });
  assert.equal(await fs.readFile(idsFile, "utf8"), before.ids, "the shadow ids as they were");
  assert.deepEqual(await kept(), before.kept, "what each engine took of its file, and its pages' takes, as they were");
  // The write announced (the folder read again): taken then, its pages told, as ever.
  await work.runtime.refresh();
  for (const [at, each] of opened.entries()) {
    const end = Date.now() + 8000;
    while ((await each.hear(200)) === before.kept[at].takes && Date.now() < end);
    assert.ok((await each.hear(0)) > before.kept[at].takes, "its page told of the write once it is announced");
    assert.notEqual(JSON.stringify(each.engine.settleState(each.docId)), before.kept[at].state, "and taken by its engine");
  }
  assert.notEqual(await fs.readFile(idsFile, "utf8"), before.ids, "the shadow ids of the text its page then shows kept");
  for (const stream of streams) stream.abort();

  // ---------- a change told the cards though a card's query read it first (noteFacts' factsTold; 0.5.2's gate, workspaceTodosLive) ----------
  // A write, then a card's query before the runtime takes the write (the statistics card reading again on `activity`, told of an
  // earlier write): the query reads the new facts, and the runtime's telling still weighs the write against what the cards were
  // told last, never against what that query kept, so that 我的待办 hears `todos` (before: nothing was told, the item stayed open).
  {
    const file = path.join(work.root, "勾选.html");
    await galleryFile(file, "勾选", newNativeId(), '<ul class="doc-todo"><li>要勾的事</li><li>另一件事</li></ul>');
    await work.runtime.refresh();
    const checkId = work.idAt("勾选.html");
    const openOf = async () => (await ask("todos", { limit: 50 })).body.data.filter((todo) => todo.slug === checkId && !todo.done).map((todo) => todo.text);
    assert.deepEqual(await openOf(), ["要勾的事", "另一件事"], "the cards read it");
    await new Promise((resolve) => setTimeout(resolve, 400)); // what the refresh told, told
    const heard = [];
    const stop = library.listen((kinds) => heard.push(...kinds));
    try {
      await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("<li>要勾的事</li>", '<li data-checked="true">要勾的事</li>'));
      assert.deepEqual(await openOf(), ["另一件事"], "a card's query between the write and its telling reads it checked");
      assert.deepEqual(heard, [], "nothing told yet (no watcher here)");
      await work.runtime.noticed(["勾选.html"]); // the watcher's news of it
      const end = Date.now() + 3000;
      while (!heard.includes("todos") && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.ok(heard.includes("todos") && heard.includes("stats"), `the cards told todos and stats all the same: ${JSON.stringify(heard)}`);
      heard.length = 0;
      await work.runtime.noticed(["勾选.html"]);
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.ok(!heard.includes("todos"), `told once: news of it with nothing changed tells no todos again: ${JSON.stringify(heard)}`);
    } finally {
      stop();
    }
  }

  // ---------- an export keeps a page block's words alone, a file: URL's too ----------
  const exported = '<p><a class="doc-link-mention" href="../工作/计划.html" data-doc-target="x">计划</a> 和 <a class="doc-link-mention" href="file:///D:/g/a.html">远处</a> 和 <a href="https://example.com/a.html">网</a></p>';
  assert.deepEqual(documentLinksOf(exported).map((link) => [link.path, Boolean(link.absolute)]), [["../工作/计划.html", false], ["D:/g/a.html", true]]);
  assert.equal(withoutDocumentLinks(exported), '<p>计划 和 远处 和 <a href="https://example.com/a.html">网</a></p>');
} finally {
  for (const { runtime } of [work, home]) await runtime.close();
  for (const { server } of [work, home]) server.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked the references between documents: the core's form and its choice (a path, the Native ID beside it, copies candidates), the library across two folders (a page block drawn across them, \"@\"'s list, the resolve route after a rename, a move into the other folder and a copy), the cards of every folder's documents (a to-do checked in the other folder; a card's read in the middle of an edit leaving the engine's takes, its pages' and the shadow ids as they were), an export keeping their words alone and carrying no file id, no folder's id and nothing of another folder, and a link's #heading across folders opening at the heading's block as one inside a folder does.");
