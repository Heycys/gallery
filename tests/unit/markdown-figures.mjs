import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { htmlPicture, htmlPictureLines } from "../../src/formats/markdown/pictures.mjs";
import { cropFor, noteRest, readNote, readPictureCrops, readPictureSides, sameCrops, writeNote } from "../../src/formats/markdown/table-looks.mjs";
import { validCrop } from "../../src/shared/markdown-picture.mjs";

// A Markdown page's picture with its caption and its crop (052-md-image, 0.5.2's notes 6.5: 图片…裁剪，图注随图移动; docs/folders.md
// "Pictures"): a caption is HTML's figure (`<figure>`, its picture, `<figcaption>`, `</figure>`, in `<div align>` at a side),
// its words written in place (html-words.mjs); a crop the cropped picture written as any, what it was cropped from and the box
// kept the file's end note's line (table-looks.mjs `image`), the view saying them on the <img> (data-original, data-crop).

const options = { doc: "abcd1234", name: "n.md" };

// ---------- what HTML is a figure ----------
const seen = (html) => {
  const found = htmlPicture(html);
  return found && { src: found.src, side: found.side, figure: found.figure, caption: found.caption, wrapper: found.wrapper, share: found.share };
};
assert.deepEqual(seen("<figure>\n  <img src=\"a.png\" alt=\"A\">\n  <figcaption>说明 &amp; 图</figcaption>\n</figure>"), { src: "a.png", side: "center", figure: true, caption: "说明 & 图", wrapper: null, share: null }, "a bare figure: centred, its caption's words as HTML reads them");
assert.deepEqual(seen('<div align="right">\n  <figure>\n    <img src="a.png" width="240">\n    <figcaption>右</figcaption>\n  </figure>\n</div>'), { src: "a.png", side: "right", figure: true, caption: "右", wrapper: "div", share: "0.337" }, "at a side: in a div of an align");
assert.deepEqual(seen('<figure><a href="https://e.com"><img src="a.png"></a><figcaption>链</figcaption></figure>'), { src: "a.png", side: "center", figure: true, caption: "链", wrapper: null, share: null }, "one line, a linked picture");
assert.deepEqual(seen("<figure><img src=\"a.png\"><figcaption></figcaption></figure>"), { src: "a.png", side: "center", figure: true, caption: "", wrapper: null, share: null }, "an empty caption");
assert.deepEqual(seen("<figure><img src=\"a.png\"></figure>"), { src: "a.png", side: "center", figure: true, caption: null, wrapper: null, share: null }, "no caption");
assert.deepEqual(seen('<figure><img src="a.png" width="32"><figcaption>小</figcaption></figure>'), { src: "a.png", side: "center", figure: true, caption: "小", wrapper: null, share: "0.045" }, "a figure however narrow (no icon: a picture block made so)");
for (const html of [
  '<figure class="x"><img src="a.png"><figcaption>c</figcaption></figure>', // an attribute of the figure
  "<figure><img src=\"a.png\"><figcaption>a <b>b</b></figcaption></figure>", // a tag in the caption
  '<figure><img src="a.png"><figcaption class="c">c</figcaption></figure>',
  "<figure><img src=\"a.png\"><figcaption>a\nb</figcaption></figure>", // a caption of two lines
  "<figure><figcaption>c</figcaption><img src=\"a.png\"></figure>", // the caption first
  "<figure><img src=\"a.png\"><figcaption>c</figcaption><p>x</p></figure>",
  "<figure><img src=\"a.png\"><figcaption>c</figcaption>", // not closed
  "<figure><img src=\"a.png\"><figcaption>c</figure>",
  "<figure>words <img src=\"a.png\"></figure>",
  '<p align="center"><figure><img src="a.png"><figcaption>c</figcaption></figure></p>', // a <p> holds no figure
]) assert.equal(htmlPicture(html), null, `no figure the page writes: ${html}`);

// ---------- the lines of a figure ----------
const lines = (picture, was = null) => htmlPictureLines({ title: null, share: null, href: null, side: "center", ...picture }, was && htmlPicture(was));
assert.deepEqual(lines({ src: "a.png", alt: "A", caption: "说明 & <x>" }), ["<figure>", '  <img src="a.png" alt="A">', "  <figcaption>说明 &amp; &lt;x></figcaption>", "</figure>"], "centred: the plan's form, its words escaped");
assert.deepEqual(lines({ src: "a.png", alt: "", caption: "右", side: "right", share: "0.5" }), ['<div align="right">', "  <figure>", '    <img src="a.png" width="356">', "    <figcaption>右</figcaption>", "  </figure>", "</div>"], "at a side: in a div of its align");
assert.deepEqual(lines({ src: "a.png", alt: "", caption: "链", href: "https://e.com" }), ["<figure>", '  <a href="https://e.com"><img src="a.png"></a>', "  <figcaption>链</figcaption>", "</figure>"], "a linked picture");
assert.deepEqual(lines({ src: "a.png", alt: "", caption: "新" }, "<figure><img src='a.png'><figcaption>旧</figcaption></figure>"), ["<figure><img src='a.png'><figcaption>新</figcaption></figure>"], "one line as the file had it, its picture's text kept");
assert.deepEqual(lines({ src: "a.png", alt: "", caption: "说 & 明" }, "<figure>\n<img src=\"a.png\">\n<figcaption>说 &#38; 明</figcaption>\n</figure>"), ["<figure>", '  <img src="a.png">', "  <figcaption>说 &#38; 明</figcaption>", "</figure>"], "the same words: as the file wrote them");
assert.deepEqual(lines({ src: "a.png", alt: "", caption: "", side: "left" }, '<div>\n<figure>\n<img src="a.png">\n<figcaption></figcaption>\n</figure>\n</div>'), ["<div>", "  <figure>", '    <img src="a.png">', "    <figcaption></figcaption>", "  </figure>", "</div>"], "a figure of an empty caption stays one; its div of no align at the left too");

// ---------- the note's lines of the pictures' crops ----------
assert.ok(validCrop("10 0 80 100") && validCrop("0.5 1.25 99.5 98.75") && !validCrop("1,2,3,4") && !validCrop("0 0 120 100") && !validCrop("50 0 60 100") && !validCrop("0 0 0 100") && !validCrop(null), "a crop as the page writes one");
const note = '<!-- gallery\n{"table":1,"head":["a"],"widths":["120px"]}\n{"image":2,"src":"c.png","original":"a.png","crop":"10 0 80 100"}\n{"image":3,"src":"d.png","original":"a.png","crop":"10 0 180 100"}\n{"image":4,"src":"e.png","original":"a.png","crop":"10 0 80 100","x":1}\nsomeone\'s words\n-->';
assert.deepEqual([...readPictureCrops(note)], [[2, { src: "c.png", original: "a.png", crop: "10 0 80 100" }]], "a line the page writes, none of another box or another key");
assert.deepEqual([...readNote(note).keys()], [1], "the tables' lines read as before");
assert.equal(readPictureSides(note), null, "no embed's side");
assert.deepEqual(noteRest(note, false), ['{"image":3,"src":"d.png","original":"a.png","crop":"10 0 180 100"}', '{"image":4,"src":"e.png","original":"a.png","crop":"10 0 80 100","x":1}', "someone's words"], "its lines of no look kept, the crops' the page's");
assert.equal(readPictureCrops('<!-- gallery\n{"image":1,"src":"c.png","original":"a.png","crop":"10 0 80 100"}\n-->').get(1).src, "c.png", "a note of crops alone");
assert.equal(writeNote([], "\n", [], [], [{ image: 1, src: "c.png", original: "<a>.png", crop: "10 0 80 100" }]), '<!-- gallery\n{"image":1,"src":"c.png","original":"\\u003ca\\u003e.png","crop":"10 0 80 100"}\n-->', "written after the tables' and the embeds', no > or < in it");
assert.ok(sameCrops(readPictureCrops(note), new Map([[2, { src: "c.png", original: "a.png", crop: "10 0 80 100" }]])) && !sameCrops(readPictureCrops(note), null));
const crops = new Map([[2, { src: "c.png", original: "a.png", crop: "10 0 80 100" }]]);
assert.deepEqual(cropFor(crops, 2, "c.png", 1), { original: "a.png", crop: "10 0 80 100" }, "by its place and address");
assert.deepEqual(cropFor(crops, 3, "c.png", 1), { original: "a.png", crop: "10 0 80 100" }, "a picture added before it: the one line naming its address, the one picture of it");
assert.equal(cropFor(crops, 3, "c.png", 2), null, "two pictures of that address: none");
assert.equal(cropFor(crops, 2, "x.png", 1), null, "another address at its place: none");

// ---------- read, written back ----------
const MD = "# 标题\n\n开头一句。\n\n![普通](b.png)\n\n<figure>\n  <img src=\"c.png\" alt=\"C\">\n  <figcaption>说明 &amp; 图</figcaption>\n</figure>\n\n> 引用里\n>\n> <figure>\n> <img src=\"q.png\">\n> <figcaption>引用的图注</figcaption>\n> </figure>\n\n结尾一句。\n";
const v = view(MD, options);
assert.match(v.text, /<figure class="doc-image" data-block-id="[^"]+"><img src="c\.png" alt="C"><figcaption>说明 &amp; 图<\/figcaption><\/figure>/, "the figure an image block, its caption the block's");
assert.match(v.text, /<figure class="doc-image" data-block-id="[^"]+"><img src="q\.png" alt=""><figcaption>引用的图注<\/figcaption><\/figure>/, "in a quote too");
const write = (label, edit, expected, from = MD, before = v) => {
  const text = edit(before.text);
  assert.notEqual(text, before.text, `${label}: the page changed`);
  const out = put(from, before, text);
  assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
  assert.equal(out.file, expected, label);
  assert.equal(put(out.file, out.view, out.view.text).file, out.file, `${label}: its view read back as written`);
  return out;
};
// §4.3 of the plan: a sentence changed outside a captioned picture, nothing else; inside its caption, its words alone.
write("a sentence outside", (text) => text.replace("开头一句。", "开头改过的一句。"), MD.replace("开头一句。", "开头改过的一句。"));
write("its caption's words", (text) => text.replace("说明 &amp; 图", "说明 &amp; 新图"), MD.replace("说明 &amp; 图", "说明 &amp; 新图"));
write("a caption in a quote", (text) => text.replace("引用的图注", "改过的图注"), MD.replace("引用的图注", "改过的图注"));
{
  const listed = "- 项\n\n  <figure>\n  <img src=\"l.png\">\n  <figcaption>列表的图注</figcaption>\n  </figure>\n- 下一项\n";
  const seenList = view(listed, options);
  write("a caption in a list item", (text) => text.replace("列表的图注", "改了"), listed.replace("列表的图注", "改了"), listed, seenList);
}
write("a caption given", (text) => text.replace(/(<img src="b\.png" alt="普通">)<figcaption><\/figcaption>/, "$1<figcaption>新的 &lt;图注&gt;</figcaption>"),
  MD.replace("![普通](b.png)", "<figure>\n  <img src=\"b.png\" alt=\"普通\">\n  <figcaption>新的 &lt;图注></figcaption>\n</figure>"));
write("a caption emptied", (text) => text.replace("说明 &amp; 图", ""), MD.replace("<figure>\n  <img src=\"c.png\" alt=\"C\">\n  <figcaption>说明 &amp; 图</figcaption>\n</figure>", "![C](c.png)"));
write("a captioned picture at the right", (text) => text.replace(/<figure class="doc-image"( data-block-id="[^"]+"><img src="c\.png")/, '<figure class="doc-image doc-image--right"$1'),
  MD.replace("<figure>\n  <img src=\"c.png\" alt=\"C\">\n  <figcaption>说明 &amp; 图</figcaption>\n</figure>", '<div align="right">\n  <figure>\n    <img src="c.png" alt="C">\n    <figcaption>说明 &amp; 图</figcaption>\n  </figure>\n</div>'));
write("a caption's marks: plain words", (text) => text.replace("说明 &amp; 图", "说明 <strong>粗</strong>"), MD.replace("说明 &amp; 图", "说明 粗"));
// A caption the words of the page do not map to in place (the file's `&nbsp;`, a space on the page): the figure written again,
// never refused (the review of 052-md-image: a card had held the save).
{
  const spaced = "开头。\n\n<figure>\n  <img src=\"c.png\">\n  <figcaption>说明&nbsp;图</figcaption>\n</figure>\n";
  const seenSpaced = view(spaced, options);
  write("a caption of &nbsp; changed", (text) => text.replace(/<figcaption>说明.图<\/figcaption>/, "<figcaption>说明 图X</figcaption>"), spaced.replace("说明&nbsp;图", "说明 图X"), spaced, seenSpaced);
}

// Another reader (micromark with GFM alone, as GitHub's): the picture and its caption both shown.
{
  const { micromark } = await import("micromark");
  const { gfm, gfmHtml } = await import("micromark-extension-gfm");
  const html = micromark(MD, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: true });
  assert.match(html, /<figure>\n {2}<img src="c\.png" alt="C">\n {2}<figcaption>说明 &amp; 图<\/figcaption>\n<\/figure>/, "GitHub's reading: the figure as written");
}

// ---------- a crop ----------
// The page's 裁剪图片: a new image block of the cropped picture (components/image/page.mjs crop), what it was cropped from and the box kept.
const cropped = write("a picture cropped", (text) => text.replace(/<figure class="doc-image" data-block-id="[^"]+"><img src="b\.png" alt="普通"><figcaption><\/figcaption><\/figure>/, '<figure class="doc-image" data-block-id="zzzz1234"><img src="crop.png" alt="" data-original="b.png" data-crop="10 0 80 100"><figcaption></figcaption></figure>'),
  `${MD.replace("![普通](b.png)", "![](crop.png)")}\n<!-- gallery\n{"image":1,"src":"crop.png","original":"b.png","crop":"10 0 80 100"}\n-->\n`);
assert.match(cropped.view.text, /<img src="crop\.png" alt="" data-original="b\.png" data-crop="10 0 80 100">/, "the view says its crop again");
const later = write("a sentence after", (text) => text.replace("结尾一句。", "结尾改过。"), cropped.file.replace("结尾一句。", "结尾改过。"), cropped.file, cropped.view);
assert.match(later.view.text, /data-original="b\.png" data-crop="10 0 80 100"/, "kept");
write("its original back", (text) => text.replace(/<figure class="doc-image" data-block-id="zzzz1234"><img src="crop\.png"[^>]*><figcaption><\/figcaption><\/figure>/, '<figure class="doc-image" data-block-id="yyyy1234"><img src="b.png" alt=""><figcaption></figcaption></figure>'),
  MD.replace("![普通](b.png)", "![](b.png)"), cropped.file, cropped.view);
// A picture added before it (an Agent's): the line followed to the one picture of its address; the next write numbers it again.
{
  const moved = cropped.file.replace("开头一句。\n", "开头一句。\n\n![新](n.png)\n");
  const seenAgain = view(moved, options);
  assert.match(seenAgain.text, /<img src="crop\.png" alt="" data-original="b\.png" data-crop="10 0 80 100">/, "followed by its address");
  const out = put(moved, seenAgain, seenAgain.text.replace("结尾一句。", "结尾。"));
  assert.ok(!out.refused);
  assert.match(out.file, /\{"image":2,"src":"crop\.png","original":"b\.png","crop":"10 0 80 100"\}/, "its place written again");
}
// A cropped picture with a caption: the figure, its crop the note's.
write("a cropped picture's caption", (text) => text.replace(/(data-crop="10 0 80 100">)<figcaption><\/figcaption>/, "$1<figcaption>裁过</figcaption>"),
  cropped.file.replace("![](crop.png)", "<figure>\n  <img src=\"crop.png\">\n  <figcaption>裁过</figcaption>\n</figure>"), cropped.file, cropped.view);
// Another reader: the cropped picture, the note a comment.
{
  const { micromark } = await import("micromark");
  const html = micromark(cropped.file, { allowDangerousHtml: true });
  assert.match(html, /<img src="crop\.png" alt="" \/>/);
  assert.ok(!/original/.test(html.replace(/<!--[^]*?-->/g, "")), "the note shows nothing");
}

// ---------- an embed of Obsidian's: no caption ----------
{
  const vault = { ...options, dialect: { wikilinks: true, obsidian: true } };
  const md = "开头。\n\n![[a.png]]\n\n结尾。\n";
  const seenVault = view(md, vault);
  const out = put(md, seenVault, seenVault.text.replace(/(data-md-wiki="">)<figcaption><\/figcaption>/, "$1<figcaption>说明</figcaption>"));
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "开头。\n\n![[a.png]]\n\n说明\n\n结尾。\n", "its caption a paragraph after it");
}

console.log("Checked a Markdown page's figures (read, written in the plan's form, their captions' words in place, a sentence outside one changing nothing else, GitHub's reading) and its pictures' crops (the note's image lines read, written, followed, taken away), and an embed's caption a paragraph.");
