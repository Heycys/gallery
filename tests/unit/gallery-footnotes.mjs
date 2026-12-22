import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { captureLayout, newAtom, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { htmlFormat } from "../../src/editor/formats.mjs";
import { view as markdownView } from "../../src/formats/markdown/index.mjs";
import { footnotesOf } from "../../src/formats/markdown/notes.mjs";
import { parseTree } from "../../src/formats/markdown/parse.mjs";
import { withNeededKitTags } from "../../src/render/assets.mjs";
import { footnoteFixes, footnotesOfTree, withFootnoteNumbers } from "../../src/render/footnotes.mjs";
import { parseReport } from "../../src/render/report-tree.mjs";
import { footnotesIn, numberRules, numbered } from "../../src/shared/footnote-numbers.mjs";
import { folderKey } from "../../src/shared/folders.mjs";
import { removedAtExit } from "./workspace-env.mjs";
import { removeUnit } from "./page-harness.mjs";

// A Gallery document's footnotes (docs/components/footnote.md; docs/editor.md "Footnotes"; the user's 2026-12-14: 脚注注册为
// 一个内置的组件块): the Markdown page's markup in a Gallery document, committed by the same engine, the area written before the
// detail cards; a reference and its footnote deleted together; a reference an Agent wrote without data-md committed as any;
// gallery check's four lines for the Agent; gallery read's [^label] and each footnote's number; the numbers of the shared rule
// (src/shared/footnote-numbers.mjs) the same as a Markdown file's (src/formats/markdown/notes.mjs), on the page's DOM and on
// the server's parsed tree; and the page the server makes where no script of the editor's runs (an export): the numbers, each
// reference a link to its footnote with its first paragraph's words for a title, each footnote an id and ↩ back.

const seal = (source) => hashOf(`test:${source}`);
const hash8 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 8);
const hash16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const repo = path.resolve(import.meta.dirname, "../..");
const bin = path.join(repo, "src/cli/bin.mjs");
const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-footnotes-")));

const doc = (body, { dialog = "" } = {}) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gallery:format" content="1">
<title>脚注</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">脚注</h1></header>
${body}${dialog}</main>
</body>
</html>
`;
const CARD = `  <dialog id="card" class="doc-dialog"><div class="doc-dialog-panel"><div class="doc-dialog-content"><h3>卡片</h3><p>卡片的字。</p></div></div></dialog>\n`;
const ref = (label) => `<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="${label}"><sup>${label}</sup></span>`;
// An Agent's document: references without data-md, the area before the detail card.
const AGENT = doc(`  <p>正文${ref("b")}，又一个${ref("a")}。</p>
  <p>第二段${ref("b")}。</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="a"><p>甲的字。</p></div>
    <div class="doc-md-footnote" data-md-footnote="b"><p>乙的第一段，"引号" &amp; 字。</p><ul><li>乙的列表</li></ul></div>
    <div class="doc-md-footnote" data-md-footnote="c"><p>没有人引用的一条。</p></div>
  </section>
`, { dialog: CARD });

// ---------- a page on a Gallery document's view, its commits written by the HTML format ----------
let last = null;
function studio(file) {
  last?.window?.close();
  const format = htmlFormat({ finish: withNeededKitTags });
  const state = { file, format };
  last = state;
  state.reopen = () => {
    state.view = format.view(state.file);
    const { html, map } = instrument(state.view.text);
    state.window?.close();
    state.window = new JSDOM(html).window;
    const { document } = state.window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    Object.assign(state, { document, map, baselines });
    state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    state.opening = state.view.text;
    return state;
  };
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const written = format.put(state.file, state.view, receipt.text);
    state.last = { receipt, written };
    if (!written.refused) {
      state.file = written.file;
      state.view = format.view(written.file);
      state.commits.apply(built.pending, receipt);
      state.opening = state.view.text;
    }
    return state.last;
  };
  state.hosts = () => [...state.document.querySelectorAll("[data-ge-block]")];
  state.host = (words) => state.hosts().find((node) => node.textContent === words) ?? state.hosts().find((node) => node.textContent.includes(words));
  state.note = (label) => state.document.querySelector(`.doc-md-footnote[data-md-footnote="${label}"]`);
  return state.reopen();
}
const mainOf = (text) => text.slice(text.indexOf("<main"), text.indexOf("</main>"));
const statuses = (out) => (out.receipt.texts ?? []).map((text) => text.status);

// A reference as the page makes one (footnote/page.mjs addNote): its label in a <sup>, data-md its hash.
const reference = (s, label) => {
  const sup = s.document.createElement("sup");
  sup.textContent = label;
  const chip = newAtom(s.document, `<span class="doc-md-atom" data-md-kind="footnote" data-md="${hash8(`[^${label}]`)}" data-md-fn="${label}"><sup>${label}</sup></span>`, [sup]);
  chip.className = "doc-md-atom";
  for (const [name, value] of [["data-md-kind", "footnote"], ["data-md", hash8(`[^${label}]`)], ["data-md-fn", label]]) chip.setAttribute(name, value);
  return chip;
};
const container = (s, tag, cls, kind, extra = []) => {
  const node = s.document.createElement(tag);
  node.className = cls;
  for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", kind], ["data-ge-unit-kind", kind], ["data-ge-box", ""], ["data-ge-box-kind", kind], ["data-ge-pure", ""], ...extra]) node.setAttribute(name, value);
  return node;
};
const newNote = (s, label, words) => {
  const note = container(s, "div", "doc-md-footnote", "mdFootnote", [["data-md-footnote", label]]);
  const p = newHost(s.document, "paragraph");
  p.textContent = words;
  note.append(p);
  return note;
};

// ---------- commits ----------
{
  // The first footnote of a document with a detail card: the reference after the words, the area made after the page's last
  // block and before the card (as the page puts it), its footnote's words written.
  const s = studio(doc(`  <p>第一段。</p>\n  <p>最后一段。</p>\n`, { dialog: CARD }));
  const host = s.host("第一段");
  host.firstChild.data = "第一段";
  host.append(reference(s, "1"), s.document.createTextNode("。"));
  const area = container(s, "section", "doc-md-footnotes", "mdFootnotes");
  area.append(newNote(s, "1", "脚注的字。"));
  s.document.querySelector("main > dialog").before(area);
  const out = s.commit();
  assert.ok(out && !out.written.refused, "the first footnote is written");
  assert.ok(!statuses(out).includes("refused"), `nothing refused: ${statuses(out)}`);
  const main = mainOf(out.written.file);
  assert.match(main, new RegExp(`<p[^>]*>第一段<span class="doc-md-atom" data-md-kind="footnote" data-md="${hash8("[^1]")}" data-md-fn="1"><sup>1</sup></span>。</p>`), "the reference after the words, with its hash and label");
  assert.match(main, /<section class="doc-md-footnotes"[^>]*>\s*<div class="doc-md-footnote" data-md-footnote="1"[^>]*>\s*<p[^>]*>脚注的字。<\/p>\s*<\/div>\s*<\/section>/, "the area holding the footnote and its words");
  assert.ok(main.indexOf("最后一段") < main.indexOf("doc-md-footnotes") && main.indexOf("doc-md-footnotes") < main.indexOf("<dialog"), "the area after the last block and before the detail card");
  assert.deepEqual(footnoteFixes(parseReport(out.written.file)), [], "gallery check says nothing of it");
}
{
  // An Agent's reference without data-md is a reference like any: its paragraph edited and committed, the reference kept as
  // written; the footnote's words edited; the area stays before the detail card.
  const s = studio(AGENT);
  const host = s.host("第二段");
  host.firstChild.data = "改过的第二段";
  s.host("甲的字").firstChild.data = "改过的甲。";
  const out = s.commit();
  assert.ok(out && !out.written.refused && !statuses(out).includes("refused"), `committed: ${statuses(out)}`);
  const main = mainOf(out.written.file);
  assert.ok(main.includes(`改过的第二段${ref("b")}。`), "the reference an Agent wrote kept as it was");
  assert.match(main, /data-md-footnote="a"[^>]*><p[^>]*>改过的甲。<\/p><\/div>/, "the footnote's words written where they are");
  assert.ok(main.indexOf("doc-md-footnotes") < main.indexOf("<dialog"), "the area still before the card");
}
{
  // A footnote and its only reference deleted together (Backspace after the reference: footnote/page.mjs): both out of the
  // file; the other footnotes and the card as they were.
  const s = studio(AGENT);
  removeUnit(s.note("a"));
  s.host("又一个").querySelector('[data-md-fn="a"]').remove();
  const out = s.commit();
  assert.ok(out && !out.written.refused && !statuses(out).includes("refused"), `deleted: ${statuses(out)}`);
  const main = mainOf(out.written.file);
  assert.ok(!main.includes('data-md-fn="a"') && !main.includes('data-md-footnote="a"') && !main.includes("甲的字"), "the reference and its footnote both gone");
  assert.ok(main.includes('data-md-footnote="b"') && main.includes("乙的列表") && main.includes('data-md-footnote="c"') && main.includes("卡片的字"), "the rest kept");
}
{
  // ... and put back by one Ctrl+Z: the file has the reference no more, yet the page writes it back as it was, without data-md
  // (the skill's markup: registry.mjs `atoms`, the footnote's reference with or without its hash), its footnote with it;
  // nothing refused, held or locked (it was: the paragraph held, 这一处的内容文档存不下).
  const s = studio(doc(`  <p>正文有一个脚注，后面的字。</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="b"><p>乙的脚注。</p></div>
  </section>
`, { dialog: CARD }));
  const host = s.host("正文有一个脚注");
  const sup = s.document.createElement("sup");
  sup.textContent = "a";
  const chip = newAtom(s.document, ref("a"), [sup]);
  chip.className = "doc-md-atom";
  for (const [name, value] of [["data-md-kind", "footnote"], ["data-md-fn", "a"]]) chip.setAttribute(name, value);
  host.firstChild.data = "正文有一个脚注";
  host.append(chip, s.document.createTextNode("，后面的字。"));
  s.note("b").before(newNote(s, "a", "甲的脚注。"));
  const out = s.commit();
  assert.ok(out && !out.written.refused, "written");
  assert.deepEqual(statuses(out).filter((status) => status !== "ok" && status !== "applied"), [], `the paragraph not held: ${JSON.stringify(out.receipt.texts)}`);
  const main = mainOf(out.written.file);
  assert.ok(main.includes(`正文有一个脚注${ref("a")}，后面的字。`), `the Agent's reference written back as it was: ${main}`);
  assert.match(main, /data-md-footnote="a"[^>]*>\s*<p[^>]*>甲的脚注。<\/p>/, "its footnote with it");
  // Only a reference of that markup: another element of the document's own the file has no more stays refused.
  const t2 = studio(doc(`  <p>正文有一个标记，后面的字。</p>\n`));
  const other = t2.host("正文有一个标记");
  other.firstChild.data = "正文有一个标记";
  const own = newAtom(t2.document, `<span class="tag-x" data-x="1">标</span>`, [t2.document.createTextNode("标")]);
  other.append(own, t2.document.createTextNode("，后面的字。"));
  const refused = t2.commit();
  assert.ok(!refused || refused.written.refused || !mainOf(refused.written.file).includes("tag-x"), "an element of the document's own the file has not is not written");
}

// ---------- gallery check ----------
{
  const tree = parseReport(doc(`  <p>正文${ref("1")}，${ref("9")}，再一次${ref("9")}。</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="1"><p>一。</p></div>
    <div class="doc-md-footnote" data-md-footnote="1"><p>又一个一。</p></div>
  </section>
  <p>区后面的一段。</p>
  <div class="doc-md-footnote" data-md-footnote="x"><p>区外的。</p></div>
`, { dialog: CARD }));
  const fixes = footnoteFixes(tree);
  assert.equal(fixes.length, 4, fixes.join("\n"));
  assert.match(fixes[0], /^line \d+: the footnote reference \[\^9\] names no footnote: write <div class="doc-md-footnote" data-md-footnote="9">/, "a reference to no footnote, said once for its label");
  assert.match(fixes[1], /^line \d+: a second footnote "1" \(the first on line \d+\): .*give this one a label of its own/, "a label two footnotes have");
  assert.match(fixes[2], /^line \d+: the footnote "x" stands outside the footnotes' area: move it into <section class="doc-md-footnotes"> \(line \d+\)/, "a footnote outside the area");
  assert.match(fixes[3], /^line \d+: the footnotes' area is not the page's last block: <p> \(line \d+\) and 1 more after it; move those before the area \(only the detail cards, <dialog>, stand after it\)/, "blocks after the area, the card not counted");
  // The detail cards after the area count for nothing; a page of no footnote says nothing.
  assert.deepEqual(footnoteFixes(parseReport(AGENT)), [], "the Agent's document is fine");
  assert.deepEqual(footnoteFixes(parseReport(doc("  <p>没有脚注。</p>\n"))), [], "no footnotes, nothing said");
  // Through the command: each a "fix" line to act on, the document still passing.
  const bad = path.join(temporary, "bad.html");
  fs.writeFileSync(bad, doc(`  <p>正文${ref("9")}。</p>\n  <section class="doc-md-footnotes">\n    <div class="doc-md-footnote" data-md-footnote="1"><p>一。</p></div>\n  </section>\n  <p>后面。</p>\n`));
  const checked = spawnSync(process.execPath, [bin, "check", bad], { cwd: temporary, env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" }, encoding: "utf8", timeout: 180_000 });
  const said = `${checked.stdout}${checked.stderr}`;
  assert.equal(checked.status, 0, said);
  assert.match(said, /fix [^\n]*bad\.html: line 12: the footnote reference \[\^9\] names no footnote/, "the command names the reference to no footnote");
  assert.match(said, /fix [^\n]*bad\.html: line 13: the footnotes' area is not the page's last block/, "and the block after the area");
  // What the check looked at of a file in no folder, kept in the system's temporary folder by its path (src/cli/gallery-file.mjs
  // lookAtFiles): taken away with the rest of the test's.
  const looks = path.join(os.tmpdir(), "gallery-look");
  fs.rmSync(path.join(looks, hash16(folderKey(fs.realpathSync.native(bad)))), { recursive: true, force: true });
  try {
    fs.rmdirSync(looks); // its folder too, when nothing else is in it
  } catch {}
}

// ---------- gallery read ----------
{
  const file = path.join(temporary, "read.html");
  fs.writeFileSync(file, AGENT);
  const read = spawnSync(process.execPath, [bin, "read", file], { cwd: temporary, env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" }, encoding: "utf8", timeout: 180_000 });
  assert.equal(read.status, 0, read.stderr);
  assert.match(read.stdout, /正文\[\^b\]，又一个\[\^a\]。/, "a reference reads as its label, as Markdown writes it");
  assert.ok(!read.stdout.includes("doc-md-atom"), "no reference's markup");
  assert.match(read.stdout, /脚注 \[\^b\]，显示为 1/, "a footnote's label and its number (the body's first reference)");
  assert.match(read.stdout, /脚注 \[\^a\]，显示为 2/, "the second");
  assert.match(read.stdout, /脚注 \[\^c\]，没有被引用/, "one no one refers to");
  // GitHub's footnotes as it renders them (a <section> of a class of its own, no box of blocks): its words and its HTML, never
  // an empty 分区.
  const github = path.join(temporary, "github.html");
  fs.writeFileSync(github, doc(`  <p>正文<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref>1</a></sup>。</p>
  <section data-footnotes class="footnotes"><h2 class="sr-only" id="footnote-label">Footnotes</h2>
  <ol><li id="user-content-fn-1"><p>脚注的话。 <a href="#user-content-fnref-1" data-footnote-backref class="data-footnote-backref">↩</a></p></li></ol>
  </section>
`));
  const shown = spawnSync(process.execPath, [bin, "read", github], { cwd: temporary, env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" }, encoding: "utf8", timeout: 180_000 });
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /┌─ 分区 \{data-footnotes \.footnotes\} · 里面不是块\n[^\n]*文字：Footnotes · 脚注的话。/, "its words");
  assert.ok(shown.stdout.includes('<li id="user-content-fn-1"><p>脚注的话。'), "its HTML as the file has it");
}

// ---------- the numbers: the shared rule as a Markdown file's ----------
{
  const files = [
    ...["01-footnotes.md", "02-footnote-missing.md", "03-inline-footnote.md"].map((name) => fs.readFileSync(path.join(repo, "tests/fixtures/markdown-lossless/features", name), "utf8")),
    "Body[^z] and[^a][^z].\n\n[^a]: Alpha[^b].\n\n[^b]: Beta[^a] and[^c].\n\n[^c]: Gamma.\n\n[^z]: Zed.\n\n[^lone]: Lone.\n\n[^a]: Again.\n",
    "> A quote[^q].\n\n- an item[^i]\n\n[^i]: Item.\n[^q]: Quote.\n",
  ];
  for (const md of files) {
    const expected = footnotesOf(parseTree(md)).numbers;
    const shown = markdownView(md, { doc: "abcd1234", name: "n.md" }).text;
    const dom = new JSDOM(shown).window.document;
    const onPage = footnotesIn(dom.querySelector("main"));
    assert.deepEqual([...onPage.numbers], [...expected], `the page's numbers as notes.mjs's: ${md.slice(0, 30)}`);
    const onServer = footnotesOfTree(parseReport(shown));
    assert.deepEqual([...onServer.numbers], [...expected], `the server's numbers as notes.mjs's: ${md.slice(0, 30)}`);
    assert.deepEqual(onServer.rest, onPage.rest, "the same numbered by no one");
  }
  // The rule itself: the body first, then the footnotes in their numbers' order; a repeated footnote's first counts.
  const { numbers, order, rest, first } = numbered({
    notes: ["a", "b", "c", "a", "d"],
    references: [{ id: "b", within: null }, { id: "x", within: null }, { id: "c", within: "b" }, { id: "b", within: null }, { id: "a", within: "c" }],
  });
  assert.deepEqual([...numbers], [["b", 1], ["c", 2], ["a", 3]]);
  assert.deepEqual(order, ["b", "c", "a"]);
  assert.deepEqual(rest, ["d"]);
  assert.deepEqual([...first], [["b", 0], ["c", 2], ["a", 4]]);
  // The sheet: a reference's number, a footnote's number and place, one no one refers to last with its dash.
  const rules = numberRules({ numbers, rest }, { unreferred: "没有被引用" });
  assert.ok(rules.includes('.doc-md-atom[data-md-kind="footnote"][data-md-fn][data-md-fn="b"]::before{content:"1"}'));
  assert.ok(rules.includes('.doc-md-footnote[data-md-footnote="a"]::before{content:"3."}'));
  assert.ok(rules.some((rule) => rule.startsWith('.doc-md-footnote[data-md-footnote="d"]{order:100000}')));
  assert.ok(rules.some((rule) => rule.includes('[data-md-footnote="d"]>p:last-child::after{content:"没有被引用"')));
}

// ---------- the page no script numbers: an export ----------
{
  const page = withFootnoteNumbers(AGENT);
  const style = /<style data-gallery-footnotes>([\s\S]*?)<\/style>/.exec(page)?.[1] ?? "";
  assert.ok(page.indexOf("<style data-gallery-footnotes>") < page.indexOf("</head>"), "the sheet in the head");
  assert.ok(style.includes('[data-md-fn="b"]::before{content:"1"}') && style.includes('[data-md-fn="a"]::before{content:"2"}'), "each reference's number");
  assert.ok(style.includes('.doc-md-footnote[data-md-footnote="b"]{order:1}') && style.includes('.doc-md-footnote[data-md-footnote="b"]::before{content:"1."}'), "each footnote's number and place");
  assert.ok(style.includes('[data-md-footnote="c"]>p:last-child::after{content:"没有被引用"'), "没有被引用 in the page's language");
  const dom = new JSDOM(page).window.document;
  const links = [...dom.querySelectorAll("a[data-gallery-fn]")];
  assert.deepEqual(links.map((link) => link.getAttribute("href")), ["#doc-fn-1", "#doc-fn-2", "#doc-fn-1"], "each reference a link to its footnote");
  assert.ok(links.every((link) => link.firstElementChild.matches('.doc-md-atom[data-md-kind="footnote"]')), "around the reference");
  assert.equal(dom.querySelector('[data-md-fn="b"]').getAttribute("title"), '乙的第一段，"引号" & 字。', "its first paragraph's words under the pointer");
  assert.equal(dom.querySelector('[data-md-fn="b"]').id, "doc-fnref-1", "the reference counted first an id");
  assert.equal(dom.querySelector('[data-md-footnote="b"]').id, "doc-fn-1");
  assert.equal(dom.querySelector('[data-md-footnote="a"]').id, "doc-fn-2");
  assert.equal(dom.querySelector('[data-md-footnote="c"]').id, "doc-fn-x1", "one no one refers to an id too");
  const backs = [...dom.querySelectorAll("a[data-gallery-fn-back]")];
  assert.deepEqual(backs.map((back) => [back.closest(".doc-md-footnote").getAttribute("data-md-footnote"), back.getAttribute("href"), back.textContent]), [["a", "#doc-fnref-2", ""], ["b", "#doc-fnref-1", ""]], "↩ back from each numbered footnote, no words of its own");
  assert.equal(backs[0].getAttribute("aria-label"), "回到正文");
  assert.equal(dom.querySelector('[data-md-footnote="a"] > p').lastElementChild, backs[0], "after its last paragraph's words");
  assert.ok(style.includes('a[data-gallery-fn-back]::after{content:"\\21A9\\FE0E"}'), "↩ drawn by its ::after");
  // The document's own text otherwise untouched: taking out what was put in gives it back byte for byte.
  const undone = page.replace(/\n  <style data-gallery-footnotes>[\s\S]*?<\/style>\n/, "").replace(/<a href="#[^"]*" data-gallery-fn>|<\/a>(?=[，。])/g, "").replace(/ id="doc-fn(?:ref)?-[^"]*"| title="[^"]*"/g, "").replace(/<a href="#[^"]*" data-gallery-fn-back aria-label="[^"]*"><\/a>/g, "");
  assert.equal(undone, AGENT, "nothing else of the document changed");
  // A label holding "</style>" (a Markdown file's: GitHub takes any label with no space or bracket), through the Markdown
  // view: the sheet ends where it ends (the label's "<" written \3C in it), so no rule of it is the page's words and each
  // still numbers the reference and its footnote (an export, 历史版本 and a read-only page share this sheet).
  const angled = withFootnoteNumbers(markdownView("正文[^a</style><b>x</b>]。\n\n[^a</style><b>x</b>]: 脚注。\n", { doc: "abcd1234", name: "n.md" }).text);
  const angledDom = new JSDOM(angled).window.document;
  const angledSheet = angledDom.querySelector("style[data-gallery-footnotes]")?.textContent ?? "";
  assert.ok(!angledSheet.includes("<") && angledSheet.includes("@media print{a[data-gallery-fn-back]{display:none}}"), `the sheet whole, no "<" in it: ${angledSheet}`);
  assert.equal(angledDom.querySelectorAll("b").length, 0, "nothing of the sheet made the page's markup");
  assert.ok(!angledDom.body.textContent.includes("{content"), "nothing of the sheet the page's words");
  const escaped = "a\\3C /style>\\3C b>x\\3C /b>"; // the label as the sheet writes it
  assert.ok(angledSheet.includes(`[data-md-fn="${escaped}"]::before{content:"1"}`) && angledSheet.includes(`.doc-md-footnote[data-md-footnote="${escaped}"]::before{content:"1."}`), "its reference's number and its footnote's");
  assert.equal(angledDom.querySelector(`.doc-md-atom[data-md-fn="${escaped}"]`)?.getAttribute("data-md-fn"), "a</style><b>x</b>", "the escaped selector names the reference");
  assert.equal(angledDom.querySelector(`.doc-md-footnote[data-md-footnote="${escaped}"]`)?.getAttribute("data-md-footnote"), "a</style><b>x</b>", "and the footnote");
  assert.equal(angledDom.querySelector("a[data-gallery-fn]")?.getAttribute("href"), "#doc-fn-1", "the reference a link to its footnote");
  // English words for a page in another language; a page of no footnote as it was.
  const english = withFootnoteNumbers(AGENT.replace('lang="zh-CN"', 'lang="en"'));
  assert.ok(english.includes('aria-label="Back to the text"') && english.includes('content:"Not referenced"'), "the page's language");
  const plain = doc("  <p>没有脚注。</p>\n");
  assert.equal(withFootnoteNumbers(plain), plain);
  // An id a footnote already has kept; a fresh one never one the page has.
  const owned = withFootnoteNumbers(AGENT.replace('data-md-footnote="a"', 'data-md-footnote="a" id="mine"').replace("<p>第二段", '<p id="doc-fn-1">第二段'));
  const ownedDom = new JSDOM(owned).window.document;
  assert.equal(ownedDom.querySelector('[data-md-footnote="a"]').id, "mine");
  assert.equal(ownedDom.querySelector('[data-md-footnote="b"]').id, "doc-fn-1-2");
  assert.equal(ownedDom.querySelectorAll("#doc-fn-1").length, 1);

  // Through gallery export: the offline file numbered and linked, its links passing the export's own checks.
  const file = path.join(temporary, "export.html");
  fs.writeFileSync(file, AGENT);
  const out = path.join(temporary, "out.html");
  const made = spawnSync(process.execPath, [bin, "export", file, "--out", out], { cwd: temporary, env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1" }, encoding: "utf8", timeout: 180_000 });
  assert.equal(made.status, 0, `${made.stdout}${made.stderr}`);
  // (A quiet console: jsdom cannot parse some of the kit's sheet, which says nothing of the footnotes.)
  const exported = new JSDOM(fs.readFileSync(out, "utf8"), { virtualConsole: new VirtualConsole() }).window.document;
  assert.ok(exported.querySelector("style[data-gallery-footnotes]"), "the export's sheet");
  assert.equal(exported.querySelectorAll("a[data-gallery-fn]").length, 3, "its references linked");
  assert.equal(exported.querySelectorAll("a[data-gallery-fn-back]").length, 2, "its footnotes linked back");
  assert.equal(exported.querySelector('[data-md-fn="a"]').getAttribute("title"), "甲的字。");
  assert.ok(exported.querySelector('[data-md-footnote="a"]').id, "its footnotes' ids");
}

last?.window?.close();
console.log("gallery footnotes: ok");
