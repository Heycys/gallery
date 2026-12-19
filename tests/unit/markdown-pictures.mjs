import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { htmlPicture, htmlPictureLines } from "../../src/formats/markdown/pictures.mjs";
import { embedParts, markdownAlt, shareOfWidth, sizeHint, sizeStyle, widthOfShare, writtenShare } from "../../src/shared/markdown-picture.mjs";

// A Markdown file's pictures as image blocks of their width and side (md-blocks, 2026-12-13; docs/folders.md "Pictures"):
// the HTML GitHub and Obsidian both read of a picture's width and side (`<p align="center"><img src width></p>`, a bare
// `<img>` at the left) read as an image block (src/formats/markdown/pictures.mjs, render.mjs), its width a share of the
// reading width (src/shared/markdown-picture.mjs), and an image block written back so when its side or width is one
// `![alt](src)` cannot say: in the form the file had (its wrapper's tag, a width as written while the share is the same,
// the picture's own text while only its side changed), every other block byte for byte.

const options = { doc: "abcd1234", name: "n.md" };

// ---------- a width and its share ----------
assert.equal(shareOfWidth("240"), "0.337", "240 of 712 pixels");
assert.equal(shareOfWidth("240px"), "0.337", "px said");
assert.equal(shareOfWidth("50%"), "0.5", "a percentage");
assert.equal(shareOfWidth("2000"), "1", "wider than the reading width: all of it");
assert.equal(shareOfWidth("0"), null, "no width");
for (const width of ["auto", "12em", "-5", "", "1e3"]) assert.equal(shareOfWidth(width), null, `${JSON.stringify(width)}: no width the page can say`);
assert.equal(widthOfShare("0.337"), "240");
assert.equal(widthOfShare(1), "100%", "all of the reading width: 100%");
assert.equal(widthOfShare("x"), null);
for (let px = 1; px < 712; px++) assert.equal(widthOfShare(shareOfWidth(String(px))), String(px), `${px}px read and written the same`);
assert.equal(widthOfShare(shareOfWidth("712")), "100%", "the reading width: all of it");
for (let step = 1; step < 1000; step++) {
  const share = step / 1000;
  const written = writtenShare(share);
  assert.equal(writtenShare(written), written, `${share}: the share written is its own fixed point`);
  assert.equal(shareOfWidth(widthOfShare(written)), written, `${share}: what the page shows is what the file reads back`);
}

// ---------- what HTML is a picture ----------
const seen = (html) => {
  const found = htmlPicture(html);
  return found && { src: found.src, alt: found.alt, width: found.width, share: found.share, side: found.side, href: found.href, wrapper: found.wrapper };
};
assert.deepEqual(seen('<p align="center">\n  <img src="logo.png" width="240" alt="Logo">\n</p>'), { src: "logo.png", alt: "Logo", width: "240", share: "0.337", side: "center", href: null, wrapper: "p" }, "a README's centred logo");
assert.deepEqual(seen('<img src="a.png" width="50%">'), { src: "a.png", alt: "", width: "50%", share: "0.5", side: "left", href: null, wrapper: null }, "a bare picture: at the left, as GitHub puts it");
assert.deepEqual(seen('<div align="right"><a href="https://e.com"><img src="a.png"></a></div>'), { src: "a.png", alt: "", width: null, share: null, side: "right", href: "https://e.com", wrapper: "div" }, "in a link, at the right");
assert.deepEqual(seen("<p><img src='a.png' alt='x'></p>"), { src: "a.png", alt: "x", width: null, share: null, side: "left", href: null, wrapper: "p" }, "a paragraph of no align: the left");
assert.equal(htmlPicture('<img src="a.png" title="t">')?.title, "t", "a picture's title: kept with it (the page shows it, the writer writes it)");
assert.equal(htmlPicture('<a href="x" title="t"><img src="a.png"></a>')?.linkTitle, "t", "its link's title too");
assert.equal(htmlPicture('<p align="center"><img src="a.png" width="45%"></p>').share, "0.449", "45%: the share of the 320 pixels it is written back as (a share the file holds)");
assert.equal(htmlPicture('<p align="center"><img src="a.png"></p>').oneLine, true, "one line");
assert.equal(htmlPicture('<p align="center">\n  <img src="a.png">\n</p>').oneLine, false, "three lines");
for (const html of [
  '<img src="a.png" height="40">', '<img src="a.png" class="c">', '<img src="a.png" style="width: 10px">',
  '<img src="a.png" width="auto">', '<p align="justify"><img src="a.png"></p>', '<p class="x"><img src="a.png"></p>', '<p>Words <img src="a.png"></p>',
  '<p><img src="a.png"><img src="b.png"></p>', '<img src="javascript:alert(1)">', '<a href="javascript:x"><img src="a.png"></a>', '<a href="x" class="c"><img src="a.png"></a>',
  '<span><img src="a.png"></span>', '<p align="center"><b><img src="a.png"></b></p>', "<img>", '<picture><img src="a.png"></picture>', "<div>no picture</div>",
  // Narrower than the least the page sizes a picture to (SPAN_SIZE.min, 71 of 712 pixels): an icon as small as it is written.
  '<img src="a.png" width="32">', '<p align="center"><img src="icon.png" width="64"></p>', '<img src="a.png" width="5%">', '<img src="a.png" width="70">',
]) assert.equal(htmlPicture(html), null, `${html}: no picture the page can say all of`);
assert.ok(htmlPicture('<img src="a.png" width="71">'), "71 pixels: as small as the page sizes one (0.1)");

// ---------- the lines it is written as ----------
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "", share: "0.5", side: "center", href: null }), ['<p align="center">', '  <img src="a.png" width="356">', "</p>"], "centred: a paragraph of align center, the width in pixels");
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "A", share: null, side: "left", href: null }), ['<img src="a.png" alt="A">'], "at the left in no link: a bare picture");
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "", share: "1", side: "right", href: "https://e.com" }), ['<p align="right">', '  <a href="https://e.com"><img src="a.png" width="100%"></a>', "</p>"], "in a link: in a paragraph (a link's line is no HTML block of its own)");
assert.deepEqual(htmlPictureLines({ src: 'a"b.png', alt: "x\ny", share: null, side: "center", href: null }), ['<p align="center">', '  <img src="a&quot;b.png" alt="x y">', "</p>"], "escaped, its words on one line");
const was = htmlPicture('<div align="center">\n  <img src="a.png" width="50%" alt="A">\n</div>');
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "A", share: "0.5", side: "right", href: null }, was), ['<div align="right">', '  <img src="a.png" width="50%" alt="A">', "</div>"], "only its side changed: its wrapper's tag and its picture's own text kept");
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "A", share: "0.25", side: "center", href: null }, was), ['<div align="center">', '  <img src="a.png" alt="A" width="178">', "</div>"], "its width changed: written in pixels");
const one = htmlPicture('<div align="center"><img src="a.png" width="50%" alt="A"></div>');
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "A", share: "0.5", side: "right", href: null }, one), ['<div align="right"><img src="a.png" width="50%" alt="A"></div>'], "one line: one line still, its picture as written");
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "", share: null, side: "center", href: null }, htmlPicture('<img src="a.png">')), ['<p align="center"><img src="a.png"></p>'], "a bare picture centred: one line, as it was");
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "A", title: 'say "hi"', share: null, side: "right", href: "https://e.com", linkTitle: "L" }), ['<p align="right">', '  <a href="https://e.com" title="L"><img src="a.png" alt="A" title="say &quot;hi&quot;"></a>', "</p>"], "its titles written");
const pct = htmlPicture('<p align="center"><img src="a.png" width="45%"></p>');
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "", share: "0.449", side: "right", href: null }, pct), ['<p align="right"><img src="a.png" width="45%"></p>'], "a width in percent kept while its share is the one it reads as");
const plain = htmlPicture('<p><img src="a.png"></p>');
assert.deepEqual(htmlPictureLines({ src: "a.png", alt: "", share: null, side: "left", href: null }, plain), ['<p><img src="a.png"></p>'], "a paragraph of no align kept so");

// ---------- the view ----------
const README = '# T\n\n<p align="center">\n  <img src="assets/logo.png" width="240" alt="logo">\n</p>\n\n<img src="a.png" width="50%">\n\n![plain](b.png)\n\n[![linked](c.png)](https://e.com)\n\n<p align="center"><img src="d.png" height="40"></p>\n\nafter\n';
const v = view(README, options);
const figures = [...v.text.matchAll(/<figure[^>]*>.*?<\/figure>/g)].map((match) => match[0].replace(/ data-block-id="[a-z][a-z0-9]{7}"/, ""));
assert.deepEqual(figures, [
  '<figure class="doc-image" style="--doc-span: 0.337"><img src="assets/logo.png" alt="logo"><figcaption></figcaption></figure>',
  '<figure class="doc-image doc-image--left" style="--doc-span: 0.5"><img src="a.png" alt=""><figcaption></figcaption></figure>',
  '<figure class="doc-image"><img src="b.png" alt="plain"><figcaption></figcaption></figure>',
  '<figure class="doc-image"><a href="https://e.com"><img src="c.png" alt="linked"></a><figcaption></figcaption></figure>',
], "HTML pictures image blocks of their side and width; one of a height (the page has no way to keep) an HTML block");
assert.match(v.text, /data-md-kind="html"[^>]*><div class="doc-md-html" contenteditable="false"><p align="center"><img src="d.png" height="40"><\/p>/, "the one of a height: the read-only preview");
assert.equal(put(README, v, v.text).file, README, "the view unchanged: the file byte for byte");

// ---------- written back ----------
const change = (label, edit, expected) => {
  const text = edit(v.text);
  assert.notEqual(text, v.text, `${label}: the page changed`);
  const out = put(README, v, text);
  assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
  assert.equal(out.file, expected, label);
  assert.equal(put(out.file, out.view, out.view.text).file, out.file, `${label}: its view read back as written`);
};
const blockOf = (src) => new RegExp(`<figure class="([^"]*)"((?: style="[^"]*")?)( data-block-id="[^"]*">(?:<a [^>]*>)?<img src="${src.replace(".", "\\.")}")`);
change("the logo at the right", (text) => text.replace(blockOf("assets/logo.png"), '<figure class="doc-image doc-image--right"$2$3'),
  README.replace('<p align="center">\n  <img src="assets/logo.png"', '<p align="right">\n  <img src="assets/logo.png"'));
change("the logo wider", (text) => text.replace(blockOf("assets/logo.png"), '<figure class="$1" style="--doc-span: 0.5"$3'),
  README.replace('<img src="assets/logo.png" width="240" alt="logo">', '<img src="assets/logo.png" alt="logo" width="356">'));
change("the logo of no width", (text) => text.replace(blockOf("assets/logo.png"), '<figure class="$1"$3'),
  README.replace('<img src="assets/logo.png" width="240" alt="logo">', '<img src="assets/logo.png" alt="logo">'));
change("a plain picture at the left", (text) => text.replace(blockOf("b.png"), '<figure class="doc-image doc-image--left"$2$3'),
  README.replace("![plain](b.png)", '<img src="b.png" alt="plain">'));
change("a plain picture narrower", (text) => text.replace(blockOf("b.png"), '<figure class="$1" style="--doc-span: 0.301"$3'),
  README.replace("![plain](b.png)", '<p align="center">\n  <img src="b.png" alt="plain" width="214">\n</p>'));
change("a linked picture at the right", (text) => text.replace(blockOf("c.png"), '<figure class="doc-image doc-image--right"$2$3'),
  README.replace("[![linked](c.png)](https://e.com)", '<p align="right">\n  <a href="https://e.com"><img src="c.png" alt="linked"></a>\n</p>'));
change("the bare one centred", (text) => text.replace(blockOf("a.png"), '<figure class="doc-image"$2$3'),
  README.replace('<img src="a.png" width="50%">', '<p align="center"><img src="a.png" width="50%"></p>'));

// A page's share of no exact width in pixels (a share the page had before it snapped, an Agent's own): the one its width
// reads back as, so that the file's view is the engine's.
{
  const text = v.text.replace(blockOf("b.png"), '<figure class="$1" style="--doc-span: 0.3"$3');
  const out = put(README, v, text);
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.ok(out.file.includes('<img src="b.png" alt="plain" width="214">'), "0.3 of 712: 214 pixels");
  assert.match(out.view.text, /<figure class="doc-image" style="--doc-span: 0.301"[^>]*><img src="b.png"/, "read back as 214 of 712");
}

// ---------- the review of 2026-12-13 (md-blocks): each a case that was written wrong or refused ----------

const written = (md, edit, label, opts = options) => {
  const v = view(md, opts);
  const text = edit(v.text);
  assert.notEqual(text, v.text, `${label}: the page changed`);
  const out = put(md, v, text);
  assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
  assert.equal(put(out.file, out.view, out.view.text).file, out.file, `${label}: its view read back as written`);
  return out;
};
const right = (t) => t.replace('<figure class="doc-image"', '<figure class="doc-image doc-image--right"');
const left = (t) => t.replace('<figure class="doc-image"', '<figure class="doc-image doc-image--left"');
const narrow = (t) => t.replace('<figure class="doc-image"', '<figure class="doc-image" style="--doc-span: 0.5"');

// A picture no one changed is never written again: its width (any percent, any pixels) reads as a share the file holds, so the
// page's change elsewhere leaves its bytes as they were (a 45% one was rewritten 320 pixels on three lines).
for (const width of [...Array.from({ length: 100 }, (_, index) => `${index + 1}%`), "12.5%", "33.3%", "66.67%", "99.9%", "71", "100", "240", "333", "500", "711", "712", "713", "1000", "240px"]) {
  for (const form of [(w) => `<p align="center"><img src="logo.png" width="${w}"></p>`, (w) => `<p align="right">\n  <img src="logo.png" width="${w}" alt="Logo">\n</p>`, (w) => `<img src="logo.png" width="${w}">`]) {
    const picture = form(width);
    const md = `# T\n\nfirst words\n\n${picture}\n\nlast words\n`;
    const v = view(md, options);
    if (!/<figure/.test(v.text)) {
      assert.ok(Number.parseFloat(width) < (width.endsWith("%") ? 10 : 71), `${picture}: read-only only below the least width`);
      continue;
    }
    const out = put(md, v, v.text.replace(">first words<", ">first words!<"));
    assert.ok(!out.refused, `${picture}: ${JSON.stringify(out.refused)}`);
    assert.equal(out.file, md.replace("first words", "first words!"), `${picture}: untouched when another block is edited`);
    // Its side changed alone: its width as written.
    const moved = put(md, v, right(v.text.replace(/<figure class="doc-image[^"]*"/, '<figure class="doc-image"')));
    if (!picture.includes('align="right"')) {
      assert.ok(!moved.refused, `${picture} to the right: ${JSON.stringify(moved.refused)}`);
      assert.ok(moved.file.includes(`width="${width}"`), `${picture} to the right: its width as written (${moved.file})`);
    }
  }
}

// In a quote, a GitHub alert, a list item: the same bytes the same block as at the top level, written back under their
// prefixes; one line stays one line.
assert.equal(written("> ![a](a.png)\n", right, "a quote's picture to the right").file, '> <p align="right">\n>   <img src="a.png" alt="a">\n> </p>\n');
assert.equal(written("> ![a](a.png)\n", narrow, "a quote's picture narrower").file, '> <p align="center">\n>   <img src="a.png" alt="a" width="356">\n> </p>\n');
assert.equal(written('> <p align="center"><img src="a.png" width="240"></p>\n', right, "a quote's one-line HTML picture to the right").file, '> <p align="right"><img src="a.png" width="240"></p>\n');
assert.equal(written("> [!NOTE]\n> ![a](a.png)\n", narrow, "an alert's picture right under its type, narrower").file, '> [!NOTE]\n> <p align="center">\n>   <img src="a.png" alt="a" width="356">\n> </p>\n');
assert.equal(written("> [!NOTE]\n> **bold** words\n", (t) => t.replace(/<p( data-block-id="[^"]+")>(.*?)<\/p>/, "<h2$1>$2</h2>"), "an alert's first paragraph of a format first, a heading").file, "> [!NOTE]\n> ## **bold** words\n");
assert.equal(written("- item\n\n  ![a](a.png)\n", left, "a list item's picture to the left").file, '- item\n\n  <img src="a.png" alt="a">\n');
assert.equal(written("- item\n\n  ![a](a.png)\n", narrow, "a list item's picture narrower").file, '- item\n\n  <p align="center">\n    <img src="a.png" alt="a" width="356">\n  </p>\n');
{
  const md = '> quote\n>\n> <p align="center">\n>   <img src="a.png" width="240">\n> </p>\n\nend\n';
  assert.match(view(md, options).text, /<blockquote[^>]*>\n<p[^>]*>quote<\/p>\n<figure class="doc-image" style="--doc-span: 0.337"/, "three lines of HTML in a quote: an image block there too");
  assert.equal(written(md, right, "a quote's three-line picture to the right").file, md.replace('> <p align="center">', '> <p align="right">'));
}

// A block right under a picture written as HTML: a blank line between (an HTML block ends at a blank line alone), else
// the heading, the list, the rule, the fence would be the HTML block's.
for (const [under, edit] of [["# Title\n\ntext\n", right], ["# Title\n\ntext\n", left], ["- one\n- two\n", narrow], ["***\n\ntext\n", left], ["```\ncode\n```\n", narrow], ["> quote\n", right]]) {
  const out = written(`![logo](logo.png)\n${under}`, edit, `a picture over ${JSON.stringify(under)}`);
  assert.ok(out.file.endsWith(`\n\n${under}`), `a blank line before ${JSON.stringify(under)}: ${JSON.stringify(out.file)}`);
}
assert.equal(written("> ![logo](logo.png)\n> # Title\n", right, "in a quote, a heading right under").file, '> <p align="right">\n>   <img src="logo.png" alt="logo">\n> </p>\n>\n> # Title\n');
assert.equal(written("> ![logo](logo.png)\n\n# Title\n", right, "the quote's last block").file, '> <p align="right">\n>   <img src="logo.png" alt="logo">\n> </p>\n\n# Title\n');

// Moved as it was: an HTML picture into a quote and under a list item, and out of a quote, its bytes under the new prefixes.
{
  const md = '<p align="center">\n  <img src="a.png" width="240">\n</p>\n\n> quote\n';
  const v = view(md, options);
  const figure = /\n<figure[^]*?<\/figure>/.exec(v.text)[0];
  const moved = v.text.replace(figure, "").replace("</p>\n</blockquote>", `</p>${figure}\n</blockquote>`);
  const out = put(md, v, moved);
  assert.ok(!out.refused, `into a quote: ${JSON.stringify(out.refused)}`);
  assert.equal(out.file, '> quote\n>\n> <p align="center">\n>   <img src="a.png" width="240">\n> </p>\n', "a three-line picture moved into a quote");
  const back = out.view.text.replace(/\n<figure[^]*?<\/figure>/, "").replace("</main>", `${/\n<figure[^]*?<\/figure>/.exec(out.view.text)[0]}\n</main>`);
  const again = put(out.file, out.view, back);
  assert.ok(!again.refused, `out of the quote: ${JSON.stringify(again.refused)}`);
  assert.equal(again.file, '> quote\n\n<p align="center">\n  <img src="a.png" width="240">\n</p>\n', "and out of it");
}

// Its titles: `![alt](src "title")`, a link's, a definition's, kept when it is written as HTML.
assert.equal(written('![Logo](logo.png "The project\'s logo")\n\ntext\n', right, "a titled picture to the right").file, '<p align="right">\n  <img src="logo.png" alt="Logo" title="The project\'s logo">\n</p>\n\ntext\n');
assert.equal(written('[![Logo](logo.png "T")](https://e.com "Link title")\n\ntext\n', right, "a titled link's picture").file, '<p align="right">\n  <a href="https://e.com" title="Link title"><img src="logo.png" alt="Logo" title="T"></a>\n</p>\n\ntext\n');
assert.equal(written('![Logo][logo]\n\ntext\n\n[logo]: logo.png "Ref title"\n', right, "a picture by reference").file, '<p align="right">\n  <img src="logo.png" alt="Logo" title="Ref title">\n</p>\n\ntext\n\n[logo]: logo.png "Ref title"\n');
assert.equal(written('<p align="right"><img src="logo.png" title="T"></p>\n', (t) => t.replace("doc-image doc-image--right", "doc-image"), "an HTML picture's title, centred").file, '<p align="center"><img src="logo.png" title="T"></p>\n');
assert.match(view('![Logo](logo.png "T")\n', options).text, /<img src="logo.png" alt="Logo" title="T">/, "the page shows its title");

// An icon narrower than the least the page sizes a picture to: its HTML as written, read only (no share the engine takes).
assert.match(view('<img src="assets/image-0123456789ab.png" width="32">\n\ntext\n', options).text, /data-md-kind="html"/, "a 32-pixel icon: an HTML block");

// ---------- a vault's pictures in Obsidian's words (S8 of the Obsidian alignment, ob-picture-size) ----------
// An embed's width (`![[a.png|200]]`, `|200x100`, `|alt|200`) and a Markdown picture's (`![alt|200](a.png)`, `![200x100](a.png)`)
// as Obsidian reads them (the Scoria corpus's `edge/Probe Embeds`, its specification's table; dsh's 1.15.1), drawn as the
// picture block's width (its share) and, with a height, the box's shape; written back in the same words when the reader
// resizes; an embed's side in the file's note. Outside a vault none of it.
{
  assert.deepEqual(sizeHint("60"), { width: 60, height: null });
  assert.deepEqual(sizeHint(" 60x40 "), { width: 60, height: 40 });
  for (const text of ["0", "60%", "60px", "x40", "60x", "60x0", "alt", "", "1e3"]) assert.equal(sizeHint(text), null, `${JSON.stringify(text)}: no size`);
  assert.deepEqual(embedParts(["alt", "200"]), { alt: "alt", size: { width: 200, height: null }, sizeAt: 1 }, "alt, then its size");
  assert.deepEqual(embedParts(["200x100"]), { alt: null, size: { width: 200, height: 100 }, sizeAt: 0 }, "a size alone: the name its alt");
  assert.deepEqual(embedParts(["100", "alt"]), { alt: "alt", size: { width: 100, height: null }, sizeAt: 0 }, "the first part that is no size the alt");
  assert.deepEqual(markdownAlt("替代|50"), { alt: "替代", size: { width: 50, height: null } });
  assert.deepEqual(markdownAlt("200x100"), { alt: "200x100", size: { width: 200, height: 100 } }, "all of it a size: its alt and its size");
  assert.deepEqual(markdownAlt("a|b"), { alt: "a", size: null }, "words after the | that are no size: no size, the alt the words before");
  assert.deepEqual(markdownAlt("plain"), { alt: "plain", size: null });
  assert.equal(sizeStyle({ width: 60, height: 40 }), "--doc-span: 0.084; --doc-image-ratio: 60 / 40");
  assert.equal(sizeStyle({ width: 2000, height: null }), "--doc-span: 1", "wider than the reading width: all of it");

  const vault = { ...options, dialect: { obsidian: true, wikilinks: true, breaks: true } };
  const inVault = (md, edit, label) => written(md, edit, label, vault);
  const figureOf = (md, opts = vault) => /<figure[^>]*>.*?<\/figure>/.exec(view(md, opts).text)?.[0].replace(/ data-block-id="[^"]*"/, "");
  // Read: the forms of the plan's acceptance (a 120×80 sample: 60×40 drawn, its width the share of 60 of 712 pixels).
  assert.equal(figureOf("![[pic.png|60]]\n"), '<figure class="doc-image" style="--doc-span: 0.084"><img src="pic.png" alt="pic.png" data-md-wiki=""><figcaption></figcaption></figure>');
  assert.equal(figureOf("![[pic.png|60x40]]\n"), '<figure class="doc-image" style="--doc-span: 0.084; --doc-image-ratio: 60 / 40"><img src="pic.png" alt="pic.png" data-md-wiki=""><figcaption></figcaption></figure>');
  assert.equal(figureOf("![[pic.png|alt|200]]\n"), '<figure class="doc-image" style="--doc-span: 0.281"><img src="pic.png" alt="alt" data-md-wiki=""><figcaption></figcaption></figure>');
  assert.equal(figureOf("![替代|50](附件/pic.png)\n"), '<figure class="doc-image" style="--doc-span: 0.07"><img src="附件/pic.png" alt="替代"><figcaption></figcaption></figure>');
  assert.equal(figureOf("![200x100](pic.png)\n"), '<figure class="doc-image" style="--doc-span: 0.281; --doc-image-ratio: 200 / 100"><img src="pic.png" alt="200x100"><figcaption></figcaption></figure>');
  assert.equal(figureOf("![[pic.png|alt]]\n"), '<figure class="doc-image"><img src="pic.png" alt="alt" data-md-wiki=""><figcaption></figcaption></figure>', "words alone: its alt, no width");
  // Amid words: the atom's picture of that width (and height), as Obsidian writes its <img>.
  assert.match(view("a ![[pic.png|60x40]] b ![x|100](a.png)\n", vault).text, /<img src="pic.png" alt="pic.png" width="60" height="40" style="--doc-image-ratio: 60 \/ 40" data-md-wiki="">.*<img src="a.png" alt="x" width="100">/, "atoms of a size");
  // Outside a vault: `![替代|50](p)` its alt all of it, no width (GitHub's reading), and `![[…]]` no embed.
  assert.equal(figureOf("![替代|50](附件/pic.png)\n", options), '<figure class="doc-image"><img src="附件/pic.png" alt="替代|50"><figcaption></figcaption></figure>', "a plain folder: no size");
  assert.equal(figureOf("![200x100](pic.png)\n", options), '<figure class="doc-image"><img src="pic.png" alt="200x100"><figcaption></figcaption></figure>', "a plain folder: no size");

  // Only opened (and another block edited): every picture as it was, byte for byte.
  const many = "![[pic.png|60]]\n\n![[pic.png|60x40]]\n\n![[pic.png|alt|200]]\n\n![替代|50](附件/pic.png)\n\n![200x100](pic.png)\n\n![[a.png| 80 ]]\n\nword\n";
  {
    const v = view(many, vault);
    assert.equal(put(many, v, v.text).file ?? many, many, "opened: nothing written");
    const out = put(many, v, v.text.replace(">word<", ">word!<"));
    assert.equal(out.file, many.replace("word", "word!"), "another block edited: the pictures untouched");
  }

  // Resized on the page (a share of the reading width, the page's 90 pixels: 0.126): written `|90`, in its place, nothing else.
  const to = (share) => (t) => t.replace(/<figure class="(doc-image[^"]*)"(?: style="[^"]*")?/, `<figure class="$1" style="--doc-span: ${share}"`);
  const resized = (md, label, share = "0.126", opts = vault) => written(md, to(share), label, opts).file;
  assert.equal(resized("# T\n\n![[pic.png]]\n\nafter\n", "an embed made 90 wide"), "# T\n\n![[pic.png|90]]\n\nafter\n");
  assert.equal(resized("# T\n\n![[pic.png|60]]\n\nafter\n", "|60 made 90 wide"), "# T\n\n![[pic.png|90]]\n\nafter\n");
  assert.equal(resized("![[pic.png|60x40]]\n", "|60x40 made 90 wide: its height gone (the page took its shape off)"), "![[pic.png|90]]\n");
  assert.equal(resized("![[a.png|my alt|60]]\n", "its words kept"), "![[a.png|my alt|90]]\n");
  assert.equal(resized("![[a.png|my alt]]\n", "words, a size after them"), "![[a.png|my alt|90]]\n");
  assert.equal(resized("![[附件/a b.png#x|60]]\n", "a path with a space and a heading"), "![[附件/a b.png#x|90]]\n");
  assert.equal(resized("> ![[pic.png|60]]\n", "in a quote"), "> ![[pic.png|90]]\n");
  assert.equal(resized("- item\n\n  ![[pic.png]]\n", "under an item"), "- item\n\n  ![[pic.png|90]]\n");
  assert.equal(resized("![[pic.png]]\n", "as wide as the page", "1"), "![[pic.png|712]]\n");
  assert.equal(inVault("![[a.png|my alt|60]]\n", (t) => t.replace(/ style="[^"]*"/, ""), "恢复原始大小: its size part gone").file, "![[a.png|my alt]]\n");
  assert.equal(resized("![替代|50](附件/pic.png)\n", "a Markdown picture's |50"), "![替代|90](附件/pic.png)\n");
  assert.equal(resized('![替代](附件/pic.png "t")\n', "a Markdown picture of no size: |90 after its alt, its title kept"), '![替代|90](附件/pic.png "t")\n');
  assert.equal(resized("![](pic.png)\n", "no alt"), "![|90](pic.png)\n");
  assert.equal(resized("![a \\[b\\]|50](pic.png)\n", "its alt's escapes as written"), "![a \\[b\\]|90](pic.png)\n");
  assert.equal(resized("[![x|50](a.png)](https://e.com)\n", "in a link"), "[![x|90](a.png)](https://e.com)\n");
  assert.equal(resized("![200x100](pic.png)\n", "words that read as a size kept words"), "![200x100|90](pic.png)\n");
  assert.equal(inVault("![200x100](pic.png)\n", (t) => t.replace(/ style="[^"]*"/, ""), "made its own size again").file, "![200x100|](pic.png)\n");
  // Undone (the page's Ctrl+Z: its share and its shape back together): the file as it was.
  for (const md of ["![[pic.png|60x40]]\n", "![200x100](pic.png)\n", "![[a.png|说明|60]]\n", "![替代|50](附件/pic.png)\n"]) {
    const v = view(md, vault);
    const style = /<figure class="doc-image" style="([^"]*)"/.exec(v.text)[1];
    const once = put(md, v, to("0.126")(v.text));
    assert.ok(!once.refused, `${md}: resized`);
    const back = put(once.file, once.view, once.view.text.replace(/<figure class="doc-image" style="[^"]*"/, `<figure class="doc-image" style="${style}"`));
    assert.equal(back.refused ?? back.file, md, `${JSON.stringify(md)}: resized and undone, as it was`);
  }
  // A shape of another width (a width given whose shape did not go with it): the width alone, never a save held (S8's check: a
  // drag on `|60x40` and on `![200x100](p)` stayed "存不下" while the server kept the shape).
  assert.equal(inVault("![[pic.png|60x40]]\n", (t) => t.replace("--doc-span: 0.084", "--doc-span: 0.126"), "|60x40 dragged, its shape left").file, "![[pic.png|90]]\n");
  assert.equal(inVault("![200x100](pic.png)\n", (t) => t.replace("--doc-span: 0.281", "--doc-span: 0.126"), "![200x100] dragged, its shape left").file, "![200x100|90](pic.png)\n");
  assert.equal(inVault("![x|200x100](a.png)\n", (t) => t.replace("--doc-span: 0.281", "--doc-span: 0.126"), "![x|200x100] dragged, its shape left").file, "![x|90](a.png)\n");
  // Outside a vault, as before: the HTML GitHub reads.
  assert.equal(resized("![x](a.png)\n", "a plain folder's picture", "0.126", options), '<p align="center">\n  <img src="a.png" alt="x" width="90">\n</p>\n');

  // An embed's side: the file's note (Obsidian has no words for one), its line taken out when it is centred again.
  const right = (t) => t.replace('class="doc-image"', 'class="doc-image doc-image--right"');
  const sided = inVault("# T\n\n![[pic.png|60]]\n\nafter\n", right, "an embed to the right").file;
  assert.equal(sided, '# T\n\n![[pic.png|60]]\n\nafter\n\n<!-- gallery\n{"picture":1,"src":"pic.png","side":"right"}\n-->\n', "its line alone untouched, the note after");
  assert.match(view(sided, vault).text, /<figure class="doc-image doc-image--right" style="--doc-span: 0.084"/, "read back at the right");
  assert.equal(inVault(sided, (t) => t.replace("doc-image doc-image--right", "doc-image"), "centred again").file, "# T\n\n![[pic.png|60]]\n\nafter\n", "the note gone with its last line");
  assert.equal(inVault(sided, to("0.126"), "resized at the right").file, sided.replace("|60]]", "|90]]"), "a resize: its width its words, its side the note's still");
  const two = inVault("![[pic.png]]\n\n![[b.png]]\n", (t) => t.replace(/class="doc-image"/g, 'class="doc-image doc-image--left"'), "two to the left").file;
  assert.equal(two, '![[pic.png]]\n\n![[b.png]]\n\n<!-- gallery\n{"picture":1,"src":"pic.png","side":"left"}\n{"picture":2,"src":"b.png","side":"left"}\n-->\n');
  // A line whose embed moved (one put before it by another editor): followed to the one embed of its target.
  assert.match(view(`![[new.png]]\n\n${two}`, vault).text, /<figure class="doc-image"[^>]*><img src="new.png".*<figure class="doc-image doc-image--left"[^>]*><img src="pic.png".*<figure class="doc-image doc-image--left"[^>]*><img src="b.png"/s, "followed by its target");
  // A table's looks and the embeds' sides in one note, someone's own line kept.
  const note = '<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\nmy words\n-->\n';
  const both = inVault(`| H |\n| --- |\n| 1 |\n\n![[pic.png]]\n\n${note}`, right, "with a table's note, someone's words in it").file;
  assert.equal(both, '| H |\n| --- |\n| 1 |\n\n![[pic.png]]\n\n<!-- gallery\nmy words\n{"table":1,"head":["H"],"wide":"on"}\n{"picture":1,"src":"pic.png","side":"right"}\n-->\n', "one note: someone's words, the table's, the embed's");
  assert.equal(inVault(both, (t) => t.replace("doc-image doc-image--right", "doc-image"), "centred again with a table's note").file, `| H |\n| --- |\n| 1 |\n\n![[pic.png]]\n\n<!-- gallery\nmy words\n{"table":1,"head":["H"],"wide":"on"}\n-->\n`, "the embed's line alone gone");
  // A Markdown picture's side in a vault: HTML as ever (Obsidian reads `<p align>`); one narrower than HTML's least refused (the
  // page offers it no side).
  assert.equal(inVault("![x|100](a.png)\n", right, "a vault's Markdown picture to the right").file, '<p align="right">\n  <img src="a.png" alt="x" width="100">\n</p>\n');
  {
    const md = "![x|50](a.png)\n";
    const v = view(md, vault);
    assert.ok(put(md, v, right(v.text)).refused, "50 wide at a side: not written (its HTML an icon's, read only)");
  }

  // ---------- S8's check (2026-12-17): each a case that was written wrong or refused ----------
  // Below the least a drag gives (`|60`: 0.084), resized and undone, as it was (the server takes the share back: components.mjs).
  for (const md of ["![[pic.png|60]]\n", "![x|50](a.png)\n", "![[pic.png|60]]   \n\nword\n"]) {
    const v = view(md, vault);
    const style = /<figure class="doc-image" style="([^"]*)"/.exec(v.text)[1];
    const once = put(md, v, to("0.126")(v.text));
    const back = put(once.file, once.view, once.view.text.replace(/<figure class="doc-image" style="[^"]*"/, `<figure class="doc-image" style="${style}"`));
    assert.equal(back.refused ?? back.file, md, `${JSON.stringify(md)}: resized and undone, as it was`);
  }
  // The embed's line as the file has it: the spaces at its end (one unit's text that is more than `![[…]]`), an anchor, the words
  // after its first, the spaces around its parts; its size part alone changed or taken away.
  for (const [md, want, label] of [
    ["![[附件/a b.png#x|60]] \n\nword\n", "![[附件/a b.png#x|90]] \n\nword\n", "a heading and a space after it"],
    ["![[pic.png|alias|more words|60]] \n\nword\n", "![[pic.png|alias|more words|90]] \n\nword\n", "words after its first"],
    ["![[ pic.png |60]] \n\nword\n", "![[ pic.png |90]] \n\nword\n", "spaces around its target"],
    ["![[pic.png|60]]\t\n\nword\n", "![[pic.png|90]]\t\n\nword\n", "a tab at its end"],
    ["> ![[pic.png|60]]  \n", "> ![[pic.png|90]]  \n", "in a quote, spaces at its end"],
  ]) assert.equal(resized(md, label), want, label);
  assert.equal(inVault("![[附件/a b.png#x|60]] \n\nword\n", (t) => t.replace(/ style="[^"]*"/, ""), "恢复原始大小 of one with a space after it").file, "![[附件/a b.png#x]] \n\nword\n");
  // A Markdown picture's label alone written again: its title's quotes, its address's spaces, a reference, its link's title, the
  // spaces at its end as written.
  for (const [md, want, label] of [
    ["![x|50](a.png 't')\n", "![x|90](a.png 't')\n", "a title in single quotes"],
    ["![x|50](a.png (t))\n", "![x|90](a.png (t))\n", "a title in brackets"],
    ["![x|50](  a.png  )\n", "![x|90](  a.png  )\n", "spaces in its brackets"],
    ["[![x|50](a.png)](https://e.com 'L')\n", "[![x|90](a.png)](https://e.com 'L')\n", "its link's title"],
    ["![x|50][r]\n\n[r]: a.png\n", "![x|90][r]\n\n[r]: a.png\n", "a full reference"],
    ["![x|60](a.png)   \n\nword\n", "![x|90](a.png)   \n\nword\n", "spaces at its end"],
  ]) assert.equal(resized(md, label), want, label);
  // Words that are a number before others: never taken for the size alone (they stay; S8's check: `my caption` was dropped).
  assert.equal(resized("![120|my caption|300](a.png)\n", "made as wide as its first words say", "0.169"), "![120|my caption|120](a.png)\n");
  assert.equal(resized("![120|my caption](a.png)\n", "made as wide as its first words say, of no size", "0.169"), "![120|my caption|120](a.png)\n");
  // Two size parts: the last read, all taken away by 恢复原始大小 (S8's check: the first read back, the save refused).
  for (const [md, want] of [["![[a.png|60|80]]\n\nword\n", "![[a.png]]\n\nword\n"], ["![x|60|80](a.png)\n\nword\n", "![x](a.png)\n\nword\n"], ["![[a.png|alt|60|alt2|80]]\n\nword\n", "![[a.png|alt|alt2]]\n\nword\n"]]) {
    assert.equal(inVault(md, (t) => t.replace(/ style="[^"]*"/, ""), `${md}: 恢复原始大小`).file, want);
  }
  assert.equal(resized("![[a.png|60|80]]\n", "two size parts, resized: the last"), "![[a.png|60|90]]\n");
  // A Markdown picture of a height at a side: refused (the HTML of a side says no height; the page offers it no side until a width
  // is given it, editor/components/image/page.mjs); an embed of one keeps its height, its side in the note.
  for (const md of ["![200x100](a.png)\n", "![x|200x100](a.png)\n"]) {
    const v = view(md, vault);
    assert.deepEqual(put(md, v, right(v.text)).refused?.map((each) => each.reason), ["unsupported"], `${md} at a side: not written`);
  }
  // Outside a vault: a note's lines of the embeds' sides are someone's words, kept as they are (a file moved out of a vault).
  {
    const md = '# T\n\nword\n\n![[pic.png]]\n\n<!-- gallery\n{"picture":1,"src":"pic.png","side":"right"}\n-->\n';
    assert.equal(written(md, (t) => t.replace(">word<", ">word!<"), "a plain folder's file with a vault's note").file, md.replace("word\n", "word!\n"), "its note kept");
    const both = '| H |\n| --- |\n| 1 |\n\nword\n\n<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\n{"picture":1,"src":"pic.png","side":"right"}\n-->\n';
    assert.equal(written(both, (t) => t.replace(">word<", ">word!<"), "a plain folder's file with a table's and a vault's note").file, both.replace("word\n", "word!\n"), "both lines kept");
  }
  // Outside a vault a height is none of a picture's: a figure that has one (an engine's) written as the HTML of its width.
  assert.equal(written("# T\n\nword\n\n![x](pic.png)\n", (t) => t.replace('<figure class="doc-image"', '<figure class="doc-image" style="--doc-span: 0.281; --doc-image-ratio: 200 / 100"'), "a plain folder's picture given a height").file,
    '# T\n\nword\n\n<p align="center">\n  <img src="pic.png" alt="x" width="200">\n</p>\n', "its width, no height");
}

console.log("Markdown pictures: widths and shares, the HTML that is a picture and the HTML that is not, the lines written, the view, changes written back in the file's own form, every percent untouched, pictures in quotes, alerts and items, a blank line before the block under one, moves in and out of a quote, titles kept, icons read only; a vault's sizes in Obsidian's words read and written, an embed's side in the note.");
