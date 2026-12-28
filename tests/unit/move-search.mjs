import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away as the process ends)
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startProductionServer } from "../../src/server/production.mjs";
import { addFolder } from "../../src/shared/folders.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { findPreviewServer } from "../../src/shared/preview-server.mjs";

// gallery move, gallery search and gallery notes with no file (0.5.5; docs/folders.md "Files and folders", "Search"): what an Agent
// asked to rename a file, to find a document by what it says and to act on "the 批注" took several steps for. With no server first, then
// through a running one. The routes themselves: tests/unit/folder-files.mjs, folder-index.mjs, folder-review.mjs.

const root = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "move-search-")));
const ROOTS = { GALLERY_DATA_DIR: "data", GALLERY_ASSETS_DIR: "assets", GALLERY_DEFAULT_WORKSPACE: "home" };
const before = Object.fromEntries(Object.keys(ROOTS).map((name) => [name, process.env[name]]));
for (const [name, folder] of Object.entries(ROOTS)) process.env[name] = path.join(root, folder);
await fs.mkdir(process.env.GALLERY_DEFAULT_WORKSPACE, { recursive: true });
const gallery = (...argv) => new Promise((resolve) => execFile(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...argv], { cwd: root, env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_UPDATE_CHECK: "1" }, windowsHide: true }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
const said = (result) => `${result.code}: ${result.stdout}${result.stderr}`;

const notes = path.join(root, "笔记");
const at = (relative) => path.join(notes, ...relative.split("/"));
const read = (relative) => fs.readFile(at(relative), "utf8");
const page = (body) => `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<title>简报</title>\n</head>\n<body>\n<main class="doc-page">\n<header><h1 class="doc-title">简报</h1></header>\n${body}\n</main>\n</body>\n</html>\n`;
await fs.mkdir(at("资料"), { recursive: true });
await fs.mkdir(at("计划"));
await fs.mkdir(path.join(root, "别处"));
await fs.writeFile(at("销售.csv"), "地区,金额\n华南,120\n");
await fs.writeFile(at("说明.md"), "# 说明\n\n数据在 [销售](销售.csv)，还有 [下级](资料/下级.md)。\n");
await fs.writeFile(at("资料/下级.md"), "# 下级\n\n回到 [说明](../说明.md)，表在 [表](../销售.csv)。\n");
await fs.writeFile(at("简报.html"), page('<p>来源 <a href="销售.csv">明细</a>，预算是二十万。</p>'));
await fs.writeFile(at("普通.html"), '<!doctype html><html><head><title>普通</title></head><body><a href="销售.csv">表</a></body></html>\n');
await fs.writeFile(at("计划.md"), "# 计划\n");
await fs.writeFile(at("计划/细节.md"), "# 细节\n");
await fs.writeFile(at("图.png"), "x");
await fs.writeFile(path.join(root, "别处", "a.md"), "# a\n");
const folder = await addFolder(notes);
await addFolder(path.join(root, "别处"));

// ---------- gallery move, with no server ----------
{
  // Into a folder not there yet and renamed at once: the links followed, the plain page's named for the Agent.
  const moved = await gallery("move", at("销售.csv"), at("数据/2026-12-销售.csv"));
  assert.equal(moved.code, 0, said(moved));
  assert.match(moved.stdout, /^移动并改名了：销售\.csv → 数据\/2026-12-销售\.csv（/);
  assert.deepEqual(/^3 篇文档里指向它的链接跟着改了（([^）]*)）；/m.exec(moved.stdout)?.[1].split("、").sort(), ["简报.html", "说明.md", "资料/下级.md"].sort(), moved.stdout);
  assert.match(moved.stdout, /提示：这几个文件里的链接 Gallery 没有改[^\n]*普通\.html/);
  assert.match(await read("说明.md"), /\[销售\]\(数据\/2026-12-销售\.csv\)/);
  assert.match(await read("资料/下级.md"), /\[表\]\(\.\.\/数据\/2026-12-销售\.csv\)/);
  assert.match(await read("简报.html"), /href="数据\/2026-12-销售\.csv"/);
  assert.match(await read("普通.html"), /href="销售\.csv"/, "a plain page is never written");
  // A folder renamed, and what it holds' own links with it.
  const renamed = JSON.parse((await gallery("move", at("资料"), at("参考"), "--json")).stdout);
  assert.deepEqual([renamed.from, renamed.to, renamed.updated, renamed.relinked, renamed.missed], ["资料", "参考", 1, ["说明.md"], []]);
  assert.match(await read("说明.md"), /\(参考\/下级\.md\)/);
  // A name changed in its case alone is a new name.
  assert.equal((await gallery("move", at("简报.html"), at("Brief.html"))).code, 0);
  assert.equal((await gallery("move", at("Brief.html"), at("brief.html"))).code, 0);
  assert.ok(readdirSync(notes).includes("brief.html"), readdirSync(notes).join());
  // Into a folder that is there, its name kept; where it is already: nothing.
  assert.equal((await gallery("move", at("brief.html"), at("参考"))).code, 0);
  assert.match(await read("参考/brief.html"), /href="\.\.\/数据\/2026-12-销售\.csv"/, "its own relative links follow it");
  assert.match((await gallery("move", at("参考/brief.html"), at("参考/"))).stdout, /已经在那里了/);
}
// Refusals: said why, nothing made, nothing moved.
{
  const names = () => readdirSync(notes, { recursive: true }).sort();
  const was = names();
  for (const [from, to, words] of [
    [at("说明.md"), path.join(root, "别处", "说明.md"), /不在同一个侧栏文件夹「笔记」[^\n]*请用户在侧栏里拖过去/],
    [at("说明.md"), at("新/../计划.md"), /已经有 计划\.md 了，不会盖掉它/],
    [at("说明.md"), at("说明.html"), /改名不改格式/],
    [at("图.png"), at("数据/"), /不是 Gallery 当文档列出的文件：用你自己的文件工具移动它/],
    [at("没有.md"), at("x.md"), /没有这个文件/],
    [notes, path.join(root, "别名"), /是侧栏里的一栏，不能移动或改名/],
    [root, path.join(root, "x"), /不在侧栏的文件夹里/],
    // A name no file or folder may have: refused before a folder of the way is made or the file moves (0.5.5: it had moved by then).
    [at("说明.md"), `${notes}${path.sep}多${path.sep}说明?.md`, /没有移动（说明\.md）：「说明\?\.md」：名字里不能有/],
    [at("说明.md"), `${notes}${path.sep}多${path.sep}a|b${path.sep}说明.md`, /「a\|b」：名字里不能有/],
    [at("说明.md"), at("多/node_modules/说明.md"), /叫「node_modules」的文件夹不在侧栏列出的范围里/],
    [at("说明.md"), at("多/.藏/说明.md"), /「\.藏」：名字不能以点开头/],
  ]) {
    const refused = await gallery("move", from, to);
    assert.equal(refused.code, 1, `${from} → ${to}: ${said(refused)}`);
    assert.match(refused.stderr, words);
  }
  const bare = await gallery("move", at("说明.md"), at("归档"));
  assert.equal(bare.code, 2, said(bare));
  assert.match(bare.stderr, /a folder to be made ends with \//);
  assert.equal((await gallery("move", at("说明.md"))).code, 2);
  assert.equal((await gallery("move", at("说明.md"), at("说明二.md"), "--with-folder", "--without-folder")).code, 2);
  assert.deepEqual(names(), was, "nothing made nor moved");
}
// A folder of the document's name that holds others' files (a note beside the code it is about): nothing done, some of them named, the two
// ways to run it again said; then each of them.
{
  await fs.mkdir(at("项目/server"), { recursive: true });
  await fs.writeFile(at("项目/server.md"), "# server\n\n见 [部署](server/部署.md)、[上面](server.md#server)。\n");
  await fs.writeFile(at("项目/server/部署.md"), "# 部署\n");
  await fs.writeFile(at("项目/server/main.ts"), "export {};\n");
  await fs.writeFile(at("项目/server/util.ts"), "export {};\n");
  const names = () => readdirSync(at("项目"), { recursive: true }).map((name) => name.replaceAll("\\", "/")).sort();
  const was = names();
  const asked = await gallery("move", at("项目/server.md"), at("项目/后端.md"));
  assert.deepEqual([asked.code, asked.stdout], [1, ""], said(asked));
  assert.match(asked.stderr, /没有改名（项目\/server\.md）：和它同名的文件夹「server」里除了子页面，还有 2 个别的文件（例如 main\.ts、util\.ts）/);
  assert.match(asked.stderr, /下一步：问用户[^\n]*\n  gallery move [^\n]*后端\.md"? --with-folder [^\n]*\n  gallery move [^\n]*后端\.md"? --without-folder /);
  assert.equal((await gallery("move", at("项目/server.md"), `${at("新的")}${path.sep}`)).code, 1, "a move asks it too");
  assert.deepEqual([names(), existsSync(at("新的"))], [was, false], "nothing done");
  const alone = await gallery("move", at("项目/server.md"), at("项目/后端.md"), "--without-folder", "--json");
  assert.deepEqual([JSON.parse(alone.stdout).to, JSON.parse(alone.stdout).subpages], ["项目/后端.md", false], said(alone));
  assert.deepEqual(names(), ["server", "server/main.ts", "server/util.ts", "server/部署.md", "后端.md"].sort(), "the page alone");
  assert.match(await read("项目/后端.md"), /\(server\/部署\.md\)、\[上面\]\(后端\.md#server\)/, "its link to a heading of its own follows its name, with no folder of its going along");
  assert.equal((await gallery("move", at("项目/后端.md"), at("项目/server.md"))).code, 0);
  const both = await gallery("move", at("项目/server.md"), at("服务/后端.md"), "--with-folder");
  assert.match(both.stdout, /^移动并改名了：项目\/server\.md → 服务\/后端\.md（[^\n]*），子页面的文件夹一起/, said(both));
  assert.ok(existsSync(at("服务/后端/main.ts")) && existsSync(at("服务/后端/部署.md")) && !existsSync(at("项目/server")));
  assert.match(await read("服务/后端.md"), /\(后端\/部署\.md\)、\[上面\]\(后端\.md#server\)/);
}
// Of many documents whose links were written, ten are named, --json has them all.
{
  const many = path.join(root, "别处");
  await fs.writeFile(path.join(many, "目标.md"), "# 目标\n");
  const linking = Array.from({ length: 12 }, (_, index) => `甲${index + 10}.md`);
  for (const name of linking) await fs.writeFile(path.join(many, name), "[目标](目标.md)\n");
  const ten = await gallery("move", path.join(many, "目标.md"), path.join(many, "下面", "目标.md"));
  const named = /^12 篇文档里指向它的链接跟着改了（([^，]*)，还有 2 篇）；/m.exec(ten.stdout)?.[1].split("、") ?? [];
  assert.ok(named.length === 10 && named.every((name) => linking.includes(name)), ten.stdout);
  const back = JSON.parse((await gallery("move", path.join(many, "下面", "目标.md"), path.join(many, "目标二.md"), "--json")).stdout);
  assert.deepEqual([back.updated, back.relinked.sort()], [12, linking]);
}
// Moved and renamed in one: a file of its old name where it goes is in nobody's way; a file of no UTF-8 that links to it is named.
{
  await fs.mkdir(at("周报"));
  await fs.writeFile(at("周报/稿.md"), "# 别的稿\n");
  await fs.writeFile(at("稿.md"), "# 稿\n");
  await fs.writeFile(at("宽字.md"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("[稿](稿.md)\n", "utf16le")]));
  await fs.writeFile(at("坏字.md"), Buffer.concat([Buffer.from("[稿](稿.md) "), Buffer.from([0xc4, 0xe3]), Buffer.from("\n")]));
  await fs.writeFile(at("无关.md"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("稿子还没写\n", "utf16le")]));
  const moved = JSON.parse((await gallery("move", at("稿.md"), at("周报/第一稿.md"), "--json")).stdout);
  assert.deepEqual([moved.to, moved.updated, moved.missed.sort(), moved.partial, moved.reading, moved.unread], ["周报/第一稿.md", 0, ["坏字.md", "宽字.md"], false, false, []]);
  assert.equal(await read("周报/稿.md"), "# 别的稿\n");
}

// Pictures and links a Markdown file writes as HTML (the figure a captioned picture is, an <img> of a width, an <a>): they follow as its
// ![]() does, the note moved or what they lead to, and back again to the byte; one with a bare space in its address, no link, is named.
{
  const folderOf = path.join(root, "别处");
  const put = async (relative, bytes) => {
    await fs.mkdir(path.dirname(path.join(folderOf, relative)), { recursive: true });
    await fs.writeFile(path.join(folderOf, relative), bytes);
  };
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
  const text = "# 图文\r\n\r\n![](R&D/示意.png)\r\n\r\n<figure>\r\n<img src=\"R&amp;D/示意.png\" width=\"300\">\r\n<figcaption>说明</figcaption>\r\n</figure>\r\n\r\n看 <a href=\"会议/12-18 周会.md\">周会</a>，`<img src=\"R&amp;D/示意.png\">`\r\n\r\n<img src=\"../外面/二.png\">\r\n";
  await put("图文.md", text);
  await put("只有图.md", "<img src=\"R&amp;D/示意.png\" width=\"200\">\n");
  await put("R&D/示意.png", png);
  await put("会议/12-18 周会.md", "# 周会\n");
  await put("空格.md", "见 [周会](会议/12-18 周会.md)。\n");
  const now = (relative) => fs.readFile(path.join(folderOf, relative), "utf8");
  const move = (from, to, ...rest) => gallery("move", path.join(folderOf, from), path.join(folderOf, to), ...rest);
  // The note into a folder and back.
  const into = await move("图文.md", "子/图文.md");
  assert.equal(into.code, 0, said(into));
  assert.equal(await now("子/图文.md"), text.replace("](R&D", "](../R&D").replace("\"R&amp;D", "\"../R&amp;D").replace("\"会议/", "\"../会议/"));
  assert.equal((await move("子/图文.md", "图文.md")).code, 0);
  assert.equal(await now("图文.md"), text, "back, byte for byte");
  // The pictures' folder renamed: both notes, one of which names it as HTML alone.
  const renamed = JSON.parse((await move("R&D", "研发", "--json")).stdout);
  assert.deepEqual([renamed.updated, renamed.missed], [2, []]);
  assert.equal(await now("只有图.md"), "<img src=\"研发/示意.png\" width=\"200\">\n");
  assert.equal(await now("图文.md"), text.replace("](R&D", "](研发").replace("\"R&amp;D", "\"研发"));
  // What an <a> leads to renamed: it follows; the address with a bare space is the characters it is, its file named.
  const meeting = await move("会议/12-18 周会.md", "会议/例会.md");
  assert.match(meeting.stdout, /1 篇文档里指向它的链接跟着改了/, said(meeting));
  assert.match(meeting.stdout, /提示：这几个文件里的链接 Gallery 没有改（[^\n]*空格[^\n]*），你来改：空格\.md/);
  assert.deepEqual([(await now("图文.md")).includes("<a href=\"会议/例会.md\">周会</a>"), await now("空格.md")], [true, "见 [周会](会议/12-18 周会.md)。\n"]);
}

// ---------- through a running server ----------
const running = await startProductionServer({ port: 0, web: null, watch: true, signals: false, log: { log() {}, warn() {}, error: console.error } });
try {
  const server = await findPreviewServer();
  assert.ok(server, "the server announced");
  const at127 = `http://127.0.0.1:${running.port}`;
  const locate = (relative) => fetch(`${at127}/~fp-${folder.id.replace(/^fp-/, "")}/__gallery/folder/locate`, { method: "POST", headers: { "Content-Type": "application/json", Origin: at127, "X-Gallery-Token": server.token }, body: JSON.stringify({ path: relative }) }).then((response) => response.json());
  const plan = (await locate("计划.md")).doc.id;
  // A page takes its subpages along, into folders made on the way; the sidebar's tree has it at once.
  const moved = await gallery("move", at("计划.md"), at("归档/2026/方案.md"));
  assert.equal(moved.code, 0, said(moved));
  assert.match(moved.stdout, /子页面的文件夹一起/);
  assert.ok(existsSync(at("归档/2026/方案/细节.md")) && !existsSync(at("计划")));
  assert.equal((await locate("归档/2026/方案.md")).doc.id, plan, "the running folder has it where it went, the same document");

  // A server of 0.5.4, which says nothing of what it knows (its mkdir made 新建文件夹 whatever name it was given, and the command said the
  // file was where it had asked for): stopped at before anything is asked of it.
  {
    const record = path.join(process.env.GALLERY_DATA_DIR, "server.json");
    const text = await fs.readFile(record, "utf8");
    const { knows, ...older } = JSON.parse(text);
    assert.ok(knows.includes("move"));
    await fs.writeFile(record, JSON.stringify(older));
    const was = readdirSync(notes, { recursive: true }).sort();
    try {
      const refused = await gallery("move", at("说明.md"), at("入档/说明.md"));
      assert.deepEqual([refused.code, refused.stdout, refused.stderr], [1, "", `问题：没有移动（说明.md）：端口 ${running.port} 上的 Gallery 服务是旧版本，做不了这件事：先运行 gallery stop，再运行这条命令\n`]);
    } finally {
      await fs.writeFile(record, text);
    }
    assert.deepEqual(readdirSync(notes, { recursive: true }).sort(), was, "nothing made nor moved");
  }

  // gallery search: names, titles and text; the lines it is in; none; no words.
  const text = JSON.parse((await gallery("search", "预算", "--json")).stdout);
  assert.deepEqual([text.documents.map(({ file, count, inTitle }) => [path.basename(file), count, inTitle]), text.whole], [[["brief.html", 1, false]], true]);
  assert.match(text.documents[0].lines[0], /预算是二十万/);
  const name = await gallery("search", "2026-12-销售");
  assert.match(name.stdout, /2026-12-销售\.csv：名字或标题里有/, said(name));
  const none = await gallery("search", "没有这几个字");
  assert.deepEqual([none.code, /没有哪一篇的名字、标题或正文有「没有这几个字」/.test(none.stdout)], [0, true]);
  assert.equal((await gallery("search")).code, 2);
  assert.match((await gallery("list", "预算")).stdout, /这里只比对路径：找正文用 gallery search 预算/);

  // gallery notes with no file: none; the only document's at once; several, the newest first.
  assert.match((await gallery("notes")).stdout, /没有哪一篇文档有未处理的批注/);
  const note = async (relative, words, day, status = "open") => {
    const kept = path.join(process.env.GALLERY_DATA_DIR, "documents", (await locate(relative)).doc.id);
    await fs.mkdir(kept, { recursive: true });
    const when = `2026-12-${day}T09:00:00.000Z`;
    await fs.writeFile(path.join(kept, "annotations.json"), JSON.stringify({ v: 1, items: [{ id: `n${day}aaaaa`, created: when, updated: when, text: "改短一点", anchor: { kind: "text", blocks: [], quote: words, prefix: "", suffix: "" }, status }] }));
  };
  await note("说明.md", "数据在", "01");
  await note("归档/2026/方案.md", "计划", "02", "resolved");
  const only = await gallery("notes");
  assert.match(only.stdout, /n01aaaaa/, said(only));
  assert.match(only.stdout, /改短一点/);
  await note("参考/brief.html", "预算是二十万", "03");
  const several = await gallery("notes");
  assert.match(several.stdout, /^有未处理的批注的 2 篇（gallery notes <文件> 列出一篇的）：\n[^\n]*brief\.html：1 条\n[^\n]*说明\.md：1 条\n$/, said(several));
  assert.deepEqual(JSON.parse((await gallery("notes", "--json")).stdout).documents.map(({ file, open }) => [path.relative(notes, file), open]), [[path.join("参考", "brief.html"), 1], ["说明.md", 1]]);
  assert.equal((await gallery("notes", "--all")).code, 2);
} finally {
  await running.close();
}

// ---------- a folder still being read ----------
// Its levels held back in a server of its own (GALLERY_TEST_SCAN_HOLD): the command waits some seconds, then goes ahead, says that not all of
// it was read and which old name to look for, and never that nothing links to it.
{
  const large = path.join(root, "很大");
  await fs.mkdir(path.join(large, "深", "更深"), { recursive: true });
  for (const name of ["目标", "另一个"]) await fs.writeFile(path.join(large, `${name}.md`), `# ${name}\n`);
  await fs.writeFile(path.join(large, "深", "更深", "引用.md"), "[去](../../目标.md)\n");
  await addFolder(large);
  const held = spawn(process.execPath, ["--input-type=module", "-e", `const { startProductionServer } = await import(${JSON.stringify(pathToFileURL(path.join(projectRoot, "src", "server", "production.mjs")).href)});
await startProductionServer({ port: 0, web: null, watch: true, signals: false, log: { log() {}, warn() {}, error: console.error } });
console.log("ready");`], { env: { ...process.env, GALLERY_TEST_SCAN_HOLD: "120000" }, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  try {
    await new Promise((resolve, reject) => { held.stdout.once("data", resolve); held.once("exit", () => reject(new Error("the held server ended"))); });
    const [words, json] = await Promise.all([gallery("move", path.join(large, "目标.md"), path.join(large, "新目标.md")), gallery("move", path.join(large, "另一个.md"), path.join(large, "第二个.md"), "--json")]);
    assert.equal(words.code, 0, said(words));
    assert.match(words.stdout, /读到的文档里没有链接到它的/);
    assert.doesNotMatch(words.stdout, /没有别的文档链接到它/);
    assert.match(words.stdout, /提示：这个文件夹还没有读完[^\n]*找旧名字「目标」（地址里也可能写成 %E7%9B%AE%E6%A0%87）/);
    const answer = JSON.parse(json.stdout);
    assert.deepEqual([answer.from, answer.to, answer.updated, answer.partial, answer.reading, answer.unread], ["另一个.md", "第二个.md", 0, true, true, []]);
  } finally {
    const ended = new Promise((resolve) => held.once("exit", resolve));
    held.kill();
    await ended;
  }
}
for (const [name, value] of Object.entries(before)) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

console.log("Checked gallery move, gallery search and gallery notes with no file: a file, a folder and a page with its subpages renamed and moved with the links to them, with no server and through a running one, each refusal with nothing changed (a name that is none, a folder of others' files asked about, a server of an older Gallery), a folder not read whole said to be; words found in names, titles and text; the documents with open annotations.");
