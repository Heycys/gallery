import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listVersionsIn } from "../../src/editor/history.mjs";

// A blind test of the skill found (docs/folders.md "History"): a document only an Agent's commands ever
// touched, no page of it opened (a cloud sandbox opens none), keeps its versions all the same, so that the skill's word holds
// (gallery read the file first: what gallery revert takes back). Every command naming one file (gallery
// new, open, read, check, notes, set, revert) takes it as its page's first serving does (src/cli/markdown-edits.mjs keepFile, the
// folder runtime's POST /__gallery/folder/keep); listing does not. Each with its own data folder, 我的文档, ~/.gallery and system
// trash in a temporary folder:
//   - the blind test's repro, the server running (gallery new starts it): gallery new, the Agent writes the file, gallery check, the
//     Agent writes it again, gallery revert takes the second write back, the file the first's to the byte; gallery history lists the
//     starter as the first version;
//   - a plain page through gallery notes, then changed: gallery history --restore of the version it kept brings the file back;
//   - a Markdown file through gallery check with no server (GALLERY_NO_PREVIEW: the light mount's runtime), then changed: gallery
//     revert takes it back;
//   - gallery revert of a document Gallery kept no other version of: says it cannot, why, and names no gallery history (which lists
//     only what the file is now); the next change after it is taken back;
//   - a file in the folder no command named keeps none (gallery list reads it, keeps nothing);
//   - a file the sidebar does not list (in none of its folders, or left out of one) is not kept by gallery read, which says so and
//     names gallery open --no-browser: after that the Agent's change is taken back;
//   - the review of G10's mid 1: a Gallery document half written as gallery check names it (no server) is not waited for (it
//     waited 10 s, settle.mjs WAIT) and the half file is kept as no version; a Markdown file of the user's of one heading alone,
//     filled by the Agent, is under review and taken back (a heading alone was taken for a new document's starter); gallery new's
//     Markdown `# title` is a starter by its first take (changes.mjs `starter`): its first fill is no change under review, its next is.

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(repo, "src", "cli", "bin.mjs");
const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-agent-versions-")));
const data = path.join(base, "data");
const temp = path.join(base, "tmp");
const project = path.join(base, "project");
await fs.mkdir(temp, { recursive: true });
await fs.mkdir(path.join(project, "docs"), { recursive: true });
const [low] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4400]).slice(1).map(Number);
const env = {
  ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: path.join(base, "我的文档"), GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_SYSTEM_TRASH: path.join(base, "trash"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_PORT: String(low + 33), TMPDIR: temp, TEMP: temp, TMP: temp,
};
for (const name of ["GALLERY_SANDBOX", "GALLERY_NO_PREVIEW", "GALLERY_UNIFIED", "GALLERY_WORKSPACE"]) delete env[name];
const gallery = (args, extra = {}) => spawnSync(process.execPath, [bin, ...args], { cwd: project, env: { ...env, ...extra }, encoding: "utf8", timeout: 180_000 });
const offline = { GALLERY_NO_PREVIEW: "1" };
const said = (result) => `exit ${result.status}\n${result.stdout}${result.stderr}`;
const fileIdOf = async (relative) => {
  const listed = gallery(["list", "--folder", project, "--json"]);
  const found = JSON.parse(listed.stdout || "{}").folders?.[0]?.documents?.find((doc) => doc.path === relative);
  assert.ok(found?.doc, `${relative} listed: ${said(listed)}`);
  return found.doc;
};
const versionsOf = async (relative) => listVersionsIn(path.join(data, "documents", await fileIdOf(relative), "history"));

try {
  const added = gallery(["folder", "add", project]);
  assert.equal(added.status, 0, said(added));

  // ---------- a Markdown file, no server: gallery check, then the Agent's change taken back by gallery revert ----------
  const md = path.join(project, "docs", "b.md");
  const mdFirst = "# 乙\n\n第一版的一段。\n";
  await fs.writeFile(md, mdFirst);
  let result = gallery(["check", "docs/b.md"], offline);
  assert.equal(result.status, 0, said(result));
  await fs.writeFile(md, "# 乙\n\n第二版改了这一段。\n\n又加了一段。\n");
  result = gallery(["revert", "docs/b.md"], offline);
  assert.equal(result.status, 0, `the Markdown file's change taken back with no server: ${said(result)}`);
  assert.match(result.stdout, /^撤回了 docs[\\/]b\.md 的外部修改/m, said(result));
  assert.equal(await fs.readFile(md, "utf8"), mdFirst, "the Markdown file as it was, to the byte");

  // ---------- a Gallery document half written as gallery check names it, no server: not waited for, nothing of it kept ----------
  result = gallery(["new", "docs/h.html", "半"], offline);
  assert.equal(result.status, 0, said(result));
  const held = path.join(project, "docs", "h.html");
  const whole = (await fs.readFile(held, "utf8")).replace("<p></p>", "<p>一段。</p>");
  await fs.writeFile(held, whole);
  let started = Date.now();
  result = gallery(["check", "docs/h.html"], offline);
  const wholeMs = Date.now() - started;
  assert.equal(result.status, 0, said(result));
  await fs.writeFile(held, whole.replace("<p>一段。</p>", "<div class=\"wrap\"><p>一段。</p>")); // its </div> not written yet
  started = Date.now();
  result = gallery(["check", "docs/h.html"], offline);
  const halfMs = Date.now() - started;
  assert.ok(halfMs < wholeMs + 5000, `gallery check of a half-written file not waiting for it: ${halfMs} ms, ${wholeMs} ms whole`);
  const heldKept = await listVersionsIn(path.join(data, "documents", await fileIdOf("docs/h.html"), "history"), { text: true });
  assert.ok(heldKept.length >= 1 && heldKept.every((version) => !version.text.includes("class=\"wrap\"")), `the half file kept as no version: ${heldKept.map((version) => version.text.length)}`);

  // ---------- a Markdown file of the user's of one heading alone, filled by the Agent: under review, taken back ----------
  const heading = path.join(project, "docs", "heading.md");
  await fs.writeFile(heading, "# 只有标题\n");
  result = gallery(["read", "docs/heading.md"], offline);
  assert.equal(result.status, 0, said(result));
  await fs.writeFile(heading, "# 只有标题\n\nAgent 填的一整段。\n");
  result = gallery(["revert", "docs/heading.md"], offline);
  assert.equal(result.status, 0, `a heading alone of the user's is no starter: the Agent's fill under review, taken back: ${said(result)}`);
  assert.equal(await fs.readFile(heading, "utf8"), "# 只有标题\n", "the user's heading alone, to the byte");

  // ---------- the blind test's repro: gallery new, the Agent writes, gallery check, the Agent writes again, gallery revert ----------
  result = gallery(["new", "docs/a.html", "甲"]);
  assert.equal(result.status, 0, said(result));
  assert.match(result.stdout, /^新建了 Gallery 文档：/m, said(result));
  const file = path.join(project, "docs", "a.html");
  const starter = await fs.readFile(file, "utf8");
  assert.match(starter, /<p><\/p>/, "the starter's empty paragraph");
  let kept = await versionsOf("docs/a.html");
  assert.equal(kept.length, 1, `gallery new keeps its starter as the first version: ${JSON.stringify(kept)}`);
  const first = starter.replace("<p></p>", "<p>第一版。</p>");
  await fs.writeFile(file, first);
  result = gallery(["check", "docs/a.html"]);
  assert.equal(result.status, 0, said(result));
  await fs.writeFile(file, first.replace("<p>第一版。</p>", "<p>第二版。</p>"));
  result = gallery(["revert", "docs/a.html"]);
  assert.equal(result.status, 0, `the Agent's second write taken back: ${said(result)}`);
  assert.match(result.stdout, /^撤回了 docs[\\/]a\.html 的外部修改/m, said(result));
  assert.equal(await fs.readFile(file, "utf8"), first, "the file as the first write left it, to the byte");
  result = gallery(["history", "docs/a.html"]);
  assert.equal(result.status, 0, said(result));
  assert.match(result.stdout, /最早的样子$/m, `the starter listed as the first version: ${result.stdout}`);
  assert.ok(!/还没有存下的版本/.test(result.stdout), result.stdout);

  // ---------- gallery new's Markdown: its `# title` a starter, the Agent's first fill no change under review, its next one is ----------
  result = gallery(["new", "docs/d.md", "丁"]);
  assert.equal(result.status, 0, said(result));
  const made = path.join(project, "docs", "d.md");
  assert.equal(await fs.readFile(made, "utf8"), "# 丁\n", "gallery new's Markdown starter");
  const filled = "# 丁\n\nAgent 第一次写的一段。\n";
  await fs.writeFile(made, filled);
  result = gallery(["check", "docs/d.md"]);
  assert.equal(result.status, 0, said(result));
  result = gallery(["revert", "docs/d.md"]);
  assert.equal(result.status, 1, `the starter's first fill is no change under review: ${said(result)}`);
  assert.match(result.stderr, /^问题：docs[\\/]d\.md 没有待审阅的外部修改/m, said(result));
  assert.equal(await fs.readFile(made, "utf8"), filled, "nothing written");
  await fs.writeFile(made, filled.replace("第一次写的一段", "第二次改过的一段"));
  result = gallery(["revert", "docs/d.md"]);
  assert.equal(result.status, 0, `the Agent's next write taken back: ${said(result)}`);
  assert.equal(await fs.readFile(made, "utf8"), filled, "the file as the first fill left it, to the byte");

  // ---------- a plain page: gallery notes, then the Agent's change, gallery history --restore ----------
  const web = path.join(project, "docs", "report.html");
  const page = "<!doctype html>\n<html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>报告</title></head>\n<body><h1>报告</h1><p>Beta 版的销售额。</p></body></html>\n";
  await fs.writeFile(web, page);
  result = gallery(["notes", "docs/report.html"]);
  assert.equal(result.status, 0, said(result));
  await fs.writeFile(web, page.replace("Beta 版的销售额。", "正式版的销售额，预计第四季度继续增长。"));
  kept = await versionsOf("docs/report.html");
  const before = kept.find((version) => version.version !== kept.at(-1)?.version) ?? kept[0];
  assert.ok(kept.length >= 1, `the plain page kept as gallery notes named it: ${JSON.stringify(kept)}`);
  result = gallery(["history", "docs/report.html", "--restore", before.version.slice(0, 8)]);
  assert.equal(result.status, 0, said(result));
  assert.equal(await fs.readFile(web, "utf8"), page, "the plain page as it was before the change, to the byte");

  // ---------- gallery revert of a document Gallery kept no other version of: no dead end ----------
  const fresh = path.join(project, "docs", "c.html");
  await fs.writeFile(fresh, first.replace("第一版。", "丙的一段。"));
  result = gallery(["list", "--folder", project]);
  assert.equal(result.status, 0, said(result));
  assert.deepEqual(await versionsOf("docs/c.html"), [], "listed, never kept (gallery list keeps nothing)");
  result = gallery(["revert", "docs/c.html"]);
  assert.equal(result.status, 1, said(result));
  assert.match(result.stderr, /^问题：docs[\\/]c\.html 没有待审阅的外部修改，Gallery 存下的版本也都是它现在的样子：.*撤不回。什么也没写。$/m, said(result));
  assert.match(result.stderr, /^下一步：要改回去，就照用户要的样子用文件工具改，改完运行 gallery check .*c\.html。从现在起它的版本都存着，以后的修改 gallery revert 撤得回。$/m, said(result));
  assert.ok(!/gallery history/.test(result.stderr), `no gallery history offered (it lists only what the file is now): ${result.stderr}`);
  const third = await fs.readFile(fresh, "utf8");
  await fs.writeFile(fresh, third.replace("丙的一段。", "丙改过的一段。"));
  result = gallery(["revert", "docs/c.html"]);
  assert.equal(result.status, 0, `from then on taken back: ${said(result)}`);
  assert.equal(await fs.readFile(fresh, "utf8"), third, "as it was when gallery revert first named it");
  // With a version other than the file now and nothing under review: gallery history is the way back, as before.
  result = gallery(["revert", "docs/c.html"]);
  assert.equal(result.status, 1, said(result));
  assert.match(result.stderr, /^下一步：要回到更早的样子，运行 gallery history /m, said(result));

  // ---------- a file the sidebar does not list: gallery read keeps none and says so, gallery open --no-browser keeps it ----------
  const away = path.join(base, "别处");
  await fs.mkdir(path.join(project, ".hidden"), { recursive: true });
  await fs.mkdir(away, { recursive: true });
  for (const [file, was, now] of [
    [path.join(away, "文档.html"), first, first.replace("第一版。", "改过的。")],
    [path.join(away, "设置.json"), '{ "a": 1 }\n', '{ "a": 2 }\n'],
    [path.join(project, ".hidden", "e.md"), "# 戊\n\n第一版。\n", "# 戊\n\n改过的。\n"],
  ]) {
    await fs.writeFile(file, was);
    result = gallery(["read", file]);
    assert.equal(result.status, 0, said(result));
    assert.match(result.stdout + result.stderr, /也没有存它的版本：改了以后要能退回去，就在改之前运行 gallery open \S+ --no-browser/, said(result));
    if (file.endsWith(".json")) assert.equal(result.stdout, was, "a text file's words alone on stdout");
    result = gallery(["open", file, "--no-browser"]);
    assert.equal(result.status, 0, said(result));
    result = gallery(["read", file]);
    assert.ok(!(result.stdout + result.stderr).includes("没有存它的版本"), `kept from then on: ${said(result)}`);
    await fs.writeFile(file, now);
    if (file.endsWith(".json")) {
      const oldest = JSON.parse(gallery(["history", file, "--json"]).stdout).versions.at(-1);
      result = gallery(["history", file, "--restore", oldest.short]);
    } else result = gallery(["revert", file]);
    assert.equal(result.status, 0, said(result));
    assert.equal(await fs.readFile(file, "utf8"), was, `${path.basename(file)} as it was, to the byte`);
  }
} finally {
  gallery(["stop"]);
  await fs.rm(base, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
console.log("Checked a document only an Agent's commands touched: gallery new keeps its starter, gallery check, notes and revert keep what the file holds, so that the Agent's next change is taken back (gallery revert of a Gallery document with the server running and of a Markdown file with none, gallery history --restore of a plain page), to the byte; gallery revert of one with no other version says it cannot and names no gallery history; a file only listed keeps none; a half-written file is not waited for nor kept; a user's heading-alone Markdown filled is under review, gallery new's Markdown starter's first fill is not.");
