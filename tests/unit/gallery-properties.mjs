import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { parse as parseDocument } from "parse5";
import { htmlFormat } from "../../src/editor/formats.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { frameOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { headOf, verdict } from "../../src/formats/gallery-html/index.mjs";
import { PROPERTIES_ATTRIBUTE, PROPERTIES_TYPES, propertiesOf, propertiesRefusal, propertiesScript, writePropertiesInto } from "../../src/formats/gallery-html/properties.mjs";
import { editGalleryProperties, frontOfGallery, galleryPropertiesBar, galleryPropertiesFacts, propertyCount, propertyFindings, retitledProperties, withPropertiesBar } from "../../src/formats/gallery-html/property-table.mjs";
import { frontLines } from "../../src/formats/markdown/front-matter.mjs";
import { exportGalleryFile } from "../../src/server/gallery-export.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { nodesOf, openForReading } from "../../src/transfer/read-view.mjs";

// A Gallery document's properties in its head (src/formats/gallery-html/properties.mjs; docs/folders.md "The properties"): the
// pure functions alone, which a conversion from Markdown, the way back to Markdown and the property table's writes all go by.
//   1. propertiesScript: the element written for a kind and a source, in the file's line ending and indentation; the words a
//      source cannot hold refused, each with its reason;
//   2. propertiesOf: the head's script read by a parse tree (one in a comment, a <template>, another script or the body none),
//      its source byte for byte, its ranges, its kind by its type, how many there are, a BOM counted;
//   3. writePropertiesInto: the first property of a document with none written after its description (else its last meta), on a
//      line of its own; a change written into the source alone; every other byte of the file as it was; CRLF and a BOM; TOML
//      and a kind changed; taken away, leaving the text it was added to; the refusals, nothing written;
//   4. the front matters of the Markdown corpus (YAML with Chinese keys, quoted keys, nesting; TOML) carried into a Gallery
//      document and read back byte for byte, the Markdown fences around them giving the front matter as it was;
// and the property table of a Gallery document (src/formats/gallery-html/property-table.mjs, the edit service's htmlFormat):
//   5. its changes: the first property added, a value, a tag, a switch, the last one taken away (no script left: the file as it
//      was), undone (restore), each writing its head alone; CRLF and TOML; the words its head cannot hold refused, nothing written;
//      its frame (frameShell) the same whatever its properties are, so that its page shows nothing anew for them;
//   6. its title following the big title (retitledProperties: only where it said the old big title), its bar under the big title
//      (withPropertiesBar), what gallery read and gallery check make of it (galleryPropertiesFacts, propertyFindings), and the
//      page's code without it (read-view.mjs nodesOf);
//   7. in a folder's runtime: POST /__gallery/md/properties on a Gallery document (its head alone written, the answer its new
//      bar), GET its bar, its editor's page and its read-only page with the bar under the big title, a commit renaming the big
//      title taking its properties' title along (and gallery set --title too), one that said another title left alone, the export
//      with the bar and no script running it; gallery read and gallery check of the file.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const fixture = (name) => fs.readFileSync(path.join(root, "tests", "fixtures", name), "utf8");

// A small Gallery document, its line ending `eol`, its head indented by `indent`, with or without a description.
const doc = ({ eol = "\n", indent = "  ", description = true, look = false, bom = false } = {}) => [
  `${bom ? "﻿" : ""}<!doctype html>`,
  `<html lang="zh-CN">`,
  `<head>`,
  `${indent}<meta charset="utf-8">`,
  `${indent}<meta name="gallery:format" content="1">`,
  `${indent}<meta name="gallery:id" content="0b5e3c1a-7d2f-4c6b-9a8d-1e2f3a4b5c6d">`,
  ...(description ? [`${indent}<meta name="description" content="一份测试文档">`] : []),
  ...(look ? [`${indent}<meta name="gallery:look" content="font=serif">`] : []),
  `${indent}<title>属性</title>`,
  `</head>`,
  `<body>`,
  `<main class="doc-page" data-doc-id="0b5e3c1a-7d2f-4c6b-9a8d-1e2f3a4b5c6d">`,
  `${indent}<header class="doc-header"><h1 class="doc-title">属性</h1></header>`,
  `${indent}<p>正文。</p>`,
  `</main>`,
  `</body>`,
  `</html>`,
  ``,
].join(eol);

// Every byte of `after` outside the splices' places is `before`'s (each splice put where it says).
const onlySpliced = (before, after, splices) => {
  let out = "";
  let at = 0;
  for (const splice of splices) {
    assert.ok(splice.start >= at && splice.end >= splice.start, "splices in order and apart");
    out += before.slice(at, splice.start) + splice.text;
    at = splice.end;
  }
  assert.equal(out + before.slice(at), after, "the text is the one given with its splices made, nothing else");
};
// The head as a browser parses the whole text: its script of properties (its text, \r\n as \n), and its title.
const parsedHead = (text) => {
  const html = parseDocument(text.replace(/^﻿/, "")).childNodes.find((node) => node.nodeName === "html");
  const head = html.childNodes.find((node) => node.nodeName === "head");
  const scripts = head.childNodes.filter((node) => node.nodeName === "script" && node.attrs.some((entry) => entry.name === PROPERTIES_ATTRIBUTE));
  const title = head.childNodes.find((node) => node.nodeName === "title");
  const textOf = (node) => (node?.childNodes ?? []).map((child) => child.value ?? "").join("");
  return { scripts: scripts.map((node) => ({ type: node.attrs.find((entry) => entry.name === "type")?.value ?? null, text: textOf(node) })), title: textOf(title), names: head.childNodes.filter((node) => node.nodeName === "meta").map((node) => node.attrs.find((entry) => entry.name === "name")?.value ?? null) };
};

// ---------- 1. propertiesScript ----------
{
  assert.deepEqual(PROPERTIES_TYPES, { yaml: "application/yaml", toml: "application/toml" });
  assert.deepEqual(propertiesScript("yaml", "status: 进行中\ntags: [a, b]"), { script: `<script type="application/yaml" data-gallery-properties>\nstatus: 进行中\ntags: [a, b]\n</script>` });
  assert.deepEqual(propertiesScript("toml", `title = "T"`, { eol: "\r\n", indent: "\t" }), { script: `<script type="application/toml" data-gallery-properties>\r\ntitle = "T"\r\n\t</script>` });
  assert.deepEqual(propertiesScript("yaml", "", { indent: "  " }), { script: `<script type="application/yaml" data-gallery-properties>\n  </script>` }, "no source: a line break and the end tag's blanks alone");
  // The refusals, each with its reason.
  assert.deepEqual(propertiesScript("json", "a: 1"), { refused: "kind" });
  assert.deepEqual(propertiesScript(undefined, "a: 1"), { refused: "kind" });
  assert.deepEqual(propertiesScript("yaml", null), { refused: "inner" });
  assert.deepEqual(propertiesScript("yaml", "a: </script>"), { refused: "script-end" });
  assert.deepEqual(propertiesScript("yaml", "a: \"</SCRIPT \""), { refused: "script-end" }, "any case");
  assert.deepEqual(propertiesScript("yaml", "a: 1 <!-- b -->"), { refused: "comment" });
  assert.deepEqual(propertiesScript("toml", "a = \"</head>\""), { refused: "head-end" });
  assert.deepEqual(propertiesScript("yaml", "a: <BODY class=x>"), { refused: "head-end" }, "any case");
  assert.equal(propertiesRefusal("a: </script><!--<body>"), "script-end", "the first reason looked for");
  assert.equal(propertiesRefusal("a: <!--<body>"), "comment");
  // What a script's words may hold: a "<script" with no "<!--" before it, a "-->", "<" and "&" as they are.
  for (const fine of ["note: \"<script>alert(1)\"", "a: -->", "a: <b>&amp; < >", "a: </scrip", "a: </hea", "a: <bod"]) {
    assert.equal(propertiesRefusal(fine), null, fine);
    assert.ok(propertiesScript("yaml", fine).script, fine);
  }
  for (const near of ["a: </heading>", "a: <bodyguard"]) assert.equal(propertiesRefusal(near), "head-end", `${near}: "</head" and "<body" refused whatever follows them`);
}

// ---------- 2. propertiesOf ----------
{
  assert.equal(propertiesOf(doc()), null, "a head without one");
  assert.equal(propertiesOf(""), null);
  const inner = "status: 进行中   \n# 一条注释\n\"带引号的键\": 'x'\nbase: &b {a: 1}\nref: *b\nauthor:\n  name: 张三\n";
  const text = doc().replace(`<title>`, `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\n${inner}\n  </script>\n  <title>`);
  const found = propertiesOf(text);
  assert.equal(found.kind, "yaml");
  assert.equal(found.type, "application/yaml");
  assert.equal(found.inner, inner, "its source byte for byte: blanks at a line's end, a comment, quotes, an anchor, a blank line at its end");
  assert.equal(found.count, 1);
  assert.equal(text.slice(found.innerStart, found.innerEnd), inner);
  assert.ok(text.slice(found.start, found.end).startsWith("<script ") && text.slice(found.start, found.end).endsWith("</script>"));
  assert.equal(text.slice(found.contentStart, found.contentEnd), `\n${inner}\n  `);
  assert.equal(text.slice(found.typeRange.start, found.typeRange.end), `type="application/yaml"`);
  // Its type: the other spellings of each kind, another type none of them (its words then no properties).
  const typed = (type) => propertiesOf(doc().replace(`<title>`, `<script${type === null ? "" : ` type="${type}"`} ${PROPERTIES_ATTRIBUTE}>\na: 1\n</script><title>`));
  assert.equal(typed("text/yaml").kind, "yaml");
  assert.equal(typed(" Application/X-YAML ").kind, "yaml");
  assert.equal(typed("application/toml").kind, "toml");
  assert.equal(typed("text/javascript").kind, null);
  assert.equal(typed(null).kind, null);
  assert.equal(typed(null).typeRange, null);
  // Words on the start tag's line and the end tag's: read as they are.
  const oneLine = doc().replace(`<title>`, `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>a: 1</script><title>`);
  assert.equal(propertiesOf(oneLine).inner, "a: 1");
  const empty = doc().replace(`<title>`, `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\n  </script><title>`);
  assert.equal(propertiesOf(empty).inner, "");
  assert.equal(propertiesOf(empty).innerStart, propertiesOf(empty).innerEnd);
  // None where a browser makes none in the head: in a comment, in a <template>, in another script's words, in the body.
  for (const [where, written] of [
    ["a comment", `<!-- <script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\na: 1\n</script> -->`],
    ["a template", `<template><script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\na: 1\n</script></template>`],
    ["a style", `<style>/* <script type="application/yaml" ${PROPERTIES_ATTRIBUTE}> */</style>`],
  ]) assert.equal(propertiesOf(doc().replace(`<title>`, `${written}<title>`)), null, where);
  assert.equal(propertiesOf(doc().replace(`<p>正文。</p>`, `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\na: 1\n</script>`)), null, "the body's");
  // Two: the first read, both counted.
  const two = doc().replace(`<title>`, `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\nfirst: 1\n</script><script type="application/toml" ${PROPERTIES_ATTRIBUTE}>\nsecond = 2\n</script><title>`);
  assert.equal(propertiesOf(two).inner, "first: 1");
  assert.equal(propertiesOf(two).count, 2);
  // A BOM counted in its offsets.
  const bommed = "﻿" + text;
  assert.equal(propertiesOf(bommed).inner, inner);
  assert.equal(bommed.slice(propertiesOf(bommed).innerStart, propertiesOf(bommed).innerEnd), inner);
  // A head cut short inside it ("<body" in its words, written by hand): no end tag where the head is read, no source.
  const cut = doc().replace(`<title>`, `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\na: "<body>"\n</script><title>`);
  assert.equal(propertiesOf(cut).inner, null);
}

// ---------- 3. writePropertiesInto ----------
{
  // The first property of a document with none: after its description, on a line of its own, indented as that line.
  const before = doc({ look: true });
  const first = writePropertiesInto(before, "yaml", "status: 进行中\ntags: [gallery, markdown]");
  assert.equal(first.splices.length, 1);
  onlySpliced(before, first.text, first.splices);
  assert.equal(first.splices[0].start, first.splices[0].end, "an insert: nothing of the file replaced");
  assert.ok(first.text.includes(`  <meta name="description" content="一份测试文档">\n  <script type="application/yaml" data-gallery-properties>\nstatus: 进行中\ntags: [gallery, markdown]\n  </script>\n  <meta name="gallery:look" content="font=serif">`), first.text);
  assert.equal(propertiesOf(first.text).inner, "status: 进行中\ntags: [gallery, markdown]");
  assert.deepEqual(headOf(first.text), headOf(before), "its head's facts as they were: Native ID, description, look, title");
  assert.equal(verdict(first.text).gallery, true);
  const parsed = parsedHead(first.text);
  assert.deepEqual(parsed.scripts, [{ type: "application/yaml", text: "\nstatus: 进行中\ntags: [gallery, markdown]\n  " }], "one script, its words as written, as a browser parses the whole text");
  assert.equal(parsed.title, "属性");
  assert.deepEqual(parsed.names, parsedHead(before).names, "every meta still the head's");
  // No description: after the head's last meta.
  const plain = doc({ description: false });
  const noDescription = writePropertiesInto(plain, "yaml", "a: 1");
  assert.ok(noDescription.text.includes(`<meta name="gallery:id" content="0b5e3c1a-7d2f-4c6b-9a8d-1e2f3a4b5c6d">\n  <script type="application/yaml" data-gallery-properties>\na: 1\n  </script>\n  <title>`));
  onlySpliced(plain, noDescription.text, noDescription.splices);
  // A change: its source alone replaced.
  const changed = writePropertiesInto(first.text, "yaml", "status: 已完成\ntags: [gallery, markdown]\ndone: true");
  assert.deepEqual(changed.splices, [{ start: propertiesOf(first.text).innerStart, end: propertiesOf(first.text).innerEnd, text: "status: 已完成\ntags: [gallery, markdown]\ndone: true" }]);
  onlySpliced(first.text, changed.text, changed.splices);
  assert.equal(propertiesOf(changed.text).inner, "status: 已完成\ntags: [gallery, markdown]\ndone: true");
  // The same: nothing.
  assert.deepEqual(writePropertiesInto(changed.text, "yaml", "status: 已完成\ntags: [gallery, markdown]\ndone: true"), { text: changed.text, splices: [] });
  // Taken away: the text it was added to, byte for byte; nothing to take from one with none.
  assert.equal(writePropertiesInto(changed.text, "yaml", null).text, before);
  assert.equal(writePropertiesInto(noDescription.text, "yaml", null).text, plain);
  assert.deepEqual(writePropertiesInto(before, "yaml", null), { text: before, splices: [] });
  // Not first on its line: the element alone taken away.
  const inline = doc().replace(`<title>属性</title>`, `<title>属性</title><script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>a: 1</script><!-- x -->`);
  const inlineGone = writePropertiesInto(inline, "yaml", null);
  assert.equal(inlineGone.text, inline.replace(`<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>a: 1</script>`, ""));
  assert.equal(propertiesOf(inlineGone.text), null);
  // Its words' line breaks and blanks kept where the new source reads back with them; written afresh where it would not.
  const sources = ["", "a: 1", "a: 1\nb: 2", "\nfirst line blank", "last line blank\n", "ends in blanks\n   ", "   ", "a: 1   ", "\r\nwindows: 1\r\n", "\n"];
  const shapes = [
    `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>a: 1</script>`,
    `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\n  </script>`,
    `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}></script>`,
    `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\na: 1\n  </script>`,
    `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>   </script>`,
  ];
  for (const shape of shapes) {
    const holder = doc().replace(`  <title>`, `  ${shape}\n  <title>`);
    for (const source of sources) {
      const out = writePropertiesInto(holder, "yaml", source);
      assert.ok(out.text, `${JSON.stringify(shape)} ← ${JSON.stringify(source)}: ${out.refused}`);
      assert.equal(propertiesOf(out.text).inner, source, `${JSON.stringify(shape)} ← ${JSON.stringify(source)}`);
      onlySpliced(holder, out.text, out.splices);
      const found = propertiesOf(holder);
      for (const splice of out.splices) assert.ok(splice.start >= found.contentStart && splice.end <= found.contentEnd, "within the script's words");
      assert.deepEqual(headOf(out.text), headOf(holder));
    }
  }
  // Into a document with none and back to none, each source: the text it was.
  for (const source of sources) {
    const out = writePropertiesInto(before, "yaml", source);
    assert.equal(propertiesOf(out.text).inner, source, JSON.stringify(source));
    assert.equal(writePropertiesInto(out.text, "yaml", null).text, before, JSON.stringify(source));
  }
}

// CRLF, a BOM and tabs (a fixture written so): its line ending and indentation for what is added, every other byte kept.
{
  const before = fixture("gallery-html/crlf-natural.html");
  assert.ok(before.startsWith("﻿") && before.includes("\r\n\t<meta"));
  const out = writePropertiesInto(before, "yaml", "状态: 进行中\r\n负责人: 张三");
  onlySpliced(before, out.text, out.splices);
  assert.ok(out.text.includes(`\t<meta name="gallery:format" content="1">\r\n\t<script type="application/yaml" data-gallery-properties>\r\n状态: 进行中\r\n负责人: 张三\r\n\t</script>\r\n\t<title>`), JSON.stringify(out.text.slice(0, 400)));
  assert.equal(propertiesOf(out.text).inner, "状态: 进行中\r\n负责人: 张三");
  assert.ok(!/(?<!\r)\n/.test(out.text.slice(0, out.text.indexOf("</head>"))), "no bare LF written into a CRLF head");
  const again = writePropertiesInto(out.text, "yaml", "状态: 已完成\r\n负责人: 张三\r\n标签: [甲]");
  onlySpliced(out.text, again.text, again.splices);
  assert.equal(propertiesOf(again.text).inner, "状态: 已完成\r\n负责人: 张三\r\n标签: [甲]");
  assert.equal(writePropertiesInto(again.text, "yaml", null).text, before, "taken away: the fixture byte for byte, its BOM too");
  // A CRLF document of the shape the tests make, with a BOM.
  const small = doc({ eol: "\r\n", bom: true });
  const made = writePropertiesInto(small, "toml", `title = "T"`);
  assert.ok(made.text.includes(`<meta name="description" content="一份测试文档">\r\n  <script type="application/toml" data-gallery-properties>\r\ntitle = "T"\r\n  </script>\r\n`));
  assert.equal(writePropertiesInto(made.text, "toml", null).text, small);
}

// TOML, and a kind changed: its type attribute made the kind's, its source written.
{
  const before = doc();
  const toml = writePropertiesInto(before, "toml", `title = "TOML 属性"\ntags = ["a", "b"]`);
  assert.equal(propertiesOf(toml.text).kind, "toml");
  assert.equal(propertiesOf(toml.text).inner, `title = "TOML 属性"\ntags = ["a", "b"]`);
  const yaml = writePropertiesInto(toml.text, "yaml", "title: YAML\ntags: [a, b]");
  assert.equal(yaml.splices.length, 2);
  onlySpliced(toml.text, yaml.text, yaml.splices);
  assert.equal(propertiesOf(yaml.text).kind, "yaml");
  assert.equal(propertiesOf(yaml.text).type, "application/yaml");
  assert.equal(propertiesOf(yaml.text).inner, "title: YAML\ntags: [a, b]");
  // text/yaml written by hand: its source written, its type kept (the same kind).
  const handTyped = doc().replace(`<title>`, `<script type="text/yaml" ${PROPERTIES_ATTRIBUTE}>\na: 1\n</script><title>`);
  const kept = writePropertiesInto(handTyped, "yaml", "a: 2");
  assert.equal(propertiesOf(kept.text).type, "text/yaml");
  assert.equal(kept.splices.length, 1);
}

// The refusals: nothing written, each with its reason.
{
  const before = doc();
  assert.deepEqual(writePropertiesInto(before, "json", "a: 1"), { refused: "kind" });
  assert.deepEqual(writePropertiesInto(before, "yaml", "a: </script>"), { refused: "script-end" });
  assert.deepEqual(writePropertiesInto(before, "yaml", "a: <!-- x"), { refused: "comment" });
  assert.deepEqual(writePropertiesInto(before, "yaml", "a: </head>"), { refused: "head-end" });
  assert.deepEqual(writePropertiesInto(before, "yaml", "a: <body>"), { refused: "head-end" });
  assert.deepEqual(writePropertiesInto(before, "yaml", 3), { refused: "inner" });
  const script = doc().replace(`<title>`, `<script ${PROPERTIES_ATTRIBUTE}>\nlet a = 1;\n</script><title>`);
  assert.deepEqual(writePropertiesInto(script, "yaml", "a: 1"), { refused: "type" }, "a script of neither kind: its words are not properties");
  assert.deepEqual(writePropertiesInto(script, "yaml", null), { refused: "type" });
  const cut = doc().replace(`<title>`, `<script type="application/yaml" ${PROPERTIES_ATTRIBUTE}>\na: "<body>"\n</script><title>`);
  assert.deepEqual(writePropertiesInto(cut, "yaml", "a: 1"), { refused: "unclosed" });
  assert.deepEqual(writePropertiesInto(`<main class="doc-page"><p>x</p></main>`, "yaml", "a: 1"), { refused: "head" }, "no head written and no meta");
  // A head with a start tag and no meta: after <head>.
  const bare = `<!doctype html>\n<html>\n<head>\n<title>T</title>\n</head>\n<body><main class="doc-page"></main></body>\n</html>\n`;
  const intoBare = writePropertiesInto(bare, "yaml", "a: 1");
  assert.equal(intoBare.text, `<!doctype html>\n<html>\n<head>\n<script type="application/yaml" data-gallery-properties>\na: 1\n</script>\n<title>T</title>\n</head>\n<body><main class="doc-page"></main></body>\n</html>\n`);
}

// ---------- 4. The Markdown corpus's front matters, carried over byte for byte ----------
{
  const into = fixture("gallery-html/hand-natural.html");
  for (const name of ["features/04-front-yaml.md", "features/05-front-toml.md", "features/06-front-title-heading.md", "edge/cn-keys.md", "edge/odd-keys.md"]) {
    const md = fixture(`markdown-lossless/${name}`);
    const fence = md.startsWith("+++") ? "+++" : "---";
    const kind = fence === "+++" ? "toml" : "yaml";
    const close = md.indexOf(`\n${fence}`, 3);
    const front = md.slice(0, close + 1 + fence.length);
    const inner = frontLines(front).innerText();
    const out = writePropertiesInto(into, kind, inner);
    assert.ok(out.text, `${name}: ${out.refused}`);
    onlySpliced(into, out.text, out.splices);
    const read = propertiesOf(out.text);
    assert.equal(read.kind, kind, name);
    assert.equal(read.inner, inner, name);
    assert.equal(`${fence}\n${read.inner}\n${fence}`, front, `${name}: the fences around its source are the front matter as it was`);
    assert.deepEqual(headOf(out.text), headOf(into), name);
  }
}

// ---------- 5. The property table's changes ----------
// The model of a bar (its data-md-model), as the page reads it.
const modelOfBar = (bar) => JSON.parse(/data-md-model="([^"]*)"/.exec(bar)[1].replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&#39;", "'").replaceAll("&amp;", "&"));
const rowOf = (text, key) => modelOfBar(galleryPropertiesBar(text)).rows.find((row) => row.key === key);
const hashIn = (text) => frontOfGallery(text)?.hash ?? "";
// `op` made on `text` (its hash the text's own): the file it writes, every byte outside its head's script as it was.
const change = (text, op, options) => {
  const out = editGalleryProperties(text, { hash: hashIn(text), ...op }, options);
  assert.ok(out.file, `${op.op}: ${out.refused}`);
  onlySpliced(text, out.file, out.splices);
  for (const splice of out.splices) assert.ok(splice.end <= text.indexOf("</head>"), "only its head");
  assert.deepEqual(headOf(out.file), headOf(text), "its head's facts as they were");
  assert.equal(frameOf(out.file), frameOf(text), "its frame the same: its page shows nothing anew");
  return out;
};
{
  const plain = doc();
  assert.equal(frontOfGallery(plain), null, "none: no front");
  assert.equal(galleryPropertiesBar(plain), "", "and no bar");
  // The first property: a script after its description, its bar the new one.
  const first = change(plain, { op: "insert", where: "end", key: "status", value: "草稿" });
  assert.equal(propertiesOf(first.file).inner, "status: 草稿");
  assert.deepEqual(first.front, { before: "", after: "---\nstatus: 草稿\n---" }, "what it changed, as a front matter (the review's restore takes it)");
  assert.equal(first.model.hash, hashIn(first.file), "the answer's hash the file's: the next change goes by it");
  // A value, a tag list, a switch.
  const status = rowOf(first.file, "status");
  const valued = change(first.file, { op: "text", at: [status.line, status.col], text: "进行中" });
  assert.equal(propertiesOf(valued.file).inner, "status: 进行中");
  const kinds = writePropertiesInto(doc(), "yaml", "status: 草稿\ntags: [甲]\ndone: false").text;
  const tags = rowOf(kinds, "tags");
  const listed = change(kinds, { op: "tag-add", at: [tags.line, tags.col], text: "周报" });
  assert.equal(propertiesOf(listed.file).inner, "status: 草稿\ntags: [甲, 周报]\ndone: false", "a tag");
  const done = rowOf(listed.file, "done");
  const ticks = change(listed.file, { op: "bool", at: [done.line, done.col], on: true });
  assert.equal(propertiesOf(ticks.file).inner, "status: 草稿\ntags: [甲, 周报]\ndone: true", "a switch");
  // Undone: the front matter as it was before the change put back (the page's undo, the review's restore), the head's bytes only.
  const undone = change(ticks.file, { op: "restore", from: ticks.front.after, to: ticks.front.before });
  assert.equal(undone.file, listed.file, "undone: the file as it was before the change");
  const back = change(first.file, { op: "restore", from: first.front.after, to: first.front.before });
  assert.equal(back.file, plain, "the first property undone: no script, the file as it was");
  // The last property taken away: the script taken away with it, the file as it was.
  const removed = change(first.file, { op: "remove", at: [status.line, status.col] });
  assert.equal(removed.file, plain, "the last one taken away: the file as it was");
  // The same text: nothing written.
  const same = editGalleryProperties(valued.file, { op: "text", at: [rowOf(valued.file, "status").line, rowOf(valued.file, "status").col], text: "进行中", hash: hashIn(valued.file) });
  assert.equal(same.file, valued.file);
  assert.deepEqual(same.splices, []);
  // CRLF: its line ending kept, the head's indentation.
  const crlf = doc({ eol: "\r\n" });
  const crlfFirst = change(crlf, { op: "insert", where: "end", key: "k", value: "v" });
  const crlfTwo = change(crlfFirst.file, { op: "insert", where: "end", key: "k2", value: "v2" });
  assert.ok(crlfTwo.file.includes(`  <script type="application/yaml" data-gallery-properties>\r\nk: v\r\nk2: v2\r\n  </script>\r\n`), crlfTwo.file);
  assert.ok(!/(?<!\r)\n/.test(crlfTwo.file), "no bare \\n");
  // TOML: its own syntax, its bar a TOML one.
  const toml = writePropertiesInto(doc(), "toml", 'title = "属性"\nn = 1').text;
  assert.equal(frontOfGallery(toml).kind, "toml");
  const tomlChanged = change(toml, { op: "text", at: [rowOf(toml, "n").line, rowOf(toml, "n").col], text: "2" });
  assert.equal(propertiesOf(tomlChanged.file).inner, 'title = "属性"\nn = 2');
  // The words its head cannot hold, refused: nothing written. A front changed since (another hash): "changed".
  for (const [words, reason] of [["a </script> b", "script-end"], ["<!-- x", "comment"], ["x </head> y", "head-end"], ["<body>", "head-end"]]) {
    const out = editGalleryProperties(valued.file, { op: "text", at: [rowOf(valued.file, "status").line, rowOf(valued.file, "status").col], text: words, hash: hashIn(valued.file) });
    assert.equal(out.refused, reason, `${words}: ${JSON.stringify(out)}`);
    assert.equal(out.file, undefined);
  }
  assert.equal(editGalleryProperties(valued.file, { op: "text", at: [0, 0], text: "x", hash: "0".repeat(16) }).refused, "changed");
  // One it cannot read as properties (another type, cut short): refused, nothing written.
  const other = writePropertiesInto(doc(), "yaml", "a: 1").text.replace("application/yaml", "text/plain");
  assert.equal(editGalleryProperties(other, { op: "insert", where: "end", key: "b", value: "1", hash: "" }).refused, "type");
  // Its frame: the same with properties as without, as the view shows it too (shownSource keeps the script).
  assert.equal(frameOf(shownSource(listed.file, {}).text), frameOf(shownSource(plain, {}).text), "the view's frame the same");
  assert.ok(shownSource(listed.file, {}).text.includes("data-gallery-properties"), "the view keeps the script");
}

// ---------- 6. Its title, its bar, read and checked ----------
{
  const titled = writePropertiesInto(doc(), "yaml", "title: 属性\nstatus: 草稿").text;
  const renamed = retitledProperties(titled, { from: "属性", to: "新的标题" });
  assert.equal(propertiesOf(renamed).inner, "title: 新的标题\nstatus: 草稿", "the properties' title follows the big title");
  assert.equal(retitledProperties(titled, { from: "别的标题", to: "新的标题" }), titled, "one that said another title: left alone");
  assert.equal(retitledProperties(doc(), { from: "属性", to: "新的标题" }), doc(), "none: nothing");
  const quoted = writePropertiesInto(doc(), "yaml", 'title: "属性"').text;
  assert.equal(propertiesOf(retitledProperties(quoted, { from: "属性", to: "新: 标题" })).inner, 'title: "新: 标题"', "its quotes kept");
  const toml = writePropertiesInto(doc(), "toml", 'title = "属性"').text;
  assert.equal(propertiesOf(retitledProperties(toml, { from: "属性", to: "新" })).inner, 'title = "新"', "TOML too");
  const unread = writePropertiesInto(doc(), "yaml", "title: 属性\nx: [1").text;
  assert.equal(retitledProperties(unread, { from: "属性", to: "新" }), unread, "YAML that does not read: left alone");
  // The bar under the big title, drawn where it is served: once.
  const barred = withPropertiesBar(titled);
  assert.ok(barred.includes('<h1 class="doc-title">属性</h1><div class="doc-md-front"'), "right after the big title");
  assert.equal(withPropertiesBar(barred), barred, "never twice");
  assert.equal(withPropertiesBar(doc()), doc(), "none: as it was");
  // gallery read's facts and gallery check's findings.
  const facts = galleryPropertiesFacts(titled);
  assert.deepEqual({ kind: facts.kind, count: facts.count, source: facts.source, data: facts.data, problem: facts.problem }, { kind: "yaml", count: 1, source: "title: 属性\nstatus: 草稿", data: { title: "属性", status: "草稿" }, problem: null });
  assert.equal(galleryPropertiesFacts(doc()), null);
  assert.deepEqual(propertyFindings(titled), { failures: [], notes: [] }, "its title the big title's: nothing said");
  assert.match(propertyFindings(renamed).notes[0], /its properties' title is "新的标题" but its big title .* is "属性"/, "a title apart: a note");
  assert.match(propertyFindings(unread).failures[0], /YAML does not read/);
  const two = titled.replace("</head>", `  <script type="application/yaml" data-gallery-properties>\nb: 1\n  </script>\n</head>`);
  assert.match(propertyFindings(two).failures[0], /has 2 <script data-gallery-properties>/);
  assert.match(propertyFindings(titled.replace("application/yaml", "text/plain")).failures[0], /type="text\/plain"/);
  // The page's code (read-view.mjs nodesOf): its properties are none.
  const scripted = titled.replace("</head>", "<script>console.log(1)</script>\n</head>");
  const codeOf = async (text) => nodesOf(await openForReading(text)).code.map((each) => each.tag);
  assert.deepEqual(await codeOf(titled), [], "its properties: no page code");
  assert.deepEqual(await codeOf(scripted), ["script"], "a script of its own: page code");
  // One in its body: code (Gallery reads none there, so a conversion would lose it unsaid were it left out).
  assert.deepEqual(await codeOf(doc().replace("</main>", '</main>\n<script type="application/yaml" data-gallery-properties>\nx: 1\n</script>')), ["script"], "one in the body: page code");
  // What a conversion loses of them (src/transfer/convert/documents.mjs pageCounts; tests/unit/convert.mjs converts).
  assert.equal(propertyCount(doc()), 0, "none: 0");
  assert.equal(propertyCount(titled, { title: "属性" }), 1, "a title saying the big title left out");
  assert.equal(propertyCount(titled, { title: "别的" }), 2, "one saying another counted");
  assert.equal(propertyCount(titled), 2, "no big title given: every row");
  assert.equal(propertyCount(writePropertiesInto(doc(), "yaml", "# 一条注释\nstatus: 草稿").text, { title: "属性" }), 2, "a comment is a row");
  assert.equal(propertyCount(unread, { title: "属性" }), 1, "shown whole: one");
  assert.equal(propertyCount(two, { title: "属性" }), 2, "a second script: one more");
  assert.equal(propertyCount(titled.replace("application/yaml", "text/plain"), { title: "属性" }), 1, "a type of neither kind: one");
  assert.equal(propertyCount(writePropertiesInto(doc(), "yaml", "").text), 0, "an empty one: 0");
}

// ---------- 7. In a folder's runtime ----------
{
  const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-properties-")));
  const folder = path.join(temporary, "project");
  fs.mkdirSync(folder, { recursive: true });
  const reportFile = path.join(folder, "report.html");
  const otherFile = path.join(folder, "other.html");
  const START = doc();
  fs.writeFileSync(reportFile, START);
  fs.writeFileSync(otherFile, writePropertiesInto(doc(), "yaml", "title: 别的标题").text);
  const TOKEN = "c".repeat(32);
  const data = path.join(temporary, "data");
  const id = "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa";
  const runtime = createFolderRuntime({ id, root: folder, state: path.join(data, "folders", id.slice(3)), data, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const idOf = (relative) => runtime.store().list().find((each) => each.path === relative)?.id ?? null;
  const page = async (docId) => (await fetch(`${origin}/generated/${docId}.html`)).text();
  const read = () => fs.readFileSync(reportFile, "utf8");
  try {
    const docId = idOf("report.html");
    const opened = await page(docId);
    assert.equal(runtime.formatOf(docId), "gallery-html");
    assert.ok(!opened.includes('<div class="doc-md-front"'), "no properties: no bar");
    // The first property through the route: its head alone written, the answer the bar.
    const made = await post("/__gallery/md/properties", { slug: docId, hash: "", op: "insert", where: "end", key: "title", value: "属性" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(made.body.wrote, true);
    assert.match(made.body.bar, /^<div class="doc-md-front"[^>]*data-md-model=/);
    const written = read();
    assert.equal(propertiesOf(written).inner, "title: 属性");
    assert.equal(written.replace(/\n  <script type="application\/yaml" data-gallery-properties>\ntitle: 属性\n  <\/script>/, "").replace(/\n<meta name="gallery:id"[^\n]*/, ""), START.replace(/\n<meta name="gallery:id"[^\n]*/, ""), "its head's script alone (its Native ID as it was)");
    assert.equal(made.body.hash, hashIn(written));
    // A change against a front matter changed since: refused, nothing written; words its head cannot hold: refused.
    const stale = await post("/__gallery/md/properties", { slug: docId, hash: "0".repeat(16), op: "insert", where: "end", key: "x", value: "1" });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.reason, "changed");
    const cut = await post("/__gallery/md/properties", { slug: docId, hash: hashIn(written), op: "insert", where: "end", key: "x", value: "</script>" });
    assert.equal(cut.body.reason, "script-end", JSON.stringify(cut.body));
    assert.equal(read(), written, "nothing written");
    // GET its bar as the file is now; its editor's page and its read-only page with the bar under the big title.
    const got = await (await fetch(`${origin}/__gallery/md/properties?doc=${docId}`)).json();
    assert.equal(got.ok, true);
    assert.equal(got.bar, made.body.bar, "the bar as the file is now");
    const edited = await page(docId);
    assert.match(edited, /<h1 class="doc-title"[^>]*>[\s\S]*?<\/h1><div class="doc-md-front"/, "its editor's page: the bar under the big title");
    assert.ok(/<script type="application\/yaml" data-gallery-properties>/.test(edited), "its head's script kept on the page (no browser runs it)");
    // A commit renaming the big title: its properties' title follows (their title said the old one), nothing else of the head.
    const engine = runtime.galleryEdits();
    const report = await engine.read(docId);
    const { html, map } = instrument(report.text);
    engine.opened(report.text);
    const { document } = new JSDOM(html).window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    document.querySelector("h1.doc-title").textContent = "周报";
    const built = commits.build();
    assert.ok(built, "something to commit");
    const committed = await post("/__gallery/edit/commit", { slug: docId, opening: map.version, known: report.version, ...built.request });
    assert.equal(committed.status, 200, JSON.stringify(committed.body));
    const retitled = read();
    assert.match(retitled, /<h1 class="doc-title">周报<\/h1>/);
    assert.equal(propertiesOf(retitled).inner, "title: 周报", "its properties' title followed the big title");
    // gallery set --title (POST /__gallery/folder/set): the same.
    const set = await post("/__gallery/folder/set", { slug: docId, title: "月报", agent: true });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(propertiesOf(read()).inner, "title: 月报", "gallery set --title: its properties' title follows too");
    // One whose properties said another title: left alone.
    const otherId = idOf("other.html");
    await page(otherId);
    const otherSet = await post("/__gallery/folder/set", { slug: otherId, title: "新标题" });
    assert.equal(otherSet.status, 200, JSON.stringify(otherSet.body));
    assert.equal(propertiesOf(fs.readFileSync(otherFile, "utf8")).inner, "title: 别的标题", "another title than the big one: left alone");
    // A value changed by someone else: GET reads the bar again; its page's frame the same.
    const outside = read().replace("title: 月报", "title: 月报\nstatus: 外部");
    fs.writeFileSync(reportFile, outside);
    await runtime.galleryEdits().read(docId);
    const again = await (await fetch(`${origin}/__gallery/md/properties?doc=${docId}`)).json();
    assert.ok(again.bar.includes("外部"), "the bar as the file is now: someone else's value in it");
    // The export: the bar under the big title, open with no script (the YAML script runs nothing), the file as it was.
    const before = read();
    const place = makePlace({ fileId: docId, folderId: null, sourcePath: reportFile, baseDir: folder, resourceRoot: folder, locationRevision: "0", relativePath: "report.html" });
    const exported = (await exportGalleryFile({ place, options: { format: "html", content: "everything", paper: "A4", scale: 1 }, info: { title: "月报" }, directory: temporary })).data.toString("utf8");
    assert.match(exported, /<h1 class="doc-title"[^>]*>[\s\S]*?<\/h1><div class="doc-md-front"/, "the export: the bar under the big title");
    assert.ok(exported.includes("外部"));
    assert.equal(read(), before, "exporting writes nothing");
  } finally {
    server.close();
    await runtime.close();
  }
  // gallery read and gallery check of the file (a file opened by itself: its own data folder).
  const env = { ...process.env, GALLERY_DATA_DIR: path.join(temporary, "cli-data"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_DEFAULT_WORKSPACE: path.join(temporary, "cli-home"), GALLERY_LANGUAGE: "zh" };
  const gallery = (...args) => spawnSync(process.execPath, [path.join(root, "src", "cli", "bin.mjs"), ...args], { env, encoding: "utf8", timeout: 120_000 });
  const nested = path.join(temporary, "nested.html");
  // (with a viewport line, which gallery check asks of every document)
  const viewed = (text) => text.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">');
  fs.writeFileSync(nested, writePropertiesInto(viewed(doc()), "yaml", "title: 属性\nauthor:\n  name: 甲\n  team: 乙").text);
  const shown = gallery("read", nested);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /属性（<head> 里的 <script data-gallery-properties>，第 \d+–\d+ 行，YAML）：\n  title: 属性\n  author:\n    name: 甲\n    team: 乙\n/, shown.stdout);
  assert.ok(shown.stdout.indexOf("属性（") < shown.stdout.indexOf("正文。"), "first");
  const json = JSON.parse(gallery("read", nested, "--format", "json").stdout);
  assert.deepEqual(json.properties.data, { title: "属性", author: { name: "甲", team: "乙" } });
  assert.equal(json.properties.source, "title: 属性\nauthor:\n  name: 甲\n  team: 乙");
  assert.equal(json.properties.problem, null);
  const checked = gallery("check", "--no-look", nested);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  fs.writeFileSync(nested, writePropertiesInto(viewed(doc()), "yaml", "title: 别的\nx: [1").text);
  const failed = gallery("check", "--no-look", nested);
  assert.notEqual(failed.status, 0, "YAML that does not read: a failure");
  assert.match(failed.stdout + failed.stderr, /YAML does not read/);
  fs.writeFileSync(nested, writePropertiesInto(viewed(doc()), "yaml", "title: 别的").text);
  const noted = gallery("check", "--no-look", nested);
  assert.equal(noted.status, 0, noted.stdout + noted.stderr);
  assert.match(noted.stdout + noted.stderr, /note [^\n]*its properties' title is "别的" but its big title/, "a title apart: a note");
}

console.log("Checked a Gallery document's properties in its head: the script written for a kind and a source in the file's line ending and indentation, the words it cannot hold refused with their reasons; read by a parse tree (none in a comment, a template, a style or the body), its source byte for byte, its ranges, its kind by its type, two counted, a BOM counted, a head cut short inside it; the first written after the description (else the last meta, else <head>), a change written into the source alone, the same writing nothing, taken away leaving the text it was added to, its line breaks kept or written afresh so that every source reads back; CRLF, a BOM and tabs; TOML and a kind changed; the refusals writing nothing; the Markdown corpus's front matters carried over byte for byte; its property table's changes written into its head alone (the first, a value, a tag, a switch, the last taken away, undone; CRLF, TOML; the words its head cannot hold refused), its frame the same whatever its properties; its title following the big title only where it said the old one; its bar under the big title; gallery read and check's facts and findings; its script no page code; in a folder's runtime: the route, the bar, the pages, a commit's and gallery set's rename, the export, gallery read and check.");
