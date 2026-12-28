import "../no-agent.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { projectRoot } from "../../src/shared/paths.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { readZip } from "../../src/transfer/zip.mjs";

// The commands that give an Agent what the workbench's dialogs give the user (decided 2026-11-11:
// 字体与布局 and 导出, then the custom emoji), each run as a user runs it, by a file's path:
//   gallery set --font/--size/--spacing/--width/--full/--all   the 字体与布局 menu: only the choices named written in
//       the file's <head> (a choice that is the default is a choice all the same), --all the user-level default
//   gallery export --format markdown|pdf|html|docx (--paper, --scale, --no-files, --out)   the
//       导出 dialog by the same function: <title>.md/.pdf/.html/.docx in exports/ (a zip for files, never
//       for a Word file), the offline file without --format as before
//   gallery emoji add|list and gallery set --icon <custom emoji>   the picker's library and its copy beside the file

const run = promisify(execFile);
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-export-look-"));
const linesOf = (text) => text.trimEnd().split(/\r?\n/);
const exists = (file) => fs.access(file).then(() => true, () => false);
// A 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const documentHtml = (slug, title, body) => `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body>
  <main class="doc-page" data-doc-id="${slug}">
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    <section class="doc-section"><h2>本周进展</h2>${body}</section>
  </main>
</body>
</html>
`;

// ---------- Gallery documents that are one .html: the commands by their paths ----------
// gallery set <file> (its look in the <head>'s gallery:look, its title in its h1 and <title>: src/cli/set.mjs setFile, through its folder's
// runtime), gallery emoji (the library in the asset folder), gallery export <file> --format (src/cli/export.mjs exportFiles): each as it is
// there. A look choice that is the default (--font sans, --size default, --full off, --wide-tables off) is a choice of its own, written
// in the file (font=sans, size=default…: 5a-Z, where those of "default" were taken out of it). --all names the choices the document shows
// in a line; a custom emoji is no icon of a file (refused: the picker copies it beside the file); a file that fails the checks is written
// in no format (the workbench's dialog writes it). Run in a folder, a data folder and an asset folder of their own.
{
  const folder = path.join(root, "files");
  const filesData = path.join(root, "files-data");
  const filesAssets = path.join(root, "files-assets");
  await fs.mkdir(folder, { recursive: true });
  const fileGallery = async (args, env = {}) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [bin, ...args], {
        cwd: folder,
        timeout: 120000,
        env: { ...process.env, GALLERY_DEFAULT_WORKSPACE: path.join(root, "files-home"), GALLERY_DATA_DIR: filesData, GALLERY_ASSETS_DIR: filesAssets, GALLERY_NO_PREVIEW: "1", GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", ...env },
      });
      return { code: 0, stdout, stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  const ID = { weekly: "1a2b3c4d-0001-4000-8000-000000000001", other: "1a2b3c4d-0002-4000-8000-000000000002", draft: "1a2b3c4d-0003-4000-8000-000000000003" };
  const gallerySource = (name, title, body) => documentHtml(ID[name], title, body).replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="gallery:id" content="${ID[name]}">`);
  const writeSource = (name, title, body) => fs.writeFile(path.join(folder, `${name}.html`), gallerySource(name, title, body));
  const read = (name) => fs.readFile(path.join(folder, `${name}.html`), "utf8");
  // The look a file's head says (gallery:look: font=serif;size=large…).
  const lookOf = async (name) => Object.fromEntries(((/<meta name="gallery:look" content="([^"]*)">/.exec(await read(name))?.[1]) ?? "").split(";").filter(Boolean).map((part) => part.split("=")));
  const titleOf = async (name) => /<h1 class="doc-title">([^<]*)<\/h1>/.exec(await read(name))?.[1];
  const filesExports = path.join(filesData, "exports");
  let outCount = 0;
  const fresh = () => path.join(root, `files-out-${++outCount}`);
  await writeSource("weekly", "周报", "<p>完成了导出命令。</p><ul><li>Markdown</li><li>PDF</li></ul>");
  await writeSource("other", "别的", "<p>另一篇。</p>");

  // gallery set: 字体与布局
  const font = await fileGallery(["set", "weekly.html", "--font", "serif"]);
  assert.equal(font.code, 0, font.stderr);
  assert.deepEqual(await lookOf("weekly"), { font: "serif" });
  assert.deepEqual(linesOf(font.stdout), ["Set weekly.html:", "  look: font serif (<head>'s gallery:look)"]);
  const more = await fileGallery(["set", "weekly.html", "--size", "large", "--spacing", "compact", "--width", "wide", "--full", "on"]);
  assert.equal(more.code, 0, more.stderr);
  assert.deepEqual(await lookOf("weekly"), { font: "serif", size: "large", spacing: "compact", width: "wide", full: "full" }, "the font stays");
  assert.match(more.stdout, /  look: size 18px \(large\), spacing compact, width wide, full width on \(<head>'s gallery:look\)/);
  const wide = await fileGallery(["set", "weekly.html", "--wide-tables", "on"]);
  assert.equal(wide.code, 0, wide.stderr);
  assert.equal((await lookOf("weekly")).tables, "wide");
  assert.match(wide.stdout, /  look: wide tables on \(<head>'s gallery:look\)/);
  const narrow = await fileGallery(["set", "weekly.html", "--wide-tables", "off"]);
  assert.equal(narrow.code, 0, narrow.stderr);
  // A choice that is the default is a choice all the same, as the usage says and as --font sans is (5a-Z: one of "default" was taken
  // out of the file, the look every document shows then showing through: the --size default below).
  assert.equal((await lookOf("weekly")).tables, "default", "off is the file's own choice (tables=default), as doc.json kept it");
  assert.match(narrow.stdout, /  look: wide tables off \(<head>'s gallery:look\)/);
  // 字体大小 by its px (the menu's ＋ and −, a pixel a step, 13 to 31): 17 kept as "17", 15 as its word of before, small.
  const px = await fileGallery(["set", "weekly.html", "--size", "17"]);
  assert.equal(px.code, 0, px.stderr);
  assert.equal((await lookOf("weekly")).size, "17");
  assert.match(px.stdout, /  look: size 17px \(<head>'s gallery:look\)/);
  assert.match(await read("weekly"), /<meta name="gallery:look" content="[^"]*size=17[^"]*">/, "the file's gallery:look says size=17");
  const sizeWord = await fileGallery(["set", "weekly.html", "--size", "15"]);
  assert.equal(sizeWord.code, 0, sizeWord.stderr);
  assert.equal((await lookOf("weekly")).size, "small", "15 kept as small, its word of before");
  assert.match(sizeWord.stdout, /  look: size 15px \(small\) \(<head>'s gallery:look\)/);
  assert.equal((await fileGallery(["set", "weekly.html", "--size", "large"])).code, 0);
  const defaulted = await fileGallery(["set", "weekly.html", "--font", "sans", "--full", "off"]);
  assert.equal(defaulted.code, 0, defaulted.stderr);
  assert.deepEqual(await lookOf("weekly"), { font: "sans", size: "large", spacing: "compact", width: "wide", full: "default", tables: "default" }, "--font sans and --full off each a choice of the file's own");
  const again = await read("weekly");
  assert.equal((await fileGallery(["set", "weekly.html", "--font", "sans"])).code, 0);
  assert.equal(await read("weekly"), again, "the same choice again changes nothing in the file");
  const fine = await fileGallery(["set", "weekly.html", "--title", "第二周周报", "--width", "narrow"]);
  assert.equal(fine.code, 0, fine.stderr);
  assert.equal(await titleOf("weekly"), "第二周周报");
  assert.match(await read("weekly"), /<title>第二周周报<\/title>/, "its <title> with it");
  assert.equal((await lookOf("weekly")).width, "narrow", "with --title in one command");
  assert.match(fine.stdout, /  title: "第二周周报" \(its header's h1\)\n {2}look: width narrow \(<head>'s gallery:look\)/);
  // Mistakes: a value that is not a choice, no value, nothing to set, an unknown option: 2, nothing written.
  const before = await read("weekly");
  for (const args of [["--font", "bold"], ["--size", "huge"], ["--size", "12"], ["--size", "32"], ["--size", "16.5"], ["--spacing", "tight"], ["--width", "full"], ["--full", "maybe"], ["--wide-tables", "wide"], ["--font"], [], ["--colour", "red"]]) {
    const refused = await fileGallery(["set", "weekly.html", ...args]);
    assert.equal(refused.code, 2, `${args.join(" ")}: ${refused.stderr}`);
  }
  assert.match((await fileGallery(["set", "weekly.html", "--font", "bold"])).stderr, /--font takes sans, serif, mixed, not bold\./);
  assert.match((await fileGallery(["set", "weekly.html", "--size", "32"])).stderr, /--size takes 13 to 31 \(the body text's px\), small \(15\), default \(16\), large \(18\), not 32\./);
  assert.equal(await read("weekly"), before, "a refused command writes nothing");
  const absent = await fileGallery(["set", "nosuch.html", "--font", "serif"]);
  assert.deepEqual([absent.code, /没有这个文件：.*nosuch\.html/.test(absent.stderr)], [1, true]);
  // --all: the look the document shows is the user-level default of the documents with none of their own; theirs stay.
  assert.deepEqual(await lookOf("other"), {});
  const everywhere = await fileGallery(["set", "other.html", "--size", "small", "--all"]);
  assert.equal(everywhere.code, 0, everywhere.stderr);
  assert.match(everywhere.stdout, /  all documents: size 15px \(small\) \(the look every document shows that has no choice of its own for it\)/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(filesData, "appearance.json"), "utf8")), { look: { size: "small" } });
  assert.equal((await lookOf("weekly")).size, "large", "a document with a choice of its own keeps it");
  assert.deepEqual(await lookOf("other"), { size: "small" });
  const apply = await fileGallery(["set", "weekly.html", "--all"]);
  assert.equal(apply.code, 0, apply.stderr);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(filesData, "appearance.json"), "utf8")), { look: { size: "large", spacing: "compact", width: "narrow" } }, "--all alone applies the look the document shows");
  assert.equal((await fileGallery(["set", "weekly.html", "--all", "--font", "serif"])).code, 0);
  assert.equal(JSON.parse(await fs.readFile(path.join(filesData, "appearance.json"), "utf8")).look.font, "serif", "--all after the choices named in the same command");
  // The default named over the look every document shows (appearance.json's size large now): the document shows it, the file
  // holding it (5a-Z: taken out of the file, the document showed size large after a command that said "size default").
  const sized = await fileGallery(["set", "other.html", "--size", "default"]);
  assert.equal(sized.code, 0, sized.stderr);
  assert.match(sized.stdout, /  look: size 16px \(default\) \(<head>'s gallery:look\)/);
  assert.deepEqual(await lookOf("other"), { size: "default" });
  const shownOut = fresh();
  assert.equal((await fileGallery(["export", "other.html", "--out", shownOut])).code, 0);
  const shownHtml = /<html\b[^>]*>/.exec(await fs.readFile(path.join(shownOut, (await fs.readdir(shownOut))[0]), "utf8"))[0];
  assert.ok(!/data-doc-size=/.test(shownHtml) && /data-doc-font="serif"/.test(shownHtml), `its export shows the default size, the font every document's: ${shownHtml}`);

  {
    // gallery emoji: the library is the asset folder's emoji-library/, every document's; a custom emoji is no icon of a file
    const library = path.join(filesAssets, "emoji-library");
    assert.deepEqual(JSON.parse((await fileGallery(["emoji", "list", "--json"])).stdout), { library, emojis: [] });
    assert.match((await fileGallery(["emoji", "list"])).stdout, /No custom emoji yet/);
    const picture = path.join(root, "files-party.png");
    await fs.writeFile(picture, PNG);
    const added = await fileGallery(["emoji", "add", "Party Parrot", picture]);
    assert.equal(added.code, 0, added.stderr);
    assert.match(added.stdout, /Added the custom emoji party-parrot \(files-party\.png\)/);
    assert.match(added.stdout, /下一步：/);
    const listed = JSON.parse((await fileGallery(["emoji", "list", "--json"])).stdout);
    assert.equal(listed.library, library);
    assert.equal(listed.emojis.length, 1);
    const [emoji] = listed.emojis;
    assert.deepEqual(Object.keys(emoji).sort(), ["created", "file", "id", "name", "path"]);
    assert.equal(emoji.name, "party-parrot");
    assert.equal(emoji.path, path.join(library, emoji.file));
    assert.deepEqual(await fs.readFile(emoji.path), PNG, "the library holds the image");
    assert.equal(new Date(emoji.created).toISOString(), emoji.created);
    assert.match((await fileGallery(["emoji", "list"])).stdout, /1 custom emoji in .*\n {2}party-parrot {2}emoji-/);
    // Refused: a name taken, a standard emoji's name, a name with characters it does not take (2), a file that is no image, one that is not there.
    assert.match((await fileGallery(["emoji", "add", "party-parrot", picture])).stderr, /library has an emoji of that name already/);
    const standard = await fileGallery(["emoji", "add", "smile", picture]);
    assert.deepEqual([standard.code, standard.stderr.trim()], [1, "smile is the name of a standard emoji: a custom emoji takes another name."]);
    assert.equal((await fileGallery(["emoji", "add", "Bad!", picture])).code, 2);
    assert.equal((await fileGallery(["emoji", "add", "one"])).code, 2);
    assert.equal((await fileGallery(["emoji", "add", "x".repeat(50), picture])).code, 2);
    const notImage = path.join(root, "files-not-an-image.png");
    await fs.writeFile(notImage, "hello");
    const refusedImage = await fileGallery(["emoji", "add", "not-image", notImage]);
    assert.deepEqual([refusedImage.code, /not an image/.test(refusedImage.stderr)], [1, true]);
    const missing = await fileGallery(["emoji", "add", "nothing", path.join(root, "absent.png")]);
    assert.deepEqual([missing.code, /No image .*absent\.png/.test(missing.stderr)], [1, true]);
    assert.equal(JSON.parse((await fileGallery(["emoji", "list", "--json"])).stdout).emojis.length, 1, "nothing was added");
    assert.equal((await fileGallery(["emoji", "bogus"])).code, 2);
    // set --icon: an emoji as before; a custom emoji (its name, :name: too) is refused for a file (the page's icon picker copies its picture beside it).
    const iconed = await fileGallery(["set", "weekly.html", "--icon", ":party-parrot:"]);
    assert.equal(iconed.code, 1, iconed.stdout + iconed.stderr);
    assert.match(iconed.stderr, /图标用 emoji 或图标库里的图标.*自定义表情请在页面上用图标选择器选/);
    assert.equal((await fileGallery(["set", "other.html", "--icon", "party-parrot"])).code, 1, "by the name alone too");
    const unknown = await fileGallery(["set", "weekly.html", "--icon", "no-such-emoji"]);
    assert.deepEqual([unknown.code, /or the name of a custom emoji: gallery emoji list lists them/.test(unknown.stderr)], [2, true]);
    assert.doesNotMatch(await read("weekly"), /doc-icon/, "a name that is none changes nothing");
  }
  assert.equal((await fileGallery(["set", "weekly.html", "--icon", "🎯"])).code, 0, "an emoji as before");
  assert.match(await read("weekly"), /<div class="doc-icon">🎯<\/div>/);
  assert.equal((await fileGallery(["set", "weekly.html", "--icon", "none"])).code, 0);

  // gallery export --format: the offline file, Markdown, PDF
  const offline = await fileGallery(["export", "weekly.html"]);
  assert.equal(offline.code, 0, offline.stdout + offline.stderr);
  const offlinePath = path.join(filesExports, "第二周周报.html");
  assert.ok(linesOf(offline.stdout).includes(`交给用户（离线文件）：${offlinePath}`), offline.stdout);
  assert.match(offline.stdout, /Exported .*第二周周报\.html \([\d,]+ bytes\)/);
  const offlineBytes = await fs.readFile(offlinePath);
  const htmlOut = fresh();
  const html = await fileGallery(["export", "weekly.html", "--format", "html", "--out", htmlOut]);
  assert.equal(html.code, 0, html.stdout + html.stderr);
  assert.ok(linesOf(html.stdout).includes(`交给用户（离线文件）：${path.join(htmlOut, "第二周周报.html")}`), "--format html alone is the offline file");
  assert.deepEqual(await fs.readFile(path.join(htmlOut, "第二周周报.html")), offlineBytes);
  // Markdown: <title>.md in exports/, the hand-in said as the offline file's is.
  const markdown = await fileGallery(["export", "weekly.html", "--format", "markdown"]);
  assert.equal(markdown.code, 0, markdown.stdout + markdown.stderr);
  const mdPath = path.join(filesExports, "第二周周报.md");
  assert.equal(await fs.readFile(mdPath, "utf8"), "# 第二周周报\n\n## 本周进展\n\n完成了导出命令。\n\n- Markdown\n- PDF");
  assert.ok(linesOf(markdown.stdout).includes(`交给用户（Markdown）：${mdPath}`));
  assert.match(markdown.stdout, /Exported .*第二周周报\.md \(\d+ bytes\)/);
  assert.equal(linesOf(markdown.stdout).at(-1), `交给用户（Markdown）：${mdPath}`, "the deliverable last");
  // --out: another folder, made.
  const out = path.join(fresh(), "deep");
  const placed = await fileGallery(["export", "weekly.html", "--format", "markdown", "--out", out]);
  assert.equal(placed.code, 0, placed.stdout + placed.stderr);
  assert.ok(await exists(path.join(out, "第二周周报.md")));
  // A picture the page links: a zip, as the dialog downloads it (the page by its title, files in assets/), or one file with --no-files.
  await fs.mkdir(path.join(folder, "assets"), { recursive: true });
  await fs.writeFile(path.join(folder, "assets", "chart.png"), PNG);
  await writeSource("weekly", "第二周周报", '<p>看图。</p><figure><img src="assets/chart.png" alt="图"></figure>');
  const pictured = await fileGallery(["export", "weekly.html", "--format", "markdown"]);
  assert.equal(pictured.code, 0, pictured.stdout + pictured.stderr);
  const zipPath = path.join(filesExports, "第二周周报.zip");
  assert.ok(linesOf(pictured.stdout).includes(`交给用户（Markdown 压缩包）：${zipPath}`), pictured.stdout);
  assert.deepEqual(readZip(await fs.readFile(zipPath)).map((file) => file.name).sort(), ["assets/chart.png", "第二周周报.md"]);
  const bareOut = fresh();
  const bare = await fileGallery(["export", "weekly.html", "--format", "markdown", "--no-files", "--out", bareOut]);
  assert.equal(bare.code, 0, bare.stdout + bare.stderr);
  assert.match(await fs.readFile(path.join(bareOut, "第二周周报.md"), "utf8"), /^# 第二周周报/);
  // html without its files: its label says so (a file in a folder has no name of its own for it).
  const lightOut = fresh();
  const light = await fileGallery(["export", "weekly.html", "--format", "html", "--no-files", "--out", lightOut]);
  assert.equal(light.code, 0, light.stdout + light.stderr);
  assert.ok(linesOf(light.stdout).includes(`交给用户（离线文件，不含文件和图片）：${path.join(lightOut, "第二周周报.html")}`), light.stdout);
  assert.deepEqual(await fs.readFile(offlinePath), offlineBytes, "the offline file is as it was");
  assert.ok((await fs.stat(path.join(lightOut, "第二周周报.html"))).size > 1000);
  // Word (--format docx): <title>.docx in exports/, one file whatever it holds (its picture inside it, never a zip), its title in it,
  // the hand-in said as Word's, what became of its pictures under its "Exported" line; --out a .docx that file; --no-files no picture of
  // the document in it (its name instead); a Markdown file Word alone (below), refused in any other format as before (exit 1).
  const word = await fileGallery(["export", "weekly.html", "--format", "docx"]);
  assert.equal(word.code, 0, word.stdout + word.stderr);
  const wordPath = path.join(filesExports, "第二周周报.docx");
  const wordBytes = await fs.readFile(wordPath);
  assert.equal(wordBytes.subarray(0, 2).toString("latin1"), "PK", "a zip, as a .docx is");
  const wordParts = readZip(wordBytes);
  const wordDocument = wordParts.find((part) => part.name === "word/document.xml")?.data.toString("utf8") ?? "";
  assert.match(wordDocument, /<w:pStyle w:val="Title"\/>[\s\S]*?第二周周报/, "its title in Word's Title style");
  assert.match(wordDocument, /<w:pStyle w:val="Heading2"\/>[\s\S]*?本周进展/);
  assert.equal(wordParts.filter((part) => part.name.startsWith("word/media/")).length, 1, "its picture inside it");
  assert.equal(linesOf(word.stdout).at(-1), `交给用户（Word 文档）：${wordPath}`, word.stdout);
  assert.match(word.stdout, /Exported .*第二周周报\.docx \([\d,]+ bytes\)\r?\n {2}pictures: 1 embedded\r?\n/);
  const wordOut = path.join(fresh(), "交给读者.docx");
  assert.equal((await fileGallery(["set", "weekly.html", "--font", "serif", "--size", "18", "--spacing", "default", "--width", "wide"])).code, 0);
  const wordNamed = await fileGallery(["export", "weekly.html", "--format", "docx", "--out", wordOut]);
  assert.equal(wordNamed.code, 0, wordNamed.stdout + wordNamed.stderr);
  assert.match(wordNamed.stdout, / {2}look: font serif, size 18px \(large\), width wide not in the Word file/, "the look of its own it leaves, said");
  assert.equal((await fs.readFile(wordOut)).subarray(0, 2).toString("latin1"), "PK", "--out a .docx: that file");
  const wordBareOut = fresh();
  const wordBare = await fileGallery(["export", "weekly.html", "--format", "docx", "--no-files", "--out", wordBareOut]);
  assert.equal(wordBare.code, 0, wordBare.stdout + wordBare.stderr);
  const bareParts = readZip(await fs.readFile(path.join(wordBareOut, "第二周周报.docx")));
  assert.equal(bareParts.filter((part) => part.name.startsWith("word/media/")).length, 0, "--no-files: no picture of the document in it");
  assert.match(bareParts.find((part) => part.name === "word/document.xml").data.toString("utf8"), /图片：图/, "its name instead");
  assert.match(wordBare.stdout, / {2}pictures: 0 embedded; 1 picture by its name/);
  // A Markdown file: Word alone (R5, ./markdown-word.mjs): its Word file in exports/ named as it is, its picture inside it, a picture out of
  // its folder and a link to another document its name and its words; --out, --no-files as for a Gallery document's; any other format is
  // refused as before (exit 1), saying Word is the one it has; one that is not UTF-8 is refused.
  await fs.writeFile(path.join(folder, "笔记.md"), "# 笔记\n\n一段**粗体**。\n\n| 项 | 数 |\n| --- | --- |\n| 甲 | 1 |\n\n![图](pic.png)\n\n![外面](../outside.png)\n\n[另一篇](weekly.html) 和 [网页](https://example.com/)。\n");
  await fs.writeFile(path.join(folder, "pic.png"), PNG);
  const markdownFile = await fileGallery(["export", "笔记.md", "--format", "docx"]);
  assert.equal(markdownFile.code, 0, markdownFile.stdout + markdownFile.stderr);
  const markdownPath = path.join(filesExports, "笔记.docx");
  const markdownParts = readZip(await fs.readFile(markdownPath));
  const markdownDocument = markdownParts.find((part) => part.name === "word/document.xml")?.data.toString("utf8") ?? "";
  assert.match(markdownDocument, /<w:pStyle w:val="Title"\/>[\s\S]*?笔记/, "its title in Word's Title style");
  assert.ok(markdownDocument.includes("<w:tbl>") && markdownDocument.includes("粗体"), "its table and words");
  assert.equal(markdownParts.filter((part) => part.name.startsWith("word/media/")).length, 1, "its picture inside it");
  assert.match(markdownDocument, /图片：外面/, "a picture out of its folder, its name");
  assert.ok(!/weekly\.html/.test(markdownParts.find((part) => part.name === "word/_rels/document.xml.rels").data.toString("utf8")) && markdownDocument.includes("另一篇"), "a link to another document, its words");
  assert.equal(linesOf(markdownFile.stdout).at(-1), `交给用户（Word 文档）：${markdownPath}`, markdownFile.stdout);
  assert.match(markdownFile.stdout, /Exported .*笔记\.docx \([\d,]+ bytes\)\r?\n {2}pictures: 1 embedded; 1 picture by its name\r?\n/);
  const markdownBareOut = fresh();
  const markdownBare = await fileGallery(["export", "笔记.md", "--format", "docx", "--no-files", "--out", markdownBareOut]);
  assert.equal(markdownBare.code, 0, markdownBare.stdout + markdownBare.stderr);
  assert.equal(readZip(await fs.readFile(path.join(markdownBareOut, "笔记.docx"))).filter((part) => part.name.startsWith("word/media/")).length, 0, "--no-files: no picture in it");
  const markdownNamed = path.join(fresh(), "交给读者.docx");
  assert.equal((await fileGallery(["export", "笔记.md", "--format", "docx", "--out", markdownNamed])).code, 0);
  assert.equal((await fs.readFile(markdownNamed)).subarray(0, 2).toString("latin1"), "PK", "--out a .docx: that file");
  const taken = await fileGallery(["export", "笔记.md", "--format", "docx", "--out", markdownNamed]);
  assert.equal(taken.code, 1, "a file there already: not over it");
  assert.match(taken.stderr, /已经存在：要覆盖就加 --force/);
  assert.equal((await fileGallery(["export", "笔记.md", "--format", "docx", "--out", markdownNamed, "--force"])).code, 0, "--force");
  for (const args of [[], ["--format", "html"], ["--format", "pdf"], ["--format", "markdown"]]) {
    const refused = await fileGallery(["export", "笔记.md", ...args]);
    assert.equal(refused.code, 1, `${args.join(" ")}: ${refused.stdout}${refused.stderr}`);
    assert.match(refused.stderr, /是 Markdown 文件：这种文件没有导出，它本身就是交给读者的文件（导出只给 Gallery 文档；Markdown 文件只能导出成 Word：加 --format docx）/);
  }
  await fs.writeFile(path.join(folder, "latin.md"), Buffer.concat([Buffer.from("# caf"), Buffer.from([0xe9]), Buffer.from("\n")]));
  const latin = await fileGallery(["export", "latin.md", "--format", "docx"]);
  assert.equal(latin.code, 1, latin.stdout + latin.stderr);
  assert.match(latin.stderr, /不是 UTF-8 编码，不能导出 Word/);
  assert.ok(!(await exists(path.join(filesExports, "latin.docx"))));
  assert.equal(await fs.readFile(path.join(folder, "笔记.md"), "utf8"), "# 笔记\n\n一段**粗体**。\n\n| 项 | 数 |\n| --- | --- |\n| 甲 | 1 |\n\n![图](pic.png)\n\n![外面](../outside.png)\n\n[另一篇](weekly.html) 和 [网页](https://example.com/)。\n", "the file as it was");
  // The options alone imply html: --out puts the offline file in the folder.
  const outHtml = await fileGallery(["export", "weekly.html", "--out", path.join(root, "files-out-html")]);
  assert.equal(outHtml.code, 0, outHtml.stdout + outHtml.stderr);
  assert.ok(await exists(path.join(root, "files-out-html", "第二周周报.html")));
  // --folders is an option of an old workspace's documents (2, nothing written); --subpages (包含子页面, tests/unit/subpages-export.mjs)
  // of a page with no subpages exports it alone, as without.
  const writtenBefore = (await fs.readdir(filesExports)).sort();
  const refused = await fileGallery(["export", "weekly.html", "--format", "markdown", "--folders"]);
  assert.equal(refused.code, 2, `--folders: ${refused.stdout}${refused.stderr}`);
  assert.match(refused.stderr, /Unknown option: --folders/);
  assert.deepEqual((await fs.readdir(filesExports)).sort(), writtenBefore, "nothing written");
  const alone = await fileGallery(["export", "weekly.html", "--format", "markdown", "--subpages"]);
  assert.equal(alone.code, 0, alone.stdout + alone.stderr);
  assert.match(alone.stdout, /交给用户（Markdown 压缩包）：/, "--subpages of a page with none: the page alone, as without");
  assert.ok(!/含子页面/.test(alone.stdout), alone.stdout);
  for (const name of await fs.readdir(filesExports)) if (!writtenBefore.includes(name)) await fs.rm(path.join(filesExports, name), { recursive: true, force: true });
  // A document the checks fail (a picture of it that is not in its folder): no file in any format, as every export of a file is held to
  // the checks (the dialog of the workbench and an old workspace's --format wrote it, saying what they found); --allow-failures exits 0 and writes none either.
  await writeSource("draft", "草稿", '<figure class="doc-image"><img src="assets/gone.png" alt="缺"><figcaption></figcaption></figure>');
  for (const args of [[], ["--format", "markdown"], ["--format", "markdown", "--no-files"]]) {
    const failed = await fileGallery(["export", "draft.html", ...args]);
    assert.equal(failed.code, 1, `${args.join(" ")}: ${failed.stdout}${failed.stderr}`);
    assert.match(failed.stderr, /FAIL .*draft\.html: 1 problem\n {2}- line \d+: an image's picture assets\/gone\.png is not in the document's folder/);
    assert.ok(!failed.stdout.includes("交给用户"));
  }
  const allowed = await fileGallery(["export", "draft.html", "--format", "markdown", "--allow-failures"]);
  assert.equal(allowed.code, 0, allowed.stdout + allowed.stderr);
  assert.match(allowed.stderr, /FAIL /);
  assert.deepEqual((await fs.readdir(filesExports)).filter((name) => name.startsWith("草稿")), [], "no file of it");
  // Mistakes (2): a format that is none, options that do not go with it, a value out of range.
  for (const args of [["--format", "rtf"], ["--format", "docx", "--paper", "A4"], ["--format", "docx", "--allow-images", "https://example.com"], ["--format", "markdown", "--paper", "A4"], ["--format", "html", "--scale", "100"], ["--paper", "A4"], ["--format", "pdf", "--paper", "A9"], ["--format", "pdf", "--scale", "10"], ["--format", "pdf", "--scale", "200"], ["--format", "pdf", "--scale", "abc"], ["--folders"], ["--format", "markdown", "--folders"], ["--format"]]) {
    const refused = await fileGallery(["export", "weekly.html", ...args]);
    assert.equal(refused.code, 2, `${args.join(" ")}: ${refused.stdout}${refused.stderr}`);
  }
  assert.match((await fileGallery(["export", "weekly.html", "--format", "pdf", "--scale", "200"])).stderr, /--scale takes a percentage above 10 and below 200/);
  assert.match((await fileGallery(["export", "weekly.html", "--format", "pdf", "--paper", "A9"])).stderr, /--paper takes A4, A3, Letter, Legal, Tabloid, not A9\./);
  assert.match((await fileGallery(["export", "weekly.html", "--format", "rtf"])).stderr, /--format takes html, pdf, markdown or docx, not rtf\./);
  // PDF: Chrome or Edge prints it (this test says so, and skips, where there is none).
  if (findBrowser()) {
    // A paper by its name in any case ("letter": Letter), as the old workspace's command took it (5a-Z).
    const pdf = await fileGallery(["export", "weekly.html", "--format", "pdf", "--paper", "letter", "--scale", "90"]);
    assert.equal(pdf.code, 0, pdf.stdout + pdf.stderr);
    const pdfPath = path.join(filesExports, "第二周周报.pdf");
    assert.equal((await fs.readFile(pdfPath)).subarray(0, 5).toString("latin1"), "%PDF-");
    assert.equal(linesOf(pdf.stdout).at(-1), `交给用户（PDF）：${pdfPath}`);
    const pdfOut = fresh();
    const a3 = await fileGallery(["export", "weekly.html", "--format", "pdf", "--paper", "A3", "--out", pdfOut]);
    assert.equal(a3.code, 0, a3.stdout + a3.stderr);
    assert.ok(await exists(path.join(pdfOut, "第二周周报.pdf")));
    // the page size of the paper asked for: Letter is 612 x 792 points, A3 842 x 1191
    const mediaBox = async (file) => /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec((await fs.readFile(file)).toString("latin1")) ?? [];
    const [, letterWidth, letterHeight] = await mediaBox(pdfPath);
    const [, a3Width, a3Height] = await mediaBox(path.join(pdfOut, "第二周周报.pdf"));
    if (letterWidth) {
      assert.deepEqual([Math.round(letterWidth), Math.round(letterHeight)], [612, 792]);
      assert.deepEqual([Math.round(a3Width), Math.round(a3Height)], [842, 1191]);
    }
    const startedAt = Date.now();
    await fileGallery(["export", "weekly.html", "--format", "pdf", "--out", fresh()]);
    assert.ok(Date.now() - startedAt < 40000, "the command ends when the PDF is made: the browser is not left to its idle minute");
  } else console.log("No Chrome or Edge here: gallery export --format pdf not run.");
}

console.log("Checked gallery set's look, gallery emoji and gallery export --format (Word too), each on a Gallery document by its path.");
await fs.rm(root, { recursive: true, force: true });
