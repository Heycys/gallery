import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { makePlace } from "../../src/core/documents/place.mjs";
import { captureLayout, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { create as calloutPage } from "../../src/editor/components/callout/page.mjs";
import { create as quotePage } from "../../src/editor/components/quote/page.mjs";
import { uncolored } from "../../src/editor/components/registry.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { mappedView } from "../../src/editor/source/in-place/map.mjs";
import { htmlFormat } from "../../src/editor/formats.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { ALERT_LOOKS, CALLOUT_LOOKS } from "../../src/shared/markdown-looks.mjs";
import { calloutName } from "../../src/shared/components/markdown.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { markdownText, openForReading } from "../../src/transfer/read-view.mjs";

// 0.5.2's notes 6.2: the callout (提示块, div.doc-callout) takes a type, GitHub's five
// (data-callout: note, tip, important, warning, caution), of none Gallery's fill; a quote (引用块) has none. Its block menu's
// 类型 (components/callout/page.mjs): 无类型 and the five, where GitHub reads no alert (nested) 无类型 and its own alone; an
// Obsidian vault's callout (a quote of its type) Obsidian's thirteen, no 无类型 (components/quote/page.mjs), named 提示块. A
// GitHub alert a Gallery document held as a quote before 0.5.2 (blockquote[data-md-alert]) its pages read as the callout of
// that type (source/natural.mjs), its file's bytes kept where the reader edited nothing. And the notes' acceptance: a plain
// quote, a callout of no type and a Warning on one page; the Warning 无类型 then Tip, its paragraph and list as they were;
// exported and read back, the three told apart (`[!callout]` the callout of no type, never `[!NOTE]` nor a plain quote).

const seal = (source) => hashOf(`test:${source}`);
const flat = (node) => node.textContent.replace(/\s+/g, "");

// ---------- the block menu's 类型 ----------
{
  const { document } = new JSDOM(`<main class="doc-page">
<div class="doc-callout" id="none"><p>无类型</p></div>
<div class="doc-callout doc-highlight-red" data-callout="warning" id="warning"><p>警告</p></div>
<ul><li>项<div class="doc-callout" data-callout="tip" id="nested"><p>列表里</p></div><div class="doc-callout" id="nestedNone"><p>列表里</p></div></li></ul>
<blockquote id="quote"><p>引用</p></blockquote>
<blockquote data-md-callout="tip" id="obsidian"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Tip"></span></div><p>库里</p></blockquote>
<blockquote data-md-callout="callout" id="obsidianNone"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Callout"></span></div><p>库里</p></blockquote>
<div class="doc-callout" id="outer"><div class="doc-callout" data-callout="tip" id="inCallout"><p>提示块里</p></div></div>
<div class="doc-panel" id="panel"><div class="doc-callout" id="inPanel"><p>高亮块里</p></div></div>
<div class="doc-callout" data-callout="info" id="info"><p>Agent 写的 info</p></div>
</main>`).window;
  const byId = (id) => document.getElementById(id);
  const looks = [];
  const look = (target, change) => (looks.push([target.id, change]), true);
  const callout = calloutPage({ look });
  const quote = quotePage({ look, struct: () => {}, say: () => {}, limitText: () => "" });
  const rows = (items) => items[0].submenu().map((row) => [row.label, Boolean(row.current)]);
  const FIVE = ALERT_LOOKS.map(([, label]) => label);
  // A callout: 类型, 无类型 first, then GitHub's five, its own ticked.
  let items = callout.menuItems(byId("none"));
  assert.equal(items.length, 1);
  assert.equal(items[0].label, "类型", "a callout's block menu: 类型");
  assert.deepEqual(rows(items), [["无类型", true], ...FIVE.map((label) => [label, false])], "无类型 ticked, GitHub's five after it");
  items = callout.menuItems(byId("warning"));
  assert.deepEqual(rows(items).filter(([, current]) => current).map(([label]) => label), ["Warning"], "a Warning: Warning ticked");
  // A type picked: look() of its data-callout (one undo step, the same element); 无类型 its attribute taken away; its own nothing.
  const run = (id, label) => callout.menuItems(byId(id))[0].submenu().find((row) => row.label === label).run();
  looks.length = 0;
  run("warning", "无类型");
  run("warning", "Tip");
  run("warning", "Warning");
  run("none", "Caution");
  assert.deepEqual(looks, [["warning", { attributes: { "data-callout": null } }], ["warning", { attributes: { "data-callout": "tip" } }], ["none", { attributes: { "data-callout": "caution" } }]], "each a look() of data-callout; the type it has nothing");
  // Nested (in a list item, a quote, a footnote: GitHub reads no alert there): 无类型, and its own type alone, to take it away.
  assert.deepEqual(rows(callout.menuItems(byId("nested"))), [["无类型", false], ["Tip", true]], "nested of a type: 无类型 and its own");
  assert.deepEqual(rows(callout.menuItems(byId("nestedNone"))), [["无类型", true]], "nested of none: 无类型 alone");
  // In another callout or a highlight block too (a Markdown page's `> > [!callout]` under `[!callout]` or `[!highlight]`: a quote
  // in a quote to GitHub; review of 2026-12-20: the five were offered there and a pick wrote nothing).
  assert.deepEqual(rows(callout.menuItems(byId("inCallout"))), [["无类型", false], ["Tip", true]], "in a callout: 无类型 and its own");
  assert.deepEqual(rows(callout.menuItems(byId("inPanel"))), [["无类型", true]], "in a highlight block: 无类型 alone");
  // A value that is none of the five (an Agent's `info`): one of none, as the export and the kit read it (its fill, 颜色).
  assert.deepEqual(rows(callout.menuItems(byId("info"))).filter(([, current]) => current), [["无类型", true]], "data-callout=\"info\": 无类型 ticked");
  assert.equal(uncolored("callout", byId("info")), false, "data-callout=\"info\": 颜色 (its fill drawn)");
  // A quote: no 类型 (the callout's own menu none for it either).
  assert.deepEqual(quote.menuItems(byId("quote")), [], "a plain quote: no 类型");
  assert.deepEqual(callout.menuItems(byId("quote")), [], "nor the callout's");
  assert.equal(quote.nameOf(byId("quote")), undefined, "a plain quote: its kind's name, 引用块");
  // An Obsidian vault's callout: 提示块, Obsidian's thirteen, its own ticked, no 无类型.
  assert.equal(quote.nameOf(byId("obsidian")), "提示块", "an Obsidian callout: 提示块");
  items = quote.menuItems(byId("obsidian"));
  assert.equal(items.length, 1);
  assert.equal(items[0].label, "类型");
  const thirteen = rows(items);
  assert.equal(thirteen.length, 13, "Obsidian's thirteen");
  assert.deepEqual(thirteen.map(([label]) => label), CALLOUT_LOOKS.map(([name]) => calloutName(name)), "each by Obsidian's name");
  assert.ok(!thirteen.some(([label]) => label === "无类型"), "no 无类型 (Obsidian has no callout of none)");
  assert.deepEqual(thirteen.filter(([, current]) => current).map(([label]) => label), ["Tip"], "its own ticked");
  assert.deepEqual(rows(quote.menuItems(byId("obsidianNone"))).filter(([, current]) => current), [], "`[!callout]` in a vault: none of the thirteen ticked");
  // 颜色: a callout of a type none (its type's color, no fill); of none, its fill's.
  assert.equal(uncolored("callout", byId("warning")), true, "a Warning: no 颜色");
  assert.equal(uncolored("callout", byId("none")), false, "of none: 颜色");
  assert.equal(uncolored("quote", byId("quote")), false);
}

// ---------- a Gallery document ----------
const gallery = (body) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="gallery:id" content="11111111-2222-4333-8444-555555555555"><title>文档</title></head><body>
<main class="doc-page" data-doc-id="11111111-2222-4333-8444-555555555555">
  <header class="doc-header"><h1 class="doc-title">文档</h1></header>
${body}</main>
</body></html>
`;
// A page opened on `source` (its natural view), `act` done on it, its commit written as the server writes it: the file after.
function commitOn(source, act) {
  const { html, map } = instrument(source);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  act(document);
  const built = commits.build();
  assert.ok(built, "something to commit");
  const receipt = commitEdits({ current: source, ...built.request, opening: source, seal });
  assert.deepEqual([...(receipt.units ?? []), ...(receipt.texts ?? [])].filter((entry) => entry.status !== "applied"), [], "every change applied");
  return receipt.text;
}
const kinds = (text) => [...new JSDOM(text).window.document.querySelectorAll("main > blockquote, main > .doc-callout")]
  .map((node) => [node.localName === "blockquote" ? "引用块" : "提示块", node.getAttribute("data-callout") ?? "", flat(node)]);

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-callout-types-"));
try {
  const placeOf = (file) => makePlace({ fileId: "aaaaaaaaaaaaaaaaaaaaaaaaaa", folderId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: "0" });
  const converted = async (from, to, source, name, dialect = null) => {
    const file = path.join(temporary, name);
    await fs.writeFile(file, source);
    return convertInWorker({ from, to, source, file, stem: name.replace(/\.[^.]+$/, ""), place: placeOf(file), targets: {}, root: temporary, dialect });
  };

  // ---------- the notes' acceptance, on a Gallery document ----------
  {
    // A plain quote, a callout of no type and a Warning, one page; the first two made as the page makes them (转换为), the third
    // a callout holding a paragraph and a list given Warning (类型).
    let file = gallery("  <p>引用</p>\n  <p>无类型</p>\n  <div class=\"doc-callout\"><p>警告</p><ul><li>一项</li><li>两项</li></ul></div>\n");
    file = commitOn(file, (document) => {
      const [quote, none] = document.querySelectorAll("main > p");
      convertBlock(quote, "quote");
      convertBlock(none, "callout");
      [...document.querySelectorAll("main > .doc-callout")].at(-1).setAttribute("data-callout", "warning");
    });
    assert.deepEqual(kinds(file), [["引用块", "", "引用"], ["提示块", "", "无类型"], ["提示块", "warning", "警告一项两项"]], "a quote, a callout of no type, a Warning");
    const inner = (text) => /data-callout="[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(text)?.[1] ?? /<div class="doc-callout"[^>]*>(<p[^>]*>警告[\s\S]*?)<\/div>/.exec(text)?.[1];
    const before = inner(file);
    assert.ok(before.includes("<ul") && before.includes("警告"), before);
    // The Warning 无类型: still a callout, Gallery's fill; then Tip. Its paragraph and list as they were, byte for byte.
    const warningOf = (document) => [...document.querySelectorAll("main > .doc-callout")].at(-1);
    file = commitOn(file, (document) => warningOf(document).removeAttribute("data-callout"));
    assert.deepEqual(kinds(file).at(-1), ["提示块", "", "警告一项两项"], "无类型: a callout still, of no type");
    file = commitOn(file, (document) => warningOf(document).setAttribute("data-callout", "tip"));
    assert.deepEqual(kinds(file), [["引用块", "", "引用"], ["提示块", "", "无类型"], ["提示块", "tip", "警告一项两项"]], "Tip");
    assert.equal(inner(file), before, "its paragraph and list as they were");
    // Exported (the Markdown export, 复制页面内容, gallery read) and read back: the three told apart.
    const opened = await openForReading(file);
    let exported;
    try {
      exported = await markdownText(opened, { title: "文档" });
    } finally {
      opened.close();
    }
    assert.ok(exported.includes("> 引用\n\n> [!callout]\n> 无类型\n\n> [!TIP]\n> 警告\n>\n> - 一项\n> - 两项"), exported);
    const back = (text) => kinds(view(text, { doc: "abcd1234", name: "文档.md", dialect: {} }).text);
    assert.deepEqual(back(exported), [["引用块", "", "引用"], ["提示块", "", "无类型"], ["提示块", "tip", "警告一项两项"]], "the export read back: a quote, a callout of none, a Tip");
    // 转换为 › Markdown, and back into a Gallery document: the same three, lossless.
    const md = await converted("gallery-html", "markdown", file, "文档.html");
    assert.ok(md.text.includes("> [!callout]\n> 无类型\n\n> [!TIP]\n"), md.text);
    assert.deepEqual(back(md.text), [["引用块", "", "引用"], ["提示块", "", "无类型"], ["提示块", "tip", "警告一项两项"]], "转换为 › Markdown read back");
    const again = await converted("markdown", "gallery-html", md.text, "文档.md");
    assert.deepEqual(kinds(again.text), [["引用块", "", "引用"], ["提示块", "", "无类型"], ["提示块", "tip", "警告一项两项"]], "and into a Gallery document again");
    // In a vault: Obsidian's callouts of those names, the callout of none `[!callout]` (Obsidian draws it as a note; said).
    const vault = await converted("gallery-html", "markdown", file, "库.html", { obsidian: true, wikilinks: true, breaks: true });
    assert.ok(vault.text.includes("> [!callout]\n> 无类型\n\n> [!tip]\n"), vault.text);
  }

  // ---------- a callout of a type where GitHub reads no alert, exported and converted ----------
  {
    // In a list item, in another callout, in a quote (review of 2026-12-20: each was written `[!WARNING]` there, which GitHub and
    // a Markdown page read as a quote whose first line is those words): `[!callout]` out of a vault, its type counted lost
    // (`callout-nested`); a vault's Obsidian callouts nest, their type kept.
    const file = gallery(`  <ul><li data-block-id="l1">项<div class="doc-callout" data-callout="warning" data-block-id="c1"><p data-block-id="c2">列表里</p></div></li></ul>
  <div class="doc-callout" data-callout="tip" data-block-id="c3"><p data-block-id="c4">顶层</p><div class="doc-callout" data-callout="note" data-block-id="c5"><p data-block-id="c6">提示块里</p></div></div>
  <blockquote data-block-id="q1"><div class="doc-callout" data-callout="caution" data-block-id="c7"><p data-block-id="c8">引用里</p></div></blockquote>
`);
    const opened = await openForReading(file);
    let exported;
    try {
      exported = await markdownText(opened, { title: "文档" });
    } finally {
      opened.close();
    }
    assert.ok(exported.includes("- 项\n\n    > [!callout]\n    > 列表里\n\n> [!TIP]\n> 顶层\n>\n> > [!callout]\n> > 提示块里\n\n> > [!callout]\n> > 引用里"), exported);
    const all = (text) => [...new JSDOM(view(text, { doc: "abcd1234", name: "文档.md", dialect: {} }).text).window.document.querySelectorAll("main .doc-callout")]
      .map((node) => [node.getAttribute("data-callout") ?? "", flat(node.querySelector("p"))]);
    assert.deepEqual(all(exported), [["", "列表里"], ["tip", "顶层"], ["", "提示块里"], ["", "引用里"]], "read back: callouts all, the nested of none");
    const md = await converted("gallery-html", "markdown", file, "嵌套.html");
    assert.equal(md.text.includes("[!WARNING]") || md.text.includes("[!NOTE]") || md.text.includes("[!CAUTION]"), false, md.text);
    assert.deepEqual(md.counts, [["callout-nested", 3]], "转换为 › Markdown: the three types said lost");
    const vault = await converted("gallery-html", "markdown", file, "嵌套库.html", { obsidian: true, wikilinks: true, breaks: true });
    assert.ok(vault.text.includes("    > [!warning]\n") && vault.text.includes("> > [!note]\n") && vault.text.includes("> > [!caution]\n"), vault.text);
    assert.equal((vault.counts ?? []).some(([key]) => key === "callout-nested"), false, "in a vault: kept, none said");
  }

  // ---------- a GitHub alert a Gallery document held as a quote before 0.5.2 ----------
  {
    const OLD = gallery(`  <p data-block-id="p1">前面一段。</p>
  <blockquote data-md-alert="warning" class="doc-highlight-red" data-block-id="w1"><p data-block-id="w2">小心。</p><ul><li data-block-id="w3">一项</li></ul></blockquote>
  <blockquote data-md-alert="bogus" data-block-id="b1"><p>不认得的类型。</p></blockquote>
  <blockquote data-block-id="q1"><p data-block-id="q2">普通的引用。</p></blockquote>
  <p data-block-id="p2">后面一段。</p>
`);
    const shown = shownSource(OLD);
    assert.deepEqual(shown.changes, [], "silently: no change of natural HTML said");
    assert.ok(shown.text.includes('<div class="doc-callout doc-highlight-red" data-callout="warning" data-block-id="w1"><p data-block-id="w2">小心。</p><ul><li data-block-id="w3">一项</li></ul></div>'), `the callout of its type, its attributes and blocks as written (${shown.text})`);
    assert.ok(shown.text.includes('<blockquote data-md-alert="bogus" data-block-id="b1">'), "a type GitHub has not: left as it is");
    assert.ok(shown.text.includes('<blockquote data-block-id="q1">'), "a plain quote: a quote");
    assert.equal(shownSource(shown.text).text, shown.text, "seen again: nothing more to do");
    // Words straight in one (review of 2026-12-20: the callout held them bare, a paragraph only on a second reading): a
    // paragraph, as a callout's are; a data-callout it had besides not written twice.
    const loose = shownSource(gallery(`  <blockquote data-md-alert="tip">字<strong>粗</strong>字</blockquote>\n  <blockquote data-md-alert="note" data-callout="tip"><p>两个</p></blockquote>\n`)).text;
    assert.ok(loose.includes('<div class="doc-callout" data-callout="tip"><p>字<strong>粗</strong>字</p></div>'), loose);
    assert.ok(loose.includes('<div class="doc-callout" data-callout="note"><p>两个</p></div>'), loose);
    assert.equal(shownSource(loose).text, loose, "seen again: nothing more to do");
    for (const eol of ["\n", "\r\n"]) {
      const source = eol === "\n" ? OLD : OLD.replaceAll("\n", "\r\n");
      const mapped = mappedView(source);
      assert.equal(mapped.text, shownSource(source).text, `the in-place map makes the view (${JSON.stringify(eol)})`);
      for (let i = 0; i < mapped.text.length; i++) if (mapped.origin[i] >= 0) assert.equal(source[mapped.origin[i]], mapped.text[i], "every character the map copies is the file's");
    }
    // Edited in place (the folder's Gallery HTML: htmlFormat): another block's words the file's change alone, the old alert's
    // bytes as they were; its own words or type, the callout written.
    const format = htmlFormat();
    const edit = (file, act) => {
      const before = format.view(file);
      const text = commitOn(before.text, act);
      const out = format.put(file, before, text);
      assert.ok(!out.refused, `written in place (${JSON.stringify(out.refused)})`);
      assert.equal(format.view(out.file).text, text, "the file's view is the commit's");
      return out.file;
    };
    let file = edit(OLD, (document) => { document.querySelector('[data-block-id="p2"]').textContent = "后面改过的一段。"; });
    assert.equal(file, OLD.replace("后面一段。", "后面改过的一段。"), "another block's words: those alone, the old alert's bytes kept");
    file = edit(OLD, (document) => document.querySelector('[data-block-id="w1"]').setAttribute("data-callout", "tip"));
    assert.ok(file.includes('data-callout="tip"') && !file.includes('data-md-alert="warning"'), `its type: the callout written (${file})`);
    assert.deepEqual(kinds(format.view(file).text)[0], ["提示块", "tip", "小心。一项"], "the callout of Tip, its blocks");
  }

  // ---------- the notes' acceptance, on a Markdown page (a local folder's .md: the file's bytes) ----------
  {
    const options = { doc: "abcd1234", name: "note.md", dialect: {} };
    // A page on the view of `md`, `act` done on it, its commit written by put: the file.
    const change = (md, act, label) => {
      const shown = view(md, options);
      const text = commitOn(shown.text, act);
      const written = put(md, shown, text);
      assert.ok(!written.refused, `${label}: written (${JSON.stringify(written.refused)})`);
      return written.file;
    };
    let md = "引用\n\n无类型\n\n警告\n";
    md = change(md, (document) => {
      const [quote, none, warning] = document.querySelectorAll("main > p");
      convertBlock(quote, "quote");
      convertBlock(none, "callout");
      convertBlock(warning, "callout");
      [...document.querySelectorAll("main > .doc-callout")].at(-1).setAttribute("data-callout", "warning");
    }, "made");
    assert.equal(md, "> 引用\n\n> [!callout]\n> 无类型\n\n> [!WARNING]\n> 警告\n", "a quote, `[!callout]`, `[!WARNING]`");
    const LIST = "> 引用\n\n> [!callout]\n> 无类型\n\n> [!WARNING]\n> 警告\n>\n> - 一项\n> - 两项\n";
    const third = (document) => [...document.querySelectorAll("main > .doc-callout")].at(-1);
    md = change(LIST, (document) => third(document).removeAttribute("data-callout"), "无类型");
    assert.equal(md, LIST.replace("[!WARNING]", "[!callout]"), "无类型: its line's word alone, `[!callout]`, its paragraph and list byte for byte");
    md = change(md, (document) => third(document).setAttribute("data-callout", "tip"), "Tip");
    assert.equal(md, LIST.replace("[!WARNING]", "[!TIP]"), "Tip: GitHub's word, in capitals as the file writes its alerts");
    assert.deepEqual(kinds(view(md, options).text), [["引用块", "", "引用"], ["提示块", "", "无类型"], ["提示块", "tip", "警告一项两项"]], "read again: the three");
    // Turned into a quote and back (转换为): the line alone.
    md = change(md, (document) => convertContainer(third(document), "quote"), "a quote");
    assert.equal(md, LIST.replace("> [!WARNING]\n", ""), "a quote: its line taken out");
  }

  // ---------- an Obsidian vault's page: Obsidian's callouts, `[!callout]` among them ----------
  {
    const options = { doc: "abcd1234", name: "note.md", dialect: { obsidian: true, wikilinks: true, breaks: true } };
    const shown = view("> [!callout]\n> 字\n\n> [!WARNING]\n> 警告\n", options);
    const quotes = [...new JSDOM(shown.text).window.document.querySelectorAll("main > blockquote")].map((node) => node.getAttribute("data-md-callout"));
    assert.equal(quotes.length, 2, "a vault reads both as Obsidian does: its callouts");
    assert.equal(quotes[0], "callout", "`[!callout]` Obsidian's callout of that type (it draws it as a note)");
    assert.ok(quotes[1] && quotes[1].toLowerCase() === "warning", `[!WARNING] Obsidian's Warning (${quotes[1]})`);
    assert.equal(shown.text.includes("doc-callout"), false, "never Gallery's callout there");
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("callout-types: ok");
