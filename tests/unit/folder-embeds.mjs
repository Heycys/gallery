import { openFolder, openPage } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { view } from "../../src/formats/markdown/index.mjs";
import { EMBED_DEEPEST, createEmbeds, pick } from "../../src/server/folder-embeds.mjs";
import { embedFragment, embedLinkAt, inEmbed } from "../../src/editor/page/folder-embeds.mjs";

// A vault's embeds of notes (docs/folders.md "Embeds of notes"; S10 of the Obsidian alignment, E14): what the page of a vault's
// note shows of its `![[笔记]]`, `![[笔记#小节]]`, `![[笔记#^id]]` (src/server/folder-embeds.mjs createEmbeds, the folder runtime's
// GET /__gallery/folder/embeds), and what the page does with it (src/editor/page/folder-embeds.mjs). Checked: the whole note (its words,
// its big title where the note writes one, none of its front matter), a heading's part (up to the next heading of its level or
// above), a block (an item in a list of its kind); one embedding the page itself, A in B in A, past five levels, a heading or a block
// not there each a line saying why; a note of no such name, several of a name, a PDF none (the link kept); a script, a style, a frame,
// an attribute of an event, an id, Gallery's own marks never kept, a link's javascript: address dropped, a picture shown through the
// folder's media route of the embedded note; its links that lead nowhere from that note marked. The page's second look
// (embedFragment: a server that said otherwise still never runs anything on the page), where a click stands (embedLinkAt). Over a real
// vault: the route's answer, a plain folder's none (obsidian false), a note outside the folder never read, too many asked refused,
// the page told "embeds" as a note it shows changes (not as another file does), and the page with its embeds opened writing back
// only what was typed (the atom by its source, byte for byte: the box's nodes none of it).

const NOTES = {
  "首页.md": "# 首页\n\n甲 ![[另一篇]]\n",
  "另一篇.md": [
    "---", "tags: [x]", "---", "# 另一篇", "",
    "第一段 [[没有的笔记]] 和 [[首页]]。 ^para", "",
    "- 项一 ^item", "  - 子项", "- 项二", "",
    "## 小节", "",
    "小节的话 <span onclick=\"x()\" style=\"color: red\">红</span> [坏](javascript:alert(1)) [好](首页.md)", "",
    "<div id=\"own\" onclick=\"alert(1)\" data-ge-src=\"x\" data-block-id=\"b9\"><script>alert(1)</script><style>p{}</style><iframe src=\"https://example.com\"></iframe>块<img src=\"附件/图.png\" onerror=\"y()\"></div>", "",
    "### 子小节", "", "子小节的话。", "",
    "## 别的", "", "最后。", "",
  ].join("\n"),
  "甲.md": "甲的话。\n\n![[乙]]\n",
  "乙.md": "乙的话。\n\n![[甲]]\n",
  "自己.md": "前面。\n\n![[自己]]\n",
  "L1.md": "![[L2]]\n", "L2.md": "![[L3]]\n", "L3.md": "![[L4]]\n", "L4.md": "![[L5]]\n", "L5.md": "![[L6]]\n", "L6.md": "![[L7]]\n", "L7.md": "七层\n",
  "x/Same.md": "x\n", "y/Same.md": "y\n",
};
const docs = Object.keys(NOTES).map((path, index) => ({ id: `d${index}`, path }));
const byId = Object.fromEntries(docs.map((doc) => [doc.id, doc]));
const idOf = (path) => docs.find((doc) => doc.path === path).id;
const embeds = createEmbeds({
  docs: () => docs,
  pathOf: (id) => byId[id]?.path ?? null,
  isMarkdown: (id) => Boolean(byId[id]),
  read: async (id) => (id === idOf("L7.md") ? { problem: "large" } : { view: view(NOTES[byId[id].path], { name: byId[id].path, dialect: { obsidian: true, wikilinks: true } }) }),
  missingOf: async (id, { wiki }) => ({ wiki: wiki.filter((each) => !docs.some((doc) => doc.path === `${each.split("#")[0]}.md`)), href: [] }),
  address: (value) => `/~fp-test${value}`,
});
const asked = ["另一篇", "另一篇#小节", "另一篇#^para", "另一篇#^item", "另一篇#没有的节", "另一篇#^nope", "首页", "甲", "自己", "L1", "Same", "没有"];
const got = await embeds.answer(idOf("首页.md"), asked);
const partOf = (inside) => got.parts[got.embeds[inside]] ?? null;
const htmlOf = (inside) => partOf(inside)?.html ?? "";

{
  // The whole note: its big title (# 另一篇) first, no front matter, every block; a heading's part, a block.
  const whole = htmlOf("另一篇");
  assert.equal(partOf("另一篇").kind, "note");
  assert.equal(partOf("另一篇").from, idOf("另一篇.md"), "said whose words they are (its links are asked from it)");
  assert.ok(whole.startsWith("<h1>另一篇</h1>"), `the note's big title first: ${whole.slice(0, 80)}`);
  assert.ok(!whole.includes("tags") && whole.includes("第一段") && whole.includes("最后。"), "none of its front matter, all of its words");
  const section = htmlOf("另一篇#小节");
  assert.ok(section.startsWith("<h2") && section.includes("子小节的话。") && !section.includes("最后。") && !section.includes("第一段"), `a heading's part: it and what is under it, up to the next of its level: ${section}`);
  assert.match(htmlOf("另一篇#^para"), /^<p>第一段[\s\S]*。<\/p>$/, "a paragraph's id: that paragraph, its marker none of it (reading view)");
  assert.ok(!whole.includes("^para") && !whole.includes("^item") && !htmlOf("另一篇#^item").includes("^item"), "no block id's marker shown, of the whole note or a block");
  assert.match(htmlOf("另一篇#^item"), /^<ul><li[^>]*>[\s\S]*项一[\s\S]*子项[\s\S]*<\/li><\/ul>$/, "a list item's id: the item and its children, in a list of its kind");
  assert.ok(!htmlOf("另一篇#^item").includes("项二"), "the item alone");
  assert.deepEqual(partOf("另一篇#没有的节"), { kind: "stop", why: "section" });
  assert.deepEqual(partOf("另一篇#^nope"), { kind: "stop", why: "block" });

  // Never kept: what runs, what loads a page, an event's attribute, an id, Gallery's own marks; a javascript: link's address.
  assert.ok(!/<script|<style|<iframe|onclick|onerror|\sid=|data-ge-src="x"|data-block-id|javascript:/i.test(section), `nothing that runs or Gallery's own: ${section}`);
  assert.ok(section.includes('style="color: red"') && section.includes(">红<"), "a vault's inline HTML's colour kept, as its page shows it");
  assert.ok(section.includes(">坏</span>") && section.includes('<a href="首页.md">好</a>'), `a link's safe address kept, the unsafe one's words alone (the view's own atom of it): ${section}`);
  assert.match(section, /<img src="\/~fp-test\/__gallery\/folder\/file\/d1\?src=%E9%99%84%E4%BB%B6%2F%E5%9B%BE\.png" data-ge-src="附件\/图\.png">/, "a picture through the folder's media route of the note embedded");
  assert.match(whole, /data-md-href="没有的笔记" data-ge-missing=""/, "its link that leads nowhere from that note marked");
  assert.ok(!/data-md-href="首页" data-ge-missing/.test(whole), "the one that leads somewhere not");

  // Loops and levels.
  assert.deepEqual(partOf("首页"), { kind: "stop", why: "self" }, "the page itself");
  assert.deepEqual(partOf("自己"), { kind: "note", from: idOf("自己.md"), html: partOf("自己").html }, "another note embedding itself: shown once");
  const selfNested = got.parts[/data-ge-embed-part="(e\d+)"/.exec(partOf("自己").html)?.[1]];
  assert.deepEqual(selfNested, { kind: "stop", why: "cycle" }, "its embed of itself in it: stopped");
  const jia = partOf("甲");
  const yi = got.parts[/data-ge-embed-part="(e\d+)"/.exec(jia.html)[1]];
  assert.equal(yi.kind, "note", "A in the page: B in A shown");
  assert.deepEqual(got.parts[/data-ge-embed-part="(e\d+)"/.exec(yi.html)[1]], { kind: "stop", why: "cycle" }, "A in B in A: stopped");
  let level = partOf("L1");
  let levels = 0;
  while (level?.kind === "note") {
    levels += 1;
    level = got.parts[/data-ge-embed-part="(e\d+)"/.exec(level.html)?.[1]];
  }
  assert.equal(levels, EMBED_DEEPEST, "five levels of embeds shown");
  assert.deepEqual(level, { kind: "stop", why: "deep" }, "the sixth said too deep");
  assert.equal(got.embeds.Same, null, "several of a name: a link");
  assert.equal(got.embeds["没有"], null, "a note not there: a link");
  assert.ok(got.read.has(idOf("另一篇.md")) && got.read.has(idOf("L5.md")), "the notes read said (the page told as they change)");

  // A note too large (its file past EMBED_FILE_MOST: read() says so).
  const big = await embeds.answer(idOf("L6.md"), ["L7"]);
  assert.deepEqual(big.parts[big.embeds.L7], { kind: "stop", why: "large" });
}

{
  // As Obsidian's reading view draws an embed: no `%%comment%%` (inline or a block of them), no HTML comment, no block id's marker
  // (at a paragraph's end, a list item's, a callout's, alone on its line); a comment's marks in inline code kept, as written. The same
  // of a view that maps none of its characters (the worker's light one: its `full` view asked then), and of a note with none of them.
  const NOTED = {
    "页.md": "# 页\n\n## 本节\n\n本节的话。\n",
    "注.md": [
      "注释前。 %%这是注释%% 注释后。", "",
      "%%", "块注释", "%%", "",
      "<!-- html 注释 -->", "",
      "块后 ^bid", "",
      "- 项 ^li", "",
      "> [!note] 提示", "> 提示的话 ^cid", "",
      "单独的", "", "^solo", "",
      "码 `%%不是注释%%` 尾。", "",
    ].join("\n"),
    "无.md": "# 无\n\n没有注释。\n",
  };
  const notedDocs = Object.keys(NOTED).map((path, index) => ({ id: `n${index}`, path }));
  const notedBy = Object.fromEntries(notedDocs.map((doc) => [doc.id, doc]));
  const of = (id) => view(NOTED[notedBy[id].path], { name: notedBy[id].path, dialect: { obsidian: true, wikilinks: true } });
  // The worker's light view: its blocks' places, none of their characters' map.
  const light = (made) => ({ ...made, blocks: made.blocks.map(({ at, end, kind, unit, items, start, stop }) => ({ at, end, kind, unit, items, start, stop })) });
  for (const mode of ["full", "light"]) {
    let fulls = 0;
    const reading = createEmbeds({
      docs: () => notedDocs,
      pathOf: (id) => notedBy[id]?.path ?? null,
      isMarkdown: (id) => Boolean(notedBy[id]),
      read: async (id) => (mode === "full" ? { view: of(id) } : { view: light(of(id)), full: () => ((fulls += 1), of(id)) }),
      missingOf: async () => ({ wiki: [], href: [] }),
      address: (value) => value,
    });
    const answer = await reading.answer("n0", ["注", "注#^bid", "注#^li", "注#^cid", "注#^solo", "无", "页#本节"]);
    const html = (inside) => answer.parts[answer.embeds[inside]]?.html ?? "";
    const whole = html("注");
    assert.ok(whole.includes("注释前。") && whole.includes("注释后。") && whole.includes("块后") && whole.includes("提示的话") && whole.includes("单独的"), `${mode}: the note's words: ${whole}`);
    assert.ok(!/这是注释|块注释|html 注释|<!--|\^bid|\^li|\^cid|\^solo/.test(whole), `${mode}: none of its comments, none of its markers: ${whole}`);
    assert.ok(!whole.replace(/<code>[^<]*<\/code>/g, "").includes("%%") && whole.includes("<code>%%不是注释%%</code>"), `${mode}: a comment's marks in inline code kept: ${whole}`);
    assert.equal(html("注#^bid"), "<p>块后</p>", `${mode}: a block embed, its marker none of it`);
    assert.ok(html("注#^li").includes("项") && !html("注#^li").includes("^li"), `${mode}: a list item's`);
    assert.ok(html("注#^cid").includes("提示的话") && !html("注#^cid").includes("^cid"), `${mode}: a callout's`);
    assert.ok(html("注#^solo").includes("单独的") && !html("注#^solo").includes("^solo"), `${mode}: a marker alone on its line: the block before it, the marker none of it: ${html("注#^solo")}`);
    assert.equal(html("无"), "<h1>无</h1>\n<p>没有注释。</p>", `${mode}: a note with none of them as before`);
    if (mode === "light") assert.equal(fulls, 1, "light: the full view asked once, of the note with something to leave out alone");
    // The page's own section shown: the answer says so (its page told as it changes, folder-runtime.mjs embedsTold).
    assert.ok(html("页#本节").includes("本节的话。") && answer.self === true, `${mode}: a section of the page itself shown, said: ${answer.self}`);
    assert.equal((await reading.answer("n0", ["注"])).self, false, "none of the page itself: not said");
  }
}

{
  // pick(): no heading of that name, the big title's own name (the whole note), the footnotes left out of a heading's part.
  const noted = view("# 题\n\n## 甲\n\n话[^1]。\n\n[^1]: 注。\n", { name: "n.md", dialect: { obsidian: true, wikilinks: true } });
  const part = pick(noted, "甲");
  assert.ok(part.nodes.length >= 2 && part.nodes.every((node) => !` ${node.attrs.find((each) => each.name === "class")?.value ?? ""} `.includes(" doc-md-footnotes ")), "a heading's part stops at the footnotes");
  assert.equal(pick(noted, "题").title?.tagName, "h1", "the big title's name: the whole note");
  assert.deepEqual(pick(noted, "乙"), { missing: "section" });
}

{
  // The page's second look: whatever the server answered, nothing that runs reaches the page.
  const { document } = new JSDOM("<!DOCTYPE html><main></main>").window;
  const shown = embedFragment(document, '<p id="x" onclick="a()" contenteditable="true" data-doc-dev data-ge-atom="k" data-ge-missing="">话<a href=" javascript:alert(1)">坏</a><a href="首页.md" onmouseover="b()">好</a><img src="data:text/html,x" srcset="y 2x"><img src="data:image/svg+xml,%3Csvg%3E" data-ge-src="z"></p><script>alert(1)</script><iframe srcdoc="x"></iframe><svg onload="c()"></svg><form action="javascript:d()"><input></form><template><script></script></template>');
  const holder = document.createElement("div");
  holder.append(shown);
  const html = holder.innerHTML;
  assert.ok(!/<script|<iframe|<svg|<form|<input|<template|onclick|onmouseover|onload|javascript:|srcset|contenteditable|\sid=|data-doc-dev|data-ge-atom|data:text/i.test(html), html);
  assert.ok(html.includes('data-ge-missing=""') && html.includes('href="首页.md"') && html.includes('data-ge-src="z"') && html.includes("data:image/svg+xml"), `its own marks and a stand-in picture kept: ${html}`);

  // Where a click stands.
  document.querySelector("main").innerHTML = '<p><span class="doc-md-atom" data-md-kind="embed" data-md-href="另一篇">另一篇<span data-ge-embed="link"></span><div data-ge-embed="body"><div data-ge-embed-from="d2"><p>话 <span data-md-href="首页">首页</span> <a href="x.md">x</a> <b>粗</b></p></div></div></span> <span data-md-href="页面的">页面的</span></p>';
  const at = (selector) => embedLinkAt(document.querySelector(selector));
  assert.deepEqual(at('[data-ge-embed="link"]'), { wiki: "另一篇", from: null }, "its button: the atom's link from the page");
  assert.deepEqual(at('[data-ge-embed-from] [data-md-href]'), { wiki: "首页", from: "d2" }, "a wikilink of the note: from the note");
  assert.equal(at('[data-ge-embed-from] a').from, "d2", "a Markdown link of the note: from the note");
  assert.deepEqual(at("b"), { none: true }, "its words: nothing");
  assert.equal(at('p > [data-md-href="页面的"]'), null, "the page's own link: none of the embed's");
  assert.ok(inEmbed(document.querySelector("b")) && !inEmbed(document.querySelector('[data-md-href="页面的"]')));
  // Opened (its box shown), the atom's own words go nowhere (its button opens it), nor an opened embed's in the note.
  document.querySelector("main").innerHTML = '<p><span class="doc-md-atom" data-md-kind="embed" data-md-href="另一篇" data-ge-embed-open=""><span data-ge-embed="link"></span>另一篇<div data-ge-embed="body"><div data-ge-embed-from="d2"><p><span class="doc-md-atom" data-md-kind="embed" data-md-href="甲" data-ge-embed-open=""><span data-ge-embed="link" id="inner"></span><b id="title">甲</b><div data-ge-embed="body"><div data-ge-embed-from="d3"><p>甲的话</p></div></div></span></p></div></div></span></p>';
  assert.deepEqual(at('[data-md-href="另一篇"]'), { none: true }, "an opened embed's title: nothing");
  assert.deepEqual(at("#title"), { none: true }, "an opened embed's title in the note: nothing");
  assert.deepEqual(at("#inner"), { wiki: "甲", from: "d2" }, "its button: from the note it is in");
  assert.deepEqual(at('[data-md-href="另一篇"] > [data-ge-embed="link"]'), { wiki: "另一篇", from: null }, "the page's button: from the page");
}

// Over a real vault, through the folder's runtime.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const FILES = {
  "首页.md": "# 首页\n\n甲 ![[另一篇]] 乙\n\n![[另一篇#小节]]\n\n![[首页]]\n\n![[资料.pdf]]\n\n![[../外面]]\n\n尾。\n",
  "另一篇.md": "# 另一篇\n\n第一段。\n\n## 小节\n\n小节的话 ![[图.png]]\n",
  "图.png": PNG,
  "资料.pdf": "%PDF-1.4\n%%EOF\n",
  "无关.md": "无关\n",
  "带注释.md": "注释前。 %%这是注释%% 注释后。\n\n<!-- html 注释 -->\n\n块后 ^bid\n",
};
const vault = await openFolder({ files: { ".obsidian/app.json": "{}", ...FILES } });
const plain = await openFolder({ files: FILES });
try {
  const home = vault.idOf("首页.md");
  const other = vault.idOf("另一篇.md");
  const ask = (at, from, insides) => at.get(`/__gallery/folder/embeds?${[`from=${encodeURIComponent(from)}`, ...insides.map((each) => `wiki=${encodeURIComponent(each)}`)].join("&")}`);
  const before = { home: await vault.file("首页.md"), other: await vault.file("另一篇.md") };
  const answer = await ask(vault, home, ["另一篇", "另一篇#小节", "首页", "资料.pdf", "../外面"]);
  assert.equal(answer.status, 200, JSON.stringify(answer));
  assert.equal(answer.body.obsidian, true);
  const part = (inside) => answer.body.parts[answer.body.embeds[inside]];
  assert.equal(part("另一篇").kind, "note");
  assert.ok(part("另一篇").html.includes("第一段。") && part("另一篇").html.includes("小节的话"), JSON.stringify(part("另一篇")));
  const src = new RegExp(`<img src="/~${vault.id}(/__gallery/folder/file/${other}\\?src=%E5%9B%BE\\.png(?:&amp;wiki=1)?)"`).exec(part("另一篇#小节").html);
  assert.ok(src, `the note's picture served from its folder: ${part("另一篇#小节").html}`);
  assert.deepEqual(part("首页"), { kind: "stop", why: "self" });
  const reading = await ask(vault, home, ["带注释", "带注释#^bid"]);
  const readingOf = (inside) => reading.body.parts[reading.body.embeds[inside]]?.html ?? "";
  assert.ok(readingOf("带注释").includes("注释前。") && readingOf("带注释").includes("块后") && !/%%|这是注释|<!--|html 注释|\^bid/.test(readingOf("带注释")), `through the runtime (its view the worker's): as the reading view: ${readingOf("带注释")}`);
  assert.equal(readingOf("带注释#^bid"), "<p>块后</p>", "a block embed through the runtime: its marker none of it");
  assert.equal(answer.body.embeds["资料.pdf"], null, "a PDF: a link");
  assert.equal(answer.body.embeds["../外面"], null, "nothing out of the folder read");
  const pictured = await fetch(`${vault.origin}${src[1].replaceAll("&amp;", "&")}`);
  assert.equal(pictured.status, 200, "its picture's address served");
  assert.equal((await ask(plain, plain.idOf("首页.md"), ["另一篇"])).body.obsidian, false, "a folder that is no vault: none shown, and it says so");
  assert.equal((await ask(plain, plain.idOf("首页.md"), ["另一篇"])).body.embeds["另一篇"], null);
  assert.equal((await ask(vault, "nope", ["另一篇"])).status, 404, "a document not there");
  assert.equal((await ask(vault, home, Array.from({ length: 51 }, (_, index) => `n${index}`))).status, 400, "more than 50 at once refused");
  assert.equal((await ask(vault, home, ["x".repeat(4001)])).status, 400, "one longer than 4000 characters refused");
  assert.deepEqual({ home: await vault.file("首页.md"), other: await vault.file("另一篇.md") }, before, "asked: neither file written");

  // The page told "embeds" as a note it shows changes, not as another file does.
  const stream = await fetch(`${vault.origin}/__gallery/events?slug=${home}`);
  const reader = stream.body.getReader();
  // What the stream said, read on all the while (one read pending at a time); hear() waits for `until` of it.
  let heard = "";
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ done: true }));
      if (done) return;
      heard += new TextDecoder().decode(value);
    }
  })();
  const hear = async (until, wait) => {
    const end = Date.now() + wait;
    while (Date.now() < end) {
      if (until(heard)) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return until(heard);
  };
  await hear((text) => text.includes("retry:"), 3000);
  heard = "";
  await vault.write("无关.md", "无关，改了\n");
  assert.equal(await hear((text) => /data: embeds \d+/.test(text), 1500), false, `another file: not told: ${JSON.stringify(heard)}`);
  heard = "";
  await vault.write("另一篇.md", "# 另一篇\n\n改过的第一段。\n\n## 小节\n\n小节的话\n");
  assert.ok(await hear((text) => /data: embeds \d+/.test(text), 8000), `a note it shows: told: ${JSON.stringify(heard)}`);
  const again = await ask(vault, home, ["另一篇"]);
  assert.ok(again.body.parts[again.body.embeds["另一篇"]].html.includes("改过的第一段。"), "asked again: the note as it is now");
  await reader.cancel().catch(() => {});

  // A page showing a section of its own: told "embeds" as it is written too (the page that shows none of itself never is).
  assert.equal((await ask(vault, other, ["另一篇#小节"])).body.parts.e1?.kind, "note");
  const own = await fetch(`${vault.origin}/__gallery/events?slug=${other}`);
  const ownReader = own.body.getReader();
  let ownHeard = "";
  void (async () => {
    for (;;) {
      const { value, done } = await ownReader.read().catch(() => ({ done: true }));
      if (done) return;
      ownHeard += new TextDecoder().decode(value);
    }
  })();
  const ownHear = async (until, wait) => {
    const end = Date.now() + wait;
    while (Date.now() < end && !until(ownHeard)) await new Promise((resolve) => setTimeout(resolve, 25));
    return until(ownHeard);
  };
  await ownHear((text) => text.includes("retry:"), 3000);
  ownHeard = "";
  await vault.write("另一篇.md", "# 另一篇\n\n改过的第一段。\n\n## 小节\n\n外面改过的小节\n");
  assert.ok(await ownHear((text) => /data: embeds \d+/.test(text), 8000), `a page showing a section of its own: told as it is written: ${JSON.stringify(ownHeard)}`);
  await ownReader.cancel().catch(() => {});

  // The page with its embeds opened (the nodes folder-embeds.mjs puts in the atom), a word typed beside one: only the word written,
  // the atom by its source.
  const page = await openPage(vault, home);
  const atom = page.document.querySelector('.doc-md-atom[data-md-kind="embed"][data-md-href="另一篇"]');
  assert.ok(atom?.hasAttribute("data-ge-atom"), "the embed is an atom of the page");
  atom.setAttribute("data-ge-embed-open", "");
  atom.insertAdjacentHTML("beforeend", '<span data-doc-dev data-ge-embed="link" contenteditable="false"></span><div data-doc-dev data-ge-embed="body" contenteditable="false"><div class="doc-column" data-ge-embed-from="x"><p>第一段。</p></div></div>');
  page.type("甲", "加");
  const done = await page.commit();
  assert.equal(done?.status, 200, JSON.stringify(done));
  assert.equal(await vault.file("首页.md"), FILES["首页.md"].replace("甲 ", "甲加 "), "only the word typed written: the embed by its source, its box none of it");
} finally {
  await vault.close();
  await plain.close();
}

console.log("Checked a vault's embeds of notes: the whole note (its big title, no front matter), a heading's part, a paragraph's and a list item's block, a heading or block not there; the page itself, a note embedding itself, A in B in A, five levels and the sixth stopped, a note too large; several of a name, none, a PDF and a path out of the folder a link; scripts, styles, frames, events, ids, Gallery's marks and javascript: addresses never kept, a picture through the folder's media route, a link leading nowhere marked; the page's second look and where a click stands; the runtime's route over a real vault and a plain folder, too many refused, nothing written, the page told as a note it shows changes and not as another file does; a word typed beside an opened embed written alone; as Obsidian's reading view, none of a note's comments or block ids' markers in its box (a light view's full one asked), a page showing a section of its own told as it is written, an opened embed's title going nowhere.");
