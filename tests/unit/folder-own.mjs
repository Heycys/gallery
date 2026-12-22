import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { markdownFormat } from "../../src/editor/formats.mjs";
import IMAGE_FILE from "../../src/editor/components/image/file.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { appInFolder, attachmentDir, attachmentPlace, freeName, linkFrom, obsidianApp, stemOfTitle } from "../../src/server/folder-attachments.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";
import { folderNameRefusal } from "../../src/shared/subpages.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";

// What stage P2c gives a local folder's documents (docs/folders.md "The
// big title", "The icon and the look", "New documents", "Pictures pasted"): a title of the file's name no words of the
// view, a title emptied written back as the file's name again; the icon and the look kept in meta.json by the document's
// id, never in its file; 新建's 未命名.md and the rename of its file by its first title, once, its id kept; a picture
// pasted kept where the folder's settings, an Obsidian vault or assets/ beside the .md say, written as Obsidian or
// Markdown names it; the write fence that lets a picture into an attachments folder and nothing else; the engine taking
// a Markdown page's picture addresses (commitEdits' `pictures`) and an embed of Obsidian's written back as one.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-own-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const IMAGE = IMAGE_FILE.image;
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");

// ---------- where a pasted picture goes, and a new document's name ----------
{
  assert.equal(attachmentDir("/", "a/b.md"), "");
  assert.equal(attachmentDir("./", "a/b.md"), "a");
  assert.equal(attachmentDir("./img", "a/b.md"), "a/img");
  assert.equal(attachmentDir("attachments", "a/b.md"), "attachments");
  assert.equal(attachmentDir("../x", "b.md"), null, "outside the root: none");
  assert.equal(linkFrom("a/b.md", "a/assets/i.png"), "assets/i.png");
  assert.equal(linkFrom("a/b.md", "attachments/i.png"), "../attachments/i.png");
  assert.equal(linkFrom("b.md", "my pics/i.png"), "my%20pics/i.png", "a space written %20");
  const beside = attachmentPlace({ docPath: "memos/a.md" });
  assert.deepEqual([beside.dir, beside.from, beside.link("image-x.png")], ["memos/assets", "beside", { src: "assets/image-x.png", wiki: false }]);
  const set = attachmentPlace({ docPath: "memos/a.md", settings: { attachments: "media/pics" } });
  assert.deepEqual([set.dir, set.from, set.link("image-x.png")], ["media/pics", "settings", { src: "../media/pics/image-x.png", wiki: false }], "the folder's settings first");
  const vault = attachmentPlace({ docPath: "daily/a.md", app: { attachmentFolderPath: "attachments" } });
  assert.deepEqual([vault.dir, vault.from, vault.link("image-x.png")], ["attachments", "obsidian", { src: "image-x.png", wiki: true }], "a vault's wikilinks: ![[name]]");
  assert.equal(attachmentPlace({ docPath: "daily/a.md", app: {} }).dir, "", "a vault that says nothing: its root, Obsidian's default");
  assert.equal(attachmentPlace({ docPath: "daily/a.md", app: { attachmentFolderPath: "./" } }).dir, "daily");
  assert.equal(attachmentPlace({ docPath: "daily/a.md", app: { attachmentFolderPath: "./files" } }).dir, "daily/files");
  assert.deepEqual(attachmentPlace({ docPath: "daily/a.md", app: { attachmentFolderPath: "my files", useMarkdownLinks: true, newLinkFormat: "absolute" } }).link("i.png"), { src: "my%20files/i.png", wiki: false }, "absolute: from the vault's root");
  assert.deepEqual(attachmentPlace({ docPath: "daily/a.md", app: { attachmentFolderPath: "my files", useMarkdownLinks: true } }).link("i.png"), { src: "../my%20files/i.png", wiki: false }, "shortest (the default) and relative: from the document");
  assert.equal(attachmentPlace({ docPath: "a.md", settings: { attachments: "../out" } }), null, "a settings' place outside the folder: none");

  assert.equal(stemOfTitle("读书笔记: 第1章?"), "读书笔记 第1章", "what no file name holds taken out");
  assert.equal(stemOfTitle("  .hidden.  "), "hidden", "no dot or space at its ends");
  assert.equal(stemOfTitle("a/b\\c|d*e<f>g\"h#i[j]^"), "a b c d e f g h i j");
  assert.equal(stemOfTitle("CON"), "CON_", "a reserved name of Windows");
  // A device's name before the first dot: the "_" after it, before the dot (Aux.总结 → Aux_.总结), a name a file and a folder both may
  // have (the review of S6 of the subpages: "Aux.总结_" is one the folder rule refuses with any number, and an import of a page of that
  // title with subpages failed whole).
  for (const [title, stem] of [["Aux.总结", "Aux_.总结"], ["con.notes", "con_.notes"], ["nul.x.y", "nul_.x.y"], ["LPT1.", "LPT1_"], ["Auxiliary.总结", "Auxiliary.总结"], ["总结.aux", "总结.aux"]]) {
    assert.equal(stemOfTitle(title), stem, title);
    assert.equal(folderNameRefusal(stemOfTitle(title)), null, `${title}: a name a folder may have`);
  }
  assert.equal(stemOfTitle("?:*"), "", "nothing left");
  assert.ok(Buffer.byteLength(stemOfTitle("长".repeat(200))) <= 180, "cut to a file name's room, at a character");
  const taken = new Set(["未命名.md", "未命名 2.md"]);
  assert.equal(freeName("未命名", ".md", (name) => taken.has(name)), "未命名 3.md");
}

// ---------- the store: a document made, renamed, moved; the fence for pictures ----------
{
  const root = path.join(temporary, "store");
  const state = path.join(temporary, "store-state");
  await write(path.join(root, "a.md"), "A\n");
  await write(path.join(root, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "attachments" }));
  const store = await openFolderStore({ id: "fp-aaa111", root, state });
  await store.reconcile(new Map([["a.md", "markdown"]]));
  assert.deepEqual(obsidianApp(root), { attachmentFolderPath: "attachments" });
  assert.equal(obsidianApp(state), null, "no vault: null");
  assert.ok(store.allowed(path.join(root, "attachments", "image-0123456789ab.png")), "a picture right in the vault's attachments folder");
  assert.ok(!store.allowed(path.join(root, "attachments", "notes.txt")), "no other file there");
  assert.ok(!store.allowed(path.join(root, "attachments", "deeper", "image-x.png")), "nor one deeper");
  assert.ok(!store.allowed(path.join(root, "b.md")), "a new document only while it is being made");
  const done = store.creating("b.md");
  assert.equal(await store.create("b.md", ""), true);
  assert.equal(await store.create("b.md", ""), false, "never over a file there");
  const made = await store.add("b.md", "markdown", { placeholder: true });
  done();
  assert.ok(store.placeholder(made) && store.allowed(path.join(root, "b.md")), "known, its name 新建's");
  assert.equal(await store.rename(made, "a.md"), false, "never renamed over another file");
  assert.equal(await store.rename(made, "c.md"), true);
  assert.deepEqual(await store.moveDoc(made, "c.md"), { from: "b.md", to: "c.md" });
  assert.ok(!store.placeholder(made) && store.fileOf(made) === path.join(root, "c.md") && store.idOf(path.join(root, "c.md")) === made, "its id at its new path, 新建's name no more");
  assert.equal(store.recordOf(made).born.length > 0, true);
  await store.save();
  const again = await openFolderStore({ id: "fp-aaa111", root, state });
  assert.equal(again.recordOf(made).path, "c.md", "the FileRegistry follows");
}

// ---------- the format: a title of the file's name, a title emptied, an embed written ----------
{
  const options = { doc: "doc-abcdefgh", name: "周报.md" };
  const titled = (md, words, more = options) => {
    const before = view(md, more);
    const result = before.text.replace(/<h1 class="doc-title">[^<]*<\/h1>/, `<h1 class="doc-title">${words}</h1>`);
    return put(md, before, result, {});
  };
  assert.match(view("正文。\n", options).text, /<h1 class="doc-title"><\/h1>/, "a title of the file's name: no words in its h1");
  assert.equal(titled("正文。\n", "新标题").file, "# 新标题\n\n正文。\n", "words typed in it: a heading 1 put first");
  assert.equal(titled("# 旧标题\n\n正文。\n", "").file, "正文。\n", "a heading's title emptied: its line and the blank after it go (the file's name again)");
  assert.equal(titled("Title\n=====\n\n正文。\n", "").file, "正文。\n", "a setext heading's two lines too");
  assert.equal(titled("---\ntitle: 旧\ntags: [a]\n---\n\n正文。\n", "").file, "---\ntags: [a]\n---\n\n正文。\n", "a front matter's title emptied: its line goes");
  assert.equal(titled("# 旧标题\n", "").file, "", "the title alone: nothing left");
  assert.ok(titled("# 旧标题\n\n# 下一个\n\n正文。\n", "").refused, "the next heading 1 would become the title: refused (a card), never written otherwise");
  assert.equal(titled("正文。\n", "  ").file ?? null, "正文。\n", "spaces alone: nothing written");

  const md = "# 今天\n\n粘贴截图试试。\n";
  const vault = { doc: "doc-abcdefgh", name: "today.md", dialect: { wikilinks: true } };
  const before = view(md, vault);
  const figure = '<figure class="doc-image" data-block-id="zzzz1111"><img src="image-0123456789ab.png" alt="image-0123456789ab.png" data-md-wiki=""><figcaption></figcaption></figure>';
  const out = put(md, before, before.text.replace("</main>", `${figure}\n</main>`), {});
  assert.equal(out.file, "# 今天\n\n粘贴截图试试。\n\n![[image-0123456789ab.png]]\n", "an embed of Obsidian's written as Obsidian writes it");
  const plain = '<figure class="doc-image" data-block-id="zzzz1111"><img src="../assets/image-0123456789ab.png" alt=""><figcaption></figcaption></figure>';
  assert.equal(put(md, before, before.text.replace("</main>", `${plain}\n</main>`), {}).file, "# 今天\n\n粘贴截图试试。\n\n![](../assets/image-0123456789ab.png)\n");

  // The engine takes a picture's address of the format's (commitEdits' `pictures`, the image's check), and an embed's
  // mark, written as the view writes one; a Gallery document's (no `pictures`): a file of its folder alone.
  const pictures = markdownFormat({ adapter: {}, optionsOf: () => null, idsDirectory: temporary, write: async () => {} }).pictures;
  for (const src of ["image-0123456789ab.png", "../attachments/a%20b.png", "https://example.com/a.png"]) assert.ok(pictures(src), src);
  for (const src of ["javascript:alert(1)", "//evil.com/a.png", "a b.png", 'a".png', ""]) assert.ok(!pictures(src), src);
  const validLeaf = () => true;
  const embed = { type: "image", src: "image-0123456789ab.png", caption: "", alt: "image-0123456789ab.png", wiki: true };
  assert.ok(IMAGE.check(embed, { validLeaf, pictures }), "an embed's picture on a Markdown page");
  assert.ok(!IMAGE.check(embed, { validLeaf }), "none on a Gallery document's");
  assert.ok(!IMAGE.check({ ...embed, src: "javascript:alert(1)" }, { validLeaf, pictures }));
  assert.ok(IMAGE.check({ type: "image", src: "assets/image-0123456789ab.png", caption: "" }, { validLeaf }), "a file of the folder as ever");
  const lines = [];
  IMAGE.write({ ...embed, src: "https://e.com/a.png?x=1&copy=2", wiki: undefined }, { id: "", block: (open, inner, close) => lines.push(open, ...inner, close) });
  assert.ok(lines.includes('<img src="https://e.com/a.png?x=1&amp;copy=2" alt="image-0123456789ab.png">'), JSON.stringify(lines));
  lines.length = 0;
  IMAGE.write(embed, { id: "", block: (open, inner, close) => lines.push(open, ...inner, close) });
  assert.ok(lines.includes('<img src="image-0123456789ab.png" alt="image-0123456789ab.png" data-md-wiki="">'), JSON.stringify(lines));
}

// ---------- the runtime: new documents, the rename once, the icon and the look, pictures ----------
const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
await write(path.join(root, "a.md"), "# 一\n\n正文。\n");
await write(path.join(root, "sub", "b.md"), "正文。\n");
await write(path.join(root, "vault", "x.md"), "ignored: no vault at the root");
const TOKEN = "b".repeat(32);
const trees = []; // what the workbench is told (onTree: the ids of documents moved)
const runtime = createFolderRuntime({ id: "fp-bbb222", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} }, onTree: (moved = []) => trees.push(moved) });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body, token = TOKEN) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const page = async (docId) => (await fetch(`${origin}/generated/${docId}.html`)).text();
try {
  // 新建 a Markdown note (the ＋ menu's 新建 Markdown; no format is a Gallery document since MF-17): 未命名.md, empty, its name
  // 新建's; again: 未命名 2.md; in a folder of it; never without the token.
  assert.equal((await post("/__gallery/folder/new", { dir: "" }, "x")).status, 403, "the token checked");
  const first = await post("/__gallery/folder/new", { dir: "", format: "markdown" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual([first.body.doc.name, first.body.doc.path], ["未命名.md", "未命名.md"]);
  assert.equal(await fs.readFile(path.join(root, "未命名.md"), "utf8"), "", "empty");
  assert.equal((await post("/__gallery/folder/new", { dir: "", format: "markdown" })).body.doc.name, "未命名 2.md");
  assert.equal((await post("/__gallery/folder/new", { dir: "sub", format: "markdown" })).body.doc.path, "sub/未命名.md");
  assert.equal((await post("/__gallery/folder/new", { dir: "nowhere" })).status, 404);
  assert.equal(runtime.store().registry.get(first.body.doc.id).placeholder, "未命名.md", "its record: its name 新建's");
  const fresh = await page(first.body.doc.id);
  assert.match(fresh, /<h1 class="doc-title" data-ge-untitled="未命名" data-md-placeholder=""[^>]*><\/h1>/, "its page: the empty title says the file's name, 新建's");
  assert.match(await page(idOf("sub/b.md")), /<h1 class="doc-title" data-ge-untitled="b"(?! data-md-placeholder)[^>]*><\/h1>/, "another's: its name, no placeholder");

  // Its first title: the file renamed once by it, its id kept; never again; another document's never.
  const titled = await post("/__gallery/folder/titled", { slug: first.body.doc.id, title: "读书笔记: 第1章?" });
  assert.equal(titled.status, 200, JSON.stringify(titled.body));
  assert.deepEqual([titled.body.renamed, titled.body.doc.name, titled.body.doc.id], [true, "读书笔记 第1章.md", first.body.doc.id]);
  assert.ok(await fs.stat(path.join(root, "读书笔记 第1章.md")) && !(await fs.stat(path.join(root, "未命名.md")).catch(() => null)), "the file renamed");
  assert.equal(idOf("读书笔记 第1章.md"), first.body.doc.id, "its id at the new path");
  assert.ok(trees.some((moved) => moved.includes(first.body.doc.id)), `the workbench told which document moved (docMoved, as a rename outside): ${JSON.stringify(trees)}`);
  assert.equal(runtime.store().expected("未命名.md"), null, "the rename said beforehand (expectMove) and done with");
  assert.ok(!(await page(first.body.doc.id)).includes("data-md-placeholder"), "its name its own from now on");
  assert.deepEqual((await post("/__gallery/folder/titled", { slug: first.body.doc.id, title: "别的" })).body.renamed, false, "never again");
  assert.deepEqual((await post("/__gallery/folder/titled", { slug: idOf("a.md"), title: "别的" })).body.renamed, false, "another document's never");
  const second = idOf("未命名 2.md");
  await write(path.join(root, "一.md"), "taken");
  await runtime.refresh();
  assert.equal((await post("/__gallery/folder/titled", { slug: second, title: "一" })).body.doc.name, "一 2.md", "a name taken: \" 2\"");

  // The icon: its meta.json by the document's file id (documents/<file id>/meta.json), the file untouched; the tree says it; none: null.
  const metaOf = async (docId) => JSON.parse(await fs.readFile(createDocumentStates().for(docId).meta, "utf8"));
  const a = idOf("a.md");
  const before = await fs.readFile(path.join(root, "a.md"), "utf8");
  const icon = await post("/__gallery/workspace/icon", { slug: a, icon: "📘" });
  assert.deepEqual([icon.status, icon.body.report.icon], [200, "📘"], JSON.stringify(icon.body));
  assert.deepEqual(await metaOf(a), { version: 1, icon: "📘" });
  assert.equal(await fs.readFile(path.join(root, "a.md"), "utf8"), before, "never in the file");
  assert.equal((await (await fetch(`${origin}/__gallery/folder/tree?dir=`)).json()).documents.find((doc) => doc.id === a).icon, "📘");
  {
    const shown = await page(a);
    const at = shown.indexOf('class="doc-icon"');
    assert.match(shown, /<div class="doc-icon"[^>]*data-md-icon=""/, shown.slice(Math.max(0, at - 40), at + 300));
  }
  assert.equal((await post("/__gallery/workspace/icon", { slug: a, icon: "assets/icon-000000000000.png" })).status, 400, "a picture icon the state folder has not: refused");
  assert.equal((await post("/__gallery/workspace/icon", { slug: a, icon: null })).body.report.icon, undefined);

  // The look: its meta.json's own choices, on the page's <html>; the file untouched.
  const look = await post("/__gallery/workspace/look", { slug: a, field: "font", value: "serif" });
  assert.deepEqual([look.status, look.body.report.look], [200, { font: "serif" }], JSON.stringify(look.body));
  assert.deepEqual(await metaOf(a), { version: 1, look: { font: "serif" } });
  assert.match(await page(a), /<html[^>]*data-doc-font="serif"/, "on its page");
  assert.equal((await post("/__gallery/workspace/look", { slug: a, field: "font", value: "comic" })).status, 400);
  assert.equal(await fs.readFile(path.join(root, "a.md"), "utf8"), before);

  // Pictures: beside the .md (assets/), the same picture once; an icon's in the state folder; a file refused.
  const data = PNG.toString("base64");
  const image = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "image", name: "image.png", data });
  assert.equal(image.status, 200, JSON.stringify(image.body));
  assert.match(image.body.path, /^assets\/image-[0-9a-f]{12}\.png$/);
  assert.ok(!image.body.wiki);
  assert.deepEqual(await fs.readFile(path.join(root, "sub", image.body.path)), PNG, "written beside the .md");
  assert.equal((await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "image", data })).body.path, image.body.path, "the same picture: the same file");
  const iconPicture = await post("/__gallery/edit/upload", { slug: a, name: "i.png", data });
  assert.match(iconPicture.body.path, /^assets\/icon-[0-9a-f]{12}\.png$/);
  assert.ok(await fs.stat(path.join(state, iconPicture.body.path)), "an icon's picture in Gallery's data folder");
  assert.equal((await post("/__gallery/workspace/icon", { slug: a, icon: iconPicture.body.path })).status, 200, "and the icon it is");
  // A file block's file and an embed's (052-md-links: [报告.pdf](assets/…)<!-- gallery:file -->): beside the .md as a picture
  // is, named by its bytes, answered with the name it came with and its size; an embed's an HTML or PDF file alone.
  const pdf = Buffer.from("%PDF-1.4 a file");
  const file = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "file", name: "报告 1.pdf", data: pdf.toString("base64") });
  assert.equal(file.status, 200, JSON.stringify(file.body));
  assert.match(file.body.path, /^assets\/file-[0-9a-f]{12}\.pdf$/);
  assert.deepEqual([file.body.name, file.body.size, file.body.wiki], ["报告 1.pdf", pdf.length, undefined], "its name and size, never an embed of Obsidian's");
  assert.deepEqual(await fs.readFile(path.join(root, "sub", file.body.path)), pdf, "written beside the .md");
  const framed = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "embed", name: "图表.html", data: Buffer.from("<p>x</p>").toString("base64") });
  assert.match(framed.body.path ?? "", /^assets\/embed-[0-9a-f]{12}\.html$/, JSON.stringify(framed.body));
  const notFramed = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "embed", name: "a.txt", data: Buffer.from("text").toString("base64") });
  assert.deepEqual([notFramed.status, notFramed.body.reason], [422, "type"], "an embed of no HTML or PDF file: refused");
  const fakePdf = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "embed", name: "a.pdf", data: Buffer.from("<script>").toString("base64") });
  assert.deepEqual([fakePdf.status, fakePdf.body.reason], [422, "type"], "a .pdf whose bytes are no PDF's: refused");
  // Its page: the file block's link and the embed's frame served by the media routes (the file handed out for saving, the HTML
  // under the embed's sandbox), as a Gallery document's are; the file's words keep what it writes.
  {
    const b = idOf("sub/b.md");
    const before = await fs.readFile(path.join(root, "sub", "b.md"), "utf8");
    await write(path.join(root, "sub", ".env"), "KEY=1\n");
    await write(path.join(root, "sub", "b.md"), `${before.trimEnd()}\n\n[报告 1.pdf](${file.body.path})<!-- gallery:file -->\n\n[图表](${framed.body.path})<!-- gallery:embed -->\n\n[密](.env)<!-- gallery:file -->\n`);
    const shown = await page(b);
    const fileHref = /<a class="doc-file-link" href="([^"]+)"[^>]*data-ge-href="([^"]+)"/.exec(shown);
    assert.ok(fileHref, shown.slice(shown.indexOf("doc-file"), shown.indexOf("doc-file") + 300));
    assert.equal(fileHref[2], file.body.path, "the file's own reference kept beside it");
    assert.match(fileHref[1], new RegExp(`^(?:/~[^/]+)?/__gallery/edit/file/${b}/`), "served by the file route");
    const frameTag = /<iframe[^>]*class="doc-embed-frame"[^>]*>/.exec(shown)?.[0] ?? "";
    const frame = [frameTag, / src="([^"]+)"/.exec(frameTag)?.[1]];
    assert.ok(frame[1] && frameTag.includes(`data-ge-src="${framed.body.path}"`), frameTag);
    assert.match(frame[1], new RegExp(`^(?:/~[^/]+)?/__gallery/edit/embed/${b}/`), "the embed's HTML served by the embed route");
    assert.deepEqual([...frameTag.matchAll(/ sandbox="([^"]*)"/g)].map((match) => match[1]), ["allow-scripts allow-popups allow-forms allow-modals", "allow-scripts allow-popups allow-forms allow-modals"], "under a local HTML file's sandbox (the view's, and the page's guard of frames the same)");
    const servedFile = await fetch(`${origin}${fileHref[1].replaceAll("&amp;", "&").replace(/^\/~[^/]+/, "")}`);
    assert.deepEqual([servedFile.status, servedFile.headers.get("content-disposition")], [200, "attachment"], "handed out for saving");
    assert.deepEqual(Buffer.from(await servedFile.arrayBuffer()), pdf);
    const servedFrame = await fetch(`${origin}${frame[1].replaceAll("&amp;", "&").replace(/^\/~[^/]+/, "")}`);
    assert.equal(servedFrame.status, 200);
    assert.match(servedFrame.headers.get("content-security-policy") ?? "", /^sandbox /, "the embed route's sandbox");
    assert.equal((shown.match(/class="doc-file"/g) ?? []).length, 1, "a secret's link no file block (a link and its note, as written)");
    assert.equal((await fetch(`${origin}/__gallery/edit/file/${b}?src=..%2Fa.md`)).status, 200, "another file of the folder its link names: served for saving, as a Gallery document's");
    assert.equal((await fetch(`${origin}/__gallery/edit/file/${b}?src=.env`)).status, 404, "a secret never");
    await write(path.join(root, "sub", "b.md"), before);
    await fs.rm(path.join(root, "sub", ".env"));
  }
  assert.equal((await post("/__gallery/edit/upload", { slug: a, kind: "image", name: "a.txt", data: Buffer.from("text").toString("base64") })).status, 422, "no picture: refused");

  // An Obsidian vault at the root: its attachments folder and its links.
  await write(path.join(root, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "attachments" }));
  const wiki = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "image", data });
  assert.deepEqual([wiki.body.path, wiki.body.wiki, wiki.body.alt], [path.basename(image.body.path), true, path.basename(image.body.path)], JSON.stringify(wiki.body));
  assert.ok(await fs.stat(path.join(root, "attachments", path.basename(image.body.path))), "in the vault's attachments folder");
  await write(path.join(root, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "attachments", useMarkdownLinks: true, newLinkFormat: "absolute" }));
  assert.equal((await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "image", data })).body.path, `attachments/${path.basename(image.body.path)}`, "absolute: from the vault's root");
  const vaultFile = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "file", name: "报告 1.pdf", data: pdf.toString("base64") });
  assert.equal(vaultFile.body.path, `../attachments/${path.basename(file.body.path)}`, "a file block's: a path from the .md always (a Markdown link's, as GitHub reads it)");
  assert.ok(await fs.stat(path.join(root, "attachments", path.basename(file.body.path))), "in the vault's attachments folder");
  // An attachments folder that is a junction out of the folder (1d's security review): no picture written there.
  const away = path.join(temporary, "away");
  await fs.mkdir(away, { recursive: true });
  await write(path.join(root, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "linked" }));
  await fs.symlink(away, path.join(root, "linked"), "junction");
  const out = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "image", data: Buffer.concat([PNG, Buffer.from([0])]).toString("base64") });
  assert.deepEqual([out.status, out.body.reason], [409, "outside"], `refused: ${JSON.stringify(out.body)}`);
  const outFile = await post("/__gallery/edit/upload", { slug: idOf("sub/b.md"), kind: "file", name: "x.pdf", data: pdf.toString("base64") });
  assert.deepEqual([outFile.status, outFile.body.reason], [409, "outside"], `a file block's too: ${JSON.stringify(outFile.body)}`);
  assert.deepEqual(await fs.readdir(away), [], "nothing written outside the folder");

  // K2 (the Obsidian alignment, 2026-12-16): a folder of a vault added alone, two folders below it. A picture pasted goes
  // where the vault's attachmentFolderPath says, read into the folder; a place outside it (the vault's root, another
  // folder of the vault) the folder's root; never written outside the folder, its links never from the vault's root.
  const vaultAbove = path.join(temporary, "V");
  const inner = path.join(vaultAbove, "a", "b");
  await write(path.join(inner, "sub", "n.md"), "正文。\n");
  const settingsOf = async (written) => {
    await write(path.join(vaultAbove, ".obsidian", "app.json"), JSON.stringify(written));
  };
  await settingsOf({ attachmentFolderPath: "a/b/files" });
  const innerRuntime = createFolderRuntime({ id: "fp-ccc333", root: inner, state: path.join(temporary, "inner-state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
  await innerRuntime.ready;
  const innerServer = http.createServer((request, response) => innerRuntime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => innerServer.listen(0, "127.0.0.1", resolve));
  const innerOrigin = `http://127.0.0.1:${innerServer.address().port}`;
  const innerPost = (route, body) => fetch(`${innerOrigin}${route}`, { method: "POST", headers: { Origin: innerOrigin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const noteId = innerRuntime.store().list().find((doc) => doc.path === "sub/n.md")?.id;
  try {
    const name = path.basename(image.body.path);
    const placed = await innerPost("/__gallery/edit/upload", { slug: noteId, kind: "image", data });
    assert.deepEqual([placed.status, placed.body.path, placed.body.wiki], [200, name, true], JSON.stringify(placed.body));
    assert.ok(await fs.stat(path.join(inner, "files", name)), "in the vault's attachments folder, which is in the folder");
    assert.deepEqual((await (await fetch(`${innerOrigin}/__gallery/folder/settings`)).json()).defaults, { attachments: "files", obsidian: true, up: 2 }, "the card says it from the folder");
    await settingsOf({ attachmentFolderPath: "attachments", useMarkdownLinks: true, newLinkFormat: "absolute" });
    const rooted = await innerPost("/__gallery/edit/upload", { slug: noteId, kind: "image", data });
    assert.deepEqual([rooted.status, rooted.body.path], [200, `../${name}`], `the vault's attachments folder is outside the folder: the folder's root, named from the document: ${JSON.stringify(rooted.body)}`);
    assert.ok(await fs.stat(path.join(inner, name)));
    assert.equal(await fs.stat(path.join(vaultAbove, "attachments")).catch(() => null), null, "nothing written outside the folder");
    assert.deepEqual((await (await fetch(`${innerOrigin}/__gallery/folder/settings`)).json()).defaults, { attachments: "", obsidian: true, up: 2 });
  } finally {
    innerServer.close();
    await innerRuntime.close();
  }

  // K2's review (2026-12-17): a place of the vault's from a note's folder ("./…") worked out from where the note is in the vault:
  // one that leads out of the folder the folder's root (as one from the vault's root outside it), one that comes back into it there.
  {
    const app = appInFolder({ attachmentFolderPath: "./../../x" }, "a/b");
    assert.deepEqual([attachmentPlace({ docPath: "Inner.md", app })?.dir, attachmentPlace({ docPath: "p/q/n.md", app })?.dir], ["", "x"], "out of the folder: its root; from a note two folders down: in it");
    assert.equal(attachmentPlace({ docPath: "Inner.md", app: appInFolder({ attachmentFolderPath: "./../b/files" }, "a/b") })?.dir, "files", "out and back into the folder");
    assert.equal(attachmentPlace({ docPath: "p/n.md", app: appInFolder({ attachmentFolderPath: "./" }, "a/b") })?.dir, "p", "the note's own folder");
    assert.equal(attachmentPlace({ docPath: "Inner.md", app: { attachmentFolderPath: "./../x" } }), null, "the vault itself: out of it none, as before");
  }

  // K2's review (2026-12-17): the links of a folder of a vault added alone read a path from the root from the vault's root. The
  // vault has two x.md, pages/x.md outside the folder (a/) and a/pages/x.md in it; Obsidian writes each by its path from the
  // vault's root. [[pages/x]] and /pages/x.md are the one outside: not found here, never written over by a rename of the
  // folder's pages/x.md; [[a/pages/x]], /a/pages/x.md and the vault's a/pages/x.md are the folder's: found, written again with
  // their a/; pictures the same; a bare name by its name.
  {
    const V = path.join(temporary, "K2V");
    const folder = path.join(V, "a");
    await write(path.join(V, ".obsidian", "app.json"), "{}");
    await write(path.join(V, "pages", "x.md"), "# Outside x\n");
    await write(path.join(V, "pic.png"), PNG);
    await write(path.join(folder, "pages", "x.md"), "# Inside x\n");
    await write(path.join(folder, "img", "p.png"), PNG);
    await write(path.join(folder, "only.md"), "# Only\n");
    const written = "Outside: [[pages/x]]\nInside: [[a/pages/x]] [[A/pages/x|别名]]\nBare: [[only]]\n[m](/a/pages/x.md) [o](/pages/x.md) [v](a/pages/x.md)\n![[a/img/p.png]] ![](/a/img/p.png) ![](/pic.png)\n";
    await write(path.join(folder, "sub", "doc.md"), written);
    const elsewhere = "Only the vault's: [[pages/x]] [o](/pages/x.md)\n";
    await write(path.join(folder, "deep", "o.md"), elsewhere);
    // A note at the folder's root reads [[pages/x]] from its own folder first (the rule of the vault itself), which is the folder's root.
    await write(path.join(folder, "top.md"), "Its own folder's: [[pages/x]]\n");
    const outsideBefore = await fs.readFile(path.join(V, "pages", "x.md"), "utf8");
    const k2 = createFolderRuntime({ id: "fp-ddd444", root: folder, state: path.join(temporary, "k2-links-state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
    await k2.ready;
    const k2Server = http.createServer((request, response) => k2.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => k2Server.listen(0, "127.0.0.1", resolve));
    const k2Origin = `http://127.0.0.1:${k2Server.address().port}`;
    const k2Post = (route, body) => fetch(`${k2Origin}${route}`, { method: "POST", headers: { Origin: k2Origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
    const k2Id = (relative) => k2.store().list().find((doc) => doc.path === relative)?.id ?? null;
    try {
      const from = k2Id("sub/doc.md");
      const resolve = async (asked) => {
        const response = await fetch(`${k2Origin}/__gallery/folder/resolve?${new URLSearchParams({ from, ...asked })}`);
        const body = await response.json();
        return [response.status, body.doc?.path ?? body.reason];
      };
      assert.deepEqual(await resolve({ wiki: "pages/x" }), [404, "missing"], "a path from the vault's root outside the folder: not the folder's file of the same path's end");
      assert.deepEqual(await resolve({ wiki: "a/pages/x" }), [200, "pages/x.md"], "into the folder: its a/ taken off");
      assert.deepEqual(await resolve({ wiki: "A/pages/x" }), [200, "pages/x.md"], "upper and lower case alike, as a link is looked for");
      assert.deepEqual(await resolve({ wiki: "only" }), [200, "only.md"], "a bare name by its name");
      assert.deepEqual(await resolve({ href: "/a/pages/x.md" }), [200, "pages/x.md"], "a Markdown link from the vault's root into the folder");
      assert.deepEqual(await resolve({ href: "/pages/x.md" }), [404, "outside"], "one outside it");
      const picture = async (src, wiki = false) => (await fetch(`${k2Origin}/__gallery/folder/file/${from}?${new URLSearchParams({ src, ...(wiki ? { wiki: "1" } : {}) })}`)).status;
      assert.deepEqual([await picture("a/img/p.png", true), await picture("/a/img/p.png"), await picture("/pic.png"), await picture("pic.png", true)], [200, 200, 404, 404], "pictures the same: into the folder found, the vault's root's none");
      const asked = await k2Post("/__gallery/folder/rename", { slug: k2Id("pages/x.md"), name: "y" });
      assert.deepEqual([asked.status, asked.body.ask, asked.body.count, [...asked.body.names].sort()], [200, true, 2, ["doc.md", "top.md"]], `the documents that name the folder's x.md alone: ${JSON.stringify(asked.body)}`);
      const done = await k2Post("/__gallery/folder/rename", { slug: k2Id("pages/x.md"), name: "y", links: "update" });
      assert.deepEqual([done.status, done.body.renamed, done.body.updated], [200, true, 2], JSON.stringify(done.body));
      assert.equal(await fs.readFile(path.join(folder, "top.md"), "utf8"), "Its own folder's: [[pages/y]]\n");
      assert.equal(await fs.readFile(path.join(folder, "sub", "doc.md"), "utf8"), written.replace("[[a/pages/x]]", "[[a/pages/y]]").replace("[[A/pages/x|别名]]", "[[a/pages/y|别名]]").replace("(/a/pages/x.md)", "(/a/pages/y.md)").replace("(a/pages/x.md)", "(a/pages/y.md)"), "what names the folder's file written again from the vault's root, its a/ kept; [[pages/x]] and /pages/x.md as they were");
      assert.equal(await fs.readFile(path.join(folder, "deep", "o.md"), "utf8"), elsewhere, "a document naming the vault's x.md alone (its own folder has no pages/x.md): not a byte changed");
      assert.equal(await fs.readFile(path.join(V, "pages", "x.md"), "utf8"), outsideBefore, "the vault's own as it was");
      assert.deepEqual(await fs.readdir(path.join(folder, "pages")), ["y.md"]);
    } finally {
      k2Server.close();
      await k2.close();
    }
  }
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a local folder's own of stage P2c: where a pasted picture goes and how its .md names it, a new document's name, the store's new and renamed documents and its fence for pictures, a title of the file's name and one emptied, an embed of Obsidian's written back, the engine's picture addresses of a format, and through the runtime 新建, the rename once by the first title, the icon and the look in meta.json and the pictures uploaded.");
