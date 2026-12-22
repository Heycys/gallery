import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makePlace } from "../../src/core/documents/place.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { cardNote, embedTakes, fileTakes, mentionTakes } from "../../src/formats/markdown/cards.mjs";
import { degradeBlocks, degradeInline } from "../../src/shared/degrade.mjs";
import { hasFeature, offersBlock, profileOf } from "../../src/shared/profiles.mjs";
import { MARKDOWN_REFS, ruleRefs, setRefs } from "../../src/shared/document-refs.mjs";
import { WEB_SANDBOX, FILE_SANDBOX } from "../../src/shared/web-links.mjs";
import { markdownText, openForReading } from "../../src/transfer/read-view.mjs";

// A Markdown page's file, bookmark, embed and page block (052-md-links, 0.5.2's notes 6.5; docs/folders.md "Files, bookmarks,
// embeds and page blocks"): a link as any other reader shows it, `<!-- gallery:file|bookmark|embed|mention -->` right after it
// saying what Gallery shows of it (src/formats/markdown/cards.mjs). The embed's sandbox and addresses are the embed block's, never
// wider: an https page (WEB_SANDBOX), an HTML file of the folder (FILE_SANDBOX), a PDF (none); javascript:, data:, http and a
// hidden part never a frame.

const options = { doc: "abcd1234", name: "n.md" };

// ---------- the profile ----------
const md = profileOf("markdown");
const vault = profileOf("markdown", { obsidian: true });
for (const profile of [md, vault]) {
  for (const type of ["file", "bookmark", "embed"]) assert.ok(offersBlock(profile, type), `${profile.dialect ?? "markdown"} offers ${type}`);
  for (const feature of ["files", "linkViews", "mentions"]) assert.ok(hasFeature(profile, feature), `${profile.dialect ?? "markdown"} has ${feature}`);
  assert.ok(!hasFeature(profile, "cardParts") && !hasFeature(profile, "sizes"), "no caption, size, icon or cover of a card; no size dragged");
}

// ---------- what the comment and the addresses take ----------
assert.equal(cardNote("<!-- gallery:file -->"), "file");
assert.equal(cardNote("<!--gallery:mention-->"), "mention");
assert.equal(cardNote("<!-- gallery:other -->"), null);
assert.equal(cardNote("<!-- gallery:file x -->"), null);
assert.ok(fileTakes("附件/报告.pdf", "报告.pdf") && fileTakes("../a/b c.zip", "b c.zip"));
for (const [href, name] of [["https://e.com/a.pdf", "a.pdf"], ["/abs.pdf", "a"], [".git/config", "c"], ["a/.env", "e"], ["a\"b.pdf", "a"], ["C:/x.pdf", "x"], ["a.pdf", "a:b"], ["a.pdf", ""]]) {
  assert.ok(!fileTakes(href, name), `no file block of ${href} named ${name}`);
}
assert.ok(embedTakes("https://e.com/x") && embedTakes("演示.html") && embedTakes("docs/a.pdf"));
for (const src of ["http://e.com/x", "javascript:alert(1)", "data:text/html,<b>x</b>", "a.png", ".hidden/a.html", "a/.git/b.html", "/a.html", "//e.com/a.html", "a\"b.html", "file:///C:/a.html"]) {
  assert.ok(!embedTakes(src), `no embed of ${src}`);
}
assert.ok(mentionTakes("其他.md") && mentionTakes("../x/y.html") && mentionTakes("#abc") && mentionTakes("https://e.com"));
assert.ok(!mentionTakes("a.png") && !mentionTakes("javascript:x") && !mentionTakes("a\\b.md"));
assert.ok(MARKDOWN_REFS.file("assets/a.png", "picture") && !MARKDOWN_REFS.file("figures/a.png", "picture"), "a picture's test as before (the format's own)");

// ---------- read ----------
const MD = [
  "# 标题",
  "",
  "开头 [其他页面](其他.md)<!-- gallery:mention --> 接着写。",
  "",
  "[报告.pdf](附件/报告.pdf)<!-- gallery:file -->",
  "",
  "[示例网站](https://example.com \"网页的说明\")<!-- gallery:bookmark -->",
  "",
  "[演示](演示.html)<!-- gallery:embed -->",
  "",
  "[文档](docs/a.pdf)<!-- gallery:embed -->",
  "",
  "[视频](https://example.com/v)<!-- gallery:embed -->",
  "",
  "结尾一句。",
  "",
].join("\n");
const v = view(MD, options);
const main = v.text.slice(v.text.indexOf("<main"));
assert.match(main, /<p data-block-id="[^"]+">开头 <a class="doc-link-mention" href="其他\.md"><span class="doc-link-mention-icon"><\/span>其他页面<\/a> 接着写。<\/p>/, "a page block amid words, as the page writes one");
assert.match(main, /<figure class="doc-file" data-block-id="[^"]+"><a class="doc-file-link" href="附件\/报告\.pdf" download="报告\.pdf"><span class="doc-file-name">报告\.pdf<\/span><\/a><figcaption><\/figcaption><\/figure>/, "a file block");
assert.match(main, /<figure class="doc-bookmark" data-block-id="[^"]+"><a class="doc-bookmark-card" href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer"><span class="doc-bookmark-text"><span class="doc-bookmark-title">示例网站<\/span><span class="doc-bookmark-description">网页的说明<\/span><span class="doc-bookmark-url"><span class="doc-bookmark-href">https:\/\/example\.com<\/span><\/span><\/span><\/a><figcaption><\/figcaption><\/figure>/, "a bookmark, its description the link's title");
assert.ok(main.includes(`<figure class="doc-embed doc-embed--file" data-block-id="`) && main.includes(`<iframe class="doc-embed-frame" src="演示.html" sandbox="${FILE_SANDBOX}" loading="lazy"></iframe>`), "an HTML file: the embed block's sandbox of a file");
assert.ok(main.includes(`<iframe class="doc-embed-frame" src="docs/a.pdf" loading="lazy"></iframe>`), "a PDF: no sandbox, as the embed block's");
assert.ok(main.includes(`<iframe class="doc-embed-frame" src="https://example.com/v" sandbox="${WEB_SANDBOX}" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen loading="lazy"></iframe>`), "a web page: the embed block's sandbox of one");
assert.ok(!/gallery:/.test(main), "no comment shows (nor is searched)");
// The review's: a PDF of a query or a fragment after it takes the sandbox the embed block gives that very address (an HTML file's,
// embed/file.mjs: `.pdf` the address's end), never none.
for (const src of ["docs/a.pdf#page=2", "docs/a.pdf?x=1"]) {
  assert.ok(view(`[文档](${src})<!-- gallery:embed -->\n`, options).text.includes(`<iframe class="doc-embed-frame" src="${src}" sandbox="${FILE_SANDBOX}" loading="lazy"></iframe>`), `${src}: the embed block's sandbox of that address`);
}

// What is no card: the link as it is, its comment the hidden atom any comment is.
for (const [line, why] of [
  ["[坏](javascript:alert(1))<!-- gallery:embed -->", "javascript:"],
  ["[坏](data:text/html,x)<!-- gallery:embed -->", "data:"],
  ["[坏](http://example.com/x)<!-- gallery:embed -->", "http"],
  ["[坏](.git/x.html)<!-- gallery:embed -->", "a hidden part"],
  ["[坏](a.png)<!-- gallery:embed -->", "a picture"],
  ["[坏](https://e.com/a.pdf)<!-- gallery:file -->", "a web address as a file"],
  ["[坏](a.pdf) <!-- gallery:file -->", "a space between"],
  ["[坏](a.pdf)<!-- gallery:file --> 后面", "words after"],
  ["[](a.pdf)<!-- gallery:file -->", "no words"],
  ["[坏](a.md)<!-- gallery:other -->", "another word"],
]) {
  const seen = view(`${line}\n`, options).text;
  assert.ok(!/<figure class="doc-(file|bookmark|embed)"|<iframe/.test(seen), `no card: ${why}`);
}
assert.ok(!/<iframe/.test(view("段 [坏](javascript:x)<!-- gallery:mention -->\n", options).text) && !/doc-link-mention/.test(view("段 [坏](javascript:x)<!-- gallery:mention -->\n", options).text), "no page block of javascript:");
assert.ok(!/doc-link-mention/.test(view("段 [坏](a.png)<!-- gallery:mention -->\n", options).text), "no page block of a picture");

// ---------- written back ----------
const write = (label, edit, expected, from = MD, before = v) => {
  const text = edit(before.text);
  assert.notEqual(text, before.text, `${label}: the page changed`);
  const out = put(from, before, text);
  assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
  assert.equal(out.file, expected, label);
  assert.equal(put(out.file, out.view, out.view.text).file, out.file, `${label}: its view read back as written`);
  return out;
};
const refused = (label, edit, from = MD, before = v) => {
  const out = put(from, before, edit(before.text));
  assert.ok(out.refused, `${label}: refused`);
};
const afterLast = (html) => (text) => text.replace(/(<p data-block-id="[^"]+">结尾一句。<\/p>)/, `$1\n${html}`);

// §4.3 of the plan: a sentence changed beside the cards, every other byte as it was.
write("a sentence beside", (text) => text.replace("结尾一句。", "结尾改过。"), MD.replace("结尾一句。", "结尾改过。"));
write("words around a page block", (text) => text.replace("接着写。", "接着改。"), MD.replace("接着写。", "接着改。"));
// Made on the page (the components' markup): its link and its comment, what the link has no words for gone.
write("a file block made", afterLast('<figure class="doc-file" data-block-id="zzzz0001"><a class="doc-file-link" href="附件/新 文件.pdf" download="新 文件.pdf"><span class="doc-file-name">新 文件.pdf</span><span class="doc-file-size">1.2 KiB</span></a><figcaption>它的<strong>图注</strong></figcaption></figure>'),
  `${MD}\n[新 文件.pdf](<附件/新 文件.pdf>)<!-- gallery:file -->\n\n它的**图注**\n`);
write("a bookmark made", afterLast('<figure class="doc-bookmark" data-block-id="zzzz0002"><a class="doc-bookmark-card" href="https://a.com/p" target="_blank" rel="noopener noreferrer"><span class="doc-bookmark-text"><span class="doc-bookmark-title">A [站]</span><span class="doc-bookmark-description">它的 "说明"</span><span class="doc-bookmark-url"><img class="doc-bookmark-icon" src="assets/i.png" alt=""><span class="doc-bookmark-href">https://a.com/p</span></span></span><span class="doc-bookmark-cover"><img src="assets/c.png" alt=""></span></a><figcaption></figcaption></figure>'),
  `${MD}\n[A \\[站\\]](https://a.com/p "它的 \\"说明\\"")<!-- gallery:bookmark -->\n`);
write("an embed made", afterLast('<figure class="doc-embed" style="--doc-embed-height: 400px; --doc-span: 0.5" data-block-id="zzzz0003"><iframe class="doc-embed-frame" src="https://b.com/x" sandbox="allow-scripts" loading="lazy"></iframe><figcaption></figcaption></figure>'),
  `${MD}\n[https://b.com/x](https://b.com/x)<!-- gallery:embed -->\n`);
write("an embed of a file made", afterLast('<figure class="doc-embed doc-embed--file" data-block-id="zzzz0004"><iframe class="doc-embed-frame" src="sub/%E6%BC%94.html" loading="lazy"></iframe><figcaption></figcaption></figure>'),
  `${MD}\n[演.html](sub/%E6%BC%94.html)<!-- gallery:embed -->\n`);
write("a page block made", (text) => text.replace("结尾一句。", '结尾 <a class="doc-link-mention" href="../x/y.md" data-doc-target="0a1b2c3d-0000-4000-8000-000000000000"><img class="doc-link-mention-icon" src="assets/i.png" alt="">Y *页*</a>。'),
  MD.replace("结尾一句。", "结尾 [Y \\*页\\*](../x/y.md)<!-- gallery:mention -->。"));
// Moved and deleted: its lines as they were.
{
  const card = /<figure class="doc-file"[\s\S]*?<\/figure>\n?/.exec(v.text)[0];
  write("a file block moved", (text) => afterLast(card.trim())(text.replace(card, "")), `${MD.replace("[报告.pdf](附件/报告.pdf)<!-- gallery:file -->\n\n", "")}\n[报告.pdf](附件/报告.pdf)<!-- gallery:file -->\n`);
}
write("a bookmark deleted", (text) => text.replace(/<figure class="doc-bookmark"[\s\S]*?<\/figure>\n?/, ""), MD.replace("[示例网站](https://example.com \"网页的说明\")<!-- gallery:bookmark -->\n\n", ""));
write("a page block deleted", (text) => text.replace(/ <a class="doc-link-mention"[\s\S]*?<\/a>/, ""), MD.replace(" [其他页面](其他.md)<!-- gallery:mention -->", ""));
// What no card of a Markdown page may hold: refused, never a frame of another sandbox or address.
for (const [label, src] of [["javascript:", "javascript:alert(1)"], ["http", "http://b.com/x"], ["a hidden part", ".git/x.html"], ["data:", "data:text/html,x"]]) {
  refused(`an embed of ${label}`, afterLast(`<figure class="doc-embed" data-block-id="zzzz0009"><iframe class="doc-embed-frame" src="${src}" loading="lazy"></iframe><figcaption></figcaption></figure>`));
}
refused("a page block of javascript:", (text) => text.replace("结尾一句。", '结尾 <a class="doc-link-mention" href="javascript:x"><span class="doc-link-mention-icon"></span>Y</a>。'));
refused("a file block of a web address", afterLast('<figure class="doc-file" data-block-id="zzzz0010"><a class="doc-file-link" href="https://e.com/a.pdf" download="a.pdf"><span class="doc-file-name">a.pdf</span></a><figcaption></figcaption></figure>'));

// ---------- the degrading of a paste (src/shared/degrade.mjs) ----------
{
  const { blocks } = degradeBlocks([
    { type: "file", href: "附件/a.pdf", name: "a.pdf", size: "1 KiB", caption: "说 <u>明</u>" },
    { type: "bookmark", href: "https://e.com", title: "E", description: "d", icon: "assets/i.png", cover: "assets/c.png", caption: "" },
    { type: "embed", src: "https://e.com/x", height: "400px", span: "0.5", caption: "" },
  ], md);
  assert.deepEqual(blocks, [
    { type: "file", href: "附件/a.pdf", name: "a.pdf", caption: "" },
    { type: "paragraph", html: '说 <u class="doc-underline-plain doc-underline-thin">明</u>' },
    { type: "bookmark", href: "https://e.com", title: "E", description: "d", caption: "" },
    { type: "embed", src: "https://e.com/x", caption: "" },
  ], "itself, what its link has no words for gone, its caption a paragraph after it");
  assert.equal(degradeInline('a <a class="doc-link-mention" href="x.md" data-doc-target="t"><img class="doc-link-mention-icon" src="assets/i.png" alt="">X</a> b', md), 'a <a class="doc-link-mention" href="x.md"><span class="doc-link-mention-icon"></span>X</a> b', "a page block: its address and words, an empty icon");
}

// Another reader (micromark with GFM, as GitHub's): links to click, the comments shown to no one.
{
  const { micromark } = await import("micromark");
  const { gfm, gfmHtml } = await import("micromark-extension-gfm");
  const html = micromark(MD, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: true });
  assert.ok(html.includes(`<a href="${encodeURI("附件/报告.pdf")}">报告.pdf</a><!-- gallery:file -->`), "the file's link");
  assert.match(html, /<a href="https:\/\/example\.com" title="网页的说明">示例网站<\/a>/, "the bookmark's link, its description the link's title");
  assert.ok(html.includes(`<a href="${encodeURI("其他.md")}">其他页面</a><!-- gallery:mention -->`), "the page block's link");
}
// ---------- 转换为 › Markdown (`full`): each written so, read back by the Markdown page as what it was ----------
{
  const ID = "11111111-2222-4333-8444-555555555555";
  const body = [
    `<p>见<a class="doc-link-mention" href="其他.html" data-doc-target="99999999-2222-4333-8444-555555555555"><span class="doc-link-mention-icon"></span>其他页面</a>。</p>`,
    `<figure class="doc-file"><a class="doc-file-link" href="assets/file-aaaaaaaaaaaa.pdf" download="报告.pdf"><span class="doc-file-name">报告.pdf</span></a><figcaption>它的图注</figcaption></figure>`,
    `<figure class="doc-bookmark"><a class="doc-bookmark-card" href="https://example.com/a" target="_blank" rel="noopener noreferrer"><span class="doc-bookmark-text"><span class="doc-bookmark-title">示例 [站]</span><span class="doc-bookmark-description">它的 "说明"</span><span class="doc-bookmark-url"><span class="doc-bookmark-href">https://example.com/a</span></span></span></a><figcaption></figcaption></figure>`,
    `<figure class="doc-embed"><iframe class="doc-embed-frame" src="https://example.com/e" sandbox="${WEB_SANDBOX}" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen loading="lazy"></iframe><figcaption></figcaption></figure>`,
    `<figure class="doc-embed doc-embed--file"><iframe class="doc-embed-frame" src="assets/embed-bbbbbbbbbbbb.html" sandbox="${FILE_SANDBOX}" loading="lazy"></iframe><figcaption></figcaption></figure>`,
    `<figure class="doc-bookmark"><a class="doc-bookmark-card" href="javascript:alert(1)"><span class="doc-bookmark-text"><span class="doc-bookmark-title">坏</span></span></a><figcaption></figcaption></figure>`,
  ].join("\n");
  const source = `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="${ID}">\n<title>标题</title>\n</head>\n<body>\n<main class="doc-page" data-doc-id="${ID}">\n<header class="doc-header"><h1 class="doc-title">标题</h1></header>\n${body}\n</main>\n</body>\n</html>\n`;
  // (A local folder's Gallery document, its page blocks by the relative rule, as the conversion reads one.)
  const write = async (full) => {
    setRefs(ruleRefs("relative"));
    const opened = await openForReading(source);
    try {
      return await markdownText(opened, { title: "标题", full });
    } finally {
      opened.close();
      setRefs(null);
    }
  };
  const converted = await write(true);
  for (const line of [
    "见[其他页面](其他.html)<!-- gallery:mention -->。",
    "[报告.pdf](assets/file-aaaaaaaaaaaa.pdf)<!-- gallery:file -->",
    "它的图注",
    '[示例 \\[站\\]](https://example.com/a "它的 \\"说明\\"")<!-- gallery:bookmark -->',
    "[https://example.com/e](https://example.com/e)<!-- gallery:embed -->",
    "[embed-bbbbbbbbbbbb.html](assets/embed-bbbbbbbbbbbb.html)<!-- gallery:embed -->",
  ]) assert.ok(converted.includes(line), `converted: ${line}\n${converted}`);
  assert.ok(!/javascript:[^\n]*gallery:/.test(converted), "a bookmark the Markdown page would not take: no comment");
  const exported = await write(false);
  assert.ok(!exported.includes("gallery:"), `the export for other programs writes no comment: ${exported}`);
  // Read back by the Markdown page: the blocks they were.
  const back = view(converted, options).text;
  assert.ok(back.includes('<a class="doc-link-mention" href="其他.html">'), "a page block again");
  assert.ok(back.includes('<a class="doc-file-link" href="assets/file-aaaaaaaaaaaa.pdf" download="报告.pdf">'), "a file block again");
  assert.ok(back.includes('<span class="doc-bookmark-description">它的 &quot;说明&quot;</span>') || back.includes('<span class="doc-bookmark-description">它的 "说明"</span>'), "a bookmark again, its description");
  assert.ok(back.includes('<span class="doc-bookmark-title">示例 [站]</span>'), "its title's words as they were");
  assert.ok(back.includes(`<iframe class="doc-embed-frame" src="https://example.com/e" sandbox="${WEB_SANDBOX}"`), "a web embed again");
  assert.ok(back.includes(`<iframe class="doc-embed-frame" src="assets/embed-bbbbbbbbbbbb.html" sandbox="${FILE_SANDBOX}"`), "an embed of a file again");
  // The conversion itself (the worker's job, run here): the same lines; an embed written so no loss said, a bookmark's icon and
  // cover still (none of the Markdown's).
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "markdown-cards-"));
  try {
    const at = path.join(temporary, "笔记.html");
    await fs.writeFile(at, source);
    const place = makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: at, baseDir: temporary, resourceRoot: temporary, locationRevision: "0" });
    const done = await convertInWorker({ from: "gallery-html", to: "markdown", source, file: at, stem: "笔记", place, targets: { "其他.html\n99999999-2222-4333-8444-555555555555": { title: "其他页面" } }, root: temporary, dialect: null });
    assert.ok(done.text.includes("[报告.pdf](assets/file-aaaaaaaaaaaa.pdf)<!-- gallery:file -->") && done.text.includes("<!-- gallery:embed -->"), done.text);
    const counts = Object.fromEntries(done.counts);
    assert.equal(counts.embed, undefined, `no embed said lost: ${JSON.stringify(counts)}`);
    assert.deepEqual(counts, {}, "nothing said lost or misread");
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
console.log("markdown-cards ok");
