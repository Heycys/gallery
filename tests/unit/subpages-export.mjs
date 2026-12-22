import { openFolder, galleryText, TOKEN } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { readZip } from "../../src/transfer/zip.mjs";
import { FILE_MOST, MOST_DOCUMENTS } from "../../src/server/subpages-export.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// Subpages' export (docs/folders.md "Subpages", S7 of the plan of 2026-12-17): 导出 with 包含子页面 of a page that has subpages is
// one zip laid out as the disk has them, from the page's own folder: each Gallery document exported in the format asked and named
// by its file, a Markdown file as it is (with the pictures it shows: one in the zip's folder at its place, one above it in the
// assets/ beside the copy, its address written for it) or as Word, every other file as it is; the links between the pages of the zip
// their relative paths there (an offline file, Markdown), their words in a PDF or Word; what the column does not list, a file out of
// the folder's root by a link and a picture out of it never in it; refused past what a zip holds. A page with none there exports
// alone, as without. gallery export --subpages makes the same zip with no server.

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const outside = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-subpages-export-"));
const opened = [];
const names = (zip) => zip.map((part) => part.name).sort();
const textIn = (zip, name) => zip.find((part) => part.name === name)?.data.toString("utf8") ?? null;
const hrefs = (html) => [...String(html).matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((found) => decodeURIComponent(found[1]));
const MARK = /gallery-export\.invalid/;
// A Markdown text's links ([words](target)), each target decoded.
const mdLinks = (md) => Object.fromEntries([...String(md).matchAll(/(?<!!)\[([^\]]*)\]\(([^)\s]*)\)/g)].map((found) => [found[1], decodeURIComponent(found[2])]));
const everyText = (zip) => zip.filter((part) => /\.(?:html|md|csv|xml|rels)$/.test(part.name)).map((part) => part.data.toString("utf8")).join("\n");

try {
  await fs.writeFile(path.join(outside, "secret.png"), PNG);
  await fs.mkdir(path.join(outside, "linked"), { recursive: true });
  await fs.writeFile(path.join(outside, "linked", "外面.md"), "# 外面\n\nOUTSIDE-WORDS\n");
  await fs.writeFile(path.join(outside, "linked", "l.png"), PNG);
  const at = await openFolder({
    files: {
      "项目/方案/预算.md": "# 预算\n\n![a](assets/a.png)\n\n![b](../assets/b.png)\n\n![c](../../图/c.png)\n\n![out](../../../secret.png)\n\n![e](.env)\n\n![k](.ssh/k.png)\n\n![l](链接/l.png)\n\n[调研](调研.html) 和 [总结](总结.html)\n\n[数据](数据.csv)\n",
      "项目/方案/assets/a.png": PNG,
      "项目/assets/b.png": PNG,
      "图/c.png": PNG,
      "项目/方案/数据.csv": "a,b\n1,2\n",
      "项目/方案/总结.md": "# 总结（Markdown）\n",
      "项目/方案/调研/访谈.md": "# 访谈\n\n[回到调研](../调研.html)\n",
      "项目/方案/.env": "TOKEN=never\n",
      "项目/方案/.ssh/k.png": PNG,
      "项目/方案/node_modules/包.md": "# 包\n",
      "项目/方案/.claude/计划.md": "# 计划\n\nHIDDEN-PLAN\n",
      "项目/方案/页.html": "<!doctype html><html><head><title>页</title></head><body><p>普通网页</p><script>document.title='ran'</script></body></html>",
      "项目/单页.md": "# 单页\n",
      "笔记.md": "# 笔记\n\n[甲](笔记/甲.md)\n",
      "笔记/甲.md": "# 甲\n\n![a](assets/甲.png)\n",
      "笔记/assets/甲.png": PNG,
      "检查/好.md": "# 好\n",
      "多.md": "# 多\n",
      "大.md": "# 大\n",
    },
  });
  opened.push(at);
  const write = async (relative, text) => fs.writeFile(path.join(at.root, ...relative.split("/")), text);
  await write("项目/方案.html", await galleryText("方案", { body: `<p>去看 <a href="方案/调研.html">调研</a>、<a href="方案/预算.md#预算">预算</a>、<a href="方案/总结.html">总结</a>、<a href="方案/数据.csv">数据</a>、<a href="单页.md">单页</a>。</p>` }));
  await write("项目/方案/调研.html", await galleryText("调研", { body: `<p><a href="../方案.html">回到方案</a></p>` }));
  await write("项目/方案/总结.html", await galleryText("总结", { body: "<p>总结的字</p>" }));
  await write("项目/单页.html", await galleryText("单页"));
  await write("笔记/乙.html", await galleryText("乙", { body: `<p><a href="../笔记.md">回到笔记</a></p>` }));
  await write("检查.html", await galleryText("检查"));
  await write("检查/坏.html", await galleryText("坏", { body: `<p><img src="../../../../nowhere.png" alt="x"></p>` }));
  // Past what a zip holds: one file too large (a sparse one), and more documents than an export takes.
  await fs.mkdir(path.join(at.root, "大"), { recursive: true });
  const big = await fs.open(path.join(at.root, "大", "大.csv"), "w");
  await big.truncate(FILE_MOST + 1);
  await big.close();
  await fs.mkdir(path.join(at.root, "多"), { recursive: true });
  for (let n = 0; n < MOST_DOCUMENTS; n++) await fs.writeFile(path.join(at.root, "多", `${n}.md`), `# ${n}\n`);
  // A link out of the folder's root inside the subpages' folder: none of it in the zip.
  await fs.symlink(path.join(outside, "linked"), path.join(at.root, "项目", "方案", "链接"), process.platform === "win32" ? "junction" : "dir").catch(() => {});
  await at.runtime.refresh();
  // Files the column passes over opened by their paths (records of their own, "explicit"): never in the zip.
  for (const relative of ["项目/方案/.claude/计划.md", "项目/方案/node_modules/包.md"]) assert.equal((await at.post("/__gallery/folder/locate", { path: relative })).status, 200, relative);
  for (const doc of at.runtime.store().list()) if (doc.path.endsWith(".html")) await at.page(doc.id); // opened: Gallery documents known as such
  const plan = at.idOf("项目/方案.html");
  assert.ok(plan, "the page listed");
  const ask = async (slug, options) => {
    const response = await fetch(`${at.origin}/__gallery/transfer/export`, { method: "POST", headers: { Origin: at.origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ slug, options: { content: "everything", paper: "A4", scale: 1, folders: false, ...options } }) });
    const bytes = Buffer.from(await response.arrayBuffer());
    const json = (response.headers.get("content-type") ?? "").startsWith("application/json") ? JSON.parse(bytes.toString("utf8")) : null;
    return { status: response.status, name: decodeURIComponent(response.headers.get("x-file-name") ?? ""), type: response.headers.get("content-type"), bytes, json };
  };
  const zipOf = async (slug, options) => {
    const out = await ask(slug, { ...options, subpages: true });
    assert.equal(out.status, 200, JSON.stringify(out.json));
    assert.equal(out.type, "application/zip", out.name);
    return { name: out.name, zip: readZip(out.bytes) };
  };
  const SOURCE_MD = await at.file("项目/方案/预算.md");
  const LISTED = ["方案/数据.csv", "方案/页.html", "方案/调研/访谈.md"];

  // ---------- the offline files: the disk's layout, the links their paths in the zip ----------
  {
    const { name, zip } = await zipOf(plan, { format: "html" });
    assert.equal(name, "方案.zip", "named by its title");
    assert.deepEqual(names(zip), ["assets/b.png", "方案.html", "方案/assets/a.png", "方案/assets/c.png", "方案/总结.html", "方案/总结.md", "方案/数据.csv", "方案/调研.html", "方案/调研/访谈.md", "方案/页.html", "方案/预算.md"].sort(), "the disk's layout, from the page's folder");
    assert.equal(zip[0].name, "方案.html", "the page first");
    const top = textIn(zip, "方案.html");
    assert.deepEqual(hrefs(top).filter((href) => !href.startsWith("#") && !/^https?:/.test(href)), ["方案/调研.html", "方案/预算.md#预算", "方案/总结.html", "方案/数据.csv"], "its links to the pages of the zip their relative paths; one to a page out of it its words");
    assert.ok(/、单页。/.test(top.replace(/<[^>]*>/g, "")) && !hrefs(top).some((href) => href.includes("单页")), "a page the zip does not hold: its words alone");
    assert.deepEqual(hrefs(textIn(zip, "方案/调研.html")).filter((href) => href.includes(".html")), ["../方案.html"], "a subpage's link back up");
    assert.ok(!MARK.test(everyText(zip)), "no address it was held as left");
    // A Markdown file as it is but for what it names out of the zip's folder (its picture in the assets/ beside it).
    assert.equal(textIn(zip, "方案/预算.md"), SOURCE_MD.replace("](../../图/c.png)", "](assets/c.png)"), "its words as written, its picture above the zip's folder written for the copy beside it");
    assert.deepEqual(zip.find((part) => part.name === "方案/assets/c.png").data, PNG);
    for (const relative of LISTED) assert.equal(textIn(zip, relative), await at.file(`项目/${relative}`), `${relative} as it is`);
    // Nothing the column does not list, nothing out of the folder's root.
    const all = everyText(zip);
    assert.ok(!all.includes("TOKEN=never") && !all.includes("OUTSIDE-WORDS") && !all.includes("HIDDEN-PLAN") && !names(zip).some((each) => each.includes(".claude")) && !names(zip).some((each) => /node_modules|\.env|\.ssh|k\.png|l\.png|secret|链接/.test(each)), "no file the column passes over, none out of the root, no picture its page does not show (a secret's folder, a junction out)");
    assert.ok(!zip.some((part) => part.data.equals(PNG) && !["assets/b.png", "方案/assets/a.png", "方案/assets/c.png"].includes(part.name)), "no other picture");
    // Its offline files held to what every export is: the page's policy, no script of the page's own.
    assert.match(top, /http-equiv="Content-Security-Policy"/i, "the offline file's policy");
  }

  // ---------- Markdown: a Gallery document's .md, a name taken by a file as it is numbered, the links of a copy written for it ----------
  {
    const { zip } = await zipOf(plan, { format: "markdown" });
    assert.deepEqual(names(zip).filter((each) => each.endsWith(".md")), ["方案.md", "方案/总结 1.md", "方案/总结.md", "方案/调研.md", "方案/调研/访谈.md", "方案/预算.md"].sort());
    const top = textIn(zip, "方案.md");
    assert.deepEqual(mdLinks(top), { 调研: "方案/调研.md", 预算: "方案/预算.md#预算", 总结: "方案/总结 1.md", 数据: "方案/数据.csv" }, "a link to a Gallery page its .md (its numbered name where a file has its own), a Markdown page's heading kept, one to a page out of the zip its words");
    assert.match(top, /、单页。/);
    assert.equal(textIn(zip, "方案/总结.md"), "# 总结（Markdown）\n", "the Markdown file keeps its own name");
    const budget = mdLinks(textIn(zip, "方案/预算.md"));
    assert.deepEqual([budget.调研, budget.总结, budget.数据], ["调研.md", "总结 1.md", "数据.csv"], "a copy's links to a Gallery page its .md, its numbered name; a file's as it was");
    assert.equal(mdLinks(textIn(zip, "方案/调研/访谈.md")).回到调研, "../调研.md", "a subpage's subpage's link up");
    assert.equal(mdLinks(textIn(zip, "方案/调研.md")).回到方案, "../方案.md", "a Gallery subpage's link up");
    assert.ok(!MARK.test(everyText(zip)));
  }

  // ---------- Word: each page a .docx, a Markdown file's as 导出为 Word makes it ----------
  {
    const { zip } = await zipOf(plan, { format: "docx" });
    assert.deepEqual(names(zip).filter((each) => !each.includes("assets/")), ["方案.docx", "方案/总结 1.docx", "方案/总结.docx", "方案/数据.csv", "方案/调研.docx", "方案/调研/访谈.docx", "方案/页.html", "方案/预算.docx"].sort());
    for (const part of zip.filter((each) => each.name.endsWith(".docx"))) assert.equal(part.data.subarray(0, 2).toString("latin1"), "PK", part.name);
    assert.ok(!names(zip).some((each) => each.includes("assets/")), "every picture inside its Word file");
    const notes = await zipOf(at.idOf("笔记.md"), { format: "docx" });
    assert.equal(notes.name, "笔记.zip");
    assert.deepEqual(names(notes.zip), ["笔记.docx", "笔记/乙.docx", "笔记/甲.docx"], "a Markdown page with its subpages: each a Word file");
    assert.equal(notes.zip[0].name, "笔记.docx", "the page first");
    const media = readZip(notes.zip.find((part) => part.name === "笔记/甲.docx").data).filter((part) => part.name.startsWith("word/media/"));
    assert.equal(media.length, 1, "a Markdown subpage's picture in its Word file");
    const site = await zipOf(at.idOf("笔记.md"), { format: "html" });
    assert.ok(names(site.zip).includes("笔记.html") && names(site.zip).includes("笔记/乙.html"));
    assert.ok(hrefs(textIn(site.zip, "笔记.html")).includes("笔记/甲.md"), "the rendered note links to its subpage");
  }

  // ---------- a PDF: each page one, the files as they are ----------
  if (findBrowser()) {
    const { zip } = await zipOf(plan, { format: "pdf" });
    assert.deepEqual(names(zip).filter((each) => each.endsWith(".pdf")), ["方案.pdf", "方案/总结.pdf", "方案/调研.pdf"].sort());
    for (const part of zip.filter((each) => each.name.endsWith(".pdf"))) assert.equal(part.data.subarray(0, 4).toString("latin1"), "%PDF", part.name);
    assert.equal(textIn(zip, "方案/预算.md"), SOURCE_MD.replace("](../../图/c.png)", "](assets/c.png)").replace("(调研.html)", "(调研.pdf)").replace("(总结.html)", "(总结.pdf)"), "a Markdown subpage as it is, its links to the Gallery pages their PDFs");
  }

  // ---------- a page with none there, the setting off, subpages not asked: the page alone ----------
  {
    const alone = await ask(at.idOf("项目/单页.html"), { format: "html", subpages: true });
    assert.equal(alone.status, 200, JSON.stringify(alone.json));
    assert.match(alone.type, /^text\/html/, "one file");
    assert.equal(alone.name, "单页.html");
    const without = await ask(plan, { format: "html", subpages: false });
    assert.match(without.type, /^text\/html/, "包含子页面 off: the page alone");
    assert.ok(!hrefs(without.bytes.toString("utf8")).some((href) => href.includes("调研")), "its links to its subpages their words, as before");
    assert.equal((await at.post("/__gallery/folder/settings", { subpages: false })).status, 200);
    const off = await ask(plan, { format: "html", subpages: true });
    assert.match(off.type, /^text\/html/, "同名文件夹作为子页面 off: no subpages, the page alone");
    assert.equal((await at.post("/__gallery/folder/settings", { subpages: true })).status, 200);
  }

  // ---------- refused: a subpage that fails what every export needs, past what a zip holds ----------
  {
    const failed = await ask(at.idOf("检查.html"), { format: "html", subpages: true });
    assert.equal(failed.status, 422, JSON.stringify(failed.json));
    assert.equal(failed.json.reason, "check");
    assert.match(failed.json.message, /^「坏」没有通过导出前的检查/, "the subpage that failed named");
    const large = await ask(at.idOf("大.md"), { format: "docx", subpages: true });
    assert.equal(large.status, 422, JSON.stringify(large.json));
    assert.equal(large.json.reason, "large");
    assert.match(large.json.message, /「大\.csv」太大/);
    const many = await ask(at.idOf("多.md"), { format: "docx", subpages: true });
    assert.equal(many.status, 422, JSON.stringify(many.json));
    assert.equal(many.json.reason, "many");
  }

  // ---------- the review's four (2026-12-17): a path written with backslashes, 文件和图片除外, the folder's pictures and PDFs, a page the
  // column does not list, a subpage that cannot be read ----------
  {
    const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "latin1");
    const MP3 = Buffer.concat([Buffer.from("ID3", "latin1"), Buffer.alloc(64)]);
    const BUDGET = "# 预算\n\n<img src=\"..\\..\\x.png\" alt=\"x\">\n\n![a](assets/a.png)\n\n[说明](说明.pdf)\n";
    const two = await openFolder({
      files: {
        ".gitignore": "秘.html\n项目/方案/忽略.pdf\n",
        "x.png": PNG,
        "项目/方案/预算.md": BUDGET,
        "项目/方案/assets/a.png": PNG,
        "项目/方案/assets/没用到.png": PNG,
        "项目/方案/图.png": PNG,
        "项目/方案/说明.pdf": PDF,
        "项目/方案/深/声音.mp3": MP3,
        "项目/方案/忽略.pdf": PDF,
        "项目/方案/.隐藏/p.png": PNG,
        "项目/方案/node_modules/q.png": PNG,
        "项目/方案/id_rsa": "KEY\n",
        "展示.md": "# 展示\n\n一段**说明**。\n",
        "展示/子.md": "# 子\n",
        "秘/子.md": "# 子\n",
        "乙/好.md": "# 好\n",
      },
    });
    opened.push(two);
    const put = async (relative, data) => fs.writeFile(path.join(two.root, ...relative.split("/")), data);
    await put("项目/方案.html", await galleryText("方案", { body: `<p><a href="方案/预算.md">预算</a></p>` }));
    await put("秘.html", await galleryText("秘", { body: `<p>正文 <a href="file:///C:/Users/me/private.txt">本机</a></p>` }));
    await put("乙.html", await galleryText("乙"));
    // A Gallery subpage whose file is no UTF-8: its export cannot read it.
    await put("乙/坏码.html", Buffer.concat([Buffer.from(await galleryText("坏码"), "utf8"), Buffer.from([0xff, 0xfe, 0x0a])]));
    await two.runtime.refresh();
    for (const doc of two.runtime.store().list()) if (doc.path.endsWith(".html") && doc.path !== "乙/坏码.html") await two.page(doc.id);
    const askTwo = async (slug, options) => {
      const response = await fetch(`${two.origin}/__gallery/transfer/export`, { method: "POST", headers: { Origin: two.origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ slug, options: { content: "everything", paper: "A4", scale: 1, folders: false, subpages: true, ...options } }) });
      const bytes = Buffer.from(await response.arrayBuffer());
      const json = (response.headers.get("content-type") ?? "").startsWith("application/json") ? JSON.parse(bytes.toString("utf8")) : null;
      return { status: response.status, type: response.headers.get("content-type"), bytes, json };
    };
    const zipTwo = async (slug, options) => {
      const out = await askTwo(slug, options);
      assert.equal(out.status, 200, JSON.stringify(out.json));
      assert.equal(out.type, "application/zip");
      return readZip(out.bytes);
    };
    const safe = (name) => !name.includes("\\") && !name.startsWith("/") && name.split("/").every((part) => part && part !== "." && part !== "..");
    const plan = two.idOf("项目/方案.html");

    // A Markdown root can keep its original file or export the rendered page.
    const note = two.idOf("展示.md");
    const alone = await askTwo(note, { format: "markdown", subpages: false });
    assert.equal(alone.status, 200);
    assert.equal(alone.bytes.toString("utf8"), "# 展示\n\n一段**说明**。\n");
    assert.equal((await askTwo(note, { format: "markdown", subpages: "false" })).status, 400);
    const markdown = await zipTwo(note, { format: "markdown" });
    assert.deepEqual(names(markdown), ["展示.md", "展示/子.md"]);
    assert.equal(textIn(markdown, "展示.md"), "# 展示\n\n一段**说明**。\n");
    const rendered = await zipTwo(note, { format: "html" });
    assert.deepEqual(names(rendered), ["展示.html", "展示/子.md"]);
    assert.match(textIn(rendered, "展示.html"), /<strong>说明<\/strong>/);

    // A: a picture of a Markdown subpage's HTML written with backslashes: the zip's entry its place by its real path, never "..\".
    {
      const zip = await zipTwo(plan, { format: "html" });
      assert.deepEqual(names(zip).filter((name) => !safe(name)), [], "every entry a plain path of the zip");
      if (process.platform === "win32") {
        assert.ok(names(zip).includes("方案/assets/x.png"), `the picture above the zip's folder in the assets/ beside the copy: ${names(zip)}`);
        assert.match(textIn(zip, "方案/预算.md"), /<img src="assets\/x\.png" alt="x">/, "its address written for the copy");
      }
      // C: the pictures, PDFs and sounds of the subpages' folder as they are, by the column's rules (no dot folder, no node_modules,
      // nothing .gitignore names, no attachments' assets/ but what a page shows, no secret).
      for (const name of ["方案/图.png", "方案/说明.pdf", "方案/深/声音.mp3", "方案/assets/a.png"]) assert.ok(names(zip).includes(name), `${name} in the zip: ${names(zip)}`);
      assert.deepEqual(zip.find((part) => part.name === "方案/说明.pdf").data, PDF);
      for (const left of ["忽略.pdf", ".隐藏", "node_modules", "没用到.png", "id_rsa"]) assert.ok(!names(zip).some((name) => name.includes(left)), `${left} not in the zip: ${names(zip)}`);
    }
    // B: 文件和图片除外: no picture, PDF or sound in the zip; a Markdown copy's words as written.
    {
      const zip = await zipTwo(plan, { format: "html", content: "no_files" });
      assert.deepEqual(names(zip).filter((name) => /\.(?:png|pdf|mp3)$/i.test(name)), [], "no file of the folder's with 文件和图片除外");
      assert.equal(textIn(zip, "方案/预算.md"), BUDGET, "a Markdown copy as it is, its pictures' addresses as written");
      assert.deepEqual(names(zip).filter((name) => !safe(name)), []);
    }
    // D: a page the column does not list (.gitignore names it), opened by its path: with its subpages, it is exported as asked all
    // the same, never its raw source.
    {
      const located = await two.post("/__gallery/folder/locate", { path: "秘.html" });
      assert.equal(located.status, 200, JSON.stringify(located.body));
      const secret = located.body?.doc?.id;
      assert.ok(secret, JSON.stringify(located.body));
      await two.page(secret);
      const zip = await zipTwo(secret, { format: "html" });
      assert.deepEqual(names(zip), ["秘.html", "秘/子.md"]);
      const top = textIn(zip, "秘.html");
      assert.match(top, /http-equiv="Content-Security-Policy"/i, "its offline file, as its export makes it");
      assert.ok(!top.includes("data-gallery-note") && !top.includes("Gallery 文档：用 Gallery 打开"), "no hint line, no comment for the Agent: the page as its export makes it");
      assert.ok(!top.includes("file:///C:/Users/me"), "no link of this computer's");
      if (findBrowser()) {
        const pdf = await zipTwo(secret, { format: "pdf" });
        assert.equal(pdf.find((part) => part.name === "秘.pdf")?.data.subarray(0, 4).toString("latin1"), "%PDF", `its PDF: ${names(pdf)}`);
      }
    }
    // A Gallery subpage its export cannot read (not UTF-8): the export refused, the page named, never its raw source in the zip.
    {
      const refused = await askTwo(two.idOf("乙.html"), { format: "html" });
      assert.equal(refused.status, 422, `${refused.type} ${JSON.stringify(refused.json)}`);
      assert.equal(refused.json.reason, "unreadable");
      assert.match(refused.json.message, /「坏码/, refused.json.message);
    }
  }

  // ---------- gallery export --subpages, no server ----------
  {
    const run = promisify(execFile);
    const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
    const cli = path.join(outside, "cli");
    const env = { ...process.env, GALLERY_DATA_DIR: path.join(cli, "data"), GALLERY_ASSETS_DIR: path.join(cli, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(cli, "home"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_PREVIEW: "1" };
    delete env.GALLERY_WORKSPACE;
    const gallery = async (args) => {
      try {
        const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: cli, env, timeout: 240_000 });
        return { code: 0, stdout, stderr };
      } catch (error) {
        if (typeof error.code !== "number") throw error;
        return { code: error.code, stdout: error.stdout, stderr: error.stderr };
      }
    };
    const folder = path.join(cli, "资料");
    await fs.mkdir(path.join(folder, "方案"), { recursive: true });
    await fs.writeFile(path.join(folder, "方案.html"), await galleryText("方案", { body: `<p><a href="方案/调研.md">调研</a></p>` }));
    await fs.writeFile(path.join(folder, "方案", "调研.md"), "# 调研\n");
    let result = await gallery(["folder", "add", folder]);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    const out = path.join(cli, "out");
    result = await gallery(["export", path.join(folder, "方案.html"), "--subpages", "--out", out]);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /交给用户（含子页面的压缩包，离线文件）：.*方案\.zip/, result.stdout);
    const zip = readZip(await fs.readFile(path.join(out, "方案.zip")));
    assert.deepEqual(names(zip), ["方案.html", "方案/调研.md"]);
    assert.ok(hrefs(textIn(zip, "方案.html")).includes("方案/调研.md"));
    result = await gallery(["export", path.join(folder, "方案", "调研.md"), "--subpages", "--format", "docx", "--out", out]);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /交给用户（Word 文档）：.*调研\.docx/, "a page with no subpages: alone, as without");
    result = await gallery(["export", path.join(folder, "方案.html"), "--subpages", "--original-images"]);
    assert.equal(result.code, 2, "not with --original-images");
  }
  console.log("subpages-export: ok");
} finally {
  for (const each of opened) await each.close().catch(() => {});
  await fs.rm(outside, { recursive: true, force: true });
}
