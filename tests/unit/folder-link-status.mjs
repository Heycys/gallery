import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { missingLinks, viewLinks } from "../../src/server/folder-links.mjs";
import { unresolvedSheet } from "../../src/shared/folder-link-sheet.mjs";

// Which links of a vault's document lead to nothing (docs/folders.md "Links": Obsidian's unresolved links, drawn at 70% by the
// page's own sheet, editor/page/folder-links.mjs paintFolderLinks): server/folder-links.mjs missingLinks found as a click finds
// each (a wikilink by wikiTarget: its path from the note's folder, then from the root, .md left out, any case, then the one
// document of its name, several of a name leading somewhere; no document, a file of the folder written with its ending by wikiFile:
// [[图.png]], [[资料.pdf]], by its path or its name; a Markdown link by linkTarget: from the note's folder, "/…" from the root, its
// %-escapes undone, its #fragment no part of the file, out of the folder missing; not there, read as Obsidian reads it by
// vaultLinkTarget: .md left out, the one of its name in any folder), and the folder runtime's GET /__gallery/folder/link-status over
// a real vault (its files on the disk: a document, a picture, a folder), none missing in a folder that is no vault, a question of too
// many links refused, the click's resolve finding what the page draws as found (a wikilink's picture, a link of no .md, one of its
// name alone; a plain folder's link as written), a vault's page served in its look (its <html> marked, the sheet of the links that
// lead to nothing in its head, viewLinks and unresolvedSheet: drawn so from the first paint), and its pages told "links" as a file comes;
// a folder of a vault added alone (K2) drawing, opening and checking each link alike, by its path in the vault; a link out of a vault's folder
// into a document of another registered folder (052-across-read) not drawn paler, a click opening it by the heading it names, one into no
// such document paler, a folder slow to read waited for no longer than a page block's.

const docs = [
  { id: "d1", path: "首页.md" },
  { id: "d2", path: "另一篇.md" },
  { id: "d3", path: "sub/深处.md" },
  { id: "d4", path: "x/Same.md" },
  { id: "d5", path: "y/Same.md" },
  { id: "d6", path: "sub/旁边.md" },
];
const files = new Set(["首页.md", "另一篇.md", "sub/深处.md", "sub/旁边.md", "My Note.md", "files/pic.png", "files"]);
const exists = async (relative) => files.has(relative);

{
  const found = await missingLinks({
    docs, from: "sub/深处.md", exists,
    wiki: ["另一篇", "另一篇.md", "另一篇#小节|别名", "旁边", "sub/旁边", "/另一篇", "另一篇#没有的标题", "#本页", "Same", "不存在的笔记", "sub/不存在", "另一篇.markdown.md"],
    href: ["旁边.md", "../另一篇.md", "/另一篇.md", "../My%20Note.md", "../My Note.md", "../另一篇.md#小节", "#本页", "", "../files/pic.png", "../files", "没有.md", "../../外面.md", "../另一篇.md#没有的标题", "https://example.com/x", "旁边"],
  });
  assert.deepEqual(found.wiki, ["不存在的笔记", "sub/不存在", "另一篇.markdown.md"], "a wikilink: by its path from the note's folder or the root, .md left out, its heading none of it; several of a name lead somewhere; the others missing");
  assert.deepEqual(found.href, ["没有.md", "../../外面.md"], "a Markdown link: from the note's folder, / from the root, %-escapes undone, its #fragment none of it, a file or a folder there, a path of no .md read as Obsidian reads it (旁边: sub/旁边.md); out of the folder missing");
  const cased = await missingLinks({ docs, from: "首页.md", exists, wiki: ["另一篇", "SUB/深处", "x/same"], href: [] });
  assert.deepEqual(cased.wiki, [], "a wikilink in another case leads where the click leads");
  const twice = await missingLinks({ docs, from: "首页.md", exists, wiki: ["没有", "没有"], href: ["没有.md", "没有.md"] });
  assert.deepEqual(twice, { wiki: ["没有"], href: ["没有.md"] }, "each asked once");
  // A file of the folder that is no document (GB SPEC 8.2: other files need their extension): a wikilink to it by its path from the
  // note's folder or the root, or by its name (its last folders and its name) in any folder, any case; a Markdown link of no .md or of
  // its name alone read as a wikilink's target (GB SPEC 7.10), the note or the file.
  const isFile = async (relative) => ["files/pic.png", "files/资料.pdf", "a/same.png", "b/same.png", ...docs.map((doc) => doc.path)].includes(relative);
  const named = async (name) => ["files/pic.png", "files/资料.pdf", "a/same.png", "b/same.png"].filter((each) => each.split("/").pop().toLowerCase() === name.toLowerCase());
  const filed = await missingLinks({
    docs, from: "首页.md", exists, isFile, named,
    wiki: ["pic.png", "files/pic.png", "PIC.PNG", "资料.pdf#page=2", "没有的图.png", "same.png", "files", "pic"],
    href: ["另一篇", "深处.md", "sub/深处", "pic.png", "资料.pdf", "没有", "没有.png", "../外面"],
  });
  assert.deepEqual(filed.wiki, ["没有的图.png", "files", "pic"], "a wikilink to a file: by its path or its name, any case, its subpath none of it, several of a name lead somewhere; a folder, a file not there and a name of no ending (a note's) missing");
  assert.deepEqual(filed.href, ["没有", "没有.png", "../外面"], "a Markdown link of no .md, of its name alone, to a file by its name: found as Obsidian finds it; a name of nothing and one out of the folder missing");
}

// A link out of the folder (052-across-read): missing unless `across` says it leads into a document of another registered folder; asked of
// links out of the folder alone, each address once, never of one inside it; none given: as it always was.
{
  const asked = [];
  const across = async (address) => {
    asked.push(address);
    return address.startsWith("../乙/");
  };
  const links = ["../乙/笔记.md", "../乙/笔记.md#结论", "../丙/笔记.md", "../../外面.md", "../乙/笔记.md", "另一篇.md", "没有.md", "https://example.com/x"];
  const found = await missingLinks({ docs, from: "首页.md", exists, wiki: [], href: links, across });
  assert.deepEqual(found.href, ["../丙/笔记.md", "../../外面.md", "没有.md"], "a link into another registered folder's document not missing; one out of every registered folder, and one inside not there, missing");
  assert.deepEqual(asked, ["../乙/笔记.md", "../乙/笔记.md#结论", "../丙/笔记.md", "../../外面.md"], "asked of the links out of the folder alone, each once");
  const before = await missingLinks({ docs, from: "首页.md", exists, wiki: [], href: links });
  assert.deepEqual(before.href, ["../乙/笔记.md", "../乙/笔记.md#结论", "../丙/笔记.md", "../../外面.md", "没有.md"], "none given: every link out of the folder missing, as before");
  const refused = await missingLinks({ docs, from: "首页.md", exists, wiki: [], href: ["../乙/笔记.md"], across: async () => false });
  assert.deepEqual(refused.href, ["../乙/笔记.md"], "the answer no: missing");
}

// The links of a page the server reads (viewLinks: its main's, as written, escapes undone; a Gallery document's wikilinks alone) and the
// sheet both it and the page write (unresolvedSheet: one text, each value a CSS string; a "<" or a quote of a value never ends it).
{
  const page = `<!doctype html><html><head><script>"<main"</script></head><body><main class="doc-page"><p><span class="doc-md-atom" data-md-src="[[a&gt;b]]" data-md-href="A &amp; B">A</span> <a href="另一篇.md">x</a> <a title="a > b" href="My%20Note.md">y</a> <a data-ge-href="z" href="https://example.com">w</a> <a href="#本页">h</a> <a href="&#x56fe;.png">p</a></p></main><script type="application/json">{"x":"href=\\"q\\""}</script></body></html>`;
  assert.deepEqual(viewLinks(page), { wiki: ["A & B"], href: ["另一篇.md", "My%20Note.md", "图.png"] }, "a Markdown page's: its atoms and its internal links, no web address, no anchor, nothing outside its main");
  assert.deepEqual(viewLinks(page, { markdown: false }), { wiki: ["A & B"], href: [] }, "a Gallery document's: its wikilinks alone");
  assert.equal(unresolvedSheet({}), "", "none: no rule");
  assert.equal(unresolvedSheet({ wiki: ['a"b', "</style>"], href: ["x y.md"] }), 'main [data-md-href="a\\"b"],\nmain [data-md-href="\\3c /style>"],\nmain a[href="x y.md"] { --doc-ob-link-opacity: var(--doc-ob-unresolved-opacity); --doc-ob-link-line: var(--doc-ob-unresolved-line); }', "each a rule, a quote escaped, \"<\" by its number");
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const VAULT = {
  ".obsidian/app.json": "{}",
  "首页.md": "# 首页\n\n[[另一篇]] [[不存在的笔记]] [到另一篇](另一篇.md) [没有](没有.md) [[pic.png]] [[没有的图.png]] [无扩展名](另一篇) [只写名](深处.md)\n",
  "另一篇.md": "# 另一篇\n\n## 小节\n\n内容。\n",
  "My Note.md": "# My Note\n",
  "sub/深处.md": "# 深处\n",
  "x/Same.md": "x",
  "y/Same.md": "y",
  "files/pic.png": PNG,
  "files/资料.pdf": "%PDF-1.4\n%%EOF\n",
  "库文档.html": `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<title>库文档</title>\n</head>\n<body>\n<main class="doc-page">\n<header class="doc-header"><h1 class="doc-title">库文档</h1></header>\n<p><span class="doc-md-atom" data-md-kind="wikilink" data-md-src="[[另一篇]]" data-md-href="另一篇">另一篇</span> <span class="doc-md-atom" data-md-kind="wikilink" data-md-src="[[没有的笔记]]" data-md-href="没有的笔记">没有的笔记</span> <a href="没有.md">自己的</a></p>\n</main>\n</body>\n</html>\n`,
};
const vault = await openFolder({ files: VAULT });
const plain = await openFolder({ files: Object.fromEntries(Object.entries(VAULT).filter(([relative]) => !relative.startsWith(".obsidian"))) });
try {
  const home = vault.idOf("首页.md");
  assert.ok(home, "the vault's note listed");
  const ask = (at, from, { wiki = [], href = [] }) => at.get(`/__gallery/folder/link-status?${[`from=${encodeURIComponent(from)}`, ...wiki.map((each) => `wiki=${encodeURIComponent(each)}`), ...href.map((each) => `href=${encodeURIComponent(each)}`)].join("&")}`);
  const wiki = ["另一篇", "不存在的笔记", "Same", "sub/深处", "另一篇#小节", "#小节", "MY NOTE"];
  const href = ["另一篇.md", "没有.md", "My%20Note.md", "My Note.md", "另一篇.md#小节", "files/pic.png", "files", "/sub/深处.md", "../外面.md", "sub/没有.md#x"];
  const answer = await ask(vault, home, { wiki, href });
  assert.equal(answer.status, 200, JSON.stringify(answer));
  assert.equal(answer.body.obsidian, true, "the vault is one");
  assert.deepEqual(answer.body.missing, { wiki: ["不存在的笔记"], href: ["没有.md", "../外面.md", "sub/没有.md#x"] }, "a note, a picture, a folder found on the disk; several of a name lead somewhere; a note not there and one out of the folder missing");
  const filed = await ask(vault, home, { wiki: ["pic.png", "files/pic.png", "资料.pdf", "没有的图.png", "files"], href: ["另一篇", "深处.md", "pic.png", "没有", "没有.pdf"] });
  assert.deepEqual(filed.body.missing, { wiki: ["没有的图.png", "files"], href: ["没有", "没有.pdf"] }, "a wikilink to a picture or a PDF of the vault, a Markdown link of no .md or of a name alone: found on the disk as Obsidian finds them; a folder and names of nothing missing");

  // The click finds what the page draws as found: a wikilink's picture and PDF opened as a file of the folder, a vault's Markdown link of
  // no .md or of its name alone the note it names; a plain folder's link read as written (GitHub's: no .md added, no name looked for).
  const resolve = (at, from, query) => at.get(`/__gallery/folder/resolve?${new URLSearchParams({ from, ...query })}`);
  const picture = await resolve(vault, home, { wiki: "pic.png" });
  assert.equal(picture.status, 200, JSON.stringify(picture.body));
  assert.equal(picture.body.kind, "other", JSON.stringify(picture.body));
  assert.equal(picture.body.path, "files/pic.png");
  assert.ok(picture.body.picture, "a picture served where the media route serves it");
  const pdf = await resolve(vault, home, { wiki: "资料.pdf" });
  assert.deepEqual([pdf.status, pdf.body.kind, pdf.body.path], [200, "other", "files/资料.pdf"], JSON.stringify(pdf.body));
  assert.equal((await resolve(vault, home, { wiki: "没有的图.png" })).status, 404, "a picture not there: missing");
  const bare = await resolve(vault, home, { href: "另一篇" });
  assert.deepEqual([bare.status, bare.body.kind, bare.body.doc?.id], [200, "doc", vault.idOf("另一篇.md")], JSON.stringify(bare.body));
  const deep = await resolve(vault, home, { href: "深处.md#x" });
  assert.deepEqual([deep.status, deep.body.doc?.id], [200, vault.idOf("sub/深处.md")], JSON.stringify(deep.body));
  const byName = await resolve(vault, home, { href: "pic.png" });
  assert.deepEqual([byName.status, byName.body.kind, byName.body.path], [200, "other", "files/pic.png"], JSON.stringify(byName.body));
  assert.equal((await resolve(vault, home, { href: "Same.md" })).status, 409, "several of a name: asked which");
  assert.equal((await resolve(vault, home, { href: "没有" })).status, 404, "a name of nothing: missing");
  assert.equal((await resolve(plain, plain.idOf("首页.md"), { href: "另一篇" })).status, 404, "a plain folder's link as written: no .md added");

  // Served in its look (vaultLook): a vault's Markdown page's <html> data-ge-obsidian="markdown", the links of its main that lead to
  // nothing in a sheet of its head (what was asked and found said there, that the page asks only of links it comes to have); a vault's
  // Gallery document "gallery", its wikilinks alone; a plain folder's page neither.
  const served = await vault.page(home);
  const rootOf = (html) => html.match(/<html\b[^>]*>/i)?.[0] ?? "";
  const sheetOf = (html) => html.match(/<style data-doc-dev data-ge-folder-links data-ge-asked="([^"]*)" data-ge-missing="([^"]*)">([^<]*)<\/style>/);
  assert.match(rootOf(served), /\sdata-ge-obsidian="markdown"/, rootOf(served));
  const sheet = sheetOf(served);
  assert.ok(sheet && served.indexOf(sheet[0]) < served.indexOf("</head>"), "the sheet in its head");
  const unquote = (text) => JSON.parse(text.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  assert.deepEqual(unquote(sheet[2]), { wiki: ["不存在的笔记", "没有的图.png"], href: ["没有.md"] }, sheet[2]);
  assert.deepEqual(unquote(sheet[1]), { wiki: ["另一篇", "不存在的笔记", "pic.png", "没有的图.png"], href: ["另一篇.md", "没有.md", "另一篇", "深处.md"] }, sheet[1]);
  assert.equal(sheet[3], unresolvedSheet({ wiki: ["不存在的笔记", "没有的图.png"], href: ["没有.md"] }), "the page's own text of it");
  await vault.page(vault.idOf("库文档.html")); // served once: a Gallery document detected (folder-env.mjs openPage)
  const gallery = await vault.page(vault.idOf("库文档.html"));
  assert.match(rootOf(gallery), /\sdata-ge-obsidian="gallery"/, rootOf(gallery));
  assert.deepEqual(unquote(sheetOf(gallery)[2]), { wiki: ["没有的笔记"], href: [] }, "a Gallery document's wikilinks alone: its own links Gallery's");
  const plainPage = await plain.page(plain.idOf("首页.md"));
  assert.ok(!/data-ge-obsidian|data-ge-folder-links/.test(plainPage), "a plain folder's page: neither");
  assert.ok(!/data-ge-obsidian|data-ge-folder-links/.test(await vault.file("库文档.html")), "nothing of it in the file");

  const elsewhere = await ask(plain, plain.idOf("首页.md"), { wiki, href });
  assert.equal(elsewhere.status, 200);
  assert.deepEqual(elsewhere.body, { ok: true, obsidian: false, missing: { wiki: [], href: [] } }, "a folder that is no vault: none missing, and it says so");

  assert.equal((await ask(vault, "nope", { wiki: ["另一篇"] })).status, 404, "a document not there");
  assert.equal((await ask(vault, home, { wiki: Array.from({ length: 201 }, (_, index) => `n${index}`) })).status, 400, "more than 200 links at once refused");
  assert.equal((await ask(vault, home, { href: ["x".repeat(4001)] })).status, 400, "a link longer than 4000 characters refused");

  // The view is the file's alone (plan 4.0's counterexample): the main a vault and a plain folder serve of the same note marks
  // none of its links (no attribute of the looks, no class: the page's sheet does it), its Markdown links as the file writes them.
  const mainOf = async (at, relative) => (await at.page(at.idOf(relative))).match(/<main[\s\S]*<\/main>/)?.[0] ?? "";
  for (const [at, name] of [[vault, "a vault"], [plain, "a plain folder"]]) {
    const main = await mainOf(at, "首页.md");
    assert.ok(main.includes('<a href="另一篇.md">到另一篇</a>') && main.includes('<a href="没有.md">没有</a>'), `${name}: the Markdown links as the file writes them: ${main}`);
    assert.ok(!/data-ge-obsidian|data-ge-folder-links|doc-ob-/.test(main), `${name}: nothing of the looks in the view`);
  }

  // A note of that name come: the vault's page told "links" (it asks again), and it leads somewhere now.
  const stream = await fetch(`${vault.origin}/__gallery/events?slug=${home}`);
  const reader = stream.body.getReader();
  let heard = "";
  const hear = (until, wait) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), wait);
    const next = () => reader.read().then(({ value, done }) => {
      if (done) return resolve(false);
      heard += new TextDecoder().decode(value);
      if (until(heard)) { clearTimeout(timer); resolve(true); } else next();
    }, () => resolve(false));
    next();
  });
  await hear((text) => text.includes("retry:"), 3000);
  heard = "";
  await vault.write("不存在的笔记.md", "# 来了\n");
  assert.ok(await hear((text) => /data: links \d+/.test(text), 8000), `the vault's page told: ${JSON.stringify(heard)}`);
  const after = await ask(vault, home, { wiki: ["不存在的笔记"] });
  assert.deepEqual(after.body.missing.wiki, [], "the note come leads somewhere");
  await reader.cancel().catch(() => {});
} finally {
  await vault.close();
  await plain.close();
}

// A folder of a vault added alone (K2, S3 `ob-vault-root`, merged with S2 2026-12-17): the vault V one folder up, the folder V/a, its
// path in the vault "a" (vaultInner). Each link drawn paler (the served page's sheet, link-status: missingLinks given the runtime's
// innerOfVault), opened by a click (resolve) and said by gallery check (markdown-check.mjs) alike: one from the vault's root into the
// folder ([[a/wiki/x]], /a/wiki/x.md, a/wiki/x) found, a file that is no note by its name in the folder or from the vault's root into
// it ([[p.png]], [[a/pics/p.png]]) found; the vault's root's elsewhere ([[wiki/x]] of a note deeper, [[img/pic.png]], /wiki/x.md,
// wiki/x, [[pic.png]] of no file of that name in the folder) paler, nowhere to go, a note of the check.
{
  const fsp = await import("node:fs/promises");
  const nodePath = await import("node:path");
  const { checkMarkdownFiles } = await import("../../src/cli/markdown-check.mjs");
  const { dialectFor } = await import("../../src/cli/markdown-docs.mjs");
  const above = nodePath.join(process.env.GALLERY_DATA_DIR, "vault-above", "V");
  const put = async (relative, text) => {
    const file = nodePath.join(above, ...relative.split("/"));
    await fsp.mkdir(nodePath.dirname(file), { recursive: true });
    await fsp.writeFile(file, text);
  };
  await put(".obsidian/app.json", "{}");
  await put("wiki/x.md", "# 库根的 x\n");
  await put("img/pic.png", PNG);
  const wikiFound = ["a/wiki/x", "A/wiki/x", "x", "p.png", "a/pics/p.png"];
  const wikiMissing = ["wiki/x", "img/pic.png", "pic.png"];
  const hrefFound = ["/a/wiki/x.md", "a/wiki/x", "../wiki/x.md", "x", "/a/pics/p.png", "p.png"];
  const hrefMissing = ["/wiki/x.md", "wiki/x"];
  const note = `# N\n\n${[...wikiFound, ...wikiMissing].map((each) => `[[${each}]]`).join(" ")}\n\n${[...hrefFound, ...hrefMissing].map((each, at) => `[l${at}](${each})`).join(" ")}\n`;
  const folder = await openFolder({ root: nodePath.join(above, "a"), files: { "wiki/x.md": "# X\n", "pics/p.png": PNG, "deep/n.md": note } });
  try {
    const from = folder.idOf("deep/n.md");
    assert.ok(from && folder.idOf("wiki/x.md"), "the folder's notes listed, none of the vault's root");
    const missing = { wiki: wikiMissing, href: hrefMissing };
    // Drawn paler: link-status, and the sheet the page is served with (its first paint). (Its folder is wiki/, not pages/: the served page
    // scopes a /pages/… address as the server's own, project-html.mjs, a link of that folder's none to try this with.)
    const asked = await folder.get(`/__gallery/folder/link-status?${[`from=${encodeURIComponent(from)}`, ...[...wikiFound, ...wikiMissing].map((each) => `wiki=${encodeURIComponent(each)}`), ...[...hrefFound, ...hrefMissing].map((each) => `href=${encodeURIComponent(each)}`)].join("&")}`);
    assert.equal(asked.body?.obsidian, true, "a folder of a vault above is the vault's");
    assert.deepEqual(asked.body.missing, missing, "link-status by the folder's path in the vault");
    const served = await folder.page(from);
    const sheet = served.match(/<style data-doc-dev data-ge-folder-links data-ge-asked="[^"]*" data-ge-missing="([^"]*)">/);
    assert.ok(sheet && /<html\b[^>]*\sdata-ge-obsidian="markdown"/i.test(served), "served in the vault's look");
    assert.deepEqual(JSON.parse(sheet[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&")), missing, "the served sheet: the same links paler");
    // Opened by a click: each found one leads somewhere, each paler one nowhere.
    const resolve = async (query) => (await folder.get(`/__gallery/folder/resolve?${new URLSearchParams({ from, ...query })}`));
    for (const wiki of wikiFound) {
      const led = await resolve({ wiki });
      assert.equal(led.status, 200, `[[${wiki}]] opens: ${JSON.stringify(led.body)}`);
    }
    assert.deepEqual((await resolve({ wiki: "a/wiki/x" })).body.doc?.id, folder.idOf("wiki/x.md"), "[[a/wiki/x]]: the folder's wiki/x.md");
    assert.deepEqual([(await resolve({ wiki: "p.png" })).body.path, (await resolve({ wiki: "a/pics/p.png" })).body.path], ["pics/p.png", "pics/p.png"], "a file that is no note: the folder's");
    for (const wiki of wikiMissing) assert.equal((await resolve({ wiki })).status, 404, `[[${wiki}]] goes nowhere`);
    for (const href of hrefFound) {
      const led = await resolve({ href });
      assert.equal(led.status, 200, `(${href}) opens: ${JSON.stringify(led.body)}`);
    }
    for (const href of hrefMissing) assert.equal((await resolve({ href })).status, 404, `(${href}) goes nowhere`);
    // Said by gallery check (as the commands find the file: its folder's root and dialect, the vault's way up in it): the paler ones a note
    // each (the vault's elsewhere, maybe: nothing to fix), the others nothing.
    const root = folder.root;
    const doc = { file: nodePath.join(root, "deep", "n.md"), root, relative: "deep/n.md", name: "n.md", docId: null, passed: null, settings: {}, dialect: await dialectFor(root) };
    assert.equal(doc.dialect.vault, "..", "the commands find the vault above too");
    const lines = [];
    const log = console.log;
    console.log = (...words) => lines.push(words.join(" "));
    try {
      await checkMarkdownFiles([doc]);
    } finally {
      console.log = log;
    }
    const said = lines.filter((line) => /^(?:fix|note) /.test(line));
    assert.ok(!said.some((line) => line.startsWith("fix ")), `nothing to fix: ${said.join("\n")}`);
    const named = said.map((line) => line.match(/^note deep\/n\.md:\d+: (?:\[\[([^\]]+)\]\]|链接「([^」]+)」)/)).filter(Boolean);
    assert.deepEqual({ wiki: named.map((each) => each[1]).filter(Boolean), href: named.map((each) => each[2]).filter(Boolean) }, missing, `the check says the paler ones alone: ${said.join("\n")}`);
    assert.equal(named.length, said.length, `nothing else said: ${said.join("\n")}`);
  } finally {
    await folder.close();
  }
}

// A vault's link out of its folder into a document of another registered folder (052-across-read): not drawn paler, a click opens it, and
// by the heading it names (the folder it is in finds the block); one into no document of any registered folder paler, as a click finds
// nothing there. The library (src/server/document-library.mjs) of three folders, 甲库 and 丙库 vaults, 乙 a plain folder; a registered folder
// slow to read waited for no longer than a page block's (CHIPS_WAIT): the links then drawn as before the library was asked.
{
  const { createDocumentLibrary } = await import("../../src/server/document-library.mjs");
  const { CHIPS_WAIT } = await import("../../src/server/folder-runtime.mjs");
  const nodePath = await import("node:path");
  const above = nodePath.join(process.env.GALLERY_DATA_DIR, "across-folders");
  const runtimes = new Map();
  let slow = null;
  const library = createDocumentLibrary({ folderIds: () => [...runtimes.keys()], runtimeOf: async (id) => runtimes.get(id) ?? null, rootOf: () => null, logger: { warn() {} } });
  const open = async (name, files) => {
    const at = await openFolder({ root: nodePath.join(above, name), files, library });
    runtimes.set(at.id, at.runtime);
    return at;
  };
  const note = (title) => `# ${title}\n\n## 结论\n\n完毕。 ^abc\n`;
  const vaultFiles = { ".obsidian/app.json": "{}" };
  const hrefs = [
    "../乙/笔记.md", "../乙/笔记.md#结论", "../乙/%E7%AC%94%E8%AE%B0.md#%E7%BB%93%E8%AE%BA", "../乙/笔记.md#没有的标题", "../丙库/笔记.md#^abc", "../丙库/笔记.md",
    "../乙/没有.md", "../乙/资料.pdf", "../乙/子/", "../没有这个文件夹/x.md", "../../外面.md",
  ];
  const lost = ["../乙/没有.md", "../乙/资料.pdf", "../乙/子/", "../没有这个文件夹/x.md", "../../外面.md"];
  const one = await open("甲库", { ...vaultFiles, "首页.md": `# 首页\n\n${hrefs.map((each, at) => `[l${at}](${each.replaceAll(" ", "%20")})`).join(" ")}\n` });
  const plainOne = await open("乙", { "笔记.md": note("乙的笔记"), "资料.pdf": "%PDF-1.4\n%%EOF\n", "子/里面.md": "# 里面\n" });
  const vaultTwo = await open("丙库", { ...vaultFiles, "笔记.md": note("丙的笔记") });
  try {
    const from = one.idOf("首页.md");
    const ask = (query) => one.get(`/__gallery/folder/link-status?${query}`);
    const status = await ask(`from=${encodeURIComponent(from)}${hrefs.map((each) => `&href=${encodeURIComponent(each)}`).join("")}`);
    assert.equal(status.status, 200, JSON.stringify(status.body));
    assert.deepEqual(status.body.missing, { wiki: [], href: lost }, "a link into another registered folder's document not paler (a heading of it, a block of it, any escapes); a file that is none, a folder, a folder no registered one and one out of every registered folder paler");
    // A click finds what the page draws: each found one opens, each paler one goes nowhere.
    const click = (href) => one.get(`/__gallery/folder/resolve?${new URLSearchParams({ from, href })}`);
    for (const href of hrefs) {
      const led = await click(href);
      assert.equal(led.status, lost.includes(href) ? 404 : 200, `(${href}): ${JSON.stringify(led.body)}`);
    }
    // The heading it names, as the folder's own link names it (the block id of that heading's, a vault's `#^id` a block's), a heading not there said so.
    const own = async (at, relative, href) => (await at.get(`/__gallery/folder/resolve?${new URLSearchParams({ from: at.idOf(relative), href })}`)).body;
    const [heading, block] = [await own(plainOne, "笔记.md", "#结论"), await own(vaultTwo, "笔记.md", "#^abc")];
    assert.ok(heading.block && heading.block !== "结论" && block.block && block.block !== "abc", `the folders' own: ${JSON.stringify([heading, block])}`);
    for (const href of ["../乙/笔记.md#结论", "../乙/%E7%AC%94%E8%AE%B0.md#%E7%BB%93%E8%AE%BA"]) {
      const led = (await click(href)).body;
      assert.deepEqual([led.doc?.id, led.folder, led.block, led.anchor], [plainOne.idOf("笔记.md"), plainOne.id, heading.block, undefined], `(${href}): ${JSON.stringify(led)}`);
    }
    const inVault = (await click("../丙库/笔记.md#^abc")).body;
    assert.deepEqual([inVault.doc?.id, inVault.folder, inVault.block, inVault.anchor], [vaultTwo.idOf("笔记.md"), vaultTwo.id, block.block, undefined], "a block of a vault's note by its id: the block of the vault's own answer");
    const gone = (await click("../乙/笔记.md#没有的标题")).body;
    assert.deepEqual([gone.doc?.id, gone.block, gone.anchor], [plainOne.idOf("笔记.md"), null, "missing"], "a heading not there: the document, said so (the link still not paler: Obsidian draws it resolved)");

    // The page served: the sheet of its head names the same links paler, none of the others.
    const served = await one.page(from);
    const sheet = served.match(/<style data-doc-dev data-ge-folder-links data-ge-asked="([^"]*)" data-ge-missing="([^"]*)">/);
    assert.ok(sheet, "the sheet in its head");
    const unquote = (words) => JSON.parse(words.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
    assert.deepEqual(unquote(sheet[2]).href.sort(), [...lost].sort(), "the served sheet: the same links paler");

    // A registered folder not read in time: the page's asks answered all the same, the links as drawn before the library was asked.
    const hold = new Promise((resolve) => {
      slow = resolve;
    });
    const slowId = `fp-${(await import("../../src/core/ids.mjs")).newFolderId()}`;
    runtimes.set(slowId, { root: nodePath.join(above, "慢"), referable: () => hold.then(() => []), describe: async () => null });
    try {
      const started = Date.now();
      const late = await ask(`from=${encodeURIComponent(from)}&href=${encodeURIComponent("../乙/笔记.md")}&href=${encodeURIComponent("../乙/笔记.md#结论")}&href=${encodeURIComponent("没有.md")}`);
      const took = Date.now() - started;
      assert.deepEqual(late.body.missing, { wiki: [], href: ["../乙/笔记.md", "../乙/笔记.md#结论", "没有.md"] }, "waited for, then drawn as before the library was asked");
      assert.ok(took >= CHIPS_WAIT - 100 && took < CHIPS_WAIT + 2500, `answered once the wait ran out, once for all the links (${took} ms)`);
    } finally {
      slow();
      runtimes.delete(slowId);
    }
    const after = await ask(`from=${encodeURIComponent(from)}&href=${encodeURIComponent("../乙/笔记.md")}&href=${encodeURIComponent("没有.md")}`);
    assert.deepEqual(after.body.missing.href, ["没有.md"], "the next ask, the folder read: the link found");
    // The neighbour not registered (none of the library's any more): the link leads nowhere, as a click finds it.
    runtimes.clear();
    runtimes.set(one.id, one.runtime);
    const alone = await ask(`from=${encodeURIComponent(from)}&href=${encodeURIComponent("../乙/笔记.md")}`);
    assert.deepEqual(alone.body.missing.href, ["../乙/笔记.md"], "its neighbour taken away from the library: the link leads nowhere");
  } finally {
    await one.close();
    await plainOne.close();
    await vaultTwo.close();
  }
}

console.log("Checked which links of a vault's note lead to nothing: wikilinks by the click's rule (from the note's folder, the root, .md left out, any case, the one of a name; several lead somewhere; a file of the vault by its ending, its path or its name), Markdown links (from the note's folder, / from the root, %-escapes, #fragments, a file or folder there, out of the folder missing; not there, read as Obsidian reads them), the runtime's link-status over a real vault and a plain folder, too many or too long refused, the click finding what the page draws as found, a vault's pages served in its look (the mark on <html>, the sheet in the head), the vault's pages told as a note comes, and a folder of a vault added alone drawing, opening and checking each link alike (its path in the vault: into the folder found, the vault root's elsewhere paler, nowhere, a note), a link out of a vault's folder into another registered folder's document not paler (a heading or a block of it opened by its own block, a click and the drawing agreeing, none of a registered folder's paler, a slow folder waited for no longer than a page block's).");
