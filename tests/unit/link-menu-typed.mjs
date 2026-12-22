import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { AT, CLOSERS, isEmbed, isWiki, namesFile, namesHeading, namesOf, namesPage, openerOf, readTyped, sameName } from "../../src/editor/page/at-menu/wiki.mjs";
import { FILE_ICONS, fileRows, findHeadings, headingRows, linkFor, lookingRows, matching, readFiles, readHeadings } from "../../src/editor/page/links/pages.mjs";
import { wikiAtom } from "../../src/server/subpage-link.mjs";

// The link menu's reading of what is typed and its questions of the folder (0.5.2: "@" and "[[", src/editor/page/at-menu/,
// docs/editor.md "Links"): what opens it, what "[[" names (#, |, ]]), which page or file a name names whole, the rows of files
// and headings, the addresses it asks (link-files, link-headings, link-for), and the node an answer of the folder makes.

// ---------- what opens it ----------
assert.equal(openerOf("第一段@", "@"), "@");
assert.equal(openerOf("第一段＠", "＠"), "＠", "a full-width @");
assert.equal(openerOf("a@", "b"), null, "only what was typed opens it");
assert.equal(openerOf("x[[", "["), "[[", "the second bracket typed");
assert.equal(openerOf("x[", "["), null, "one bracket is a bracket");
assert.equal(openerOf("x【【", "【"), "【【", "a Chinese input method's brackets");
assert.equal(openerOf("x［［", "［"), "［［", "full width");
assert.equal(openerOf("x[【", "【"), null, "a pair of one kind");
assert.equal(openerOf("x![[", "["), "[[", "outside a vault, ! before it is a character");
assert.equal(openerOf("x![[", "[", { embeds: true }), "![[", "in a vault, an embed");
assert.equal(openerOf("x！【【", "【", { embeds: true }), "！【【", "an input method's ! too");
assert.equal(openerOf("", undefined), null);
assert.ok(AT.has("@") && AT.has("＠"));
assert.deepEqual(CLOSERS, ["]]", "】】", "］］"]);
assert.ok(!isWiki("@") && !isWiki("＠") && isWiki("[[") && isWiki("【【") && isWiki("![["), "[[ reads #, | and ]]");
assert.ok(isEmbed("![[") && isEmbed("！【【") && !isEmbed("[[") && !isEmbed("@"), "an embed's opener is three characters");

// ---------- what "[[" names ----------
assert.deepEqual(readTyped("周报", false), { target: "周报", heading: null, alias: null, closed: false }, "\"@\": all of it");
assert.deepEqual(readTyped("周报#x|y", false), { target: "周报#x|y", heading: null, alias: null, closed: false }, "\"@\" reads no # or |");
assert.deepEqual(readTyped("周报", true), { target: "周报", heading: null, alias: null, closed: false });
assert.deepEqual(readTyped("周报#进展", true), { target: "周报", heading: "进展", alias: null, closed: false });
assert.deepEqual(readTyped("周报#", true), { target: "周报", heading: "", alias: null, closed: false }, "# typed, nothing after it yet");
assert.deepEqual(readTyped("周报|这周", true), { target: "周报", heading: null, alias: "这周", closed: false });
assert.deepEqual(readTyped("周报#进展|这周", true), { target: "周报", heading: "进展", alias: "这周", closed: false });
assert.deepEqual(readTyped("周报|a#b", true), { target: "周报", heading: null, alias: "a#b", closed: false }, "a # in the alias is words");
assert.deepEqual(readTyped("周报]]", true), { target: "周报", heading: null, alias: null, closed: true });
assert.deepEqual(readTyped("周报】】", true), { target: "周报", heading: null, alias: null, closed: true }, "an input method's closer");
assert.deepEqual(readTyped("周报］］", true), { target: "周报", heading: null, alias: null, closed: true });
assert.deepEqual(readTyped("周报]", true), { target: "周报", heading: null, alias: null, closed: false }, "a lone ] on its way to ]] names nothing");
assert.deepEqual(readTyped("周报＃进展｜这周", true), { target: "周报", heading: "进展", alias: "这周", closed: false }, "full-width # and |");
assert.deepEqual(readTyped("#进展]]", true), { target: "", heading: "进展", alias: null, closed: true }, "a heading of this page");
assert.deepEqual(readTyped("]]", true), { target: "", heading: null, alias: null, closed: true });

// ---------- which page or file a name names whole ----------
assert.ok(sameName("ＡBC ", "abc") === false && sameName("Abc ", "abc") && !sameName("", ""), "no case, no spaces round it; nothing names nothing");
assert.ok(sameName("e\u0301", "\u00e9"), "Unicode's one form");
assert.deepEqual(namesOf("../笔记/%E5%91%A8%E6%8A%A5.md#x"), { path: "笔记/周报.md", name: "周报.md", stem: "周报" });
const weekly = { slug: "a1", title: "本周周报", href: "笔记/weekly.md" };
assert.ok(namesPage(weekly, "本周周报") && namesPage(weekly, "weekly") && namesPage(weekly, "weekly.md") && namesPage(weekly, "笔记/weekly") && namesPage(weekly, "笔记/weekly.md"), "its title, its name, its path");
assert.ok(!namesPage(weekly, "周报") && !namesPage(weekly, "") && !namesPage(weekly, "week"), "not a part of one");
assert.ok(namesPage({ title: "方案", href: "方案.html" }, "方案.html"), "a Gallery document's name with its .html");
assert.ok(namesFile({ name: "资料.pdf", path: "资料/资料.pdf" }, "资料.PDF") && namesFile({ name: "资料.pdf", path: "资料/资料.pdf" }, "资料/资料.pdf") && !namesFile({ name: "资料.pdf", path: "资料.pdf" }, "资料"), "a file by its whole name or path");
assert.ok(namesHeading({ text: "本周进展" }, " 本周进展 ") && !namesHeading({ text: "本周进展" }, "进展"));

// ---------- the rows ----------
const items = ["周报汇总", "技术周报", "周 报", "无关"].map((text) => ({ text }));
assert.deepEqual(matching(items, "周报", (each) => each.text, 10).map(({ text }) => text), ["周报汇总", "技术周报", "周 报"], "findPages's ranks");
assert.deepEqual(matching(items, "", (each) => each.text, 2).map(({ text }) => text), ["周报汇总", "技术周报"], "no words: the first");
assert.deepEqual(findHeadings([{ text: "背景", level: 2 }, { text: "本周进展", level: 2 }, { text: "进展回顾", level: 3 }], "进展").map(({ text }) => text), ["进展回顾", "本周进展"]);
const files = [{ name: "资料.pdf", path: "资料.pdf", dir: "", kind: "pdf", href: "资料.pdf" }, { name: "图.png", path: "图片/图.png", dir: "图片", kind: "picture", href: "图片/图.png" }, { name: "x.bin", path: "x.bin", dir: "", kind: "unknown", href: "x.bin" }];
let chosen = null;
const rows = fileRows(files, (file) => { chosen = file; });
assert.deepEqual(rows.map(({ label, hint }) => [label, hint]), [["资料.pdf", null], ["图.png", "图片"], ["x.bin", null]], "its whole name, in gray its folder");
assert.equal(rows[0].icon, FILE_ICONS.pdf);
assert.equal(rows[1].icon, FILE_ICONS.picture);
assert.equal(rows[2].icon, FILE_ICONS.other, "a kind of no icon of its own: a file's");
rows[1].run();
assert.equal(chosen, files[1]);
for (const kind of ["picture", "pdf", "media", "data", "text", "web", "other"]) assert.match(FILE_ICONS[kind], /^<svg viewBox="0 0 20 20"/, `${kind}'s icon on the menu's 20px`);
const headRows = headingRows([{ text: "进展", level: 2 }, { text: "很深", level: 9 }], "周报", () => {});
assert.deepEqual(headRows.map(({ label, hint }) => [label, hint]), [["进展", "周报"], ["很深", "周报"]]);
assert.ok(headRows[1].icon.includes("<svg"), "a level past 6 drawn as 6");
assert.deepEqual(lookingRows(false), []);
assert.equal(lookingRows(true)[0].disabled, true, "still looking: grey, never chosen");

// ---------- the questions ----------
const realLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
const realFetch = globalThis.fetch;
const asked = [];
let reply = () => ({ status: 404, body: { ok: false, reason: "route" } });
globalThis.fetch = async (url, options = {}) => {
  asked.push({ url: String(url), cache: options.cache, signal: options.signal ?? null });
  const { status, body } = reply(String(url));
  return { ok: status >= 200 && status < 300, status, json: async () => body };
};
const own = { slug: "k3m5n7p9q2r4s6t8v1w3x5y7za", title: "周报" };
try {
  globalThis.location = new URL("http://127.0.0.1:4173/generated/below.html");
  assert.equal(await readFiles(own, "资料"), null, "a page of no folder asks nothing");
  assert.equal(await linkFor(own, { to: "x" }), null);
  assert.equal(asked.length, 0);

  const project = `fp-${"a".repeat(26)}`;
  globalThis.location = new URL(`http://127.0.0.1:4173/~${project}/generated/below.html`);
  assert.equal(await readFiles(own, "  "), null, "no words, no question");
  assert.equal(await readFiles(own, "资料"), null, "a route not served (its stub): nothing");
  const files1 = new URL(asked.at(-1).url, "http://127.0.0.1:4173");
  assert.equal(files1.pathname, `/~${project}/__gallery/folder/link-files`, "on this page's folder");
  assert.deepEqual(Object.fromEntries(files1.searchParams), { from: own.slug, q: "资料", limit: "4" });
  assert.equal(asked.at(-1).cache, "no-store");

  reply = () => ({ status: 200, body: { ok: true, files: [...files, { name: "", href: "x" }, { name: "y", path: "y" }], pending: true, more: false } });
  const read = await readFiles(own, "资料", { limit: 10 });
  assert.deepEqual(read.files.map(({ name }) => name), ["资料.pdf", "图.png", "x.bin"], "files with a name, a path and a reference");
  assert.equal(read.pending, true);
  reply = () => ({ status: 200, body: { ok: true, items: files, pending: false } });
  assert.equal((await readFiles(own, "资料")).files.length, 3, "an answer's `items` read as its files");
  assert.equal((await readFiles(own, "资料", { limit: 2 })).files.length, 2, "at most its limit");

  reply = () => ({ status: 200, body: { ok: true, headings: [{ text: "进展", level: 2, anchor: "进展" }, { text: "块", level: 1, block: "ab12cd34" }, { text: "", level: 1, anchor: "x" }, { text: "没有锚", level: 1 }] } });
  assert.deepEqual(await readHeadings(own, "a1"), [{ text: "进展", level: 2, anchor: "进展" }, { text: "块", level: 1, block: "ab12cd34" }], "a heading with words and its anchor or block");
  assert.deepEqual(Object.fromEntries(new URL(asked.at(-1).url, "http://127.0.0.1:4173").searchParams), { from: own.slug, to: "a1" });
  assert.equal(await readHeadings(own, null), null);

  reply = () => ({ status: 200, body: { ok: true, wiki: { inside: "周报" }, atom: "<span></span>" } });
  const answer = await linkFor(own, { to: "a1", section: "进展", alias: "这周", embedded: true, inCell: true });
  assert.equal(answer.wiki.inside, "周报");
  assert.deepEqual(Object.fromEntries(new URL(asked.at(-1).url, "http://127.0.0.1:4173").searchParams), { from: own.slug, to: "a1", heading: "进展", alias: "这周", embed: "1", cell: "1" }, "what it names and how");
  await linkFor(own, { path: "资料/资料.pdf", alias: null, embed: false });
  assert.deepEqual(Object.fromEntries(new URL(asked.at(-1).url, "http://127.0.0.1:4173").searchParams), { from: own.slug, path: "资料/资料.pdf" }, "nothing of what is not asked");
  await linkFor(own, { name: "新笔记" });
  assert.deepEqual(Object.fromEntries(new URL(asked.at(-1).url, "http://127.0.0.1:4173").searchParams), { from: own.slug, name: "新笔记" }, "a note not there yet by its words");
  assert.equal(await linkFor(own, {}), null, "nothing named: no question");
  reply = () => ({ status: 200, body: { ok: false, reason: "missing" } });
  assert.equal(await linkFor(own, { to: "gone" }), null, "a refusal is no answer");
  globalThis.fetch = async () => { throw new Error("away"); };
  assert.equal(await readHeadings(own, "a1"), null, "the server away: none");
} finally {
  globalThis.fetch = realFetch;
  if (realLocation) Object.defineProperty(globalThis, "location", realLocation);
  else delete globalThis.location;
}

// ---------- the node of an answer ----------
const { window } = new JSDOM("<!DOCTYPE html><html><body><main><p>x</p></main></body></html>");
const { linkNode, markdownMention, subpageNode } = await import("../../src/editor/page/links/subpage.mjs");
const { atomSource } = await import("../../src/editor/page/core.mjs");
const doc = window.document;
const link = linkNode(doc, { link: { href: "资料.pdf", words: "资料.pdf" } });
assert.equal(link.outerHTML, '<a href="资料.pdf">资料.pdf</a>', "a plain link");
assert.equal(linkNode(doc, { link: { href: "", words: "x" } }), null);
// A Markdown page's page block: its words escaped whole in its source (the view reads ">" back as &gt;, which the writer compares).
const mention = linkNode(doc, { mention: { href: "周报.md#计划", words: "周报 > 计划" } });
assert.equal(atomSource(mention), '<a class="doc-link-mention" href="周报.md#计划"><span class="doc-link-mention-icon"></span>周报 &gt; 计划</a>', "its source as the view draws it");
assert.equal(mention.localName, "a");
assert.equal(mention.getAttribute("href"), "周报.md#计划");
assert.equal(mention.textContent, "周报 > 计划");
assert.equal(mention.getAttribute("contenteditable"), "false");
assert.equal(atomSource(markdownMention(doc, "a&b.md", "x<y & z")), '<a class="doc-link-mention" href="a&amp;b.md"><span class="doc-link-mention-icon"></span>x&lt;y &amp; z</a>');
assert.equal(subpageNode(doc, { href: "周报/会议%20记录.md" }, "会议 记录").outerHTML, '<a href="周报/会议%20记录.md">会议 记录</a>', "a subpage's Markdown link as before");
for (const spec of [{ inside: "周报" }, { inside: "周报#进展", alias: "这周" }, { inside: "资料.pdf" }, { inside: "周报", embed: true }, { inside: "a & b", alias: "x<y" }]) {
  const atom = wikiAtom(spec);
  assert.ok(atom, `the view draws ${JSON.stringify(spec)}`);
  const chip = linkNode(doc, { wiki: spec, atom });
  const template = doc.createElement("template");
  template.innerHTML = atom;
  const view = template.content.firstElementChild;
  assert.equal(chip.getAttribute("contenteditable"), "false", "a whole of the text");
  assert.equal(atomSource(chip), atom, "written back as the view's very atom");
  for (const name of ["class", "data-md-kind", "data-md", "data-md-href"]) assert.equal(chip.getAttribute(name), view.getAttribute(name), `${name} as the view has it`);
  assert.equal(chip.innerHTML, view.innerHTML, "its words as the view shows them");
}
assert.equal(linkNode(doc, { wiki: { inside: "x" }, atom: '<span class="doc-md-atom" data-md-kind="tag">x</span>' }), null, "an atom of no wikilink or embed");
assert.equal(linkNode(doc, { wiki: { inside: "x" }, atom: '<b>x</b>' }), null);
assert.equal(linkNode(doc, { wiki: { inside: "x" }, atom: null }), null, "no atom (the view reads it back otherwise): none");
assert.equal(linkNode(doc, {}), null);
const old = subpageNode(doc, { wiki: "读书 笔记", atom: wikiAtom("读书 笔记") }, "读书 笔记");
assert.equal(old.getAttribute("data-md-href"), "读书 笔记", "a vault's subpage as before");
assert.equal(old.textContent, "读书 笔记");

window.close();
console.log("link-menu-typed: ok");
