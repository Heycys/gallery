import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { labelsWritten, placesIn } from "../../src/server/folder-batch.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { movesOf, referencesTo, relinkHtml, relinkMarkdown } from "../../src/server/folder-relink.mjs";
import { servedView } from "../../src/server/folder-view.mjs";
import { REMOTE_OFF } from "../../src/shared/remote-picture.mjs";

// What stage P4b gives a local folder's files (docs/folders.md "Files and
// folders", "The settings"): links written again as what they name moves (src/server/folder-relink.mjs: relative paths in
// each way they are written, wikilinks and embeds, anchors, %20, Obsidian's shortest path; a moved document's own relative
// links), and through the runtime a document and a folder renamed (other documents' links asked about, then written again
// or left), Gallery's own trash and back (a path taken: another name), a new folder, the settings and pictures of the web
// not shown; a document's id, history, review and icon following it through each.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-files-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);

// ---------- the links written again (folder-relink.mjs) ----------
{
  const docs = [{ path: "a.md" }, { path: "memos/b c.md" }, { path: "memos/d.md" }, { path: "x/d.md" }, { path: "笔记/e.md" }, { path: "memos/sub/f.md" }];
  const files = new Set(["a.md", "memos/b c.md", "memos/d.md", "x/d.md", "笔记/e.md", "memos/sub/f.md", "memos/assets/p.png"]);
  const there = (relative) => files.has(relative);
  const wiki = { wikilinks: true, obsidian: true };
  const relink = (text, options) => relinkMarkdown(text, { docsBefore: docs, exists: there, platform: "linux", ...options });
  const renamed = movesOf([{ from: "memos/b c.md", to: "memos/新 名.md" }], { platform: "linux" });

  // Each way a relative path is written, written again its way.
  const forms = [
    ["[b](memos/b%20c.md)", "[b](memos/新%20名.md)", "%20 stays %20"],
    ["[b](<memos/b c.md>)", "[b](<memos/新 名.md>)", "<…> keeps its spaces"],
    ["[b](./memos/b%20c.md)", "[b](./memos/新%20名.md)", "./ stays"],
    ["[b](/memos/b%20c.md)", "[b](/memos/新%20名.md)", "from the root stays from the root"],
    ["[b](memos/b%20c.md#第二节)", "[b](memos/新%20名.md#第二节)", "the anchor kept"],
    ["[b](memos/b%20c.md?x=1 \"标题\")", "[b](memos/新%20名.md?x=1 \"标题\")", "the query and the title kept"],
    ["[b](memos/b%20c.md 'one') and [b](memos/b%20c.md (two))", "[b](memos/新%20名.md 'one') and [b](memos/新%20名.md (two))", "titles of each kind"],
    ["[b](%E7%AC%94%E8%AE%B0/e.md)", "[b](%E7%AC%94%E8%AE%B0/e.md)", "a link to what stays: as it was"],
    ["[ref]\n\n[ref]: memos/b%20c.md \"t\"", "[ref]\n\n[ref]: memos/新%20名.md \"t\"", "a reference's definition"],
    ["![p](memos/b%20c.md)", "![p](memos/新%20名.md)", "a picture's address too"],
    ["`[b](memos/b%20c.md)` and\n\n    [b](memos/b%20c.md)", "`[b](memos/b%20c.md)` and\n\n    [b](memos/b%20c.md)", "code is no link"],
    ["[b](https://example.com/memos/b%20c.md) [c](#b-c)", "[b](https://example.com/memos/b%20c.md) [c](#b-c)", "a web address, an anchor alone: as they were"],
    ["﻿[b](memos/b%20c.md)\r\n", "﻿[b](memos/新%20名.md)\r\n", "a BOM and CRLF kept"],
  ];
  for (const [before, after, why] of forms) assert.equal(relink(before, { from: "a.md", moved: renamed }).text, after, why);
  // Encoded wholly: written again wholly encoded.
  assert.equal(relink("[e](%E7%AC%94%E8%AE%B0/e.md)", { from: "a.md", moved: movesOf([{ from: "笔记", to: "日记 本" }], { platform: "linux" }) }).text, "[e](%E6%97%A5%E8%AE%B0%20%E6%9C%AC/e.md)", "every character %-escaped as it was");
  // From another folder: ../
  assert.equal(relink("[b](../memos/b%20c.md)", { from: "x/d.md", moved: renamed }).text, "[b](../memos/新%20名.md)");
  assert.equal(relink("[b](b%20c.md)", { from: "memos/d.md", moved: renamed }).text, "[b](新%20名.md)", "beside it");

  // Wikilinks and embeds (Obsidian's dialect).
  assert.equal(relink("[[b c]]", { from: "a.md", moved: renamed, dialect: wiki }).text, "[[新 名]]", "a bare name stays bare (Obsidian's shortest path)");
  assert.equal(relink("[[b c#节|别名]] [[b c.md]]", { from: "a.md", moved: renamed, dialect: wiki }).text, "[[新 名#节|别名]] [[新 名.md]]", "heading, alias and .md kept as written");
  assert.equal(relink("[[memos/b c]]", { from: "a.md", moved: renamed, dialect: wiki }).text, "[[memos/新 名]]", "a path from the root stays one");
  assert.equal(relink("| x |\n|---|\n| [[b c\\|别名]] |", { from: "a.md", moved: renamed, dialect: wiki }).text, "| x |\n|---|\n| [[新 名\\|别名]] |", "in a table's cell, its \\| kept");
  assert.equal(relink("[[b c]]", { from: "a.md", moved: renamed, dialect: {} }).text, "[[b c]]", "no wikilinks outside a vault");
  // A bare name another document would take after the rename: the path from the root (as Obsidian writes it then).
  assert.equal(relink("[[b c]]", { from: "a.md", moved: movesOf([{ from: "memos/b c.md", to: "memos/d.md" }], { platform: "linux" }), dialect: wiki, docsBefore: docs.filter((doc) => doc.path !== "memos/d.md") }).text, "[[memos/d]]", "a name two documents have: the path");
  assert.equal(relink("[[d]]", { from: "a.md", moved: renamed, dialect: wiki }).text, "[[d]]", "a name of two documents leads nowhere: left");
  const folder = movesOf([{ from: "memos", to: "笔记本" }], { platform: "linux" });
  assert.equal(relink("[[b c]] [[memos/b c]] ![[memos/assets/p.png]] ![](memos/assets/p.png)", { from: "a.md", moved: folder, dialect: wiki }).text, "[[b c]] [[笔记本/b c]] ![[笔记本/assets/p.png]] ![](笔记本/assets/p.png)", "a folder renamed: a bare name still leads there; paths into it written again, pictures too");
  // A vault's note of an embed's side (S8 of the Obsidian alignment, its check): the line naming the embed follows its target in
  // the same write (its side kept), a line of another picture and a table's line as they were; outside a vault none of it.
  {
    const note = '\n\n<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\n{"picture":1,"src":"memos/assets/p.png","side":"right"}\n{"picture":2,"src":"other.png","side":"left"}\n-->\n';
    const md = `![[memos/assets/p.png|60]]\n\n![[other.png]]${note}`;
    const out = relink(md, { from: "a.md", moved: folder, dialect: wiki });
    assert.equal(out.text, md.replaceAll("memos/assets/p.png", "笔记本/assets/p.png"), "the embed and its note's line written again together");
    assert.deepEqual(out.changes.filter((change) => change.note).map(({ before, after, target, to }) => [before, after, target, to]), [['{"picture":1,"src":"memos/assets/p.png","side":"right"}', '{"picture":1,"src":"笔记本/assets/p.png","side":"right"}', "memos/assets/p.png", "笔记本/assets/p.png"]], "a change of its own, of the embed's target");
    const crlf = md.replace(/\n/g, "\r\n");
    assert.equal(relink(crlf, { from: "a.md", moved: folder, dialect: wiki }).text, crlf.replaceAll("memos/assets/p.png", "笔记本/assets/p.png"), "CRLF kept");
    assert.equal(relink(md, { from: "a.md", moved: folder, dialect: {} }).text, md, "no vault: neither");
  }
  // A note's line of a cropped picture (052-md-image): its picture's address follows the picture's change, the one it was cropped
  // from is written for where it leads, in a vault or not; the document moved, both from where it stands now.
  {
    const note = '\n\n<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\n{"image":1,"src":"memos/assets/c.png","original":"memos/assets/p.png","crop":"10 0 80 100"}\n{"image":2,"src":"other.png","original":"p.png","crop":"0 0 50 50"}\n-->\n';
    const md = `![](memos/assets/c.png)\n\n![](other.png)${note}`;
    for (const dialect of [{}, wiki]) {
      const out = relink(md, { from: "a.md", moved: folder, dialect });
      assert.equal(out.text, md.replaceAll("memos/assets/", "笔记本/assets/"), "the picture and its crop's line written again together");
      assert.deepEqual(out.changes.filter((change) => change.note).map(({ before, after, target, to }) => [before, after, target, to]), [['{"image":1,"src":"memos/assets/c.png","original":"memos/assets/p.png","crop":"10 0 80 100"}', '{"image":1,"src":"笔记本/assets/c.png","original":"笔记本/assets/p.png","crop":"10 0 80 100"}', "memos/assets/c.png", "笔记本/assets/c.png"]], "a change of its own, its picture's");
    }
    const crlf = md.replace(/\n/g, "\r\n");
    assert.equal(relink(crlf, { from: "a.md", moved: folder }).text, crlf.replaceAll("memos/assets/", "笔记本/assets/"), "CRLF kept");
    const moved = relink(md, { from: "a.md", to: "deep/a.md" });
    assert.equal(moved.text, md.replaceAll("memos/assets/", "../memos/assets/").replace('"other.png"', '"../other.png"').replace('"p.png"', '"../p.png"').replace("![](other.png)", "![](../other.png)"), "the document moved: every address from where it stands");
    assert.equal(relink(md, { from: "a.md", moved: () => null }).changes.length, 0, "nothing moved: nothing written");
    // A cropped picture written as HTML (a figure of its caption, an <img> of its width): moved across columns (`html`), its
    // line's address follows its src as written again (the review of 052-md-image: the line had kept the old one, the crop lost).
    const figure = `<figure>\n  <img src="memos/assets/c.png">\n  <figcaption>图注</figcaption>\n</figure>\n\n<img src="other.png" width="200">${note}`;
    const across = relink(figure, { from: "a.md", to: "deep/a.md", html: true, exists: () => true });
    assert.equal(across.text, figure.replaceAll("memos/assets/", "../memos/assets/").replaceAll('"other.png"', '"../other.png"').replace('"p.png"', '"../p.png"'), "the figure, the <img> and their lines together");
  }

  // A document moved itself (stage P6's): its own relative links from where it stands now; a link from the root stays.
  const own = relink("[b](memos/b%20c.md) ![](memos/assets/p.png) [r](/memos/d.md) [[memos/b c]] [[./memos/d]]", { from: "a.md", to: "deep/er/a.md", dialect: wiki });
  assert.equal(own.text, "[b](../../memos/b%20c.md) ![](../../memos/assets/p.png) [r](/memos/d.md) [[memos/b c]] [[../../memos/d]]", "a moved document's own links");
  // A folder moved: what is in it moves with it (links between them stay), links out of it are written again.
  const inside = relink("[f](sub/f.md) [a](../a.md) [x](../x/d.md)", { from: "memos/d.md", to: "归档/memos/d.md", moved: movesOf([{ from: "memos", to: "归档/memos" }], { platform: "linux" }) });
  assert.equal(inside.text, "[f](sub/f.md) [a](../../a.md) [x](../../x/d.md)");
  // An Obsidian vault writing its links from the root (newLinkFormat absolute): a path both places have read from the root.
  assert.equal(relink("![](memos/assets/p.png)", { from: "a.md", to: "deep/a.md", dialect: { ...wiki, absolute: true } }).text, "![](memos/assets/p.png)", "a vault's path from its root stays");
  assert.equal(relink("![](memos/assets/p.png)", { from: "a.md", to: "deep/a.md", dialect: wiki }).text, "![](../memos/assets/p.png)", "else a relative path as CommonMark reads it");
  // Names compared as Windows and macOS compare them.
  assert.equal(relinkMarkdown("[b](MEMOS/B%20C.md)", { from: "a.md", moved: movesOf([{ from: "memos/b c.md", to: "memos/z.md" }], { platform: "win32" }), docsBefore: docs, platform: "win32" }).text, "[b](memos/z.md)", "another case of the same file");
  // What it says: each change with its place; nothing when nothing leads there.
  const told = relink("前 [b](memos/b%20c.md) 后", { from: "a.md", moved: renamed });
  assert.deepEqual(told.changes.map(({ start, end, before, after }) => [start, end, before, after]), [[6, 20, "memos/b%20c.md", "memos/新%20名.md"]]);
  assert.deepEqual(relink("没有链接", { from: "a.md", moved: renamed }).changes, []);
  assert.deepEqual(referencesTo("[a](a.md) [[b c]]", { from: "memos/d.md", dialect: wiki, docs, exists: there }).map(({ kind, target }) => [kind, target]), [["link", "a.md"], ["wikilink", "memos/b c.md"]], "in a vault a path only its root has is read from the root");
  // A move across columns (batch-across's review): the pieces of HTML (`html`: a block's, one among a paragraph's words, never
  // code's) by relinkHtml, at their offsets (a BOM counted); an embed of a bare name by the file the vault finds by it (`named`).
  const bom = "﻿# A\n\n<img src=\"assets/p.png\" width=\"200\">\n\n字 <img src='assets/p.png'> 字\n\n```\n<img src=\"assets/p.png\">\n```\n";
  const pieces = referencesTo(bom, { from: "memos/d.md", html: true }).filter((each) => each.kind === "html");
  assert.deepEqual(pieces.map(({ start, end, source }) => [bom.slice(start, end), source]), [['<img src="assets/p.png" width="200">', '<img src="assets/p.png" width="200">'], ["<img src='assets/p.png'>", "<img src='assets/p.png'>"]]);
  assert.equal(referencesTo(bom, { from: "memos/d.md" }).length, 0, "none unless asked: a rename leaves them as before");
  const across = relinkMarkdown(bom, { from: "memos/d.md", to: "d.md", moved: (relative) => (relative === "memos/assets/p.png" ? "assets/p.png" : null), html: true, platform: "linux" });
  assert.deepEqual([across.text, across.changes], [bom, []], "led there as written: left");
  const deeper = relinkMarkdown(bom, { from: "memos/d.md", to: "归/d.md", moved: (relative) => (relative === "memos/assets/p.png" ? "图/p.png" : null), html: true, platform: "linux" });
  assert.equal(deeper.text, bom.replace('"assets/p.png" width', '"../图/p.png" width').replace("'assets/p.png'", "'../图/p.png'"), "each written for the new place, code as it is");
  const embed = "![[p.png|200]] ![[p.png]]";
  assert.deepEqual(referencesTo(embed, { from: "memos/d.md", dialect: wiki, docs, exists: there }), [], "a bare name of no document: none, by itself");
  const byName = (name) => (name === "p.png" ? "memos/assets/p.png" : null);
  assert.deepEqual(referencesTo(embed, { from: "memos/d.md", dialect: wiki, docs, exists: there, named: byName }).map(({ target, style }) => [target, style]), [["memos/assets/p.png", "bare"], ["memos/assets/p.png", "bare"]]);
  assert.equal(relinkMarkdown(embed, { from: "memos/d.md", to: "d.md", moved: (relative) => (relative === "memos/assets/p.png" ? "assets/p.png" : null), dialect: wiki, docsBefore: docs, exists: there, named: byName, platform: "linux" }).text, "![[assets/p.png|200]] ![[assets/p.png]]", "written as its path from the root once it moves");
}

// ---------- a Markdown file's pieces of HTML, renamed and moved within one folder (0.5.5) ----------
// The figure a captioned picture is written as, an <img> of a width, an <a>: their addresses follow as a ![]()'s beside them does.
{
  const files = ["图", "图/一.png", "图/二.mp4", "图/12-18 周会.md", "计划.md", "笔记.md"];
  const relink = (text, { from = "笔记.md", to = from, moves = [], there = files, ...options }) => {
    const moved = movesOf(moves, { platform: "linux" });
    return relinkMarkdown(text, { from, to, moved, html: true, exists: (relative) => there.includes(relative), platform: "linux", ...options });
  };
  const note = [
    "# 笔记", "", "![普通的](图/一.png)", "",
    "<figure>", "  <img src=\"图/一.png\" alt=\"示意\" width=\"300\">", "  <figcaption>图的说明 &amp; 别的</figcaption>", "</figure>", "",
    "看 <a href=\"计划.md?x=1#二\">计划</a>，<img src='图/一.png' width=200>，<a href=\"图/\">都在这</a>", "",
    "<video poster=\"图/一.png\" src=\"图/二.mp4\"></video> <img srcset=\"图/一.png 1x, 图/一.png 2x\" src=\"%E5%9B%BE/%E4%B8%80.png\">", "",
  ];
  // Never touched: a web address, one from the root as the note moves, code, a comment, a file not there, one out of the folder.
  const still = [
    "<img src=\"https://x.example/图/一.png\"> <img src=\"//x.example/图/一.png\"> <a href=\"#图/一.png\">x</a> <img src=\"data:image/png;base64,图/一.png\">", "",
    "`<img src=\"图/一.png\">`", "", "```html", "<img src=\"图/一.png\">", "```", "", "    <img src=\"图/一.png\">", "", "<!-- <img src=\"图/一.png\"> -->", "",
    "<img src=\"图/没有.png\"> <img src=\"../外面/二.png\">", "",
  ];
  for (const [bom, line] of [["", "\n"], ["\ufeff", "\r\n"]]) {
    const text = bom + [...note, ...still].join(line);
    // The note into a folder: each from where it stands now, and back the very bytes; what led out of the folder is not taken for a path of it.
    const into = relink(text, { to: "子/笔记.md", moves: [{ from: "笔记.md", to: "子/笔记.md" }] });
    const deeper = note.join(line).replace(/(["'( ])(图\/|计划\.md|%E5)/g, "$1../$2");
    assert.equal(into.text, bom + [deeper, ...still].join(line), "every address of the note from its new place");
    assert.equal(relink(into.text, { from: "子/笔记.md", to: "笔记.md", moves: [{ from: "子/笔记.md", to: "笔记.md" }] }).text, text, "and back, byte for byte");
    // The pictures' folder renamed: the note stays, its addresses follow, a new space %20 as in a link's.
    const renamed = relink(text, { moves: [{ from: "图", to: "图 片" }], there: files });
    assert.equal(renamed.text, bom + [note.join(line).replaceAll("图/", "图%20片/").replaceAll("%E5%9B%BE/", "%E5%9B%BE%20%E7%89%87/"), ...still].join(line));
    assert.equal(relink(renamed.text, { moves: [{ from: "图 片", to: "图" }], there: files.map((each) => each.replace(/^图(?=\/|$)/, "图 片")) }).text, text);
  }
  // Written as it was: ./ and a path from the root, an escaped space and a bare one, a character reference, no quotes in a block.
  const again = (text, from, to, there) => relink(text, { moves: [{ from, to }], there }).text;
  assert.equal(again("<img src=\"./图/一.png\"> <img src=\"/图/一.png\">", "图", "资料/图"), "<img src=\"./资料/图/一.png\"> <img src=\"/资料/图/一.png\">");
  assert.equal(relink("<img src=\"/图/一.png\">", { to: "子/笔记.md" }).changes.length, 0, "a path from the root leads there from any place");
  const named = "<img src=\"图%20片/一.png\"> <img src=\"图 片/一 二.png\">";
  const without = again(named, "图 片", "图片", ["图 片/一.png", "图 片/一 二.png"]);
  assert.equal(without, "<img src=\"图片/一.png\"> <img src=\"图片/一 二.png\">");
  assert.equal(again(without, "图片", "图 片", ["图片/一.png", "图片/一 二.png"]), named, "a new space as the address has its others");
  assert.equal(again("<img src=\"R&amp;D/一.png\">", "R&D", "Q&A", ["R&D/一.png"]), "<img src=\"Q&amp;A/一.png\">");
  // The "#" of a character reference begins no fragment: a "'" written &#39; is found again by the next rename (it was left behind), a Gallery
  // document's too. Between double quotes a "'" stands as it is, so that a folder renamed and back gives the bytes back.
  const quoted = "<img src=\"图/一.png?v=1&#38;w=2#a\" width=\"200\">";
  assert.equal(again(quoted, "图", "Tom's"), quoted.replace("图", "Tom's"));
  assert.equal(again("<img src='图/一.png'>", "图", "Tom's"), "<img src='Tom&#39;s/一.png'>");
  assert.equal(again(quoted.replace("图", "Tom&#39;s"), "Tom's", "图", ["Tom's/一.png"]), quoted);
  assert.equal(relinkHtml(quoted.replace("图", "Tom&#39;s"), { from: "页.html", moved: movesOf([{ from: "Tom's", to: "图" }]) }).text, quoted);
  assert.equal(again("<p align=\"center\"><img src=图/一.png></p>", "图", "图=片"), "<p align=\"center\"><img src=\"图=片/一.png\"></p>");
  // A vault's address from its root, from a note in a folder; into another registered folder, from the note's new place.
  const vault = { dialect: { wikilinks: true, obsidian: true }, from: "日记/a.md", there: ["附件/图.png"] };
  assert.equal(relink("<img src=\"附件/图.png\" width=\"200\"> ![](附件/图.png)", { ...vault, moves: [{ from: "附件", to: "资源" }] }).text, "<img src=\"资源/图.png\" width=\"200\"> ![](资源/图.png)");
  assert.equal(relink("<img src=\"附件/图.png\">", { ...vault, to: "b/c/a.md" }).changes.length, 0);
  const home = "<a href=\"../家/清单.md\">清单</a> <a href=\"../外/清单.md\">外</a>";
  const beyond = (loose) => loose.startsWith("../家/");
  assert.equal(relink(home, { to: "子/笔记.md", beyond }).text, "<a href=\"../../家/清单.md\">清单</a> <a href=\"../外/清单.md\">外</a>");
  // An address with a bare space makes no link: never written, said (`spaced`) where it led to what moves, or no more does as its note moves.
  const words = "[周会](图/12-18 周会.md)、![图](图/12-18 周会.md \"题\")、[别的](图/没有 的.md)、`[周会](图/12-18 周会.md)`、[周会](<图/12-18 周会.md>)";
  const said = relink(words, { moves: [{ from: "图/12-18 周会.md", to: "图/例会.md" }] });
  assert.equal(said.text, words.replace("<图/12-18 周会.md>", "<图/例会.md>"), "the characters it is stay");
  assert.deepEqual(said.spaced.map(({ start, end, before, target }) => [words.slice(start, end), before, target]), Array(2).fill(["图/12-18 周会.md", "图/12-18 周会.md", "图/12-18 周会.md"]));
  assert.equal(relink(words, { to: "子/笔记.md" }).spaced.length, 2);
  assert.deepEqual([relink(words, { moves: [{ from: "计划.md", to: "x.md" }] }).spaced, relink(words, { to: "二.md" }).spaced], [[], []], "nothing said of one that leads where it did");
}

// ---------- a vault's front matter and a link's text (ob-relink: Obsidian's "frontmatter links replaced in place", "markdown
// link text follows the new basename or link path when it was the old one") ----------
{
  const docs = [{ path: "A.md" }, { path: "N.md" }, { path: "sub/S.md" }, { path: "x/B.md" }];
  const files = new Set([...docs.map((doc) => doc.path), "pic.png", "img/pic.png"]);
  const there = (relative) => files.has(relative);
  const vault = { wikilinks: true, obsidian: true };
  const rename = (moves) => movesOf(moves, { platform: "linux" });
  const relink = (text, moves, options = {}) => relinkMarkdown(text, { from: "N.md", moved: rename(moves), dialect: vault, docsBefore: docs.filter((doc) => doc.path !== "x/B.md"), exists: there, platform: "linux", ...options });
  const toB = [{ from: "A.md", to: "B.md" }];

  // The plan's: quoted, in a list, unquoted (a list in a list to YAML), each its target's characters alone; the body by the same rules.
  const front = "---\nup: \"[[A]]\"\nlist:\n  - \"[[A|甲]]\"\n  - '[[A#小节]]'\nrel: [[A]]\nplain: 见 [[A]] 和 [[A#x|y]]\nblock: |\n  [[A]] 在这里\nflow: [\"[[A]]\", [[A]]]\ntitle: A\n---\n\n[[A]] [A](A.md) [看这里](A.md) [A.md](A.md) [a](A.md)\n";
  const done = relink(front, toB);
  assert.equal(done.text, "---\nup: \"[[B]]\"\nlist:\n  - \"[[B|甲]]\"\n  - '[[B#小节]]'\nrel: [[B]]\nplain: 见 [[B]] 和 [[B#x|y]]\nblock: |\n  [[B]] 在这里\nflow: [\"[[B]]\", [[B]]]\ntitle: A\n---\n\n[[B]] [B](B.md) [看这里](B.md) [A.md](B.md) [a](B.md)\n", "the front matter's links in place; a link's text the old name follows, any other text as written");
  assert.deepEqual(done.kept, []);
  assert.deepEqual(done.changes.filter((change) => change.front).map(({ before, after }) => [before, after]), Array(9).fill(["A", "B"]), "nine in the front matter, each its target alone");
  assert.deepEqual(done.changes.filter((change) => change.label).map(({ start, before, after }) => [front.slice(start, start + before.length), after]), [["A", "B"]], "one text followed");
  assert.deepEqual(done.changes.map((change) => change.start), [...done.changes.map((change) => change.start)].sort((a, b) => a - b), "in the order of the file");
  assert.deepEqual(referencesTo(front, { from: "N.md", dialect: vault, docs, exists: there }).filter((each) => each.front).length, 9, "listed as the body's are (a move's question, a delete's count)");
  // A BOM and CRLF: only the link's bytes.
  const crlf = "\uFEFF---\r\nup: \"[[A]]\"\r\n# 注释 [[A]]\r\n---\r\n[A](A.md)\r\n";
  assert.equal(relink(crlf, toB).text, "\uFEFF---\r\nup: \"[[B]]\"\r\n# 注释 [[A]]\r\n---\r\n[B](B.md)\r\n", "a BOM and CRLF kept, a YAML comment no value");
  // Into a folder where another document has its name: the path, as the body's (Obsidian's shortest path falls back to it).
  const deeper = relink("---\nup: \"[[A]]\"\n---\n[[A]] [A](A.md)\n", [{ from: "A.md", to: "sub/B.md" }], { docsBefore: docs });
  assert.equal(deeper.text, "---\nup: \"[[sub/B]]\"\n---\n[[sub/B]] [B](sub/B.md)\n", "the same writing as the body's: the path where the name is taken");
  assert.equal(relink("---\nup: \"[[A]]\"\n---\n[[A]]\n", [{ from: "A.md", to: "sub/Z.md" }]).text, "---\nup: \"[[Z]]\"\n---\n[[Z]]\n", "a name alone: the shortest");
  // A link's text the old address's path (as written, .md off) follows to the new one; a folder renamed too.
  assert.equal(relink("[sub/S](sub/S.md) [S](sub/S.md) [S.md](sub/S.md)", [{ from: "sub/S.md", to: "sub/S2.md" }]).text, "[sub/S2](sub/S2.md) [S2](sub/S2.md) [S.md](sub/S2.md)");
  assert.equal(relink("[sub/S](sub/S.md) ![pic](pic.png)", [{ from: "sub", to: "新 夹" }, { from: "pic.png", to: "图/照片.png" }]).text, "[新 夹/S](新%20夹/S.md) ![照片](图/照片.png)", "a picture's text the same");
  // Written so Markdown reads the name as it is: what would read otherwise escaped (a _ inside a word not).
  assert.equal(relink("[A](A.md) and [A](<A.md>)", [{ from: "A.md", to: "_a_b*c $1.md" }]).text, "[\\_a_b\\*c \\$1](_a_b*c%20$1.md) and [\\_a_b\\*c \\$1](<_a_b*c $1.md>)");
  // A text holding a link or a picture of its own is no name: what it holds follows, it stays (no change overlapping another).
  assert.equal(relink("[![pic](pic.png)](pic.png)", [{ from: "pic.png", to: "图/照片.png" }]).text, "[![照片](图/照片.png)](图/照片.png)");
  // An alias as written (an alias that was the old name too: what Obsidian does there is read two ways); code is no link, in the front matter too.
  assert.equal(relink("---\ncode: \"`[[A]]` [[A|A]]\"\n---\n`[A](A.md)` [[A|A]]\n", toB).text, "---\ncode: \"`[[A]]` [[B|A]]\"\n---\n`[A](A.md)` [[B|A]]\n");
  // An embed in a value (a picture renamed): its path; a key names nothing.
  assert.equal(relink("---\ncover: \"![[img/pic.png]]\"\n\"[[A]]\": x\n---\n", [{ from: "img/pic.png", to: "图/pic.png" }, ...toB]).text, "---\ncover: \"![[图/pic.png]]\"\n\"[[A]]\": x\n---\n");

  // Left as written, said apart (`kept`), never an error: an anchor or a tag of its own, an escape, a rewrite YAML reads otherwise.
  const held = "---\na: &x \"[[A]]\"\nb: *x\nt: !!str \"[[A]]\"\ne: \"[[A#H\\x41]]\"\nok: \"[[A]]\"\n---\n";
  const heldOut = relink(held, toB);
  assert.equal(heldOut.text, held.replace("ok: \"[[A]]\"", "ok: \"[[B]]\""), "the others written");
  assert.deepEqual(heldOut.kept.map(({ before, after, why }) => [before, after, why]), [["A", "B", "anchor"], ["A", "B", "tag"], ["A", "B", "shape"]]);
  const quote = relink("---\nup: \"[[A]]\"\nrel: [[A]]\n---\n", [{ from: "A.md", to: "it's, x.md" }]);
  assert.equal(quote.text, "---\nup: \"[[it's, x]]\"\nrel: [[A]]\n---\n", "what YAML would read as a list of two: left");
  assert.deepEqual(quote.kept.map(({ before, why }) => [before, why]), [["A", "yaml"]]);
  assert.deepEqual(relink("---\nup: [[A]\n---\n[[A]]\n", toB).text, "---\nup: [[A]\n---\n[[B]]\n", "a front matter YAML refuses: names none");
  assert.deepEqual(relink("+++\nup = \"[[A]]\"\n+++\n[[A]]\n", toB).text, "+++\nup = \"[[A]]\"\n+++\n[[B]]\n", "TOML: not read");
  // Not a vault: the front matter, and a link's text, as before.
  const plain = relinkMarkdown("---\nup: \"[[A]]\"\n---\n[A](A.md)\n", { from: "N.md", moved: rename(toB), dialect: {}, docsBefore: docs, exists: there, platform: "linux" });
  assert.equal(plain.text, "---\nup: \"[[A]]\"\n---\n[A](B.md)\n");
  assert.deepEqual(referencesTo("---\nup: \"[[A]]\"\n---\n", { from: "N.md", dialect: {}, docs, exists: there }), []);

  // A front matter of many links one of which (or all of which) YAML would read otherwise: each value read by itself, never the
  // whole once for each (the check's review: 2000 links took 20 s on the server's thread, a rename's two relinks of the file).
  // Timed against a rename every link of which holds, the same front matter: the same few reads of the whole.
  const listOf = (count, one) => `---\nrelated:\n${Array.from({ length: count }, (_, at) => `  - ${one(at)}`).join("\n")}\n---\nbody\n`;
  const timed = (text, name) => {
    const begin = performance.now();
    const out = relink(text, [{ from: "A.md", to: name }]);
    return { out, ms: performance.now() - begin };
  };
  timed(listOf(50, () => "'[[A]]'"), "Bob's.md"); // warm
  const single = listOf(2000, () => "'[[A]]'");
  const holding = timed(single, "Bob.md");
  const failing = timed(single, "Bob's.md");
  assert.deepEqual([holding.out.changes.length, failing.out.changes.length, failing.out.kept.length, failing.out.text === single], [2000, 0, 2000, true], "every single-quoted link left where the name has a quote");
  assert.ok(failing.ms < holding.ms * 20 + 400, `left links cost a few reads of the front matter, not one each: ${failing.ms.toFixed(0)} ms against ${holding.ms.toFixed(0)} ms`);
  const mixed = timed(listOf(1000, (at) => (at === 500 ? "'[[A]]'" : '"[[A]]"')), "Bob's.md");
  assert.deepEqual([mixed.out.changes.length, mixed.out.kept.map(({ why }) => why)], [999, ["yaml"]], "one among many left, the others written");
  assert.ok(mixed.ms < holding.ms * 20 + 400, `one bad link among many: ${mixed.ms.toFixed(0)} ms`);
  // A value with several links, one name of which breaks its quotes: those of the value that hold alone written.
  const two = relink("---\nup: '[[A]] [[sub/S]]'\n---\n", [{ from: "A.md", to: "Bob's.md" }, { from: "sub/S.md", to: "sub/T.md" }]);
  assert.deepEqual([two.text, two.kept.map(({ before, why }) => [before, why])], ["---\nup: '[[A]] [[sub/T]]'\n---\n", [["A", "yaml"]]]);
  // A block scalar whose indentation its parent tells (|2): read by itself it says nothing, the whole decides.
  assert.equal(relink("---\nlist:\n  - |2\n      [[A]]\n---\n", toB).text, "---\nlist:\n  - |2\n      [[B]]\n---\n");

  // The other way of a move (its 撤销, the file written since: folder-batch.mjs linksBack) follows back only the texts the move
  // changed, where they stand now (`labels`): a text the reader wrote that is the new name stays (the check's review: [B](A.md)
  // became [A](A.md)), even beside one the move did change to the same text.
  const original = "[B](A.md) [A](A.md)\n";
  const forward = relink(original, toB);
  assert.equal(forward.text, "[B](B.md) [B](B.md)\n", "the second text followed, the first was no name of the old file");
  const file = { before: original, after: forward.text, splices: forward.changes.map(({ start, end, after }) => ({ start, end, after })), labels: forward.changes.filter((change) => change.label).map(({ start, end, after }) => ({ start, end, after })) };
  assert.deepEqual(labelsWritten(file), [{ start: 11, end: 12 }], "where the move's text stands in what it wrote");
  const docsMoved = docs.filter((doc) => doc.path !== "x/B.md").map((doc) => (doc.path === "A.md" ? { path: "B.md" } : doc));
  const back = (text) => relinkMarkdown(text, { from: "N.md", moved: rename([{ from: "B.md", to: "A.md" }]), dialect: vault, docsBefore: docsMoved, exists: (relative) => relative === "B.md" || relative === "N.md", platform: "linux", labels: placesIn(text, file.after, labelsWritten(file)) }).text;
  assert.equal(back(`${forward.text}又加了一行\n`), "[B](A.md) [A](A.md)\n又加了一行\n", "a line added after: the reader's text stays, the move's goes back");
  assert.equal(back(`开头\n${forward.text}`), "开头\n[B](A.md) [A](A.md)\n", "a line added before: the places move with it");
  assert.equal(back("[B](B.md) 新的 [B](B.md)\n"), "[B](A.md) 新的 [A](A.md)\n", "words put in between: the places after them move");
  assert.equal(back("[B](B.md) see [B](B.md) and\n"), "[B](A.md) see [B](A.md) and\n", "a text in the stretch someone else wrote: as it is (its address back)");
  assert.equal(relinkMarkdown(forward.text, { from: "N.md", moved: rename([{ from: "B.md", to: "A.md" }]), dialect: vault, docsBefore: docsMoved, exists: (relative) => relative === "B.md" || relative === "N.md", platform: "linux" }).text, "[A](A.md) [A](A.md)\n", "without places: every text by the rule (a move's own)");
  assert.deepEqual(placesIn("x", "y", []), []);
}

// ---------- a folder of a vault added alone: its front matter's links by the vault's root (ob-relink with K2's `inner`) ----------
// The folder is the vault's a/ (`inner` "a"): a property's path from the vault's root into it ([[a/pages/x]], [[A/pages/x|别名]],
// ![[a/img/p.png]]) is the folder's file, written again with its a/; one that is not into it ([[pages/x]]: the vault's own
// pages/x.md, maybe) is no reference, never written over, not even counted among those left (an anchor of its own); one into it
// with an anchor of its own left and said (`kept`), as the body's rules and ob-relink's say.
{
  const docs = [{ path: "pages/x.md" }, { path: "sub/doc.md" }];
  const files = new Set([...docs.map((doc) => doc.path), "img/p.png"]);
  const there = (relative) => files.has(relative);
  const inFolder = { wikilinks: true, obsidian: true, inner: "a" };
  const text = "---\nup: \"[[a/pages/x]]\"\nalso: \"[[A/pages/x|别名]]\"\nlist:\n  - '[[a/pages/x#小节]]'\nrel: [[a/pages/x]]\nout: \"[[pages/x]]\"\ncover: \"![[a/img/p.png]]\"\nheld: &k \"[[a/pages/x]]\"\nheldOut: &o \"[[pages/x]]\"\n---\n[[a/pages/x]] [[pages/x]]\n";
  const moves = movesOf([{ from: "pages/x.md", to: "pages/y.md" }, { from: "img/p.png", to: "img/q.png" }], { platform: "linux" });
  const done = relinkMarkdown(text, { from: "sub/doc.md", moved: moves, dialect: inFolder, docsBefore: docs, exists: there, platform: "linux" });
  assert.equal(done.text, "---\nup: \"[[a/pages/y]]\"\nalso: \"[[a/pages/y|别名]]\"\nlist:\n  - '[[a/pages/y#小节]]'\nrel: [[a/pages/y]]\nout: \"[[pages/x]]\"\ncover: \"![[a/img/q.png]]\"\nheld: &k \"[[a/pages/x]]\"\nheldOut: &o \"[[pages/x]]\"\n---\n[[a/pages/y]] [[pages/x]]\n", "the folder's written with their a/, the vault's own as they were");
  assert.deepEqual(done.kept.map(({ before, after, why }) => [before, after, why]), [["a/pages/x", "a/pages/y", "anchor"]], "the one into the folder with an anchor left and said; the one outside not a reference");
  assert.deepEqual(referencesTo(text, { from: "sub/doc.md", dialect: inFolder, docs, exists: there }).filter((each) => each.front).map((each) => each.written), ["a/pages/x", "A/pages/x", "a/pages/x", "a/pages/x", "a/img/p.png", "a/pages/x"], "the front matter's references: only those into the folder");
}

// ---------- pictures of the web not shown (the settings' 显示远程图片 off) ----------
{
  const html = '<main class="doc-page" data-doc-id="doc-aaaaaaaa"><p><img src="https://example.com/a.png" alt="a"><img src="assets/b.png"></p></main>';
  assert.equal(servedView(html, { docId: "doc-aaaaaaaa" }).includes('src="https://example.com/a.png"'), true, "shown by default");
  const off = servedView(html, { docId: "doc-aaaaaaaa", remote: false });
  assert.ok(off.includes(`src="${REMOTE_OFF}" data-ge-src="https://example.com/a.png" data-md-remote=""`), off);
  assert.ok(off.includes("data-ge-remote-off"), "the page told (its atoms built again)");
  assert.ok(off.includes("/__gallery/folder/file/doc-aaaaaaaa?src=assets%2Fb.png"), "a picture of the folder as ever");
}

// ---------- through the runtime ----------
const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
await write(path.join(root, "a.md"), "# 首页\n\n看 [计划](项目/计划.md#目标) 和 [周报](项目/周报.md)。\n");
await write(path.join(root, "项目", "计划.md"), "# 计划\n\n## 目标\n\n写完。\n");
await write(path.join(root, "项目", "周报.md"), "周报正文。\n\n回到 [首页](../a.md)。\n");
await write(path.join(root, "其他.md"), "没人引用。\n");
const TOKEN = "c".repeat(32);
const trees = [];
const runtime = createFolderRuntime({ id: "fp-ccc333", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} }, onTree: (moved = []) => trees.push(moved) });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body, token = TOKEN) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: await response.json() }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const read = (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8");
const page = async (docId) => (await fetch(`${origin}/generated/${docId}.html`)).text();
const versions = async (docId) => (await runtime.edits().historyAction({ slug: docId, action: "versions", all: true }))[1];
try {
  // What follows a document: its history (a page served, then someone else's write: a version and a review), its icon.
  const plan = idOf("项目/计划.md");
  await page(plan);
  await write(path.join(root, "项目", "计划.md"), "# 计划\n\n## 目标\n\n写完。外部加的一句。\n");
  await runtime.edits().noteTaken(plan, await read("项目/计划.md"));
  assert.equal((await post("/__gallery/workspace/icon", { slug: plan, icon: "📌" })).status, 200);
  const kept = (await versions(plan)).versions.length;
  assert.ok(kept >= 2, `versions kept: ${kept}`);
  assert.equal((await runtime.edits().changesAction({ slug: plan, action: "read" }))[1].pending, true, "under review");

  // A document renamed: others link to it, so it asks first (nothing renamed); "keep" renames alone.
  assert.equal((await post("/__gallery/folder/rename", { slug: plan, name: "x" }, "bad")).status, 403, "the token checked");
  const asked = await post("/__gallery/folder/rename", { slug: plan, name: "计划书" });
  assert.deepEqual([asked.status, asked.body.ask, asked.body.count, asked.body.names], [200, true, 1, ["a.md"]], JSON.stringify(asked.body));
  assert.ok(await exists(path.join(root, "项目", "计划.md")), "asked: nothing renamed yet");
  const updated = await post("/__gallery/folder/rename", { slug: plan, name: "计划书", links: "update" });
  assert.deepEqual([updated.status, updated.body.renamed, updated.body.updated, updated.body.doc.name, updated.body.doc.id], [200, true, 1, "计划书.md", plan], JSON.stringify(updated.body));
  assert.equal(await read("a.md"), "# 首页\n\n看 [计划](项目/计划书.md#目标) 和 [周报](项目/周报.md)。\n", "the link written again, nothing else");
  assert.equal(idOf("项目/计划书.md"), plan, "its id along");
  assert.ok((await versions(plan)).versions.length >= kept, "its history along");
  assert.equal((await runtime.edits().changesAction({ slug: plan, action: "read" }))[1].pending, true, "its review along");
  assert.equal((await get("/__gallery/folder/tree?dir=项目")).body.documents.find((doc) => doc.id === plan).icon, "📌", "its icon along");
  assert.ok(trees.some((moved) => moved.includes(plan)), "the workbench told it moved");
  const home = idOf("a.md");
  const homeVersions = (await versions(home)).versions;
  assert.equal(homeVersions[0].kind, "links", "the link's change a version of the reader's");
  assert.equal(homeVersions[0].by, "reader");
  // Only the case: renamed too; nobody links to it: not asked.
  const lone = idOf("其他.md");
  const cased = await post("/__gallery/folder/rename", { slug: lone, name: "其他X" });
  assert.deepEqual([cased.body.renamed, cased.body.ask], [true, undefined], "no one links to it: renamed at once");
  assert.equal((await post("/__gallery/folder/rename", { slug: lone, name: "其他x.md" })).body.doc.name, "其他x.md", "a name in another case");
  assert.equal((await post("/__gallery/folder/rename", { slug: lone, name: "readmd" })).body.doc.name, "readmd.md", "a name ending in md is no extension");
  assert.equal((await post("/__gallery/folder/rename", { slug: lone, name: "其他x.md" })).body.doc.name, "其他x.md");
  assert.equal((await post("/__gallery/folder/rename", { slug: lone, name: "a" })).status, 409, "a name taken");
  assert.equal((await post("/__gallery/folder/rename", { slug: lone, name: "a/b" })).status, 409, "a name no file has");
  assert.equal((await post("/__gallery/folder/rename", { slug: lone, name: ".hidden" })).status, 409, "a dot name the column would not list");
  // "keep": renamed, the links left.
  const report = idOf("项目/周报.md");
  const keptLinks = await post("/__gallery/folder/rename", { slug: report, name: "周报 1", links: "keep" });
  assert.deepEqual([keptLinks.body.renamed, keptLinks.body.updated], [true, 0]);
  assert.ok((await read("a.md")).includes("[周报](项目/周报.md)"), "keep: the link as it was");

  // A folder renamed: the documents in it keep their ids; links into it asked about, then written again; a link out of it
  // (../a.md) stays as it was (the folder is as deep as before).
  const asks = await post("/__gallery/folder/rename", { dir: "项目", name: "项目 2026" });
  assert.equal(asks.body.ask, true, JSON.stringify(asks.body));
  const moved = await post("/__gallery/folder/rename", { dir: "项目", name: "项目 2026", links: "update" });
  assert.deepEqual([moved.status, moved.body.dir, moved.body.updated], [200, "项目 2026", 1], JSON.stringify(moved.body));
  assert.equal(idOf("项目 2026/计划书.md"), plan, "the ids of what it holds along");
  assert.equal(idOf("项目 2026/周报 1.md"), report);
  assert.ok((await read("a.md")).includes("[计划](项目%202026/计划书.md#目标)"), await read("a.md"));
  assert.ok((await read("项目 2026/周报 1.md")).includes("[首页](../a.md)"), "a link out of it as it was");
  assert.equal((await get("/__gallery/folder/tree?dir=项目 2026")).status, 200);
  assert.equal((await get("/__gallery/folder/tree?dir=项目")).status, 404, "the old folder gone");

  // A new folder: 新建文件夹, listed though empty; a document made in it; renamed.
  const made = await post("/__gallery/folder/mkdir", { dir: "" });
  assert.deepEqual([made.status, made.body.dir], [200, "新建文件夹"], JSON.stringify(made.body));
  assert.equal((await post("/__gallery/folder/mkdir", { dir: "" })).body.dir, "新建文件夹 2");
  assert.ok((await get("/__gallery/folder/tree?dir=")).body.folders.some((each) => each.path === "新建文件夹"), "listed though empty");
  await runtime.refresh();
  assert.ok((await get("/__gallery/folder/tree?dir=")).body.folders.some((each) => each.path === "新建文件夹"), "still, the folder read again");
  assert.equal((await post("/__gallery/folder/rename", { dir: "新建文件夹 2", name: "草稿" })).body.dir, "草稿");
  assert.ok((await get("/__gallery/folder/tree?dir=")).body.folders.some((each) => each.path === "草稿"));
  assert.equal((await post("/__gallery/folder/new", { dir: "草稿", format: "markdown" })).body.doc.path, "草稿/未命名.md", "a document in it");
  // A folder gone since (another program removed it, the runtime has not read the folder again): new in it says so, a 404 as for a
  // folder it never had, and nothing is made (the folder not made again either).
  await write(path.join(root, "将消失", "一.md"), "# 一\n");
  await runtime.refresh();
  await fs.rm(path.join(root, "将消失"), { recursive: true, force: true });
  const lost = await post("/__gallery/folder/new", { dir: "将消失" });
  assert.deepEqual([lost.status, lost.body.reason], [404, "dir"], JSON.stringify(lost.body));
  assert.ok(typeof lost.body.message === "string" && lost.body.message, "said in words");
  assert.ok(!(await exists(path.join(root, "将消失"))), "the folder not made again");
  const lostFolder = await post("/__gallery/folder/mkdir", { dir: "将消失" });
  assert.deepEqual([lostFolder.status, lostFolder.body.reason], [404, "dir"], "新建文件夹 in it: the same " + JSON.stringify(lostFolder.body));
  assert.ok(!(await exists(path.join(root, "将消失"))), "nor made by the folder's");
  await runtime.refresh();

  // 3p: deleted into the system's recycle bin (the tests' bin: GALLERY_SYSTEM_TRASH, a folder), no question; what names it said
  // (a link of another document, a favorite); its record "missing" and recycled (a file made at its path is a new one); 撤销
  // puts it back with its id, history and icon.
  {
    await write(path.join(root, "回收", "目标.md"), "# 目标\n");
    await write(path.join(root, "回收", "引用者.md"), "看 [目标](目标.md)。\n");
    await runtime.refresh();
    const target = idOf("回收/目标.md");
    const binned = await post("/__gallery/folder/trash", { slug: target });
    assert.equal(binned.status, 200, JSON.stringify(binned.body));
    assert.deepEqual([binned.body.where, binned.body.references.links, binned.body.references.names], ["system", 1, ["引用者.md"]], JSON.stringify(binned.body));
    assert.ok(typeof binned.body.undo === "string" && binned.body.undo, "an undo for the toast's 撤销");
    assert.ok(!(await exists(path.join(root, "回收", "目标.md"))), "out of the folder");
    assert.deepEqual(await fs.readdir(path.join(process.env.GALLERY_SYSTEM_TRASH, "files")).then((names) => names.filter((name) => name.startsWith("目标"))), ["目标.md"], "in the system's bin");
    assert.equal(idOf("回收/目标.md"), null);
    assert.ok(runtime.store().registry.get(target).recycled, "its record: in the bin");
    // A file made at its path while it is in the bin: a new document.
    await write(path.join(root, "回收", "目标.md"), "# 目标\n");
    await runtime.refresh();
    const other = idOf("回收/目标.md");
    assert.ok(other && other !== target, "a file made at its path: a new one, never the one in the bin");
    const blocked = await post("/__gallery/folder/unrecycle", { undo: binned.body.undo });
    assert.deepEqual([blocked.status, blocked.body.reason], [409, "taken"], JSON.stringify(blocked.body));
    await fs.rm(path.join(root, "回收", "目标.md"));
    await runtime.refresh();
    const undone = await post("/__gallery/folder/unrecycle", { undo: binned.body.undo });
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.deepEqual([undone.body.doc.id, undone.body.doc.path], [target, "回收/目标.md"], "back with its id");
    assert.equal(runtime.store().registry.get(target).recycled, undefined);
    assert.equal((await post("/__gallery/folder/unrecycle", { undo: binned.body.undo })).status, 404, "an undo once");
    // A folder into the bin and back.
    const folderBinned = await post("/__gallery/folder/trash", { dir: "回收" });
    assert.equal(folderBinned.body.where, "system", JSON.stringify(folderBinned.body));
    assert.equal(idOf("回收/引用者.md"), null);
    assert.equal((await post("/__gallery/folder/unrecycle", { undo: folderBinned.body.undo })).status, 200);
    assert.equal(idOf("回收/目标.md"), target, "a folder back: what it held with its ids");
  }

  // Gallery's trash (asked with gallery: true, where the system's bin cannot take a file and the reader said so): the file moved
  // into the state folder, its id gone from the tree; back where it was with its id, history and icon.
  const trashed = await post("/__gallery/folder/trash", { slug: plan, gallery: true });
  assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
  assert.match(trashed.body.entry.id, /^~fp-ccc333\/[a-z0-9]+-[a-z0-9]+$/);
  assert.equal(trashed.body.entry.kind, "folder-doc");
  assert.ok(!(await exists(path.join(root, "项目 2026", "计划书.md"))), "out of the folder");
  const entryId = trashed.body.entry.id.split("/")[1];
  assert.ok(await exists(path.join(state, "trash", entryId, "item", "计划书.md")), "in Gallery's own trash");
  assert.equal(idOf("项目 2026/计划书.md"), null);
  // A new file where it was is a new document, never the one thrown away.
  await write(path.join(root, "项目 2026", "计划书.md"), "新的。\n");
  await runtime.refresh();
  const newcomer = idOf("项目 2026/计划书.md");
  assert.ok(newcomer && newcomer !== plan, "a new id for a new file there");
  const taken = await post("/__gallery/workspace/restore", { id: entryId });
  assert.deepEqual([taken.status, taken.body.reason, taken.body.free], [409, "taken", "计划书 2.md"], JSON.stringify(taken.body));
  const back = await post("/__gallery/workspace/restore", { id: entryId, name: "计划书（旧）" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual([back.body.doc.id, back.body.doc.path], [plan, "项目 2026/计划书（旧）.md"], "back with its id, under the name given");
  assert.equal((await read("项目 2026/计划书（旧）.md")), "# 计划\n\n## 目标\n\n写完。外部加的一句。\n");
  assert.equal(idOf("项目 2026/计划书.md"), newcomer, "the new one keeps its own");
  assert.ok((await versions(plan)).versions.length >= kept, "its history back");
  assert.equal((await get("/__gallery/folder/tree?dir=项目 2026")).body.documents.find((doc) => doc.id === plan).icon, "📌", "its icon back");
  assert.ok(!(await exists(path.join(state, "trash", entryId))), "out of the trash");
  // A folder thrown away and back where it was; 永久删除 of another.
  const folderGone = await post("/__gallery/folder/trash", { dir: "项目 2026", gallery: true });
  assert.equal(folderGone.body.entry.kind, "folder-dir");
  assert.equal(idOf("项目 2026/周报 1.md"), null);
  const folderBack = await post("/__gallery/workspace/restore", { id: folderGone.body.entry.id.split("/")[1] });
  assert.deepEqual([folderBack.status, folderBack.body.dir], [200, "项目 2026"], JSON.stringify(folderBack.body));
  assert.equal(idOf("项目 2026/周报 1.md"), report, "what it held back with its ids");
  assert.equal(idOf("项目 2026/计划书（旧）.md"), plan);
  // An empty folder Gallery made, thrown away and back: listed again, though empty.
  const empty = (await post("/__gallery/folder/mkdir", { dir: "" })).body.dir;
  const emptyGone = await post("/__gallery/folder/trash", { dir: empty, gallery: true });
  assert.equal(emptyGone.status, 200, JSON.stringify(emptyGone.body));
  assert.ok(!(await get("/__gallery/folder/tree?dir=")).body.folders.some((each) => each.path === empty), "an empty folder thrown away");
  assert.equal((await post("/__gallery/workspace/restore", { id: emptyGone.body.entry.id.split("/")[1] })).status, 200);
  assert.ok((await get("/__gallery/folder/tree?dir=")).body.folders.some((each) => each.path === empty), "back, and listed though empty");
  const gone = await post("/__gallery/folder/trash", { dir: "草稿", gallery: true });
  assert.equal((await post("/__gallery/workspace/destroy", { id: gone.body.entry.id.split("/")[1] })).status, 200);
  const released = gone.body.entry.id.split("/")[1];
  assert.ok(!(await exists(path.join(state, "trash", released))), "out of Gallery");
  assert.ok(await exists(path.join(process.env.GALLERY_SYSTEM_TRASH, "files", released, "entry.json")), "recoverable archive in the system bin");
  assert.equal((await post("/__gallery/workspace/restore", { id: gone.body.entry.id.split("/")[1] })).status, 404);

  // The settings: read, written into settings.json (never the folder), the folder read again by them; pictures of the web.
  const settings = await get("/__gallery/folder/settings");
  assert.deepEqual(settings.body.settings, { attachments: "", exclude: [], gitignore: true, remoteImages: true, trust: "restricted", formats: [], hidden: [], subpages: true }, "every format shown by default (显示的格式, MF-1), the folder's own the example VSIX (0.5.2); a page beside a folder of its name, its subpages (同名文件夹作为子页面) on");
  assert.equal(settings.body.defaults.attachments, "assets");
  const changed = await post("/__gallery/folder/settings", { exclude: ["项目 2026/"], remoteImages: false, trust: "trusted", attachments: "media" });
  assert.deepEqual(changed.body.settings, { attachments: "media", exclude: ["项目 2026/"], gitignore: true, remoteImages: false, trust: "trusted", formats: [], hidden: [], subpages: true }, JSON.stringify(changed.body));
  const project = JSON.parse(await fs.readFile(path.join(state, "settings.json"), "utf8"));
  assert.deepEqual([project.trust, project.remoteImages, project.attachments, project.exclude], ["trusted", false, "media", ["项目 2026/"]]);
  assert.ok(!(await get("/__gallery/folder/tree?dir=")).body.folders.some((each) => each.path === "项目 2026"), "excluded: left out");
  assert.equal((await post("/__gallery/folder/settings", { trust: "all" })).status, 400);
  assert.equal((await post("/__gallery/folder/settings", { attachments: "../out" })).status, 400);
  await post("/__gallery/folder/settings", { exclude: [], attachments: "" });
  assert.equal(JSON.parse(await fs.readFile(path.join(state, "settings.json"), "utf8")).attachments, undefined, "an empty place: the default again");
  assert.ok((await get("/__gallery/folder/tree?dir=")).body.folders.some((each) => each.path === "项目 2026"), "listed again");
  await write(path.join(root, "web.md"), "![远](https://example.com/a.png)\n");
  await runtime.refresh();
  assert.ok((await page(idOf("web.md"))).includes("data-md-remote"), "a picture of the web not shown");

  // A folder's icon (the user's 2026-12-06: 文件夹也支持设置图标): meta.json's dirs by its path, never the folder; the tree says
  // it; Gallery's rename, another program's rename (its documents found again under one new folder), the trash and back carry it.
  await write(path.join(root, "图标", "内层", "x.md"), "内层。\n");
  await write(path.join(root, "图标", "y.md"), "外层。\n");
  await runtime.refresh();
  const iconOfDir = async (dir) => (await get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "")}`)).body.folders.find((folder) => folder.path === dir)?.icon ?? null;
  const dirsKept = async () => JSON.parse(await fs.readFile(path.join(state, "meta.json"), "utf8")).dirs ?? null;
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "图标", icon: "🗂️" }, "bad")).status, 403, "the token checked");
  const set = await post("/__gallery/folder/dir-icon", { dir: "图标", icon: "🗂️" });
  assert.deepEqual([set.status, set.body.icon], [200, "🗂️"], JSON.stringify(set.body));
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "图标/内层", icon: "/icons/star_blue.svg" })).status, 200, "an icon of the 图标 tab");
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "图标", icon: "assets/icon-000000000000.png" })).status, 400, "no picture");
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "图标", icon: "<b>x</b>" })).status, 400, "no icon at all");
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "没有", icon: "🗂️" })).status, 404, "a folder not listed");
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "", icon: "🗂️" })).status, 404, "the root is the column");
  assert.deepEqual(await dirsKept(), { 图标: { icon: "🗂️" }, "图标/内层": { icon: "/icons/star_blue.svg" } });
  assert.deepEqual([await iconOfDir("图标"), await iconOfDir("图标/内层")], ["🗂️", "/icons/star_blue.svg"], "the tree says each");
  // Gallery's rename: its icon and the one under it along.
  assert.equal((await post("/__gallery/folder/rename", { dir: "图标", name: "图标 2" })).status, 200);
  assert.deepEqual(await dirsKept(), { "图标 2": { icon: "🗂️" }, "图标 2/内层": { icon: "/icons/star_blue.svg" } }, "renamed: under its new path");
  assert.deepEqual([await iconOfDir("图标 2"), await iconOfDir("图标 2/内层")], ["🗂️", "/icons/star_blue.svg"]);
  // Renamed by another program (documents never opened: found again by their paths under the new folder).
  await fs.rename(path.join(root, "图标 2"), path.join(root, "图标 3"));
  await runtime.refresh();
  assert.deepEqual(await dirsKept(), { "图标 3": { icon: "🗂️" }, "图标 3/内层": { icon: "/icons/star_blue.svg" } }, "renamed outside: its icon followed");
  assert.equal(await iconOfDir("图标 3"), "🗂️");
  // Gone outside with nothing found again: kept by its path (a folder there again has it back).
  await fs.rename(path.join(root, "图标 3", "内层"), path.join(temporary, "away"));
  await runtime.refresh();
  assert.equal((await dirsKept())["图标 3/内层"]?.icon, "/icons/star_blue.svg", "gone, its icon kept by its path");
  await fs.rename(path.join(temporary, "away"), path.join(root, "图标 3", "内层"));
  await runtime.refresh();
  assert.equal(await iconOfDir("图标 3/内层"), "/icons/star_blue.svg", "there again: its icon back");
  // Gallery's trash keeps them in the entry, and back with it under the name it comes back with.
  const iconTrash = await post("/__gallery/folder/trash", { dir: "图标 3", gallery: true });
  assert.equal(iconTrash.status, 200, JSON.stringify(iconTrash.body));
  const iconEntry = iconTrash.body.entry.id.split("/")[1];
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(state, "trash", iconEntry, "entry.json"), "utf8")).icons, { "": "🗂️", 内层: "/icons/star_blue.svg" }, "kept in the entry");
  assert.equal(await dirsKept(), null, "out of meta.json");
  await write(path.join(root, "图标 3", "z.md"), "占着。\n");
  await runtime.refresh();
  assert.equal((await post("/__gallery/workspace/restore", { id: iconEntry, name: "图标 4" })).status, 200);
  assert.deepEqual([await iconOfDir("图标 4"), await iconOfDir("图标 4/内层"), await iconOfDir("图标 3")], ["🗂️", "/icons/star_blue.svg", null], "back under its new name, the one in its old place none");
  // None: taken out.
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "图标 4", icon: null })).body.icon, undefined);
  assert.deepEqual(await dirsKept(), { "图标 4/内层": { icon: "/icons/star_blue.svg" } });
  const entries = await fs.readdir(root);
  assert.ok(!entries.some((name) => name.startsWith(".") || name === "trash"), `nothing of Gallery's in the folder: ${entries}`);
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

// ---------- through the runtime, a folder of a vault added alone: its front matter's links renamed (ob-relink with K2) ----------
// The vault K/ has two pages/x.md: K/pages/x.md outside the folder and K/a/pages/x.md in it; the folder added is K/a. A rename of
// the folder's x.md with 「更新链接」 writes the properties that lead to it ([[a/pages/x]], its a/ kept), leaves the vault's own
// ([[pages/x]]) byte for byte, asks of no document that names the vault's alone, and names one whose only link into the folder
// has an anchor (left as written).
{
  const vault = path.join(temporary, "K");
  const folder = path.join(vault, "a");
  await write(path.join(vault, ".obsidian", "app.json"), "{}");
  await write(path.join(vault, "pages", "x.md"), "# Outside x\n");
  await write(path.join(folder, "pages", "x.md"), "# Inside x\n");
  const doc = "---\nup: \"[[a/pages/x]]\"\nalso: \"[[A/pages/x|别名]]\"\nlist:\n  - '[[a/pages/x#小节]]'\nrel: [[a/pages/x]]\nout: \"[[pages/x]]\"\n---\n正文 [[a/pages/x]] 和 [[pages/x]]\n";
  await write(path.join(folder, "sub", "doc.md"), doc);
  const held = "---\nup: &k \"[[a/pages/x]]\"\nout: &o \"[[pages/x]]\"\n---\n";
  await write(path.join(folder, "sub", "held.md"), held); // not at the folder's root, where [[pages/x]] is its own folder's (K2)
  // Its anchored property leads nowhere until x.md is renamed y.md (no reference of the first rename), to it after (the rename that converts below).
  const anchored = "---\nup: &k \"[[a/pages/y]]\"\n---\n";
  await write(path.join(folder, "sub", "held2.md"), anchored);
  const outside = "---\nup: \"[[pages/x]]\"\n---\n只有库根的。\n";
  await write(path.join(folder, "deep", "o.md"), outside);
  const outsideBefore = await fs.readFile(path.join(vault, "pages", "x.md"), "utf8");
  const innerToken = "e".repeat(32);
  const inner = createFolderRuntime({ id: "fp-eee555", root: folder, state: path.join(temporary, "inner-vault-state"), watch: false, token: innerToken, logger: { warn() {}, info() {} } });
  await inner.ready;
  const innerServer = http.createServer((request, response) => inner.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => innerServer.listen(0, "127.0.0.1", resolve));
  const at = `http://127.0.0.1:${innerServer.address().port}`;
  const send = (route, body) => fetch(`${at}${route}`, { method: "POST", headers: { Origin: at, "Content-Type": "application/json", "X-Gallery-Token": innerToken }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const read = (relative) => fs.readFile(path.join(folder, ...relative.split("/")), "utf8");
  try {
    const target = inner.store().list().find((each) => each.path === "pages/x.md").id;
    const asked = await send("/__gallery/folder/rename", { slug: target, name: "y" });
    assert.deepEqual([asked.status, asked.body.ask, asked.body.count, [...asked.body.names].sort(), asked.body.props, asked.body.propsOnly], [200, true, 2, ["doc.md", "held.md"], 1, 1], `the folder's x.md named by two, one by an anchored property alone; o.md names the vault's: ${JSON.stringify(asked.body)}`);
    const renamed = await send("/__gallery/folder/rename", { slug: target, name: "y", links: "update" });
    assert.deepEqual([renamed.status, renamed.body.renamed, renamed.body.updated, renamed.body.missed, renamed.body.propsLeft], [200, true, 1, [], ["held.md"]], JSON.stringify(renamed.body));
    assert.equal(await read("sub/doc.md"), doc.replace("up: \"[[a/pages/x]]\"", "up: \"[[a/pages/y]]\"").replace("[[A/pages/x|别名]]", "[[a/pages/y|别名]]").replace("'[[a/pages/x#小节]]'", "'[[a/pages/y#小节]]'").replace("rel: [[a/pages/x]]", "rel: [[a/pages/y]]").replace("正文 [[a/pages/x]]", "正文 [[a/pages/y]]"), "the properties into the folder written with their a/, [[pages/x]] in the properties and the body as it was");
    assert.equal(await read("sub/held.md"), held, "an anchored one left as written (named), the vault's beside it as it was");
    assert.equal(await read("deep/o.md"), outside, "a document naming the vault's x.md alone: not a byte changed");
    assert.equal(await fs.readFile(path.join(vault, "pages", "x.md"), "utf8"), outsideBefore, "the vault's own file as it was");
    assert.deepEqual(await fs.readdir(path.join(folder, "pages")), ["y.md"]);
    // A rename that converts (tree-menus' 改后缀就转换) asks and answers as a rename does: the anchored property counted
    // (`props`), named once the links are written (`propsLeft`), the others written with their a/.
    const before = await read("sub/doc.md");
    const convertAsked = await send("/__gallery/folder/convert", { slug: target, to: "text", name: "y.txt" });
    assert.deepEqual([convertAsked.status, convertAsked.body.ask, convertAsked.body.count, [...convertAsked.body.names].sort(), convertAsked.body.props, convertAsked.body.propsOnly], [200, true, 2, ["doc.md", "held2.md"], 1, 1], JSON.stringify(convertAsked.body));
    let converted = await send("/__gallery/folder/convert", { slug: target, to: "text", name: "y.txt", links: "update" });
    if (converted.body.ask === "lossy") converted = await send("/__gallery/folder/convert", { slug: target, to: "text", name: "y.txt", links: "update", confirm: converted.body.version });
    assert.deepEqual([converted.status, converted.body.updated, converted.body.missed, converted.body.propsLeft], [200, 1, [], ["held2.md"]], JSON.stringify(converted.body));
    assert.equal(await read("sub/doc.md"), before.replaceAll("[[a/pages/y", "[[a/pages/y.txt"), "written to the new name with their a/, [[pages/x]] as it was");
    assert.equal(await read("sub/held2.md"), anchored);
  } finally {
    innerServer.close();
    await inner.close();
  }
}

// ---------- through the runtime, in an Obsidian vault: the front matter's links and a link's text (ob-relink) ----------
{
  const vaultRoot = path.join(temporary, "vault");
  await write(path.join(vaultRoot, ".obsidian", "app.json"), "{}");
  await write(path.join(vaultRoot, "A.md"), "# A\n");
  const both = "\uFEFF---\r\nup: \"[[A]]\"\r\nrel: [[A]]\r\ntags: [a]\r\n---\r\n[A](A.md) 和 [看这里](A.md#A)\r\n";
  await write(path.join(vaultRoot, "N.md"), both);
  await write(path.join(vaultRoot, "库/P.md"), "---\nup:\n  - \"[[A|甲]]\"\n---\n只有属性指向它。\n");
  await write(path.join(vaultRoot, "Q.md"), "---\nup: &a \"[[A]]\"\n---\n");
  // The check's review: links of the front matter left as written (an anchor, a quote the new name breaks) are said, never silent.
  await write(path.join(vaultRoot, "Quote.md"), "---\nup: '[[A]]'\n---\nbody\n");
  await write(path.join(vaultRoot, "Mixed.md"), "---\nup: '[[A]]'\nrel: \"[[A]]\"\n---\nbody [[A]]\n");
  // And a move's 撤销 of a file written since: the texts the move changed go back, the reader's own stay.
  await write(path.join(vaultRoot, "sub", "C.md"), "# C\n");
  await write(path.join(vaultRoot, "x", "keep.md"), "x\n");
  const linking = "[sub/C](sub/C.md) 和 [x/C](sub/C.md)\n";
  await write(path.join(vaultRoot, "M.md"), linking);
  const vaultToken = "d".repeat(32);
  const vaultRuntime = createFolderRuntime({ id: "fp-ddd444", root: vaultRoot, state: path.join(temporary, "vault-state"), watch: false, token: vaultToken, logger: { warn() {}, info() {} } });
  await vaultRuntime.ready;
  const vaultServer = http.createServer((request, response) => vaultRuntime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => vaultServer.listen(0, "127.0.0.1", resolve));
  const at = `http://127.0.0.1:${vaultServer.address().port}`;
  const send = (route, body) => fetch(`${at}${route}`, { method: "POST", headers: { Origin: at, "Content-Type": "application/json", "X-Gallery-Token": vaultToken }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const vaultRead = (relative) => fs.readFile(path.join(vaultRoot, ...relative.split("/")), "utf8");
  try {
    const target = vaultRuntime.store().list().find((doc) => doc.path === "A.md").id;
    const asked = await send("/__gallery/folder/rename", { slug: target, name: "B" });
    assert.deepEqual([asked.body.ask, asked.body.count, [...asked.body.names].sort(), asked.body.props, asked.body.propsOnly], [true, 5, ["Mixed.md", "N.md", "P.md", "Q.md", "Quote.md"], 1, 1], `one that links to it from its properties alone is asked about too, one whose link stays counted apart: ${JSON.stringify(asked.body)}`);
    const renamed = await send("/__gallery/folder/rename", { slug: target, name: "B", links: "update" });
    assert.deepEqual([renamed.status, renamed.body.updated, renamed.body.missed, renamed.body.propsLeft], [200, 4, [], ["Q.md"]], JSON.stringify(renamed.body));
    assert.equal(await vaultRead("N.md"), both.replaceAll("[[A]]", "[[B]]").replace("[A](A.md)", "[B](B.md)").replace("(A.md#A)", "(B.md#A)"), "only the links' bytes: its BOM, CRLF and every other byte as they were");
    assert.equal(await vaultRead("库/P.md"), "---\nup:\n  - \"[[B|甲]]\"\n---\n只有属性指向它。\n", "a property's link written, its alias kept");
    assert.equal(await vaultRead("Q.md"), "---\nup: &a \"[[A]]\"\n---\n", "one with an anchor of its own left as written");
    // A name with a quote: the single-quoted links left and named, the others written (the check's runtime.mjs).
    const again = await send("/__gallery/folder/rename", { slug: target, name: "Bob's" });
    assert.deepEqual([again.body.count, again.body.props, again.body.propsOnly], [4, 2, 1], JSON.stringify(again.body));
    const bobs = await send("/__gallery/folder/rename", { slug: target, name: "Bob's", links: "update" });
    assert.deepEqual([bobs.body.updated, bobs.body.missed, [...bobs.body.propsLeft].sort()], [3, [], ["Mixed.md", "Quote.md"]], JSON.stringify(bobs.body));
    assert.equal(await vaultRead("Quote.md"), "---\nup: '[[B]]'\n---\nbody\n");
    assert.equal(await vaultRead("Mixed.md"), "---\nup: '[[B]]'\nrel: \"[[Bob's]]\"\n---\nbody [[Bob's]]\n");
    // Moved, written since by another program, put back: the move's own text goes back to sub/C, the reader's x/C stays (the
    // check's undo.mjs: it became the new path's follower the other way).
    const cId = vaultRuntime.store().list().find((doc) => doc.path === "sub/C.md").id;
    const moved = await send("/__gallery/folder/move", { slug: cId, to: "x", links: "update" });
    assert.deepEqual([moved.status, moved.body.updated, await vaultRead("M.md")], [200, 1, "[x/C](x/C.md) 和 [x/C](x/C.md)\n"], JSON.stringify(moved.body));
    await fs.writeFile(path.join(vaultRoot, "M.md"), `${await vaultRead("M.md")}又加了一行\n`);
    const undone = await send("/__gallery/folder/unmove", { undo: moved.body.undo });
    assert.deepEqual([undone.status, undone.body.undone, undone.body.kept], [200, true, ["M.md"]], JSON.stringify(undone.body));
    assert.equal(await vaultRead("M.md"), `${linking}又加了一行\n`, "the move's text back, the reader's as written, the line kept");
    const nId = vaultRuntime.store().list().find((doc) => doc.path === "N.md").id;
    assert.equal((await vaultRuntime.edits().historyAction({ slug: nId, action: "versions", all: true }))[1].versions[0].kind, "links", "a version of the reader's, 更新了链接");
  } finally {
    vaultServer.close();
    await vaultRuntime.close();
    await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
  }
}

console.log("Checked a local folder's files of stage P4b: links written again as files move (each way a path is written, wikilinks and embeds, anchors, %20, Obsidian's shortest path, a moved document's own links), pictures of the web not shown, and through the runtime a document and a folder renamed (asked first, the links written again or left), a new folder, Gallery's trash and back (a path taken: another name), 永久删除 and the settings, each document's id, history, review and icon following it, and a folder's icon kept in Gallery's data folder, following it as Gallery or another program renames it, through the trash and back; in an Obsidian vault the front matter's links written in place and a link's text that was the old name following it, and in a folder of a vault added alone those from the vault's root into it (their a/ kept), the vault's own left, a rename and a rename that converts alike.");
