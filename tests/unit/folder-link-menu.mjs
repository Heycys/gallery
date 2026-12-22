import { galleryText, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// 0.5.2 双链's link menu, its server (docs/folders.md "The link menu's answers"; src/server/folder-link-menu.mjs): the files "@"
// lists none of (link-files), what each page writes for the one chosen (link-for: 3.2 of the plan, each of its cells), a target's
// headings (link-headings), where a vault's new note goes (link-place); and the wikilinks that name a document of another ending by
// its name alone ([[计划.html]], [[数据.csv]] in another folder of the vault: src/server/folder-links.mjs documentNamed), which
// opened as a file Gallery does not open until 052-link-menu-server. Two registered folders of one library (a plain one, a vault),
// a third registered beside them, their runtimes behind servers of their own; nothing written by any of it.

const { newFolderId, newNativeId } = await import("../../src/core/ids.mjs");
const { createDocumentLibrary } = await import("../../src/server/document-library.mjs");
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { wikiAtom } = await import("../../src/server/subpage-link.mjs");
const { fileKind, vaultHeading } = await import("../../src/server/folder-link-menu.mjs");
const { wikiTarget } = await import("../../src/server/folder-links.mjs");

const runtimes = new Map();
const library = createDocumentLibrary({ folderIds: () => [...runtimes.keys()], runtimeOf: async (id) => runtimes.get(id) ?? null, openOf: (id) => runtimes.get(id) ?? null, files: sharedFileRegistry(), logger: { warn() {} } });
const opened = [];
async function folder(files) {
  const id = `fp-${newFolderId()}`;
  // The library knows the runtime as it is made (its first read asks the library nothing).
  const at = await openFolder({ files, id, library });
  runtimes.set(id, at.runtime);
  opened.push(at);
  return at;
}
const ask = (at, route, query) => at.get(`/__gallery/folder/${route}?${new URLSearchParams(query)}`);
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const PLAN = newNativeId();
const ELSEWHERE = newNativeId();
const planBody = '<h2 data-block-id="goal0001">目标</h2>\n<p>先做这个。</p>\n<h3 data-block-id="step0002">第一步</h3>\n<h2>没有 id 的标题</h2>\n<h4 data-block-id="deep0003">太深</h4>';

const plain = await folder({
  "首页.md": "# 首页\n\n正文\n",
  "笔记.md": "# 笔记\n\n## 小节 二\n\n正文\n\n### 更深\n",
  "计划.html": await galleryText("季度计划", { nativeId: PLAN, body: planBody }),
  "资料 2.pdf": "%PDF-1.4\n",
  "图.png": PNG,
  "数据.csv": "a,b\n1,2\n",
  "页面.html": "<!doctype html><title>页</title><p>x</p>\n",
  "说明.txt": "说明\n",
  "子/深.md": "# 深\n",
  "子/报告.pdf": "%PDF-1.4\n",
  "assets/附件.pdf": "%PDF-1.4\n",
  "assets/附件.md": "# 附件\n",
  ".env": "KEY=1\n",
});
const vault = await folder({
  ".obsidian/app.json": "{}",
  "首页.md": "# 首页\n",
  "笔记.md": "# 笔记\n\n## 小节: 二\n\n正文 ^abc123\n",
  "别处/笔记.md": "# 另一篇笔记\n",
  "唯一.md": "# 唯一\n",
  "资料/报告.pdf": "%PDF-1.4\n",
  "图/图.png": PNG,
  "文档/计划.html": await galleryText("库里的计划", { nativeId: newNativeId(), body: planBody }),
  "数据/表.csv": "a\n1\n",
  "C#/井号.md": "# 井号\n",
  "别处/井号.md": "# 又一个井号\n",
  "Inbox/.keep": "",
});
const third = await folder({ "外面.md": "# 外面\n\n## 外面的小节\n", "外面计划.html": await galleryText("别处的计划", { nativeId: ELSEWHERE }) });
try {
  const id = (at, relative) => {
    const found = at.idOf(relative);
    assert.ok(found, `${relative} listed`);
    return found;
  };
  // Each Gallery document opened once: a Gallery document for sure (its first 8 KB said so; opened, its record says so).
  for (const [at, relative] of [[plain, "计划.html"], [vault, "文档/计划.html"], [third, "外面计划.html"]]) await at.page(id(at, relative));
  const home = id(plain, "首页.md");
  const notes = id(plain, "笔记.md");
  const plan = id(plain, "计划.html");
  const vHome = id(vault, "首页.md");
  const vNote = id(vault, "笔记.md");
  const vOnly = id(vault, "唯一.md");
  const outside = id(third, "外面.md");
  const outsidePlan = id(third, "外面计划.html");

  // ---------- [[计划.html]] and [[表.csv]] by their names (the suspicion of 4.3: true; fixed in folder-links.mjs) ----------
  {
    const leads = async (wiki) => (await ask(vault, "resolve", { from: vHome, wiki })).body;
    const html = await leads("计划.html");
    assert.deepEqual([html.kind, html.doc?.path], ["doc", "文档/计划.html"], `[[计划.html]] of a page elsewhere in the vault: the document, opened as one (${JSON.stringify(html)})`);
    const csv = await leads("表.csv");
    assert.deepEqual([csv.kind, csv.doc?.path], ["doc", "数据/表.csv"], `[[表.csv]]: the CSV's page (${JSON.stringify(csv)})`);
    // A picture, a PDF (no record): the file, as before.
    assert.deepEqual([(await leads("报告.pdf")).kind, (await leads("报告.pdf")).path], ["other", "资料/报告.pdf"]);
    // The pure rule: a target of an ending by that very name first, else a note of that name with .md after it; several: ambiguous.
    const docs = [{ id: "a", path: "x/计划.html" }, { id: "b", path: "y/计划.html" }, { id: "c", path: "z/v1.2.md" }, { id: "d", path: "w/a.html.md" }];
    assert.deepEqual(wikiTarget(docs, "首页.md", "计划.html").ambiguous, ["x/计划.html", "y/计划.html"], "two of that name: ambiguous");
    assert.equal(wikiTarget(docs, "首页.md", "v1.2").doc?.id, "c", "an ending no file has: the note of that name, as before");
    assert.equal(wikiTarget(docs, "首页.md", "a.html").doc?.id, "d", "none of the ending itself: the note a.html.md, as before");
    assert.equal(wikiTarget([...docs, { id: "e", path: "v/a.html" }], "首页.md", "a.html").doc?.id, "e", "the file of that very name first");
    assert.equal(wikiTarget(docs, "x/首页.md", "计划.html").doc?.id, "a", "the page's own folder first, as ever");
  }

  // ---------- link-files ----------
  {
    const files = async (at, from, q, more = {}) => {
      let answer = null;
      for (let tries = 0; tries < 60; tries++) {
        answer = await ask(at, "link-files", { from, q, ...more });
        assert.equal(answer.status, 200, JSON.stringify(answer));
        if (!answer.body.pending) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return answer.body;
    };
    assert.deepEqual(await files(plain, home, ""), { ok: true, files: [], pending: false }, "no words: none (the walk warmed)");
    const pdfs = await files(plain, home, "pdf");
    assert.deepEqual(pdfs.files.map((each) => each.path).sort(), ["子/报告.pdf", "资料 2.pdf"], `the PDFs, none of assets/ (${JSON.stringify(pdfs)})`);
    const report = pdfs.files.find((each) => each.path === "子/报告.pdf");
    assert.deepEqual(report, { name: "报告.pdf", path: "子/报告.pdf", dir: "子", format: "pdf", kind: "pdf", href: "子/报告.pdf" }, "a row: its name, path, folder, format, kind and the page's reference");
    const spaced = pdfs.files.find((each) => each.path === "资料 2.pdf");
    assert.equal(spaced.href, "资料 2.pdf", "referenceHref's: a space kept (a Gallery page's href)");
    const picture = (await files(plain, home, "图")).files.find((each) => each.path === "图.png");
    assert.deepEqual([picture?.format, picture?.kind], ["image", "picture"]);
    const csv = (await files(plain, home, "数据")).files.find((each) => each.path === "数据.csv");
    assert.deepEqual([csv?.format, csv?.kind, typeof csv?.slug], ["csv", "data", "string"], "a CSV: its record's id");
    const web = (await files(plain, home, "页面")).files.find((each) => each.path === "页面.html");
    assert.deepEqual([web?.format, web?.kind], ["web-html", "web"], "a plain web page");
    const text = (await files(plain, home, "说明")).files.find((each) => each.path === "说明.txt");
    assert.deepEqual([text?.format, text?.kind], ["text", "text"]);
    // What "@" lists, a secret, an attachment: none.
    for (const q of ["笔记", "计划", "首页", "深", "env", "附件"]) assert.deepEqual((await files(plain, home, q)).files.map((each) => each.path), [], `${q}: none of the files (a document "@" lists, a secret, an attachment)`);
    // The limit and `more`.
    const one = await files(plain, home, "pdf", { limit: "1" });
    assert.deepEqual([one.files.length, one.more], [1, true], "one asked: one, more said");
    // From a page in a subfolder: the reference from there.
    assert.equal((await files(plain, id(plain, "子/深.md"), "资料")).files[0]?.href, "../资料 2.pdf");
    // In the vault: its PDF and picture.
    assert.deepEqual((await files(vault, vHome, "报告")).files.map((each) => each.path), ["资料/报告.pdf"]);
    assert.equal(fileKind("audio"), "media");
    assert.equal(fileKind("zip"), "other");
  }

  // ---------- link-for: 3.2's table ----------
  const linkFor = async (at, query) => {
    const answer = await ask(at, "link-for", query);
    return answer.status === 200 ? answer.body : { status: answer.status, ...answer.body };
  };
  // What a page leads to by an answer's href (GET folder/resolve: the click's own rule).
  const leadsTo = async (at, from, query) => {
    const answer = await ask(at, "resolve", { from, ...query });
    return answer.body?.kind === "doc" ? answer.body.doc.path : answer.body?.kind === "other" ? answer.body.path : JSON.stringify(answer.body);
  };
  // A Gallery document's page.
  {
    const chip = await linkFor(plain, { from: plan, to: notes });
    assert.deepEqual(chip, { ok: true, chip: { href: "笔记.md" } }, "a Gallery page: a page block, a Markdown note's (no Native ID)");
    const self = await linkFor(plain, { from: home, to: plan });
    assert.deepEqual(self, { ok: true, mention: { href: "计划.html", words: "季度计划" } }, "a plain Markdown page: its page block, the title its words");
    const galleryToGallery = await linkFor(plain, { from: plan, to: id(plain, "子/深.md") });
    assert.deepEqual(galleryToGallery.chip, { href: "子/深.md" });
    const toPlan = await linkFor(plain, { from: id(plain, "子/深.md"), to: plan });
    assert.deepEqual(toPlan.mention, { href: "../计划.html", words: "季度计划" });
    // A Gallery document named from a Gallery page: its Native ID beside it.
    const other = await linkFor(vault, { from: id(vault, "文档/计划.html"), to: vOnly });
    assert.deepEqual(other, { ok: true, chip: { href: "../唯一.md" } });
    const pdf = await linkFor(plain, { from: plan, path: "资料 2.pdf" });
    assert.deepEqual(pdf, { ok: true, link: { href: "资料 2.pdf", words: "资料 2.pdf" } }, "a file of no record: a plain link, its whole name");
    const csvLink = await linkFor(plain, { from: plan, to: id(plain, "数据.csv") });
    assert.deepEqual(csvLink, { ok: true, link: { href: "数据.csv", words: "数据.csv" } }, "a CSV (a record, no document of a page block): a plain link");
    const heading = await linkFor(plain, { from: plan, to: notes, heading: "小节-二" });
    assert.deepEqual(heading, { ok: true, chip: { href: "笔记.md#%E5%B0%8F%E8%8A%82-%E4%BA%8C" } }, "a heading: the page block's href with its anchor (as copy block link writes one)");
    assert.equal(await leadsTo(plain, plan, { href: heading.chip.href }), "笔记.md");
    const block = await linkFor(plain, { from: home, to: plan, heading: "goal0001" });
    assert.deepEqual(block, { ok: true, mention: { href: "计划.html#goal0001", words: "季度计划 > 目标" } }, "a Gallery document's block: its id, its heading's words");
    const aliased = await linkFor(plain, { from: plan, to: notes, alias: "看这里" });
    assert.deepEqual(aliased, { ok: true, link: { href: "笔记.md", words: "看这里" } }, "an alias: a plain link of its words");
    const galleryToSelf = await linkFor(plain, { from: plan, to: plan });
    assert.deepEqual(galleryToSelf.chip, { href: "计划.html", target: PLAN }, "a Gallery document: its Native ID");
    assert.deepEqual(await linkFor(plain, { from: plan, to: notes, embed: "1" }), { status: 400, ok: false, reason: "no-embed" }, "no embed off a vault");
    assert.deepEqual((await linkFor(plain, { from: plan, path: "资料 2.pdf", heading: "x" })).reason, "no-heading", "a file of no headings: none");
  }
  // A plain Markdown page.
  {
    const pdf = await linkFor(plain, { from: home, path: "资料 2.pdf" });
    assert.deepEqual(pdf, { ok: true, link: { href: "资料%202.pdf", words: "资料 2.pdf" } }, "[资料 2.pdf](资料%202.pdf): its space %20");
    assert.equal(await leadsTo(plain, home, { href: pdf.link.href }), "资料 2.pdf");
    const deep = await linkFor(plain, { from: id(plain, "子/深.md"), path: "图.png" });
    assert.deepEqual(deep.link, { href: "../图.png", words: "图.png" });
    const aliased = await linkFor(plain, { from: home, to: notes, alias: "别名" });
    assert.deepEqual(aliased, { ok: true, link: { href: "笔记.md", words: "别名" } }, "[别名](笔记.md), no comment");
    const heading = await linkFor(plain, { from: home, to: notes, heading: "小节-二" });
    assert.deepEqual(heading, { ok: true, mention: { href: "笔记.md#%E5%B0%8F%E8%8A%82-%E4%BA%8C", words: "笔记 > 小节 二" } }, "a heading: the words 标题 > 章节");
    const both = await linkFor(plain, { from: home, to: notes, heading: "小节-二", alias: "那里" });
    assert.deepEqual(both.link, { href: "笔记.md#小节-二", words: "那里" }, "a heading and an alias: [那里](笔记.md#小节-二)");
    assert.equal(await leadsTo(plain, home, { href: both.link.href }), "笔记.md");
  }
  // A vault of wikilinks (Obsidian's default).
  {
    const wiki = async (query) => {
      const answer = await linkFor(vault, query);
      if (answer.wiki) assert.equal(answer.atom, wikiAtom({ inside: answer.wiki.inside, alias: answer.wiki.alias, embed: answer.wiki.embed, cell: query.cell === "1" }), "the atom wikiAtom draws");
      return answer;
    };
    const only = await wiki({ from: vHome, to: vOnly });
    assert.deepEqual(only.wiki, { inside: "唯一" }, "[[唯一]]: the name alone, found by it");
    assert.equal(await leadsTo(vault, vHome, { wiki: only.wiki.inside }), "唯一.md");
    const twice = await wiki({ from: vHome, to: vNote });
    assert.deepEqual(twice.wiki, { inside: "笔记" }, "笔记.md at the root: [[笔记]] finds it (its exact path first)");
    const elsewhereNote = await wiki({ from: vHome, to: id(vault, "别处/笔记.md") });
    assert.deepEqual(elsewhereNote.wiki, { inside: "别处/笔记" }, "another of that name: its path from the vault's root");
    assert.equal(await leadsTo(vault, vHome, { wiki: "别处/笔记" }), "别处/笔记.md");
    const pdf = await wiki({ from: vHome, path: "资料/报告.pdf" });
    assert.deepEqual(pdf.wiki, { inside: "报告.pdf" }, "[[报告.pdf]]: any other ending kept");
    assert.equal(await leadsTo(vault, vHome, { wiki: "报告.pdf" }), "资料/报告.pdf");
    const html = await wiki({ from: vHome, to: id(vault, "文档/计划.html") });
    assert.deepEqual(html.wiki, { inside: "计划.html" }, "[[计划.html]] (a Gallery document): its name, found by it now");
    const csv = await wiki({ from: vHome, to: id(vault, "数据/表.csv") });
    assert.deepEqual(csv.wiki, { inside: "表.csv" });
    const aliased = await wiki({ from: vHome, to: vOnly, alias: "别名" });
    assert.deepEqual(aliased.wiki, { inside: "唯一", alias: "别名" }, "[[唯一|别名]]");
    const heading = await wiki({ from: vHome, to: vNote, heading: "小节 二" });
    assert.deepEqual(heading.wiki, { inside: "笔记#小节 二" }, "[[笔记#小节 二]]: the heading as link-headings gives it");
    assert.equal(await leadsTo(vault, vHome, { wiki: heading.wiki.inside }), "笔记.md");
    const blockRef = await wiki({ from: vHome, to: vNote, heading: "^abc123" });
    assert.deepEqual(blockRef.wiki, { inside: "笔记#^abc123" }, "[[笔记#^abc123]]");
    const embed = await wiki({ from: vHome, to: vOnly, embed: "1" });
    assert.deepEqual(embed.wiki, { inside: "唯一", embed: true }, "![[唯一]]");
    const embedHeading = await wiki({ from: vHome, to: vNote, heading: "小节 二", embed: "1" });
    assert.deepEqual(embedHeading.wiki, { inside: "笔记#小节 二", embed: true }, "![[笔记#小节 二]]");
    const picture = await wiki({ from: vHome, path: "图/图.png", embed: "1" });
    assert.deepEqual(picture.wiki, { inside: "图.png", embed: true }, "![[图.png]]");
    const cell = await wiki({ from: vHome, to: vOnly, alias: "表里", cell: "1" });
    assert.deepEqual(cell.wiki, { inside: "唯一", alias: "表里" }, "an alias in a table's cell: its atom made for one");
    assert.notEqual(cell.atom, wikiAtom({ inside: "唯一", alias: "表里" }), "(its hash the escaped bar's)");
    const selfHeading = await wiki({ from: vNote, to: vNote, heading: "小节 二" });
    assert.deepEqual(selfHeading.wiki, { inside: "#小节 二" }, "a heading of the page itself: [[#小节 二]]");
    // The words "]]" closed that no row named (name=, 052-link-menu-page): as typed, a note not there yet drawn pale, made as it is clicked.
    assert.deepEqual((await wiki({ from: vHome, name: "新笔记" })).wiki, { inside: "新笔记" }, "[[新笔记]]: the words as typed");
    assert.deepEqual((await wiki({ from: vHome, name: "新笔记", heading: "小节", alias: "那篇" })).wiki, { inside: "新笔记#小节", alias: "那篇" }, "[[新笔记#小节|那篇]]");
    assert.deepEqual((await wiki({ from: vHome, name: "新笔记", embed: "1" })).wiki, { inside: "新笔记", embed: true }, "![[新笔记]]");
    assert.deepEqual((await wiki({ from: vHome, name: "新笔记", alias: "表里", cell: "1" })).wiki, { inside: "新笔记", alias: "表里" }, "a cell's: its atom made for one");
    assert.deepEqual((await wiki({ from: vHome, name: "别处/笔记" })).wiki, { inside: "别处/笔记" }, "a path typed: as typed");
    for (const name of ["a#b", "a|b", " "]) assert.equal((await linkFor(vault, { from: vHome, name })).reason, "query", `${JSON.stringify(name)}: none`);
    // A path no wikilink can name (a # in it, its name not enough: another of that name): a Markdown link, as 子页面 writes one; no embed of it.
    const sharp = await linkFor(vault, { from: vHome, to: id(vault, "C#/井号.md") });
    assert.deepEqual(sharp, { ok: true, link: { href: "C%23/井号.md", words: "井号" } }, "[井号](C%23/井号.md)");
    assert.equal(await leadsTo(vault, vHome, { href: sharp.link.href }), "C#/井号.md");
    assert.equal((await linkFor(vault, { from: vHome, to: id(vault, "C#/井号.md"), embed: "1" })).reason, "no-embed");
    // An alias the view would read otherwise: a Markdown link of its words.
    const starred = await linkFor(vault, { from: vHome, to: vOnly, alias: "*强调*" });
    assert.deepEqual(starred.link, { href: "唯一.md", words: "*强调*" });
    // Relative and absolute (newLinkFormat).
    await fs.writeFile(path.join(vault.root, ".obsidian", "app.json"), JSON.stringify({ newLinkFormat: "relative" }));
    assert.deepEqual((await wiki({ from: id(vault, "别处/笔记.md"), to: vOnly })).wiki, { inside: "../唯一" }, "relative: from the page's folder");
    await fs.writeFile(path.join(vault.root, ".obsidian", "app.json"), JSON.stringify({ newLinkFormat: "absolute" }, null, 1));
    assert.deepEqual((await wiki({ from: id(vault, "别处/笔记.md"), to: vOnly })).wiki, { inside: "唯一" }, "absolute: from the vault's root");
    assert.deepEqual((await wiki({ from: vHome, path: "资料/报告.pdf" })).wiki, { inside: "资料/报告.pdf" });
    // A vault of Markdown links.
    await fs.writeFile(path.join(vault.root, ".obsidian", "app.json"), JSON.stringify({ useMarkdownLinks: true }));
    const md = await linkFor(vault, { from: vHome, to: vOnly });
    assert.deepEqual(md, { ok: true, link: { href: "唯一.md", words: "唯一" } }, "[唯一](唯一.md): its file's name");
    assert.deepEqual((await linkFor(vault, { from: vHome, path: "资料/报告.pdf" })).link, { href: "资料/报告.pdf", words: "报告.pdf" });
    assert.deepEqual((await linkFor(vault, { from: vHome, to: vNote, heading: "小节 二" })).link, { href: "笔记.md#小节%20二", words: "笔记 > 小节: 二" }, "a heading: its words, a space %20");
    assert.equal(await leadsTo(vault, vHome, { href: "笔记.md#小节%20二" }), "笔记.md");
    assert.equal((await linkFor(vault, { from: vHome, to: vOnly, embed: "1" })).reason, "no-embed", "no embed in a vault of Markdown links");
    // name=: what the name leads to now, as one chosen; a note not there, a link to where link-place makes it.
    assert.deepEqual((await linkFor(vault, { from: vHome, name: "新笔记" })).link, { href: "新笔记.md", words: "新笔记" }, "a note not there: where link-place makes it");
    assert.deepEqual((await linkFor(vault, { from: id(vault, "别处/笔记.md"), name: "新 笔记", heading: "小节" })).link, { href: "../新%20笔记.md#小节", words: "新 笔记 > 小节" }, "from a subfolder: the root's, a space %20, its heading");
    assert.deepEqual((await linkFor(vault, { from: vHome, name: "唯一" })).link, { href: "唯一.md", words: "唯一" }, "a note there: as one chosen");
    assert.deepEqual((await linkFor(vault, { from: vHome, name: "报告.pdf" })).link, { href: "资料/报告.pdf", words: "报告.pdf" }, "a file there by its name");
    assert.equal((await linkFor(vault, { from: vHome, name: "新的.pdf" })).reason, "not-note", "a file of another ending not there: none");
    await fs.writeFile(path.join(vault.root, ".obsidian", "app.json"), "{}");
  }
  // Another registered folder's document.
  {
    assert.deepEqual(await linkFor(plain, { from: plan, to: outsidePlan }), { ok: true, chip: { href: `../${path.basename(third.root)}/外面计划.html`, target: ELSEWHERE } }, "a Gallery page: a page block across folders, its Native ID");
    assert.deepEqual(await linkFor(plain, { from: home, to: outside }), { ok: true, mention: { href: `../${path.basename(third.root)}/外面.md`, words: "外面" } }, "a plain Markdown page: its page block");
    const across = await linkFor(vault, { from: vHome, to: outside, folder: third.id });
    assert.deepEqual(across, { ok: true, link: { href: `../${path.basename(third.root)}/外面.md`, words: "外面" } }, "a vault: a plain link (a wikilink leaves no vault)");
    assert.equal((await linkFor(vault, { from: vHome, to: outside, embed: "1" })).reason, "no-embed");
    const acrossHeading = await linkFor(plain, { from: home, to: outside, heading: "外面的小节" });
    assert.equal(acrossHeading.mention?.words, "外面 > 外面的小节");
  }
  // Refused.
  {
    assert.equal((await linkFor(plain, { from: home })).reason, "query", "a target: one of to, path and name");
    assert.equal((await linkFor(vault, { from: vHome, to: vOnly, name: "唯一" })).reason, "query");
    assert.equal((await linkFor(plain, { from: home, name: "新笔记" })).reason, "vault", "name= off a vault: none");
    assert.equal((await linkFor(plain, { from: home, to: notes, path: "图.png" })).reason, "query");
    assert.equal((await linkFor(plain, { from: home, to: "a".repeat(26) })).status, 404, "a file id of none");
    for (const asked of ["../x.pdf", "没有.pdf", ".env", "子", "a\\b.pdf", "/图.png"]) assert.equal((await linkFor(plain, { from: home, path: asked })).status, 404, `${asked}: none`);
    assert.equal((await linkFor(plain, { from: id(plain, "数据.csv"), to: notes })).reason, "page", "a CSV's page has no menu");
    assert.equal((await linkFor(plain, { from: home, to: notes, alias: "a\nb" })).reason, "query");
  }

  // ---------- link-headings ----------
  {
    const headings = async (at, from, to) => (await ask(at, "link-headings", { from, to })).body;
    const note = await headings(plain, home, notes);
    assert.deepEqual(note.headings, [{ text: "笔记", level: 1, anchor: "笔记" }, { text: "小节 二", level: 2, anchor: "小节-二" }, { text: "更深", level: 3, anchor: "更深" }], "a Markdown note's headings, GitHub's anchors (a plain folder)");
    const inVaultNote = await headings(vault, vHome, vNote);
    assert.deepEqual(inVaultNote.headings.map((each) => each.anchor), ["笔记", "小节 二"], "a vault: the heading's words as Obsidian writes them after a #");
    assert.equal(vaultHeading("a: b | c#d ^e [f]"), "a b c d e f");
    const gallery = await headings(plain, home, plan);
    assert.deepEqual(gallery.headings, [{ text: "目标", level: 2, block: "goal0001" }, { text: "第一步", level: 3, block: "step0002" }], "a Gallery document's h1–h3 with a block id (its title none)");
    assert.deepEqual((await headings(plain, home, id(plain, "数据.csv"))).headings, [], "a CSV: none");
    assert.deepEqual((await headings(plain, home, outside)).headings.map((each) => each.text), ["外面", "外面的小节"], "another registered folder's note");
    assert.equal((await ask(plain, "link-headings", { from: home, to: "a".repeat(26) })).status, 404);
    // Too large: none, `large`.
    await fs.writeFile(path.join(plain.root, "大.md"), `# 大\n\n${"字".repeat(800_000)}\n`);
    await plain.runtime.noticed(["大.md"]);
    assert.deepEqual(await headings(plain, home, id(plain, "大.md")), { ok: true, format: "markdown", headings: [], large: true });
  }

  // ---------- link-place ----------
  {
    const place = async (name, from = vHome) => (await ask(vault, "link-place", { from, name })).body;
    const app = (settings) => fs.writeFile(path.join(vault.root, ".obsidian", "app.json"), JSON.stringify(settings));
    assert.deepEqual(await place("新笔记"), { ok: true, dir: "", name: "新笔记.md" }, "the vault's root by default");
    await app({ newFileLocation: "current" });
    assert.deepEqual(await place("新笔记", id(vault, "别处/笔记.md")), { ok: true, dir: "别处", name: "新笔记.md" }, "current: the page's folder");
    await app({ newFileLocation: "folder", newFileFolderPath: "Inbox" });
    assert.deepEqual(await place("新笔记"), { ok: true, dir: "Inbox", name: "新笔记.md" }, "folder: newFileFolderPath");
    await app({ newFileLocation: "folder", newFileFolderPath: "没有的文件夹" });
    assert.deepEqual(await place("新笔记"), { ok: true, dir: "", name: "新笔记.md" }, "a folder not there: the root");
    await app({});
    assert.deepEqual(await place("唯一"), { ok: true, exists: vOnly }, "a note the link names already: opened");
    assert.deepEqual(await place("别处/新的"), { ok: true, dir: "别处", name: "新的.md" }, "a path: from the vault's root");
    assert.equal((await ask(vault, "link-place", { from: vHome, name: "没有/新的" })).status, 409, "a folder of the path not there: 409");
    assert.equal((await place("没有/新的")).reason, "dir");
    assert.equal((await place("a:b")).reason, "name", "a name no file may have: refused, as Obsidian refuses it");
    assert.equal((await place("新的.pdf")).reason, "not-note", "a file of another ending: no note made for it");
    assert.deepEqual(await place("新笔记.md"), { ok: true, dir: "", name: "新笔记.md" }, "its .md once");
    assert.deepEqual(await place("新笔记#小节|别名"), { ok: true, dir: "", name: "新笔记.md" }, "a link's heading and alias none of its name");
    assert.equal((await ask(plain, "link-place", { from: home, name: "x" })).body.reason, "vault", "off a vault: none");
    // Taken by a file no record is of yet.
    await fs.writeFile(path.join(vault.root, "刚写的.md"), "# 刚写的\n");
    const taken = await place("刚写的");
    assert.ok(taken.exists || taken.reason === "taken", `a file there: opened or said taken (${JSON.stringify(taken)})`);
  }
  console.log("folder-link-menu: link-files, link-for (each cell of 3.2), link-headings, link-place, [[x.html]] by its name: ok");
} finally {
  for (const at of opened) await at.close().catch(() => {});
}
