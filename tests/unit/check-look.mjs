import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { LOOKED } from "../../src/editor/components/registry.mjs";
import { STAND_IN, blocksToLook, lookedBlocks, nextLooked, readLooked } from "../../src/cli/check-look.mjs";
import { doneLine } from "../../src/cli/check.mjs";
import { baselineOf, blocksOf } from "../../src/cli/qa-baseline.mjs";
import { folderKey } from "../../src/shared/folders.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";

// gallery check, the command that ends an Agent's writing (src/cli/check.mjs, its look src/cli/check-look.mjs;
// docs/render.md "Quality check and the preview's address"; the user's of 2026-12-04: "改图了或者新建了卡片块、整体块都
// 默认让agent看图，其他不用"): the kinds it looks at (the registry's LOOKED: cards and whole blocks, not an icon, not
// text); which blocks are to look at (none looked at yet: all of them; a block given an id since, a text block
// changed or one moved among the same blocks: none; a card changed, one moved into a column, the document's own
// style changed: those; gallery qa's own baseline counts as a look, the export's does not); then the command run
// on a Gallery document that is one .html (src/cli/gallery-file.mjs checkGalleryFiles, its look lookAtFiles): a
// change of text alone opens no browser (a browser that cannot start is never asked for), a card and a whole block
// added are pictured at 1024 and 360px and listed for the Agent, in the document's state folder
// (<data>/documents/<file id>/qa/look/), not again unless changed, a block that fails there a failure looked at
// again, a browser that does not start said (UNVERIFIED, exit 0) and tried again; a file in no folder (no file id)
// looked at the same, its pictures and what it looked at in the system's temporary folder
// (gallery-look/<a hash of its path>/); the file is never written, nor anything beside it.

// ---------- the kinds ----------
for (const kind of ["figure", "image", "file", "bookmark", "embed", "database", "block", "installed"]) assert.ok(LOOKED.has(kind), `a ${kind} is looked at`);
for (const kind of ["icon", "paragraph", "heading", "list", "item", "quote", "math", "code", "table", "sheets", "columns", "callout", "details", "flowchart"]) assert.ok(!LOOKED.has(kind), `a ${kind} is not`);

// ---------- what is to look at ----------
const page = (body, style = "") => `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>看图</title>${style ? `<style>${style}</style>` : ""}</head>
<body>
  <main class="doc-page" data-doc-id="look">
    <header class="doc-header"><h1 class="doc-title">看图</h1></header>
    <section class="doc-section">
      <h2>指标</h2>
${body}
    </section>
  </main>
</body>
</html>
`;
const PARAGRAPH = `      <p>第一段文字。</p>`;
const STRIP = `      <div class="metric-strip"><div class="metric"><p class="metric-value">712px</p><p class="metric-label">阅读宽度</p></div></div>`;
const FIGURE = `      <figure class="doc-figure">
        <h3>一条流程</h3>
        <div class="flow-row"><div class="flow-box">开始</div><div class="flow-box">结束</div></div>
      </figure>`;
const STYLE = ".metric-strip { display: flex; gap: 12px } .flow-row { display: flex; gap: 8px } .flow-box { padding: 8px; border: 1px solid var(--doc-border) }";
const first = lookedBlocks(page([PARAGRAPH, STRIP, FIGURE].join("\n"), STYLE));
assert.deepEqual(first.looked.map((block) => [block.tag, block.own]), [["div.metric-strip", false], ["figure.doc-figure", false]], "the whole block and the card, neither with an id in the file");
assert.ok(first.looked.every((block) => block.id.startsWith(STAND_IN)) && first.text.includes(`data-block-id="${STAND_IN}`), "each given a stand-in, in memory");
assert.equal(first.text.split("\n").length, page([PARAGRAPH, STRIP, FIGURE].join("\n"), STYLE).split("\n").length, "at the file's lines");
assert.deepEqual(blocksToLook(first).map((block) => block.tag), ["div.metric-strip", "figure.doc-figure"], "no look yet: all of them");
const memory = readLooked(JSON.stringify(nextLooked(first, blocksToLook(first), blocksToLook(first).map((block) => block.id))));
assert.deepEqual(blocksToLook(first, memory), [], "looked at: none");
assert.equal(readLooked("{"), null, "a file cut short is none");
assert.equal(readLooked(null), null);
// The same document given ids (as an export gives them), a paragraph changed, one added: nothing to look at.
const given = page([`      <p data-block-id="pa000001">第一段文字，改过了。</p>`, `      <p>新加的一段。</p>`, STRIP.replace('<div class="metric-strip">', '<div class="metric-strip" data-block-id="ms000001">'), FIGURE.replace('<figure class="doc-figure">', '<figure class="doc-figure" data-block-id="fg000001">')].join("\n"), STYLE);
assert.deepEqual(blocksToLook(lookedBlocks(given), memory), [], "ids given and text changed: nothing");
// The card changed: it alone, by its id now.
const retitled = lookedBlocks(given.replace("<h3>一条流程</h3>", "<h3>一条长一些的流程</h3>"));
assert.deepEqual(blocksToLook(retitled, memory).map((block) => [block.id, block.own]), [["fg000001", true]], "the card changed: it alone");
// Moved into a column: looked at again (its width is another); moved among the same blocks: not.
const columns = lookedBlocks(page([PARAGRAPH, `      <div class="doc-columns"><div class="doc-column">${STRIP.trim()}</div><div class="doc-column"><p>旁边</p></div></div>`, FIGURE].join("\n"), STYLE));
assert.deepEqual(blocksToLook(columns, memory).map((block) => block.tag), ["div.metric-strip"], "moved into a column: looked at again");
const swapped = lookedBlocks(page([FIGURE, PARAGRAPH, STRIP].join("\n"), STYLE));
assert.deepEqual(blocksToLook(swapped, memory), [], "moved among the same blocks: not");
// The document's own style changed: every one of them.
assert.equal(blocksToLook(lookedBlocks(page([PARAGRAPH, STRIP, FIGURE].join("\n"), `${STYLE} .flow-box { color: red }`)), memory).length, 2, "its own style changed: all");
// gallery qa's own last look counts; a baseline the export wrote (of a text no look saw) does not.
const qaSaw = { ...baselineOf(given, { from: "export", time: 0 }), unseen: [] };
delete qaSaw.from;
delete qaSaw.time;
assert.deepEqual(blocksToLook(lookedBlocks(given), null, qaSaw), [], "gallery qa's look saw them");
assert.equal(blocksToLook(lookedBlocks(given), null, baselineOf(given, { from: "export", time: 0 })).length, 2, "the export's baseline is no look");
assert.ok(blocksOf(given).get("fg000001").card, "the figure is one of qa's cards too");
// What the command ends with.
assert.match(doneLine({ pictures: 4 }), /^下一步：open the 4 pictures listed under look above and judge each block as a reader sees it; fix what looks wrong and run gallery check again/);
assert.equal(doneLine(), "下一步：nothing failed: hand the document over, briefly (a small edit: a sentence or two); no export unless the user asks");
assert.match(doneLine({ unverified: true }), /^下一步：nothing failed: hand the document over, saying what UNVERIFIED names, briefly/);
// A fix line comes first, never under "hand the document over"; note lines are said to be advice.
assert.equal(doneLine({ fix: 1, notes: 2, pictures: 2 }), "下一步：nothing failed, but first do what the fix line above says and run gallery check again");
assert.match(doneLine({ fix: 3 }), /do what the 3 fix lines above say/);
assert.match(doneLine({ notes: 1 }), /^下一步：nothing failed \(the note line above: advice, change what applies\): hand the document over/);
assert.match(doneLine({ notes: 2, pictures: 1 }), /else hand the document over \(the note lines above: advice, change what applies\)$/);

// ---------- the command, on a Gallery document that is one .html ----------
// gallery check <file.html> (src/cli/check.mjs sends .html words to src/cli/gallery-file.mjs checkGalleryFiles, its look
// lookAtFiles), in a Gallery of its own (its data folder, 我的文档, asset folder and recycle bin temporary folders; no
// workspace named, none read).
const run = promisify(execFile);
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const linesOf = (text) => text.trimEnd().split(/\r?\n/);
const exists = (where) => fs.access(where).then(() => true, () => false);
const HAND_OVER_LINE = "下一步：nothing failed: hand the document over, briefly (a small edit: a sentence or two); no export unless the user asks";
const PICTURES_LINE = "下一步：open the 4 pictures listed under look above and judge each block as a reader sees it; fix what looks wrong and run gallery check again (blocks you did not change are not pictured again, unless the document's own script or style changed: then all of them are), else hand the document over";
let looked = "the text-only checks and a browser that does not start";
{
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-check-look-files-"));
  const folder = path.join(root, "project");
  const loose = path.join(root, "loose");
  const data = path.join(root, "data");
  const noBrowser = { GALLERY_BROWSER: path.join(root, "no-browser.exe") };
  const gallery = async (args, { env = {}, cwd = folder } = {}) => {
    const all = {
      ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: path.join(root, "home"), GALLERY_ASSETS_DIR: path.join(root, "assets"), GALLERY_SYSTEM_TRASH: path.join(root, "trash"),
      GALLERY_NO_PREVIEW: "1", GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", ...env,
    };
    delete all.GALLERY_WORKSPACE;
    try {
      const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd, timeout: 120000, env: all });
      return { code: 0, stdout, stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  // A Gallery document: the page above with the format's head (gallery:format, its Native ID, main's data-doc-id the same),
  // its lines as they were.
  const NATIVE_ID = "8b0c4d2e-6f1a-4b3c-9d5e-7f8a9b0c1d2e";
  const galleryPage = (body, style = "") => page(body, style)
    .replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="gallery:id" content="${NATIVE_ID}">`)
    .replace('data-doc-id="look"', `data-doc-id="${NATIVE_ID}"`);
  const file = path.join(folder, "look.html");
  const write = async (text, where = file) => {
    await fs.writeFile(where, text);
    return text;
  };
  // The temporary folder a file in no folder is looked at in: by a hash of its real path (src/cli/gallery-file.mjs lookAtFiles).
  const looseFile = path.join(loose, "look.html");
  let elsewhere = null;
  try {
    await fs.mkdir(folder, { recursive: true });
    await fs.mkdir(loose, { recursive: true });
    let written = await write(galleryPage([PARAGRAPH, "      <ul><li>一项</li><li>两项</li></ul>", "      <p>公式 \\(E = mc^2\\)</p>"].join("\n")));
    const added = await gallery(["folder", "add", folder]);
    assert.equal(added.code, 0, added.stdout + added.stderr);

    // A document of text alone: no browser asked for (one that cannot start is never tried), done at once.
    const plain = await gallery(["check", "look.html"], { env: noBrowser });
    assert.equal(plain.code, 0, plain.stdout + plain.stderr);
    assert.ok(/^OK {3}look\.html$/m.test(plain.stdout), plain.stdout);
    // Its file id, the folder's record of it (the check took the file in: the light mount, src/cli/markdown-docs.mjs fileNamed):
    // its state folder's qa/ keeps the look.
    const shards = await fs.readdir(path.join(data, "folders"));
    const records = Object.entries(JSON.parse(await fs.readFile(path.join(data, "folders", shards[0], "files.json"), "utf8")).files);
    const fileId = records.find(([, record]) => record.relativePath === "look.html")?.[0];
    assert.ok(shards.length === 1 && fileId, `the folder's record of look.html: ${JSON.stringify(records)}`);
    const lookFolder = path.join(data, "documents", fileId, "qa", "look");
    assert.ok(!/UNVERIFIED|^look /m.test(plain.stdout), `no look: ${plain.stdout}`);
    assert.ok(!/without an id yet|not rewritten yet/.test(plain.stdout), "nothing of what an export would write");
    assert.equal(linesOf(plain.stdout).at(-1), HAND_OVER_LINE, plain.stdout);
    assert.equal(await exists(lookFolder), false, "no picture");

    // A whole block and a card added, with a browser that does not start: said, the check passes, and the next check tries
    // again (nothing kept as looked at).
    written = await write(galleryPage([PARAGRAPH, STRIP, FIGURE].join("\n"), STYLE));
    const unstarted = await gallery(["check", "look.html"], { env: noBrowser });
    assert.equal(unstarted.code, 0, unstarted.stdout + unstarted.stderr);
    const said = linesOf(unstarted.stdout).find((line) => line.startsWith("UNVERIFIED look.html: the browser "));
    assert.ok(said?.includes("did not start") && said.includes("2 blocks added or changed not looked at (look.html:") && said.includes("div.metric-strip") && said.includes("figure.doc-figure") && said.endsWith("say so in the handoff"), unstarted.stdout);
    assert.equal(linesOf(unstarted.stdout).at(-1), "下一步：nothing failed: hand the document over, saying what UNVERIFIED names, briefly (a small edit: a sentence or two); no export unless the user asks");
    assert.ok(linesOf((await gallery(["check", "look.html"], { env: noBrowser })).stdout).some((line) => line.startsWith("UNVERIFIED look.html: the browser ")), "tried again by the next check");

    if (findBrowser()) {
      looked = "a browser's look";
      // With the browser: each block pictured at 1024 and 360px in its state folder (documents/<file id>/qa/look/), listed
      // under look by the file's own name and line, the done line asking to open them.
      const checked = await gallery(["check", "look.html"]);
      assert.equal(checked.code, 0, checked.stdout + checked.stderr);
      const lines = linesOf(checked.stdout);
      const at = lines.indexOf("look look.html: 2 blocks added or changed since the last look (cards and whole blocks), pictured at 1024 and 360px:");
      assert.ok(at >= 0, checked.stdout);
      const stripLine = written.split("\n").findIndex((line) => line.includes('class="metric-strip"')) + 1;
      const figureLine = written.split("\n").findIndex((line) => line.includes('class="doc-figure"')) + 1;
      assert.equal(lines[at + 1], `  look.html:${stripLine} div.metric-strip: ${path.join(lookFolder, `1024-line${stripLine}.png`)}, ${path.join(lookFolder, `360-line${stripLine}.png`)}`);
      assert.equal(lines[at + 2], `  look.html:${figureLine} figure.doc-figure: ${path.join(lookFolder, `1024-line${figureLine}.png`)}, ${path.join(lookFolder, `360-line${figureLine}.png`)}`);
      for (const line of lines.slice(at + 1, at + 3)) for (const picture of line.split(": ").at(-1).split(", ")) assert.ok((await fs.stat(picture)).size > 500, `${picture} taken`);
      assert.equal(lines.at(-1), PICTURES_LINE);
      assert.equal(await exists(path.join(lookFolder, "page.html")), false, "the page it looked at taken away");
      assert.ok(await exists(path.join(data, "documents", fileId, "qa", "looked.json")), "what it looked at kept beside its pictures");
      // Not again: nothing changed; nor for text.
      const again = await gallery(["check", "look.html"]);
      assert.ok(again.code === 0 && !/^look /m.test(again.stdout), again.stdout);
      written = await write(written.replace("第一段文字。", "第一段文字，改过了。"));
      assert.ok(!/^look /m.test((await gallery(["check", "look.html"])).stdout), "a change of text: no look");
      // The card changed: it alone.
      written = await write(written.replace("<h3>一条流程</h3>", "<h3>一条改过名字的流程</h3>"));
      const retitledRun = await gallery(["check", "look.html"]);
      assert.ok(retitledRun.stdout.includes("look look.html: 1 block added or changed since the last look") && /^ {2}look\.html:\d+ figure\.doc-figure: /m.test(retitledRun.stdout) && !/^ {2}look\.html:\d+ div\.metric-strip/m.test(retitledRun.stdout), retitledRun.stdout);
      // A whole block wider than a phone: a failure, with its picture, and looked at again by the next check.
      written = await write(written.replace(STRIP, `${STRIP}\n      <div class="wide-strip" style="width: 900px">一条九百像素宽的带子</div>`));
      const wide = await gallery(["check", "look.html"]);
      assert.equal(wide.code, 1, wide.stdout + wide.stderr);
      assert.ok(/^FAIL look\.html: \d+ problems?$/m.test(wide.stderr) && /^ {2}- look\.html:\d+ div\.wide-strip: [^\n]*360px: [^\n]*the page is \d+px wide in a 360px window[^\n]*; picture \S+flagged\S+360-\d+-overflow\.png\. a reader scrolls the whole page sideways/m.test(wide.stderr), wide.stderr);
      assert.ok(wide.stderr.includes(path.join(lookFolder, "flagged")), `its picture in the state folder's look/flagged/: ${wide.stderr}`);
      assert.ok(wide.stdout.includes("look look.html: 1 block added or changed") && !/^下一步：/m.test(wide.stdout), wide.stdout);
      assert.ok((await gallery(["check", "look.html"])).stdout.includes("look look.html: 1 block added or changed"), "a block that failed is looked at again");
      written = await write(written.replace(/\n {6}<div class="wide-strip"[^\n]*/, ""));
    }

    // A file in no folder (no file id: nothing registered holds it, nothing opened it by itself): looked at all the same, what it
    // looked at and its pictures in the system's temporary folder by a hash of its real path, never in the data folder.
    const looseText = await write(written, looseFile);
    elsewhere = path.join(os.tmpdir(), "gallery-look", createHash("sha256").update(folderKey(path.join(realpathSync.native(loose), "look.html"))).digest("hex").slice(0, 16));
    await fs.rm(elsewhere, { recursive: true, force: true });
    const looseUnstarted = await gallery(["check", "look.html"], { env: noBrowser, cwd: loose });
    assert.equal(looseUnstarted.code, 0, looseUnstarted.stdout + looseUnstarted.stderr);
    assert.ok(linesOf(looseUnstarted.stdout).some((line) => line.startsWith("UNVERIFIED look.html: the browser ") && line.includes("2 blocks added or changed not looked at (look.html:")), looseUnstarted.stdout);
    if (findBrowser()) {
      const looseLook = path.join(elsewhere, "look");
      const checked = await gallery(["check", "look.html"], { cwd: loose });
      assert.equal(checked.code, 0, checked.stdout + checked.stderr);
      const lines = linesOf(checked.stdout);
      const at = lines.indexOf("look look.html: 2 blocks added or changed since the last look (cards and whole blocks), pictured at 1024 and 360px:");
      assert.ok(at >= 0, checked.stdout);
      const stripLine = looseText.split("\n").findIndex((line) => line.includes('class="metric-strip"')) + 1;
      assert.equal(lines[at + 1], `  look.html:${stripLine} div.metric-strip: ${path.join(looseLook, `1024-line${stripLine}.png`)}, ${path.join(looseLook, `360-line${stripLine}.png`)}`);
      for (const line of lines.slice(at + 1, at + 3)) for (const picture of line.split(": ").at(-1).split(", ")) assert.ok(picture.startsWith(looseLook + path.sep) && (await fs.stat(picture)).size > 500, `${picture} taken in the temporary folder`);
      assert.equal(lines.at(-1), PICTURES_LINE);
      assert.ok(await exists(path.join(elsewhere, "looked.json")), "what it looked at kept there");
      const again = await gallery(["check", "look.html"], { cwd: loose });
      assert.ok(again.code === 0 && !/^look /m.test(again.stdout) && linesOf(again.stdout).at(-1) === HAND_OVER_LINE, `looked at once: not pictured again\n${again.stdout}`);
    }
    assert.deepEqual(await fs.readdir(path.join(data, "documents")), [fileId], "no state folder in the data folder for the file in no folder");

    // Nothing of either file written, nothing beside them (no export, no id, no folder of Gallery's).
    assert.equal(await fs.readFile(file, "utf8"), written, "the file byte for byte");
    assert.equal(await fs.readFile(looseFile, "utf8"), looseText, "the file in no folder byte for byte");
    assert.deepEqual(await fs.readdir(folder), ["look.html"], "nothing beside it: no export");
    assert.deepEqual(await fs.readdir(loose), ["look.html"], "nothing beside the file in no folder");
  } finally {
    if (elsewhere) await fs.rm(elsewhere, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

console.log(`gallery check's look: the kinds looked at (cards and whole blocks, not an icon or text), what is to look at (none yet: all; ids given, text changed, moved among the same blocks: none; a card changed, moved into a column, the page's style changed: those; qa's own look counts, the export's baseline not), and the command on a Gallery document that is one .html: text alone opens no browser, ${looked}, its pictures in the document's state folder (a file in no folder: the system's temporary folder), the file never written and no export made.`);
