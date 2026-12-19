import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { applyTextPlan } from "../../src/core/formats.mjs";
import { NO_ADDRESS, elementTablesOf, projectPage, readPage, textHash } from "../../src/formats/web-html/projection.mjs";
import { ADDRESS_MOST, REFUSALS, addressProblem, depthOf, differenceOf, planEdit, planTextEdit } from "../../src/formats/web-html/put.mjs";
import { projectedOf } from "../../src/formats/web-html/web-parse.mjs";
import { memorySource } from "../../src/core/formats.mjs";
import { addressFrom } from "../../src/server/folder-attachments.mjs";
import { readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { createTally } from "./format-corpus-kit.mjs";
import { addressRefused, chromeElements, judgePlan, judgeWritten, operationsFor } from "./fixtures/web-html-judge.mjs";

// A plain page's pictures and links (MF-11; docs/folders.md "Its write-back
// kernel", "A picture changed, a link's address"): src/formats/web-html/projection.mjs's elements' tables and put.mjs's
// { op: "attribute" }:
//   1. the tables: every HTML <img> and <a> the bridge counts, in document order, by the hash of the address the frame sees,
//      and why one does not edit (each reason once);
//   2. writes: the value alone changed, its quotes as they were (double, single, none: quoted then; a bare one given ="…"), &
//      and the quote escaped, the references elsewhere in it kept, one cut into refused, a text and an address in one plan;
//   3. the addresses each kind takes, and a picture's held inside the folder's root (depth), as the URL parser reads them;
//   4. the page parsed again: a write that reads back otherwise refused (differenceOf);
//   5. a relative address made for an upload (folder-attachments.mjs addressFrom: Chinese, spaces, # and ? encoded);
//   6. the three rates on the corpus's plain pages and on pages made of pictures and links, judged apart from the planner
//      (tests/unit/fixtures/web-html-judge.mjs), silent corruption none.

const settled = { settled: true };
const plan = (text, ops, options = settled) => planTextEdit(text, ops, options);
const write = (text, ops, options = settled) => {
  const made = plan(text, ops, options);
  assert.ok(!made.refused, `written: ${JSON.stringify(made.refused)}`);
  return applyTextPlan(text, made);
};
const reasonOf = (text, ops, options = settled) => plan(text, ops, options).refused?.[0]?.reason ?? null;
const image = (ordinal, before, after) => ({ op: "attribute", kind: "image", ordinal, before, after });
const link = (ordinal, before, after) => ({ op: "attribute", kind: "link", ordinal, before, after });
const pageOf = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

// ---------- 1. the tables ----------
{
  const page = pageOf(`<p><img src="a.png"><a href="x.html">x</a></p>
<template><img src="t.png"><a href="t.html">t</a></template>
<object data="o.swf"><img src="o.png"><a href="o.html">o</a></object>
<script>"<img src=q.png>"</script>
<svg><a href="s.html"><text>s</text></a><image href="i.png"/><foreignObject><img src="f.png"><a href="f.html">f</a></foreignObject></svg>
<math><mi><img src="m.png"></mi></math>
<IMG SRC="up.png"><img src="e.png" srcset="e2.png 2x"><picture><source srcset="p.webp"><img src="p.png"></picture><picture><img src="q.png"></picture>
<img><a>none</a><a href=" javascript:x()">js</a><img src="java&#115;cript:x"><a href="y.html" data-gallery-href="mine">m</a><img src="d1.png" src="d2.png"><select><option><img src="s.png"></option></select>`);
  const read = readPage(page);
  const values = (list) => list.map((entry) => [entry.value, entry.editable ? 1 : entry.reason]);
  assert.deepEqual(values(read.images), [
    ["a.png", 1], ["f.png", "foreign"], ["m.png", "foreign"], ["up.png", 1], ["e.png", "srcset"], ["p.png", "srcset"], ["q.png", 1],
    [null, "unaddressed"], [null, "scripted"], ["d1.png", "attributes"],
  ], "the pictures: never a template's, a <select>'s, a plugin's or a script's; an SVG <image> none; each reason");
  assert.deepEqual(values(read.links), [["x.html", 1], ["f.html", "foreign"], [null, "unaddressed"], [null, "scripted"], ["mine", "projected"]], "the links: an HTML <a> alone (an SVG <a> none)");
  // The hash is of what the frame reads (src; a link's data-gallery-href), the same in a browser's DOM of the projection.
  const projection = projectPage(page);
  const browser = chromeElements(projection.html);
  assert.deepEqual(browser.image, projection.images.map((row) => row.hash), "the pictures' hashes: the projection's DOM");
  assert.deepEqual(browser.link, projection.links.map((row) => row.hash), "the links' hashes: the projection's DOM");
  assert.equal(projection.images[7].hash, NO_ADDRESS);
  assert.equal(projection.images[0].hash, textHash("a.png"));
  // What the worker sends a frame: [hash, 1] or [hash, 0, reason], no place of the file.
  const sent = elementTablesOf(read);
  assert.deepEqual(sent.image[0], [textHash("a.png"), 1]);
  assert.deepEqual(sent.image[4], [textHash("e.png"), 0, "srcset"]);
  assert.deepEqual(projectedOf(read).elements, sent, "the worker's project job carries them");
  for (const reason of ["srcset", "unaddressed", "scripted", "projected", "remade", "based"]) assert.ok(reason in REFUSALS, reason);
  // One start tag the parser made into more than one link (MF-11's review M1): the adoption agency's clone around a block (no
  // tag of its own) and the link made again in a later paragraph (its start tag's place): one attribute list, one address in the
  // file for them all; every one of them refused, the one written in the file too.
  const cloned = readPage(pageOf(`<a href="x.html"><p>一</a>二</p>`));
  assert.deepEqual(values(cloned.links), [["x.html", "remade"], ["x.html", "remade"]]);
  const reopened = readPage(pageOf(`<p><a href="x.html">一</p><p>二</p><p><a href="y.html">三</a></p>`));
  assert.deepEqual(values(reopened.links), [["x.html", "remade"], ["x.html", "remade"], ["y.html", 1]], "the link left open and made again refused, the next one not");
  assert.equal(readPage(pageOf(`<b><a href="m.html">q<p>r</b>s</a>`)).links.every((row) => row.reason === "remade"), true);
  for (const ordinal of [0, 1]) assert.equal(reasonOf(pageOf(`<p><a href="x.html">一</p><p>二</p>`), link(ordinal, "x.html", "n.html")), "remade");
  // The judge, its elements each of their own attribute list as a browser's DOM, sees such a write change two links: corrupt.
  {
    const page = pageOf(`<p><a href="x.html">一</p><p>二</p>`);
    assert.equal(judgeWritten(Buffer.from(page), link(0, "x.html", "n.html"), Buffer.from(page.replace("x.html", "n.html"))).outcome, "corrupt", "the judge: two links changed");
  }
  // A page with a <base href> (its review M3): a picture's relative address is read from there, not from the page's folder;
  // its pictures refused (the first HTML <base> with an href; one in a template, or in an <svg>, none), its links not.
  assert.deepEqual(values(readPage(pageOf(`<base href="../"><img src="a.png"><a href="x.html">x</a>`)).images), [["a.png", "based"]]);
  assert.deepEqual(values(readPage(pageOf(`<base href="../"><img src="a.png"><a href="x.html">x</a>`)).links), [["x.html", 1]]);
  assert.equal(readPage(pageOf(`<base target="_blank"><img src="a.png">`)).images[0].editable, true, "a <base> with no href: none");
  assert.equal(readPage(pageOf(`<template><base href="../"></template><svg><base href="../"/></svg><img src="a.png">`)).images[0].editable, true, "a template's, an SVG's: none");
  assert.equal(readPage(pageOf(`<img src="a.png"><base href="https://cdn.example.com/">`)).images[0].reason, "based", "after the picture: the document's base all the same");
  assert.equal(readPage(pageOf(`<base href="../"><img src="a.png">`)).based, "../");
  assert.equal(projectedOf(readPage(pageOf(`<base href="../"><img src="a.png">`))).based, true, "the worker tells it (the upload refuses)");
  assert.equal(projectedOf(readPage(pageOf(`<img src="a.png">`))).based, false);
  assert.equal(reasonOf(pageOf(`<base href="../"><img src="a.png">`), image(0, "a.png", "assets/x.png")), "based");
  {
    const page = pageOf(`<base href="../"><img src="a.png">`);
    assert.equal(judgeWritten(Buffer.from(page), image(0, "a.png", "b.png"), Buffer.from(page.replace("a.png", "b.png"))).outcome, "corrupt", "the judge: a picture written on a page with a <base>");
  }
  // After a <select> that Chrome reads by other rules: refused, as its texts are.
  assert.equal(readPage(pageOf(`<select><style>x</style></select><img src="a.png">`)).images[0].reason, "select");
  // A page whose words do not edit: its elements none either (the page's reason).
  assert.equal(readPage(`<!doctype html><meta charset="gbk"><img src="a.png">`).images[0].reason, "charset");
}

// ---------- 2. writes ----------
{
  const page = pageOf(`<img src="a.png" alt="x"><img src='b.png'><img src=c.png><img src><IMG SRC = "d.png"><a href="x.html?a=1&amp;b=2">x</a><a href="?q=1&copy=2">c</a><a href='&#x2F;x'>s</a>`);
  const changed = (ops, from, to) => assert.equal(write(page, ops), page.replace(from, to));
  // Each kind of quoting kept; & and the quote escaped; an unquoted value quoted; a bare one given one.
  changed(image(0, "a.png", `新 "图" & 'x'.png`), `src="a.png"`, `src="新 &quot;图&quot; &amp; 'x'.png"`);
  changed(image(1, "b.png", `it's "q".png`), `src='b.png'`, `src='it&#39;s "q".png'`);
  changed(image(2, "c.png", "c 2.png"), "src=c.png", `src="c 2.png"`);
  changed(image(3, "", "e.png"), "<img src>", `<img src="e.png">`);
  changed(image(4, "d.png", "e.png"), `SRC = "d.png"`, `SRC = "e.png"`);
  // The references elsewhere in the value as written; one the change takes whole goes with it.
  changed(link(0, "x.html?a=1&b=2", "x.html?a=1&b=3"), "b=2", "b=3");
  changed(link(0, "x.html?a=1&b=2", "y.html?a=1&b=2"), `href="x.html`, `href="y.html`);
  changed(link(0, "x.html?a=1&b=2", "x.html"), "x.html?a=1&amp;b=2", "x.html");
  changed(link(0, "x.html?a=1&b=2", "新.html"), "x.html?a=1&amp;b=2", "新.html");
  // A named reference with no semicolon followed by "=" is no reference in a value: kept, the change beside it refused.
  assert.equal(readPage(page).links[1].value, "?q=1&copy=2");
  changed(link(1, "?q=1&copy=2", "?q=2&copy=2"), "q=1&copy", "q=2&copy");
  assert.equal(reasonOf(page, link(1, "?q=1&copy=2", "?q=1&copy-2")), "entity", "right after one with no semicolon: refused");
  assert.equal(reasonOf(page, link(2, "/x", "/y")), null, "a numeric reference kept, the change after it");
  changed(link(2, "/x", "/y"), "&#x2F;x", "&#x2F;y");
  // A bare & that the new part would make a reference written again as &amp;.
  const bare = pageOf(`<a href="a&">x</a>`);
  assert.equal(write(bare, link(0, "a&", "a&ampb")), bare.replace(`"a&"`, `"a&amp;ampb"`));
  // "&b" reads as no reference and is one run all the same: a change cutting into it refused.
  assert.equal(reasonOf(pageOf(`<a href="a&b">x</a>`), link(0, "a&b", "a&xb")), "entity");
  // Two operations in one plan: a link's words and its address.
  const both = write(page, [{ op: "text", ordinal: readPage(page).texts.findIndex((entry) => entry.value === "x"), before: "x", after: "链接" }, link(0, "x.html?a=1&b=2", "y.html")]);
  assert.ok(both.includes(`<a href="y.html">链接</a>`), both);
  // The same address: nothing to write.
  assert.deepEqual(plan(page, image(0, "a.png", "a.png")).edits, []);
  // CRLF, a byte-order mark: kept.
  const crlf = `\ufeff<!doctype html>\r\n<p>\r\n<img\r\n src="a.png"\r\n alt="x">\r\n</p>\r\n`;
  assert.equal(write(crlf, image(0, "a.png", "b.png")), crlf.replace("a.png", "b.png"));
  // A value written over lines (an LF in it): its words before as the DOM has them.
  const lines = `<p><a href="a\r\nb">x</a></p>`;
  assert.equal(readPage(lines).links[0].value, "a\nb");
  assert.equal(write(lines, link(0, "a\nb", "a.html")), `<p><a href="a.html">x</a></p>`);
}

// ---------- every refusal of an address's write ----------
{
  const page = pageOf(`<img src="a.png"><a href="x.html">x</a><img src="e.png" srcset="e2.png 2x"><svg><foreignObject><img src="f.png"></foreignObject></svg>`);
  const cases = [
    ["operation", { op: "attribute", kind: "video", ordinal: 0, before: "a.png", after: "b.png" }],
    ["ordinal", image(9, "a.png", "b.png")],
    ["ordinal", image(-1, "a.png", "b.png")],
    ["before", image(0, "z.png", "b.png")],
    ["srcset", image(1, "e.png", "b.png")],
    ["foreign", image(2, "f.png", "b.png")],
    ["address", image(0, "a.png", "")],
    ["address", image(0, "a.png", "a\nb.png")],
    ["address", image(0, "a.png", "a\tb.png")],
    ["address", image(0, "a.png", "\ud800.png")],
    ["address", image(0, "a.png", "x".repeat(ADDRESS_MOST + 1))],
    ["scheme", image(0, "a.png", "javascript:alert(1)")],
    ["scheme", link(0, "x.html", " JaVaScRiPt:alert(1)")],
    ["scheme", link(0, "x.html", "vbscript:x")],
    ["scheme", image(0, "a.png", "data:image/png;base64,AAAA")],
    ["scheme", link(0, "x.html", "data:text/html,x")],
    ["scheme", link(0, "x.html", "file:///C:/x")],
    ["scheme", image(0, "a.png", "C:\\x.png")],
    ["scheme", image(0, "a.png", "mailto:a@example.com")],
    ["scheme", link(0, "x.html", "ftp://x")],
    ["outside", image(0, "a.png", "../x.png")],
    ["outside", image(0, "a.png", "a/../../x.png")],
    ["outside", image(0, "a.png", "..\\x.png")],
    ["outside", image(0, "a.png", "%2e%2e/x.png")],
    ["outside", image(0, "a.png", ".%2E/x.png")],
    ["outside", image(0, "a.png", "a%2f..%2f..%2fx.png")],
    ["outside", image(0, "a.png", "/x.png")],
    // MF-11's review M2: a Windows drive letter (the disk's reading: another drive), an http: with no // (a relative address).
    ["outside", image(0, "a.png", "C|/Windows/win.ini")],
    ["outside", image(0, "a.png", "c|\\Windows\\win.ini")],
    ["outside", image(0, "a.png", "D|")],
    ["outside", image(0, "a.png", "http:../x.png")],
    ["outside", image(0, "a.png", "HTTP:../../x.png")],
    ["outside", image(0, "a.png", "http:..\\..\\x.png")],
    ["outside", image(0, "a.png", "http:%2e%2e/x.png")],
    ["outside", image(0, "a.png", "http:/x.png")],
    ["outside", image(0, "a.png", "https:/x.png")],
  ];
  for (const [reason, op] of cases) assert.equal(reasonOf(page, op), reason, `${reason}: ${JSON.stringify(op.after ?? op.kind).slice(0, 60)}`);
  for (const reason of ["address", "scheme", "outside"]) assert.ok(reason in REFUSALS, reason);
  // What each kind takes.
  for (const ok of ["b.png", "图片/新%20图.png", "a/../b.png", "./b.png", "//cdn.example.com/x.png", "https://example.com/x.png?a=1&b=2", "HTTP://X/y.png", "x.png#a", "http:b.png", "https:\\\\cdn.example.com/x.png", "x/../C|/a.png", "Cx|.png"]) assert.equal(addressProblem("image", ok), null, ok);
  for (const ok of ["C|/x.html", "http:../x.html"]) assert.equal(addressProblem("link", ok), null, `a link may lead anywhere: ${ok}`);
  for (const ok of ["../x.html", "/root.html", "#top", "?q=1", "https://example.com", "mailto:a@example.com", "tel:+86 10", "  https://x  ", "\u00a0javascript:x"]) assert.equal(addressProblem("link", ok), null, ok);
  // A picture of a page in a folder of the root: one ".." inside it, two outside.
  assert.equal(addressProblem("image", "../x.png", 1), null);
  assert.equal(addressProblem("image", "../../x.png", 1), "outside");
  assert.equal(addressProblem("image", "a/../../x.png", 1), null);
  assert.equal(reasonOf(page, image(0, "a.png", "../x.png"), { settled: true, depth: 1 }), null);
  // The judge's own reading of the URL parser agrees on each case above.
  for (const [reason, op] of cases) if (op.kind && ["address", "scheme", "outside"].includes(reason)) assert.notEqual(addressRefused(op.kind, op.after, 0), null, `the judge refuses ${JSON.stringify(op.after).slice(0, 40)} too`);
  // A text's refusals stay its own: a text operation on an element's ordinal is the text's.
  assert.equal(reasonOf(page, { op: "attribute", kind: "image", ordinal: 1.5, before: "a", after: "b" }), "ordinal");
}

// ---------- the depth: a place's ----------
{
  assert.equal(depthOf({ relativePath: "page.html" }), 0);
  assert.equal(depthOf({ relativePath: "a/b/page.html" }), 2);
  assert.equal(depthOf({ baseDir: "C:\\f\\a", resourceRoot: "C:\\f" }), 1);
  assert.equal(depthOf({ baseDir: "/f", resourceRoot: "/f" }), 0);
  assert.equal(depthOf(null), 0);
  const page = pageOf(`<img src="a.png">`);
  const ctx = (relativePath) => ({ source: memorySource(page), settled: true, place: { relativePath } });
  assert.equal((await planEdit(ctx("sub/page.html"), image(0, "a.png", "../assets/x.png"))).refused, undefined, "a page in a folder: one .. inside the root");
  assert.equal((await planEdit(ctx("page.html"), image(0, "a.png", "../assets/x.png"))).refused?.[0]?.reason, "outside", "at the root: outside");
}

// ---------- 4. the page parsed again ----------
{
  const page = pageOf(`<img src="a.png" alt="x"><img src="b.png">`);
  const read = readPage(page);
  const entry = read.images[0];
  // Written with another attribute changed too: told.
  const wrong = page.replace(`src="a.png" alt="x"`, `src="z.png" alt="y"`);
  assert.notEqual(differenceOf(read, wrong, [{ entry, after: "z.png", attribute: true }]), null, "another attribute changed: told");
  const right = page.replace(`src="a.png"`, `src="z.png"`);
  const again = readPage(page);
  assert.equal(differenceOf(again, right, [{ entry: again.images[0], after: "z.png", attribute: true }]), null, "that address alone: none");
  // The judge sees what it is for: a byte outside the attribute, another value, a reference written again.
  const units = (edits) => ({ kind: "units", base: "0".repeat(16), edits, interpretation: "web-html" });
  const at = (needle) => page.indexOf(needle);
  const op = image(0, "a.png", "z.png");
  assert.equal(judgePlan(Buffer.from(page), op, units([{ start: at("a.png"), end: at("a.png") + 1, text: "z" }])).outcome, "correct");
  assert.equal(judgePlan(Buffer.from(page), op, units([{ start: at("a.png"), end: at("a.png") + 1, text: "y" }])).outcome, "corrupt", "another value");
  assert.equal(judgePlan(Buffer.from(page), op, units([{ start: at(`"x"`) + 1, end: at(`"x"`) + 2, text: "y" }, { start: at("a.png"), end: at("a.png") + 1, text: "z" }].sort((a, b) => a.start - b.start))).outcome, "corrupt", "a byte outside");
  const scripted = image(0, "a.png", "javascript:x");
  assert.equal(judgePlan(Buffer.from(page), scripted, units([{ start: at("a.png"), end: at("a.png") + 5, text: "javascript:x" }])).outcome, "corrupt", "an address it must not take");
}

// ---------- 5. an upload's address ----------
{
  assert.equal(addressFrom("page.html", "assets/image-0123.png"), "assets/image-0123.png");
  assert.equal(addressFrom("a/page.html", "assets/x.png"), "../assets/x.png");
  assert.equal(addressFrom("a/page.html", "a/assets/x.png"), "assets/x.png");
  assert.equal(addressFrom("page.html", "图片 素材/a#b?c%.png"), "%E5%9B%BE%E7%89%87%20%E7%B4%A0%E6%9D%90/a%23b%3Fc%25.png", "Chinese, a space, #, ? and % encoded");
  // What it makes, the kernel takes inside the folder.
  assert.equal(addressProblem("image", addressFrom("a/b/page.html", "x/图 1.png"), 2), null);
  assert.equal(addressProblem("image", addressFrom("a/b/page.html", "图 1.png"), 2), null);
}

// ---------- 6. the three rates ----------
{
  const tally = createTally();
  const reasons = {};
  const made = [
    pageOf(`<p><img src="a.png" alt="一"><img src='b.png'><img src=c.png><img src><a href="x.html?a=1&amp;b=2">x</a> <a href='y.html'>y</a> <a href=z.html>z</a> <a href="?q=1&copy=2">c</a> <a href="&#x2F;s">s</a></p>`),
    `\ufeff<!DOCTYPE html>\r\n<html>\r\n<body>\r\n<A HREF = "Up.html" >大写</A>\r\n<IMG SRC=  'pic one.png'  ALT=x>\r\n<a href="a\r\nb">两行</a>\r\n</body>\r\n</html>\r\n`,
    pageOf(`<table><tr><td><a href="t.html">表</a><img src="t.png"></td></tr></table><ul><li><a href="#一">一<img src="li.png"></a></ul><b><a href="m.html">q<p>r</b>s</a>`),
    pageOf(`<picture><source srcset="p.webp"><img src="p.png"></picture><img src="e.png" srcset="e2.png 2x"><svg><a href="s.html"><text>s</text></a></svg><a href="javascript:x">js</a><a>no</a>`),
    `<img src="x.png?a=1&amp;b=2&amp;c=&quot;q&quot;"><a href="mailto:a@example.com?subject=&#20320;">信</a><a href=https://example.com/a?b=1&c=2>web</a>`,
  ];
  const pages = [...samplesOf("html").map((sample) => ({ sample, bytes: readSample(sample) })), ...made.map((text, index) => ({ sample: { id: `made-${index}`, tags: ["made"] }, bytes: Buffer.from(text) }))];
  for (const { sample, bytes } of pages) {
    let input;
    try {
      input = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      input = bytes;
    }
    // The tables as a browser's DOM of the projection counts them.
    const projection = projectPage(input);
    if (projection.ok && projection.html) {
      const browser = chromeElements(projection.html);
      assert.deepEqual(browser.image, projection.images.map((row) => row.hash), `${sample.id}: the pictures' table`);
      assert.deepEqual(browser.link, projection.links.map((row) => row.hash), `${sample.id}: the links' table`);
    }
    for (const seed of [3, 11]) {
      for (const op of operationsFor(bytes, { seed: seed + sample.id.length, count: 2, perText: 6 }).filter((each) => each.op === "attribute")) {
        const planned = planTextEdit(input, op, settled);
        if (planned.refused) {
          assert.ok(planned.refused[0].reason in REFUSALS, `a refusal of a known code: ${planned.refused[0].reason}`);
          reasons[planned.refused[0].reason] = (reasons[planned.refused[0].reason] ?? 0) + 1;
        }
        tally.add(sample, judgePlan(bytes, op, planned), JSON.stringify(op).slice(0, 160));
      }
    }
  }
  tally.assertNoSilentCorruption({ minimum: 200 });
  const rates = tally.rates();
  assert.ok(rates.correct > 0.3, `written often enough: ${tally.line()}`);
  console.log(`web-html addresses, the corpus's plain pages and made ones: ${tally.line()} (refused: ${Object.entries(reasons).map(([code, count]) => `${code} ${count}`).join(", ")})`);
}

console.log("web-html-attributes: ok");
