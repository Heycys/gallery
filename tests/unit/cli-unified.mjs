import "../no-agent.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { ownPlaces } from "../../src/cli/extension-check.mjs";
import { UI_COMMANDS } from "../../src/cli/ui-commands.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { EXPORT_CSP, exportPolicy } from "../../src/shared/export-wrap.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";

// 5a-C (docs/folders.md "The commands"): the gallery command with the unified
// folders, as a user runs it (this file imports none of ./workspace-env.mjs, so it makes its own data folder, 我的文档,
// ~/.gallery and system trash, each in a temporary folder of its own). The commands of
// the old workspaces (init, workspaces, move, link, copy, column, trash) and --workspace, one line each, exit 1, saying what to
// do instead; help without them, block try's lines naming a file; a slug, an old workspace's document and an old address said
// as such (exit 1), check with nothing named too; gallery new of a slug, one line; list of the folders in the sidebar; read of a
// Gallery document and a Markdown file by their paths; duplicate (src/server/document-lifecycle.mjs duplicate, run by the folder's
// runtime made by the command): 副本 in the name, numbered on a clash, a Gallery document's Native ID new (the <main>'s
// data-doc-id with it), Markdown copied to the byte, assets/ shared and not copied, refused for a file opened by itself, a CSV, a
// slug; favorite and --off, refused for a file opened by itself; doctor --json (the data folder, no workspace; GALLERY_WORKSPACE
// set is a note); emoji, extension new, block list. After each of these no <data>/workspace is made (G9). Then with a server the
// commands started (open with nothing named: the workbench's home): duplicate and favorite through it, its addresses printed;
// no <data>/workspace made by the server either, started and asked (5a-A: the app host's home is that path, never made); gallery
// stop. Last, gallery sandbox --from <folder>: its own data folder and 我的文档 (what --from held, .git left out), and gallery new,
// read, check and list run in it; the data folder of the shell's untouched.
// 5a-C2: gallery export <file.html> with --allow-images and --embeds-as-links (the policy as it was without them, byte for byte,
// and only those sources more with them; the embed block a link; <name>-web.html; the pictures' and the network's lines; each
// mistake 2, nothing written); qa <file> one line naming gallery check, exit 1; open <file.html> --present (?present before the #,
// a Markdown file a 提示 line); each command's own help naming files (no slug, no workspace), the menus' commands' words in it
// (src/cli/ui-commands.mjs); extension check's ownPlaces of a sandbox copy in its asset folder (5a);
// extension new --ui --server (./extension-template.mjs) in ~/.gallery/extensions, no <data>/workspace made by it (G9); the line
// check and export name of a mistake the file's, its comment for Agents and its hint line before it (LF and CRLF).

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(repo, "src", "cli", "bin.mjs");
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-cli-unified-"));
const data = path.join(base, "data");
const mine = path.join(base, "我的文档");
const assets = path.join(base, "assets");
const temp = path.join(base, "tmp");
await fs.mkdir(temp, { recursive: true });
const [low] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4400]).slice(1).map(Number);
const env = {
  ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(base, "trash"),
  GALLERY_INSTALLS_HOME: path.join(base, "installs"), // doctor looks for skills and copies there alone
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_PORT: String(low + 30), TMPDIR: temp, TEMP: temp, TMP: temp,
};
// GALLERY_NO_DEFAULT_HOME too: npm run kit:check's ./workspace-env.mjs sets it for the process, and this file runs the commands as a user does (the server makes the default home page, which it asks for below).
for (const name of ["GALLERY_UNIFIED", "GALLERY_WORKSPACE", "GALLERY_SANDBOX", "GALLERY_NO_PREVIEW", "GALLERY_NO_DEFAULT_HOME"]) delete env[name];
const gallery = (args, { extra = {}, cwd = base } = {}) => spawnSync(process.execPath, [bin, ...args], { cwd, env: { ...env, ...extra }, encoding: "utf8", timeout: 180_000 });
const said = (result) => `exit ${result.status}\n${result.stdout}${result.stderr}`;
const noWorkspace = (what) => assert.ok(!existsSync(path.join(data, "workspace")), `${what}: no <data>/workspace made (G9)`);
const lines = (text) => text.trim().split(/\r?\n/).filter(Boolean);
const metaId = (text) => /<meta\s+name="gallery:id"\s+content="([^"]+)"/i.exec(text)?.[1] ?? null;
const mainId = (text) => /<main\b[^>]*\sdata-doc-id="([^"]+)"/i.exec(text)?.[1] ?? null;

// Every Gallery server a command started with a data folder under `root` (its server.json's pid), stopped and waited for.
async function stopServers(root) {
  const announced = [];
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === "server.json") announced.push(full);
      else if (entry.isDirectory() && depth < 5 && !entry.isSymbolicLink()) walk(full, depth + 1);
    }
  };
  walk(root, 0);
  for (const file of announced) {
    let pid = 0;
    try {
      pid = JSON.parse(readFileSync(file, "utf8")).pid;
    } catch {}
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
    try {
      process.kill(pid);
    } catch {}
    for (const until = Date.now() + 10_000; Date.now() < until;) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      await delay(100);
    }
  }
}

// ---------- extension check's ownPlaces (5a-C2): the sandbox's copy said as the extension's own folder ----------
{
  const own = path.join(base, "assets", "extensions", "demo");
  const boxes = path.join(os.tmpdir(), "gallery-sandboxes", "check-0123456789ab");
  const copy = path.join(boxes, "data", "assets", "extensions", "demo");
  {
    const said = ownPlaces(`hello-broke at ${copy}\n    at file:///${copy.replaceAll("\\", "/")}/server.mjs:3:9 (${copy}${path.sep}server.mjs:3:9)`, own, "demo");
    assert.ok(!said.includes("gallery-sandboxes"), `the copy named as the extension's own folder: ${said}`);
    assert.equal(said, `hello-broke at ${own}\n    at ${own}/server.mjs:3:9 (${own}${path.sep}server.mjs:3:9)`);
  }
  const other = path.join(boxes, "data", "assets", "extensions", "demo-two");
  assert.equal(ownPlaces(other, own, "demo"), other, "another extension's copy is not this one's");
  assert.equal(ownPlaces(path.join(boxes, "data", "documents", "demo"), own, "demo"), path.join(boxes, "data", "documents", "demo"), "nothing but the extensions' copies");
  assert.equal(ownPlaces("http://127.0.0.1:4410/__gallery/extensions/demo/files/@revision/0a1b2c/workbench.js:4", own, "demo"), `${own}${path.sep}workbench.js:4`);
}

// ---------- each command's own help (5a-C2) ----------
// Asked of a child process (this file's `env`), so that this check reads usage.mjs and usage-sections.mjs fresh, never a
// module cache left over from another test file sharing kit:check's one process.
const helpOn = (() => {
  const url = (file) => JSON.stringify(new URL(`../../src/cli/${file}`, import.meta.url).href);
  const code = `const { COMMANDS, USAGE, helpText } = await import(${url("usage.mjs")});
const { BLOCK_SECTIONS, PAGE_SECTIONS } = await import(${url("usage-sections.mjs")});
const help = Object.fromEntries(Object.keys(USAGE).map((command) => [command, helpText(command).text]));
const subs = Object.fromEntries([["block", BLOCK_SECTIONS], ["page", PAGE_SECTIONS]].map(([command, sections]) => [command, sections.subs.map((sub) => helpText(command, sub.name).text)]));
process.stdout.write(JSON.stringify({ COMMANDS, USAGE, help, subs }));`;
  const asked = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: repo, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(asked.status, 0, `the help asked of a child process: ${asked.stdout}${asked.stderr}`);
  return JSON.parse(asked.stdout);
})();
{
  const { COMMANDS, USAGE } = helpOn;
  const helpText = (command) => ({ text: helpOn.help[command] });
  assert.ok(!COMMANDS.includes("init") && COMMANDS.includes("migrate"), "the child's help: the unified folders'");
  for (const command of ["new", "open", "check", "export", "qa", "read", "set", "notes", "status", "history", "revert", "emoji", "preferences", "stop"]) {
    const text = helpText(command).text;
    assert.ok(text.startsWith(`Usage: gallery ${command}`), `${command}: ${text.slice(0, 80)}`);
    for (const old of ["<slug>", "<document>", "doc.json", "<workspace>", "--workspace", "this workspace", "gallery init", "gallery trash", "gallery workspaces", "gallery qa <slug>"]) assert.ok(!text.includes(old), `gallery help ${command} says no ${old}`);
  }
  for (const command of ["read", "set", "notes", "history", "revert", "open", "check", "export"]) assert.ok(USAGE[command].includes("~fp-<id>/<link>") && USAGE[command].includes("gallery migrate"), `${command}: a file by its path or address; a slug refused`);
  assert.ok(USAGE.export.includes("--allow-images <https sources>") && USAGE.export.includes("--embeds-as-links") && USAGE.export.includes("<name>-web.html"), "export's two options for another platform");
  assert.ok(USAGE.open.includes("gallery open <file> [--add-folder] [--present]"), "open --present of a file");
  assert.ok(USAGE.qa.includes("gallery check <file>"), "qa: check instead");
  for (const [command, gone] of [["extension", "shared across workspaces"], ["extension", "writes its workspace"], ["skill", "<workspace>"], ["skill", "gallery init --from"], ["folder", "gallery workspaces --show"]]) assert.ok(!USAGE[command].includes(gone), `gallery help ${command} says no ${gone}`);
  assert.ok(USAGE.extension.includes("~/.gallery/extensions/<id>/") && USAGE.skill.includes("old-skills/old-skill-<date>/"), "where they are now");
  for (const command of ["block", "page"]) assert.ok(helpText(command).text.includes("~/.gallery"), `gallery help ${command}: ~/.gallery`);
  // 5a-H (5th, 11th): block's and page's help, each subcommand's, said with the asset folder, the data folder and a file's path,
  // no word of the old workspaces left (workspaceVersion is a field's name).
  for (const command of ["block", "page"]) {
    assert.ok(helpOn.subs[command].length > 0, `${command}'s subcommands`);
    for (const text of [USAGE[command], helpText(command).text, ...helpOn.subs[command]]) {
      for (const old of [/\bworkspace(?!Version)/, /gallery trash/, /doc\.html/, /gallery\.json/, /\.gallery\//, /<workspace>/, ...(command === "block" ? [/<slug>/] : [])]) {
        assert.ok(!old.test(text), `gallery help ${command} says no ${old}: …${text.slice(Math.max(0, (text.search(old) ?? 0) - 60), text.search(old) + 60)}…`);
      }
    }
  }
  assert.ok(USAGE.block.includes("qa/components/<id>/ of Gallery's data folder") && USAGE.block.includes("for each Gallery document (one .html) of the folders in the sidebar") && USAGE.block.includes("qa/try/<file id>/after.png of Gallery's data folder"), "block check's and try's pictures in the data folder, --documents the folders' documents");
  assert.ok(USAGE.page.includes("the user deletes a page\nin the sidebar (移到回收区), no command does") && USAGE.page.includes('{ "assets": the asset folder\'s absolute'), "a page deleted in the sidebar alone (no gallery trash); list --json's assets");
  // The menus' commands that stay: their usage holds the words src/cli/ui-commands.mjs says (tests/unit/ui-commands.mjs holds every line of the table itself).
  for (const line of UI_COMMANDS.filter((each) => each.command)) {
    for (const { command, holds = [] } of [line, ...(line.also ?? [])]) {
      if (!COMMANDS.includes(command)) continue;
      for (const words of holds) assert.ok(USAGE[command].includes(words), `${line.labels.join("、")}: gallery help ${command} holds “${words}”`);
    }
  }
}

// ---------- a table's links to documents by their paths (5a-H, 7th), an import's notes in Chinese (13th) ----------
{
  const { documentLink } = await import("../../src/shared/document-link.mjs");
  const { keyedTable } = await import("../../src/shared/file-table.mjs");
  const { readTable, rowsOf } = await import("../../src/render/kit/runtime/table-reading.js");
  const { JSDOM } = await import("jsdom");
  const cases = [
    ["计划.html", { slug: null, path: "计划.html", block: null }],
    ["./子/计划.html", { slug: null, path: "子/计划.html", block: null }],
    ["../x.md", { slug: null, path: "../x.md", block: null }],
    ["%E8%AE%A1%E5%88%92.html#b2", { slug: null, path: "计划.html", block: "b2" }],
    ["数据/订单.csv?x=1", { slug: null, path: "数据/订单.csv", block: null }],
    ["../plan/doc.html#b1", { slug: "plan", block: "b1" }],
    ["#own", { slug: "here", block: "own" }],
  ];
  for (const [href, expected] of cases) assert.deepEqual(documentLink(href, "here"), expected, href);
  for (const href of ["https://example.com/a.html", "mailto:a@example.com", "assets/图.png", "子/", "/a.html", "C:/a.html", "//h/a.html", "#", ""]) assert.equal(documentLink(href, "here"), null, `${href}: no document`);
  const table = `<table><thead><tr><th>任务</th></tr></thead><tbody><tr><td><a href="计划.html">写方案</a></td></tr><tr><td><a href="./子/计划.html#b3">分</a></td></tr><tr><td><a href="../x.md">上</a></td></tr><tr><td><a href="../plan/doc.html#b1">旧</a></td></tr><tr><td><a href="#own">这里</a></td></tr></tbody></table>`;
  const expected = [
    [{ slug: null, title: "写方案", block: null, path: "计划.html" }], [{ slug: null, title: "分", block: "b3", path: "子/计划.html" }], [{ slug: null, title: "上", block: null, path: "../x.md" }],
    [{ slug: "plan", title: "旧", block: "b1" }], [{ slug: "here", title: "这里", block: "own" }],
  ];
  const keyed = keyedTable(`<main class="doc-page"><div data-doc-chart-source="k">${table}</div></main>`, "k", "here");
  assert.deepEqual(keyed.rows.map((row) => row.links), expected, "workspace.query(\"table\")'s rows (src/shared/file-table.mjs)");
  const { window } = new JSDOM(table);
  const kit = rowsOf(readTable(window.document.querySelector("table")), "here");
  assert.deepEqual(kit.map((row) => row.links.map((link) => ({ ...link }))), expected, "context.rows()'s (the kit's table-reading.js): the same");

  const { noteInChinese } = await import("../../src/transfer/folder-import.mjs");
  const notes = [
    ["the picture https://x.com/a.png stands in a line of text, kept as a link to it", "图片 https://x.com/a.png 夹在一行文字里：留成指向它的链接"],
    ["the picture a.png stands in a line of text, kept as its words", "图片 a.png 夹在一行文字里：只留下它的文字"],
    ["KaTeX draws no eqnarray* environment: written as align*", "KaTeX 画不了 eqnarray* 环境：改写成 align*"],
    ["$$ opens no formula (an empty line follows it): kept as text", "$$ 后面是空行，没有开始公式：照文字留着"],
    ["the display formula opened by $$ is not closed before an empty line: it ends at line 9", "$$ 开始的公式在空行前没有结束：到第 9 行为止"],
    [String.raw`\begin{align} is not ended before an empty line: \end{align} added at line 7`, String.raw`\begin{align} 在空行前没有结束：在第 7 行补上了 \end{align}`],
    ["a <details> block is left out", "一个 <details> 块没有带过来"],
    ["a mermaid diagram that is not one chain of steps is kept as its code", "不是一条步骤链的 mermaid 图照代码留着"],
    ["a quote holds paragraphs alone: its list, table kept in place, out of it", "引用里只放段落：它的 list, table 留在原处，在引用外面"],
    ["the footnote [^nope] has no definition, kept as text", "脚注 [^nope] 没有定义：照文字留着"],
  ];
  for (const [text, chinese] of notes) assert.equal(noteInChinese({ kind: "x", text }), chinese, text);
  // The notes only the old workspaces' import wrote (a picture not found or not downloaded, a link to a file, an anchor, a heading left
  // out, a KaTeX error) went with it (5a-G; src/transfer/folder-import.mjs CHINESE_NOTES): none of the Markdown reading's, so as they are.
  for (const text of ["the picture img/a.png was not found: left out", "the link to data/x.json is kept as its words: a document links to web addresses"]) assert.equal(noteInChinese({ kind: "x", text }), text, text);
  assert.equal(noteInChinese({ kind: "x", text: "something else" }), "something else", "a note none says: as it is");
}

let sandbox = null;
try {
  // ---------- the old workspaces' commands, --workspace, help ----------
  for (const command of ["init", "workspaces", "move", "link", "copy", "column", "trash"]) {
    const result = gallery([command, "weekly"]);
    assert.equal(result.status, 1, `${command}: ${said(result)}`);
    assert.equal(result.stdout, "", `${command}: nothing on stdout`);
    assert.equal(lines(result.stderr).length, 1, `${command}: one line: ${result.stderr}`);
    assert.ok(result.stderr.includes(`gallery ${command}`) && result.stderr.includes("0.5.0") && result.stderr.includes("gallery new <文件.html>") && result.stderr.includes("gallery folder add <目录>") && result.stderr.includes("gallery migrate <路径>"), `${command}: ${result.stderr}`);
    noWorkspace(command);
  }
  for (const args of [["--workspace", base, "list"], ["list", `--workspace=${base}`], ["sandbox", "--workspace", base]]) {
    const result = gallery(args);
    assert.equal(result.status, 1, `${args.join(" ")}: ${said(result)}`);
    assert.equal(lines(result.stderr).length, 1);
    assert.ok(result.stderr.startsWith("--workspace 在 0.5.0 去掉了") && result.stderr.includes("gallery folder add <目录>"), result.stderr);
    noWorkspace(args.join(" "));
  }
  const help = gallery(["--help"]);
  assert.equal(help.status, 0, said(help));
  // (Its last lines say they went: listed, none.)
  for (const gone of ["init", "workspaces", "move", "link", "copy", "column", "trash"]) assert.ok(!new RegExp(`^ +gallery ${gone}\\b`, "m").test(help.stdout), `--help lists no gallery ${gone}`);
  for (const kept of ["gallery new", "gallery folder add", "gallery migrate", "gallery duplicate", "gallery favorite"]) assert.ok(help.stdout.includes(kept), `--help lists ${kept}`);
  const tryHelp = gallery(["help", "block", "try"]);
  assert.ok(tryHelp.stdout.startsWith("Usage: gallery block try <file.html> [<instance id>] --press <selector>"), tryHelp.stdout.slice(0, 200));
  const importHelp = gallery(["help", "import"]);
  assert.ok(importHelp.stdout.startsWith('Usage: gallery import <file> ["<title>"] [--to <folder> | --to <file.html>]'), importHelp.stdout.slice(0, 200));
  noWorkspace("help");

  // ---------- documents named by their paths ----------
  // The first command made 我的文档 (with its starter) and registered it: list says it.
  const listed = gallery(["list"]);
  assert.equal(listed.status, 0, said(listed));
  assert.ok(listed.stdout.includes(mine), listed.stdout);
  // The starter is a Gallery document by its <head> (gallery:format), not a 网页, before anything opened it (5a-D).
  assert.ok(listed.stdout.includes("1 篇 Gallery 文档") && !listed.stdout.includes("网页"), listed.stdout);
  // No Markdown listed: the tip says paths alone, not the skill's Markdown section (5a-H, 2nd; with Markdown below).
  assert.ok(listed.stdout.includes("提示：本地文件夹的文档按路径交给命令（gallery read <路径>）。") && !listed.stdout.includes("Markdown in a local folder"), listed.stdout);
  // A first start registered 我的文档: it is no "removed" one (5a-H, 14th).
  assert.ok(listed.stdout.startsWith(`我的文档：${mine}\n`), listed.stdout);
  const listedJson = JSON.parse(gallery(["list", "--json"]).stdout);
  assert.ok(Array.isArray(listedJson.folders) && listedJson.folders.some((folder) => path.resolve(folder.root ?? folder.path ?? "") === path.resolve(mine)), JSON.stringify(listedJson));
  assert.equal(gallery(["list", "--tree"]).status, 1, "--tree is gone with the tree");
  noWorkspace("list");
  const weekly = path.join(mine, "周报.html");
  await fs.writeFile(weekly, await galleryStarter({ title: "周报", lang: "zh-CN", language: "zh" }));
  const notes = path.join(mine, "笔记.md");
  await fs.writeFile(notes, "# 笔记\n\n正文。\n");
  await fs.writeFile(path.join(mine, "表.csv"), "a,b\n1,2\n");
  await fs.mkdir(path.join(mine, "assets"));
  await fs.writeFile(path.join(mine, "assets", "图.png"), "png");
  const loose = path.join(base, "别处", "单独.html");
  await fs.mkdir(path.dirname(loose));
  await fs.writeFile(loose, await galleryStarter({ title: "单独", lang: "zh-CN", language: "zh" }));
  const old = path.join(base, "旧工作区");
  await fs.mkdir(path.join(old, "weekly"), { recursive: true });
  await fs.writeFile(path.join(old, "gallery.json"), `${JSON.stringify({ gallery: "workspace", version: 1 })}\n`);
  await fs.writeFile(path.join(old, "weekly", "doc.html"), "<!doctype html><html><head><title>周报</title></head><body><h1>周报</h1></body></html>");
  await fs.writeFile(path.join(old, "weekly", "doc.json"), "{}");

  for (const args of [["read", "weekly"], ["check", "weekly"], ["export", "weekly"], ["qa", "weekly"], ["set", "weekly", "--title", "x"], ["history", "weekly"], ["revert", "weekly"], ["notes", "weekly"], ["favorite", "weekly"], ["duplicate", "weekly"]]) {
    const result = gallery(args);
    assert.equal(result.status, 1, `${args.join(" ")}: ${said(result)}`);
    assert.ok(result.stderr.includes("weekly：0.5.0 起文档用文件的路径指明") && result.stderr.includes("gallery migrate <工作区>"), `${args.join(" ")}: ${result.stderr}`);
    noWorkspace(args.join(" "));
  }
  const oldDoc = gallery(["read", path.join(old, "weekly", "doc.html")]);
  assert.equal(oldDoc.status, 1, said(oldDoc));
  assert.ok(oldDoc.stderr.includes("旧版工作区的文档") && oldDoc.stderr.includes(`gallery migrate "${old}"`), oldDoc.stderr);
  for (const command of ["check", "export", "qa", "history", "revert", "notes", "set", "duplicate", "favorite"]) {
    const result = gallery([command, path.join(old, "weekly", "doc.html"), ...(command === "set" ? ["--title", "x"] : [])]);
    assert.equal(result.status, 1, `${command} of an old layout's document: ${said(result)}`);
    assert.ok(result.stderr.includes(`gallery migrate "${old}"`), `${command}: ${result.stderr}`);
  }
  noWorkspace("an old layout's document");
  const oldAddress = gallery(["read", "http://127.0.0.1:8080/generated/weekly.html"]);
  assert.equal(oldAddress.status, 1, said(oldAddress));
  assert.ok(oldAddress.stderr.includes("是旧版工作区的地址"), oldAddress.stderr);
  const everything = gallery(["check"]);
  assert.equal(everything.status, 1, said(everything));
  assert.ok(everything.stderr.includes("0.5.0 起没有“全部文档”"), everything.stderr);
  const newSlug = gallery(["new", "weekly", "周报"]);
  assert.equal(newSlug.status, 1, said(newSlug));
  assert.equal(lines(newSlug.stderr).length, 1, newSlug.stderr);
  assert.ok(newSlug.stderr.includes("gallery new") && newSlug.stderr.includes("gallery folder add"), newSlug.stderr);
  assert.ok(!existsSync(path.join(mine, "weekly")), "gallery new of a slug makes nothing");
  noWorkspace("new <slug>");

  const read = gallery(["read", weekly]);
  assert.equal(read.status, 0, said(read));
  assert.ok(read.stdout.includes("周报"), read.stdout);
  const readNotes = gallery(["read", notes]);
  assert.equal(readNotes.status, 0, said(readNotes));
  assert.ok(readNotes.stdout.includes("正文。"), readNotes.stdout);
  noWorkspace("read");
  // 5a-H (3rd): what read says to read more names the file by its path (from the folder the command runs in, quoted with a space),
  // which read takes; never its file id, which no command takes. Its head names it by its path in its folder.
  const starter = path.join(mine, "开始使用 Gallery.html");
  const called = `"${path.relative(base, starter).split(path.sep).join("/")}"`;
  const outline = gallery(["read", starter, "--outline"]);
  assert.equal(outline.status, 0, said(outline));
  assert.ok(outline.stdout.startsWith("开始使用 Gallery（开始使用 Gallery.html）\n"), outline.stdout);
  assert.ok(outline.stdout.includes(`（读一节：gallery read ${called} --section <id>）`), outline.stdout);
  assert.ok(outline.stdout.includes("左栏是这个 .html 文件的行号") && !outline.stdout.includes("doc.html"), "the legend of one .html, written whole");
  assert.ok(!/gallery read [a-z0-9]{26}\b/.test(outline.stdout), "no file id to read by");
  const section = gallery(["read", JSON.parse(called), "--section", "怎么开始"]);
  assert.equal(section.status, 0, `the hint's file, as it says it: ${said(section)}`);
  assert.ok(section.stdout.includes(`（整篇：gallery read ${called}）`), section.stdout);
  const map = gallery(["read", starter, "--map"]);
  assert.ok(map.stdout.includes(`（读一块：gallery read ${called} --block <id>）`), map.stdout);
  const nowhere = gallery(["read", starter, "--section", "没有这一节"]);
  assert.ok(nowhere.status === 1 && nowhere.stderr.includes(`（gallery read ${called} --outline 列出标题）`), said(nowhere));
  const markdown = gallery(["read", starter, "--format", "markdown"]);
  assert.ok(markdown.stdout.trim().endsWith(`完整的：gallery read ${called} -->`), markdown.stdout.slice(-200));
  // With Markdown listed, the tip names the skill's section for it (5a-H, 2nd).
  const withMarkdown = gallery(["list"]);
  assert.ok(withMarkdown.stdout.includes("提示：本地文件夹的文档按路径交给命令（gallery read <路径>）；Markdown 用文件工具改（技能里「Markdown in a local folder」一节）。"), withMarkdown.stdout);

  // ---------- duplicate, favorite: no server (the folder's runtime made by the command) ----------
  const original = await fs.readFile(weekly, "utf8");
  const assetsBefore = await fs.readdir(mine);
  const copied = gallery(["duplicate", weekly]);
  assert.equal(copied.status, 0, said(copied));
  const copy = path.join(mine, "周报 副本.html");
  assert.ok(copied.stdout.includes(`创建了副本：${copy}`) && copied.stdout.includes("新的 Native ID"), copied.stdout);
  const copyText = await fs.readFile(copy, "utf8");
  assert.equal(await fs.readFile(weekly, "utf8"), original, "the original not written");
  assert.ok(metaId(original) && metaId(copyText) && metaId(copyText) !== metaId(original), "the copy's Native ID is new");
  assert.equal(mainId(original), metaId(original), "the starter: its <main>'s data-doc-id is its Native ID");
  assert.equal(mainId(copyText), metaId(copyText), "the copy's <main>'s data-doc-id follows its new Native ID");
  assert.equal(copyText.replaceAll(metaId(copyText), "ID"), original.replaceAll(metaId(original), "ID"), "nothing else of it changed");
  assert.deepEqual((await fs.readdir(mine)).filter((name) => !assetsBefore.includes(name)), ["周报 副本.html"], "the copy alone: assets/ shared, none copied");
  const again = gallery(["duplicate", weekly]);
  assert.equal(again.status, 0, said(again));
  assert.ok(existsSync(path.join(mine, "周报 副本 2.html")), "a clash numbered");
  const notesCopy = gallery(["duplicate", notes]);
  assert.equal(notesCopy.status, 0, said(notesCopy));
  assert.equal(await fs.readFile(path.join(mine, "笔记 副本.md"), "utf8"), "# 笔记\n\n正文。\n", "Markdown copied to the byte");
  const looseCopy = gallery(["duplicate", loose]);
  assert.equal(looseCopy.status, 1, said(looseCopy));
  assert.ok(looseCopy.stderr.includes("不在侧栏的文件夹里") && looseCopy.stderr.includes("gallery folder add"), looseCopy.stderr);
  const csvCopy = gallery(["duplicate", path.join(mine, "表.csv")]);
  assert.equal(csvCopy.status, 1, said(csvCopy));
  assert.ok(csvCopy.stderr.includes("不是 Gallery 文档也不是 Markdown"), csvCopy.stderr);
  assert.equal(gallery(["duplicate", weekly, "--title", "x"]).status, 2, "--title is not duplicate's");
  noWorkspace("duplicate");

  const favorites = () => JSON.parse(readFileSync(path.join(data, "favorites.json"), "utf8"));
  const starred = gallery(["favorite", weekly]);
  assert.equal(starred.status, 0, said(starred));
  assert.ok(starred.stdout.includes("放进了侧栏的收藏"), starred.stdout);
  assert.ok(JSON.stringify(favorites()).includes("~fp-"), JSON.stringify(favorites()));
  const twice = gallery(["favorite", weekly]);
  assert.ok(twice.status === 0 && twice.stdout.includes("已经在收藏里了"), said(twice));
  const unstarred = gallery(["favorite", weekly, "--off"]);
  assert.ok(unstarred.status === 0 && unstarred.stdout.includes("从侧栏的收藏里拿掉了"), said(unstarred));
  assert.ok(!JSON.stringify(favorites()).includes("~fp-"), "taken out");
  const looseStar = gallery(["favorite", loose]);
  assert.equal(looseStar.status, 1, said(looseStar));
  assert.ok(looseStar.stderr.includes("单独打开的文件没有收藏"), looseStar.stderr);
  noWorkspace("favorite");

  // ---------- gallery export <file.html> for another platform (5a-C2), qa <file> ----------
  // A PNG of 1600×500 stored as it is (2.4 MB: a copy for the page is lighter), an embed block of a web page.
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc(typed));
    return Buffer.concat([length, typed, sum]);
  };
  const [width, height] = [1600, 500];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8 bits, RGB
  header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.fill(((x >> 4) + (y >> 4)) % 2 ? 230 : 60, y * (width * 3 + 1) + 1 + x * 3, y * (width * 3 + 1) + 4 + x * 3);
  await fs.writeFile(path.join(mine, "assets", "大图.png"), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows, { level: 0 })), chunk("IEND", Buffer.alloc(0))]));
  const exporting = path.join(mine, "导出.html");
  const exportBlocks = `<p>正文的字。</p>
<figure class="doc-image" data-block-id="pic12345"><img src="assets/大图.png" alt="大图"><figcaption></figcaption></figure>
<figure class="doc-embed" data-block-id="web12345"><iframe class="doc-embed-frame" src="https://www.example.com/board" sandbox="allow-scripts allow-popups" loading="lazy"></iframe><figcaption>看板</figcaption></figure>`;
  await fs.writeFile(exporting, (await galleryStarter({ title: "导出", lang: "zh-CN", language: "zh" })).replace(/<\/main>/, `${exportBlocks}\n</main>`));
  const exports = path.join(data, "exports");
  const policyOf = (file) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(readFileSync(file, "utf8"))?.[1];
  const directives = (policy) => new Map(policy.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources.join(" ")]));
  const plain = gallery(["export", exporting]);
  assert.equal(plain.status, 0, said(plain));
  const plainFile = path.join(exports, "导出.html");
  assert.ok(plain.stdout.includes(`交给用户（离线文件）：${plainFile}`) && !plain.stdout.includes("network:"), plain.stdout);
  assert.equal(policyOf(plainFile), EXPORT_CSP, "without the options: the policy as it always is");
  assert.match(readFileSync(plainFile, "utf8"), /<figure class="doc-embed" data-block-id="web12345"><iframe class="doc-embed-frame" src="https:\/\/www\.example\.com\/board"/, "its embed a frame");
  if (findBrowser()) assert.match(plain.stdout, /\n {2}pictures: 1 of 1 made lighter for the page \(at most 1424px wide, as WebP\), 2\.3 MB → 0\.\d MB; --original-images keeps them as they are\n/, "the picture made lighter, said under its Exported line");
  else console.log("cli-unified: no Chrome or Edge here: the pictures' line not looked for.");
  const sources = ["https://cdn.nlark.com", "https://*.example.com"];
  const web = gallery(["export", exporting, "--allow-images", sources.join(","), "--embeds-as-links"]);
  assert.equal(web.status, 0, said(web));
  const webFile = path.join(exports, "导出-web.html");
  assert.ok(web.stdout.includes(`Exported ${webFile} (`) && web.stdout.includes(`交给用户（离线文件，可显示网络图片，嵌入块换成链接）：${webFile}`), web.stdout);
  assert.ok(web.stdout.includes(`  network: its pictures may load from ${sources.join(" ")} (its policy's img-src)`), web.stdout);
  const widened = directives(policyOf(webFile));
  const before = directives(EXPORT_CSP);
  assert.equal(policyOf(webFile), exportPolicy({ images: sources }));
  assert.equal(widened.get("img-src"), `${before.get("img-src")} ${sources.join(" ")}`, "img-src: those sources more");
  assert.deepEqual([...widened].filter(([name]) => name !== "img-src"), [...before].filter(([name]) => name !== "img-src"), "every other directive as it was");
  const webText = readFileSync(webFile, "utf8");
  assert.ok(webText.includes('<figure class="doc-bookmark" data-block-id="web12345"><a class="doc-bookmark-card" href="https://www.example.com/board"') && !webText.includes('<iframe class="doc-embed-frame" src="https://www.example.com/board"'), "the embed a link to its page");
  const links = gallery(["export", exporting, "--embeds-as-links", "--original-images", "--out", path.join(base, "导出-外")]);
  assert.equal(links.status, 0, said(links));
  assert.equal(policyOf(path.join(base, "导出-外", "导出-web.html")), EXPORT_CSP, "--embeds-as-links alone widens nothing");
  assert.ok(!links.stdout.includes("pictures:") && !links.stdout.includes("network:"), "--original-images: as they are; no network");
  const exported = readdirSync(exports).sort();
  for (const args of [["--allow-images", "http://cdn.example.com"], ["--allow-images", "https://cdn.example.com/a.png"], ["--allow-images", "https:", "--format", "pdf"], ["--embeds-as-links", "--format", "markdown"]]) {
    const refused = gallery(["export", exporting, ...args]);
    assert.equal(refused.status, 2, `${args.join(" ")}: ${said(refused)}`);
    assert.ok(refused.stderr.startsWith(args[0]), refused.stderr);
  }
  assert.deepEqual(readdirSync(exports).sort(), exported, "nothing written by a refused one");
  const qaFile = gallery(["qa", exporting]);
  assert.equal(qaFile.status, 1, said(qaFile));
  assert.equal(lines(qaFile.stderr).length, 1, qaFile.stderr);
  assert.ok(qaFile.stderr.startsWith("问题：gallery qa 不收文件") && qaFile.stderr.includes(`改用 gallery check ${exporting}`), qaFile.stderr);
  assert.equal(qaFile.stdout, "");
  // The line a check names is the file's (5a-C2): the head's comment for Agents and the hint line stand before it (an export's
  // checks named it two lines fewer: src/formats/gallery-html/index.mjs withoutDraftMarks); a file of CRLF too.
  const wrongText = (await galleryStarter({ title: "行号", lang: "zh-CN", language: "zh" })).replace(/<\/main>/, `<p>第一段。</p>\n<figure class="doc-embed" data-block-id="web67890"><iframe class="doc-embed-frame" src="https://www.example.com/board" sandbox="allow-scripts allow-popups" loading="lazy"></iframe></figure>\n</main>`);
  assert.ok(wrongText.includes("<!-- Gallery 文档：") && wrongText.includes("data-gallery-note"), "the comment and the hint line before its blocks");
  const wrongLine = wrongText.split("\n").findIndex((line) => line.includes('data-block-id="web67890"')) + 1;
  for (const [name, text] of [["行号.html", wrongText], ["行号-crlf.html", wrongText.replace(/\r?\n/g, "\r\n")]]) {
    const file = path.join(mine, name);
    await fs.writeFile(file, text);
    const checked = gallery(["check", file, "--no-look"]);
    assert.equal(checked.status, 1, said(checked));
    assert.ok(`${checked.stdout}${checked.stderr}`.includes(`embed (line ${wrongLine}) has no caption (figcaption)`), `${name}: check names line ${wrongLine}, the file's: ${said(checked)}`);
    const exportedWrong = gallery(["export", file]);
    assert.equal(exportedWrong.status, 1, said(exportedWrong));
    assert.ok(`${exportedWrong.stdout}${exportedWrong.stderr}`.includes(`embed (line ${wrongLine}) has no caption (figcaption)`), `${name}: export names line ${wrongLine}, the file's: ${said(exportedWrong)}`);
    await fs.rm(file);
  }
  noWorkspace("export, qa");

  // ---------- the global commands ----------
  const doctor = gallery(["doctor", "--json"], { extra: { GALLERY_WORKSPACE: path.join(base, "旧变量") } });
  const facts = JSON.parse(doctor.stdout);
  assert.equal(path.resolve(facts.data), path.resolve(data), doctor.stdout);
  assert.ok(!("workspace" in facts), "no workspace in doctor's facts");
  assert.ok(facts.checks.some((check) => check.id === "workspace-variable"), "GALLERY_WORKSPACE set: a note");
  assert.ok(facts.checks.some((check) => check.id === "documents" && path.resolve(check.path) === path.resolve(mine)), "我的文档");
  assert.ok(!existsSync(path.join(base, "旧变量")), "GALLERY_WORKSPACE not read");
  assert.equal(facts.checks.find((check) => check.id === "workspace-variable").value, path.join(base, "旧变量"), "the variable as the user set it");
  // Not set: no note of it (5a-H, 4th: the command names the old runtime's root in it itself, which is no user's doing).
  const unset = JSON.parse(gallery(["doctor", "--json"]).stdout);
  assert.ok(!unset.checks.some((check) => check.id === "workspace-variable"), JSON.stringify(unset.checks));
  assert.ok(!gallery(["doctor"]).stdout.includes("GALLERY_WORKSPACE"), "nor in its lines");
  noWorkspace("doctor");
  const emoji = gallery(["emoji", "list", "--json"]);
  assert.equal(emoji.status, 0, said(emoji));
  assert.ok(path.resolve(JSON.parse(emoji.stdout).library).startsWith(path.resolve(assets)), emoji.stdout);
  const extension = gallery(["extension", "new", "hello", "你好"]);
  assert.equal(extension.status, 0, said(extension));
  assert.ok(existsSync(path.join(assets, "extensions", "hello")), "the extension in ~/.gallery");
  noWorkspace("extension new");
  // extension new --ui --server (./extension-template.mjs createProgram, 5a-C2: it made <data>/workspace, found by 5a-A): its files
  // in ~/.gallery/extensions/<id>, and still no workspace.
  const program = gallery(["extension", "new", "hello-two", "你好二", "--ui", "--server"]);
  assert.equal(program.status, 0, said(program));
  for (const file of ["extension.json", "workbench.js", "workbench.css", "server.mjs", "AGENT.md"]) assert.ok(existsSync(path.join(assets, "extensions", "hello-two", file)), `${file} in ~/.gallery/extensions/hello-two`);
  assert.ok(program.stdout.startsWith(`Created extension hello-two: ${path.join(assets, "extensions", "hello-two")}`), program.stdout);
  noWorkspace("extension new --ui --server");
  const blocks = gallery(["block", "list"]);
  assert.equal(blocks.status, 0, said(blocks));
  // Their --json says the asset folder, not the old runtime's root, a folder never made (5a-H, 5th).
  for (const args of [["block", "list", "--json"], ["block", "pack", "list", "--json"], ["page", "list", "--json"]]) {
    const json = JSON.parse(gallery(args).stdout);
    assert.ok(path.resolve(json.assets) === path.resolve(assets) && !("workspace" in json), `${args.join(" ")}: ${JSON.stringify(json).slice(0, 200)}`);
  }
  const preferences = gallery(["preferences", "list"]);
  assert.equal(preferences.status, 0, said(preferences));
  noWorkspace("emoji, extension, block, preferences");

  // ---------- with a server ----------
  const home = gallery(["open", "--no-browser"]);
  assert.equal(home.status, 0, said(home));
  assert.ok(home.stdout.includes("http://127.0.0.1:") && !home.stdout.includes("工作区："), home.stdout);
  const served = gallery(["duplicate", weekly]);
  assert.equal(served.status, 0, said(served));
  assert.ok(existsSync(path.join(mine, "周报 副本 3.html")), served.stdout);
  assert.ok(/\/~fp-[a-z0-9]+\/generated\/[a-z0-9]+\.html\?agent/.test(served.stdout) && served.stdout.includes("/#~fp-"), served.stdout);
  const servedStar = gallery(["favorite", path.join(mine, "周报 副本 3.html")]);
  assert.ok(servedStar.status === 0 && servedStar.stdout.includes("放进了侧栏的收藏"), said(servedStar));
  // open <file.html> --present (5a-C2): the user's address with ?present before its # (the workbench's 演示视图, 5a-B); a Markdown
  // file opened as it is, a 提示 line; --present with nothing named a mistake.
  const present = gallery(["open", weekly, "--present", "--no-browser"]);
  assert.equal(present.status, 0, said(present));
  assert.ok(present.stdout.split(/\r?\n/).some((line) => /^\S.*http:\/\/127\.0\.0\.1:\d+\/\?present#~fp-[a-z0-9]+\//.test(line)), present.stdout);
  assert.ok(/\/~fp-[a-z0-9]+\/generated\/[a-z0-9]+\.html\?agent/.test(present.stdout), "the Agent's address as it is");
  const presentNotes = gallery(["open", notes, "--present", "--no-browser"]);
  assert.equal(presentNotes.status, 0, said(presentNotes));
  assert.ok(presentNotes.stdout.includes("提示：演示视图只给 Gallery 文档") && !presentNotes.stdout.includes("?present"), presentNotes.stdout);
  const presentNothing = gallery(["open", "--present", "--no-browser"]);
  assert.equal(presentNothing.status, 2, said(presentNothing));
  assert.ok(presentNothing.stderr.includes("gallery open <file.html> --present"), presentNothing.stderr);
  // notes --json: the file named, not the folder's runtime's copy in the data folder.
  const notesJson = gallery(["notes", weekly, "--json"]);
  assert.equal(notesJson.status, 0, said(notesJson));
  assert.equal(path.resolve(JSON.parse(notesJson.stdout).file), path.resolve(weekly), notesJson.stdout);
  // gallery new by the real path (5a-E's question): a folder of that name and a junction leading nowhere refused, a junction on the
  // way written through to where it leads, said by that path (in no folder there: opened by itself).
  await fs.mkdir(path.join(mine, "目录.html"));
  const onDirectory = gallery(["new", path.join(mine, "目录.html"), "x"]);
  assert.ok(onDirectory.status === 1 && onDirectory.stderr.includes("已经有了"), said(onDirectory));
  const outside = path.join(base, "外面");
  await fs.mkdir(outside);
  await fs.symlink(path.join(base, "没有"), path.join(mine, "断了.html"), "junction");
  const dangling = gallery(["new", path.join(mine, "断了.html"), "x"]);
  assert.ok(dangling.status === 1 && dangling.stderr.includes("是一个链接，它指向的文件不在了"), said(dangling));
  await fs.symlink(outside, path.join(mine, "联接"), "junction");
  const through = gallery(["new", path.join(mine, "联接", "穿过.html"), "穿过"]);
  assert.equal(through.status, 0, said(through));
  assert.ok(through.stdout.includes(`新建了 Gallery 文档：${path.join(await fs.realpath(outside), "穿过.html")}`) && through.stdout.includes("不在已经添加的文件夹里"), through.stdout);
  assert.ok(existsSync(path.join(outside, "穿过.html")), "written where the junction leads");
  await fs.rm(path.join(mine, "联接"));
  await fs.rm(path.join(mine, "断了.html"));
  const status = gallery(["status"]);
  assert.ok(!status.stdout.includes("工作区"), status.stdout);
  // The server up, asked through (its home page, settings, the outline): G9 all the same (5a-A).
  const announced = JSON.parse(readFileSync(path.join(data, "server.json"), "utf8"));
  const asked = await Promise.all(["/", "/__gallery/workspace/info", "/__gallery/workspace/outline", "/pages/home"].map((address) => fetch(`http://127.0.0.1:${announced.port}${address}`).then((response) => response.status)));
  assert.ok(asked.every((code) => code === 200), `the server answered: ${asked}`);
  noWorkspace("a server the commands started");
  const stopped = gallery(["stop"]);
  assert.equal(stopped.status, 0, said(stopped));

  // ---------- gallery import's notes in Chinese (5a-H, 13th; L4b: the file made a document on its page's view) ----------
  // (The Markdown reading's English notes, which noteInChinese says in Chinese, are the old reading's: a zip's pages and the file past
  // the time the new one is given. What one file's import says now is said in Chinese where it is made: a picture not found and a
  // link to a file beside the file, each by its line, the footnote with no definition and the link alone nothing: both stay as written.)
  const imported = path.join(base, "导入", "导入笔记.md");
  await fs.mkdir(path.dirname(imported));
  await fs.writeFile(imported, "# 导入笔记\n\n![图](img/none.png)\n\n[去别处](data/x.json)\n\n脚注[^nope]\n");
  const importing = gallery(["import", imported, "--to", mine, "--no-preview"]);
  assert.equal(importing.status, 0, said(importing));
  for (const line of ["第 3 行：找不到图片 img/none.png：留成空的图片块", "第 5 行：指向 data/x.json 的链接照原样留着：它指向原文件旁边的文件，在这里不一定打得开"]) assert.ok(importing.stdout.includes(line), `${line}: ${importing.stdout}`);
  assert.ok(!/was not found|is kept as its words|has no definition|没有定义/.test(importing.stdout), importing.stdout);
  assert.ok(importing.stdout.includes("没能照原样带过来的（2）") && importing.stdout.includes("没找到的图片（1）：img/none.png"), importing.stdout);

  // ---------- 我的文档 not in the sidebar: removed by the user, or never registered there (5a-H, 14th) ----------
  {
    const elsewhere = { GALLERY_DATA_DIR: path.join(base, "data-14"), GALLERY_DEFAULT_WORKSPACE: path.join(base, "我的文档-14") };
    const documentsCheck = (extra) => JSON.parse(gallery(["doctor", "--json"], { extra }).stdout).checks.find((check) => check.id === "documents");
    assert.equal(documentsCheck(elsewhere).state, "coming", "no start yet: made at the first");
    assert.equal(gallery(["list"], { extra: elsewhere }).status, 0);
    assert.equal(gallery(["folder", "remove", elsewhere.GALLERY_DEFAULT_WORKSPACE], { extra: elsewhere }).status, 0);
    const removed = documentsCheck(elsewhere);
    assert.ok(removed.state === "removed" && removed.text.includes("已从侧栏移除（用户移除的；"), JSON.stringify(removed));
    assert.ok(gallery(["list"], { extra: elsewhere }).stdout.startsWith("我的文档：已从侧栏移除（用户移除的；"), "list says so");
    const another = { ...elsewhere, GALLERY_DEFAULT_WORKSPACE: path.join(base, "另一个") };
    const never = documentsCheck(another);
    assert.ok(never.state === "unregistered" && never.text.includes("从没登记过") && !never.text.includes("移除"), JSON.stringify(never));
    assert.ok(gallery(["list"], { extra: another }).stdout.includes("还没有放进侧栏（从没登记过"), "list: never registered, not removed");
    const newSaid = gallery(["new"], { extra: another });
    assert.ok(newSaid.stderr.includes("My documents is not in the sidebar") && !newSaid.stderr.includes("was removed"), said(newSaid));
    // Its registration lost (the registry gone, the mark naming it): not the user's removal either.
    const lost = { GALLERY_DATA_DIR: path.join(base, "data-14b"), GALLERY_DEFAULT_WORKSPACE: path.join(base, "我的文档-14b") };
    assert.equal(gallery(["list"], { extra: lost }).status, 0);
    await fs.rm(path.join(lost.GALLERY_DATA_DIR, "folders.json"));
    const gone = documentsCheck(lost);
    assert.ok(gone.state === "unregistered" && gone.text.includes("不是用户移除的"), JSON.stringify(gone));
    // Refused at the first start: the mark's reason said.
    const refused = { GALLERY_DATA_DIR: path.join(base, "data-14c"), GALLERY_DEFAULT_WORKSPACE: path.join(base, "我的文档-14c") };
    await fs.mkdir(refused.GALLERY_DATA_DIR, { recursive: true });
    await fs.writeFile(path.join(refused.GALLERY_DATA_DIR, "settings.json"), `${JSON.stringify({ gallery: "settings", version: 1, defaultFolder: { root: refused.GALLERY_DEFAULT_WORKSPACE, at: new Date().toISOString(), how: "refused", reason: "overlap" } })}\n`);
    const refusal = documentsCheck(refused);
    assert.ok(refusal.state === "refused" && refusal.reason === "overlap" && refusal.text.includes("它和一个已经添加的文件夹互相包含"), JSON.stringify(refusal));
    // Since 0.5.4 the mark says which of the two is inside the other.
    await fs.writeFile(path.join(refused.GALLERY_DATA_DIR, "settings.json"), `${JSON.stringify({ gallery: "settings", version: 1, defaultFolder: { root: refused.GALLERY_DEFAULT_WORKSPACE, at: new Date().toISOString(), how: "refused", reason: "overlap", other: "inside" } })}\n`);
    assert.ok(documentsCheck(refused).text.includes("它里面有文件夹已经单独添加了"), "which of the two");
  }

  // ---------- gallery sandbox --from ----------
  const source = path.join(base, "来源");
  await fs.mkdir(path.join(source, ".git"), { recursive: true });
  await fs.writeFile(path.join(source, ".git", "HEAD"), "x");
  await fs.writeFile(path.join(source, "笔记.md"), "# 沙盒笔记\n\n沙盒里的字。\n");
  const shell = { ...env, GALLERY_DATA_DIR: path.join(base, "shell-data") };
  sandbox = spawn(process.execPath, [bin, "sandbox", "--name", "cli-unified", "--from", source], { cwd: base, env: shell, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  sandbox.stdout.on("data", (chunk) => (out += chunk));
  sandbox.stderr.on("data", (chunk) => (out += chunk));
  for (const until = Date.now() + 120_000; !/地址：http/.test(out) && Date.now() < until && sandbox.exitCode === null;) await delay(200);
  assert.ok(/地址：http/.test(out) && out.includes("我的文档：") && !out.includes("工作区："), out);
  const boxEnv = { ...shell };
  for (const line of gallery(["sandbox", "env", "cli-unified"], { extra: shell }).stdout.split(/\r?\n/)) {
    const found = /^\$env:(\w+) = '(.*)'$/.exec(line) ?? /^export (\w+)='(.*)'$/.exec(line);
    if (found) boxEnv[found[1]] = found[2].replace(/''/g, "'");
  }
  assert.ok(boxEnv.GALLERY_SANDBOX && !boxEnv.GALLERY_WORKSPACE, "the sandbox's variables: no GALLERY_WORKSPACE");
  const boxHome = boxEnv.GALLERY_DEFAULT_WORKSPACE;
  assert.ok(existsSync(path.join(boxHome, "笔记.md")) && !existsSync(path.join(boxHome, ".git")), "what --from held, .git left out");
  const inBox = (args) => spawnSync(process.execPath, [bin, ...args], { cwd: boxHome, env: boxEnv, encoding: "utf8", timeout: 180_000 });
  const boxNew = inBox(["new", path.join(boxHome, "试试.html"), "试试"]);
  assert.equal(boxNew.status, 0, said(boxNew));
  const boxRead = inBox(["read", path.join(boxHome, "笔记.md")]);
  assert.ok(boxRead.status === 0 && boxRead.stdout.includes("沙盒里的字。"), said(boxRead));
  const boxCheck = inBox(["check", path.join(boxHome, "试试.html"), "--no-look"]);
  assert.equal(boxCheck.status, 0, said(boxCheck));
  const boxList = inBox(["list"]);
  assert.ok(boxList.status === 0 && boxList.stdout.includes(boxHome), said(boxList));
  assert.equal(gallery(["sandbox", "stop", "cli-unified"], { extra: shell }).status, 0);
  assert.ok(!existsSync(path.join(shell.GALLERY_DATA_DIR, "workspace")), "the shell's data folder: no workspace");
  console.log("cli-unified: ok");
} finally {
  if (sandbox && sandbox.exitCode === null) sandbox.kill();
  gallery(["stop"]);
  await stopServers(base);
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
