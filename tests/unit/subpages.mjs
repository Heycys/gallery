import { galleryText, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// Subpages, S1 of the plan (docs/folders.md "Subpages"): the one rule that tells a page and the folder beside it of its name
// (src/shared/subpages.mjs: which pages, the names compared as the disk compares them, one page of a name alone, the folders that
// are no page's), the tree's answer (a page's row `kids`, the folder's `paired`, both left where they are: the sidebar unchanged),
// the folder's settings `subpages` (off: no pair; written only as false), and a card's 设置…'s list of documents
// (src/editor/page/board/settings.mjs folderDocuments: a subpage listed once, none left out).

const { PAGE_FORMATS, PROJECT_NAMES, folderFactsRefusal, folderNameRefusal, isPageFormat, pageStem, pairCandidates, pairLevel, subpageKey } = await import("../../src/shared/subpages.mjs");
const { VERSION_STORES } = await import("../../src/server/folder-scan.mjs");
const { folderDocuments } = await import("../../src/editor/page/board/settings.mjs");

// ---------- the rule, pure ----------
{
  assert.deepEqual([...PROJECT_NAMES].sort(), [...VERSION_STORES].sort(), "a project's marks are the scan's version stores");
  assert.deepEqual([...PAGE_FORMATS], ["gallery-html", "markdown"]);
  assert.ok(isPageFormat("markdown") && isPageFormat("gallery-html") && !isPageFormat("web-html") && !isPageFormat("gallery-legacy") && !isPageFormat("csv"));

  // The stem: the name without its format's extension, any case.
  assert.equal(pageStem("方案.html", "gallery-html"), "方案");
  assert.equal(pageStem("方案.htm", "gallery-html"), "方案");
  assert.equal(pageStem("笔记.MD", "markdown"), "笔记");
  assert.equal(pageStem("a.b.markdown", "markdown"), "a.b");
  assert.equal(pageStem(".md", "markdown"), null, "nothing before the extension");
  assert.equal(pageStem("about.html", "web-html"), null, "a plain page has no subpages");
  assert.equal(pageStem("数据.csv", "csv"), null);
  assert.equal(pageStem("周报", "gallery-legacy"), null, "an old Gallery document has none");
  assert.equal(pageStem("笔记.txt", "markdown"), null, "no extension of its format");

  // Names as the disk compares them.
  assert.equal(subpageKey("Plan", "win32"), subpageKey("plan", "win32"));
  assert.equal(subpageKey("Plan", "darwin"), subpageKey("plan", "darwin"));
  assert.notEqual(subpageKey("Plan", "linux"), subpageKey("plan", "linux"));
  assert.equal(subpageKey("café", "linux"), subpageKey("café", "linux"), "NFC everywhere");

  // A name no folder of a page's may have.
  const refusals = [["", "empty"], ["a:b", "illegal"], ["a/b", "illegal"], [".草稿", "dot"], ["方案.", "end"], ["方案 ", "end"], ["CON", "reserved"], ["nul.txt", "reserved"], ["Com3", "reserved"], ["assets", "assets"], ["Assets", "assets"], ["长".repeat(81), "long"]];
  for (const [stem, why] of refusals) assert.equal(folderNameRefusal(stem), why, JSON.stringify(stem));
  assert.equal(folderNameRefusal("长".repeat(80)), null, "240 bytes: a name still");
  assert.equal(folderNameRefusal("方案"), null);
  assert.equal(folderNameRefusal("build", { passed: (relative) => relative === "build" }), "passed", "what the column passes over");
  assert.equal(folderNameRefusal("b", { dir: "a", passed: (relative) => relative === "a/b" }), "passed", "asked by its path");

  // The facts of a folder: what the disk says.
  assert.equal(folderFactsRefusal(null), "missing");
  assert.equal(folderFactsRefusal({ link: true, names: [] }), "link");
  assert.equal(folderFactsRefusal({ names: [], unread: true }), "unread");
  assert.equal(folderFactsRefusal({ names: ["doc.html", "doc.json"], legacy: true }), "legacy");
  for (const name of [".git", ".HG", ".svn"]) assert.equal(folderFactsRefusal({ names: ["README.md", name] }), "project", name);
  assert.equal(folderFactsRefusal({ names: ["Gallery.JSON", "a"] }), "workspace");
  assert.equal(folderFactsRefusal({ names: ["调研.md", "assets", ".DS_Store", "图.png"] }), null);
  assert.equal(folderFactsRefusal({ names: [] }), null, "an empty folder is a page's");

  // A level by the names.
  const doc = (name, format, id = name) => ({ id, name, path: name, format });
  const folder = (name) => ({ name, path: name, count: 1 });
  const pairsOf = (level) => pairCandidates({ platform: "linux", ...level }).map(({ doc: page, folder: dir }) => [page.id, dir.path]);
  assert.deepEqual(pairsOf({ documents: [doc("方案.md", "markdown")], folders: [folder("方案")] }), [["方案.md", "方案"]]);
  assert.deepEqual(pairsOf({ documents: [doc("方案.html", "gallery-html")], folders: [folder("方案"), folder("别的")] }), [["方案.html", "方案"]]);
  assert.deepEqual(pairCandidates({ platform: "win32", documents: [doc("Plan.md", "markdown")], folders: [folder("plan")] }).length, 1, "no case on Windows");
  assert.deepEqual(pairCandidates({ platform: "darwin", documents: [doc("plan.md", "markdown")], folders: [folder("PLAN")] }).length, 1, "nor on macOS");
  assert.deepEqual(pairsOf({ documents: [doc("Plan.md", "markdown")], folders: [folder("plan")] }), [], "Linux tells the cases apart");
  assert.deepEqual(pairsOf({ documents: [doc("café.md", "markdown")], folders: [folder("café")] }), [["café.md", "café"]], "NFD beside NFC");
  assert.deepEqual(pairsOf({ documents: [doc("方案.md", "markdown"), doc("方案.html", "gallery-html")], folders: [folder("方案")] }), [], "two pages of the name: neither");
  assert.deepEqual(pairsOf({ documents: [doc("方案.md", "markdown"), doc("方案.markdown", "markdown")], folders: [folder("方案")] }), [], "a .md and a .markdown: neither");
  assert.deepEqual(pairCandidates({ platform: "win32", documents: [doc("方案.md", "markdown"), doc("方案.HTML", "gallery-html")], folders: [folder("方案")] }), [], "in any case");
  assert.deepEqual(pairsOf({ documents: [doc("方案.md", "markdown"), doc("方案.csv", "csv")], folders: [folder("方案")] }), [["方案.md", "方案"]], "a data file of the name is no page");
  assert.deepEqual(pairsOf({ documents: [doc("about.html", "web-html"), doc("数据.csv", "csv"), doc("表.xlsx", "xlsx"), doc("记.txt", "text")], folders: [folder("about"), folder("数据"), folder("表"), folder("记")] }), [], "no page, no subpages");
  assert.deepEqual(pairsOf({ documents: [doc("assets.md", "markdown"), doc("Assets.html", "gallery-html")], folders: [folder("assets"), folder("Assets")] }), [], "an attachments' folder");
  assert.deepEqual(pairsOf({ documents: [doc("媒体.md", "markdown")], folders: [folder("媒体")], attachments: ["媒体"] }), [], "where the settings put pictures");
  assert.deepEqual(pairsOf({ dir: "a", documents: [{ id: "x", name: "媒体.md", path: "a/媒体.md", format: "markdown" }], folders: [{ name: "媒体", path: "a/媒体" }], attachments: ["a/媒体"] }), [], "by its path, below the root");
  assert.deepEqual(pairsOf({ documents: [doc("build.md", "markdown")], folders: [folder("build")], passed: (relative) => relative === "build" }), [], "what the column passes over");
  assert.deepEqual(pairsOf({ documents: [doc(".x.md", "markdown")], folders: [folder(".x")] }), [], "a dot name");
  assert.deepEqual(pairsOf({ documents: [doc("a..md", "markdown")], folders: [folder("a.")] }), [], "a name no folder may have");
  assert.deepEqual(pairsOf({ documents: [doc("方案.md", "markdown")], folders: [folder("方案")], on: false }), [], "同名文件夹作为子页面 off");
  assert.deepEqual(pairsOf({ documents: [doc("方案.md", "markdown")], folders: [] }), [], "a page alone");
  assert.deepEqual(pairsOf({ documents: [], folders: [folder("方案")] }), [], "a folder alone");
  // The facts after the names: one folder of a project's, one a page's.
  const level = { platform: "linux", documents: [doc("项目.md", "markdown"), doc("方案.md", "markdown")], folders: [folder("项目"), folder("方案")] };
  const read = { 项目: { names: [".git", "README.md"] }, 方案: { names: ["调研.md"] } };
  assert.deepEqual(pairLevel({ ...level, facts: (relative) => read[relative] ?? null }).map(({ folder: dir }) => dir.path), ["方案"]);
  assert.deepEqual(pairLevel(level).length, 2, "no facts: by the names alone");
  assert.deepEqual(pairLevel({ ...level, facts: () => null }), [], "nothing there: none");
}

// ---------- the tree (a folder's runtime) ----------
const trees = [];
const html = (title) => galleryText(title);
const legacyPage = '<!doctype html><html><head><meta charset="utf-8"><title>旧</title></head><body><main class="doc-page"><p>旧的</p></main></body></html>';
const at = await openFolder({
  onTree: () => trees.push(Date.now()),
  files: {
    "方案.md": "# 方案\n", "方案/调研.md": "# 调研\n",
    "计划.html": await html("计划"), "计划/子.md": "子\n", "计划/孙.md": "孙\n", "计划/孙/深.html": await html("深"), "计划/assets/a.png": "png",
    "双.md": "a\n", "双.markdown": "b\n", "双/x.md": "x\n",
    "about.html": "<!doctype html><html><head><title>about</title></head><body><p>about</p></body></html>", "about/x.md": "x\n",
    "数据.csv": "a,b\n1,2\n", "数据/x.md": "x\n",
    "assets.md": "a\n", "assets/x.md": "x\n",
    "build.md": "b\n", "build/x.md": "x\n",
    "项目.md": "p\n", "项目/README.md": "r\n", "项目/.git/HEAD": "ref: refs/heads/main\n",
    "旧.md": "o\n", "旧/doc.html": legacyPage, "旧/doc.json": "{}\n",
    "ws.md": "w\n", "ws/gallery.json": "{}\n", "ws/a.md": "a\n",
    "图.md": "i\n", "图/a.png": "png",
    "媒体.md": "m\n", "媒体/x.md": "x\n",
    "Plan.md": "P\n", "plan/x.md": "x\n",
    "别的/x.md": "x\n",
  },
});
const level = async (dir) => {
  const answer = await at.get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body;
};
const rowOf = (body, name) => body.documents.find((doc) => doc.name === name);
const folderOf = (body, name) => body.folders.find((each) => each.name === name);
const kidsAt = (body) => Object.fromEntries(body.documents.filter((doc) => doc.kids).map((doc) => [doc.name, doc.kids]));
const pairedAt = (body) => body.folders.filter((each) => each.paired).map((each) => each.name).sort();
const foldCase = process.platform === "win32" || process.platform === "darwin";
try {
  await fs.mkdir(path.join(at.root, "空"), { recursive: true });
  await fs.writeFile(path.join(at.root, "空.md"), "e\n");
  await at.runtime.refresh();
  let top = await level("");
  assert.deepEqual(kidsAt(top), { "方案.md": { dir: "方案", count: 1 }, "计划.html": { dir: "计划", count: 3 }, "媒体.md": { dir: "媒体", count: 1 }, ...(foldCase ? { "Plan.md": { dir: "plan", count: 1 } } : {}) }, JSON.stringify(top));
  assert.deepEqual(pairedAt(top), ["方案", "计划", "媒体", ...(foldCase ? ["plan"] : [])].sort(), JSON.stringify(top.folders));
  // Nothing taken away: the folder stays among the folders, the page among the documents (the sidebar as it was, S3 hides it).
  for (const name of ["方案", "计划", "双", "about", "数据", "项目", "媒体", "别的"]) assert.ok(folderOf(top, name), `${name}/ still listed`);
  for (const name of ["方案.md", "计划.html", "双.md", "双.markdown", "about.html", "数据.csv", "项目.md", "旧.md", "空.md", "图.md"]) assert.ok(rowOf(top, name), `${name} still listed`);
  assert.equal(rowOf(top, "计划.html").format, "gallery-html");
  // None of those that are no pair.
  for (const name of ["双.md", "双.markdown", "about.html", "数据.csv", "assets.md", "build.md", "项目.md", "旧.md", "ws.md", "图.md", "空.md"]) assert.equal(rowOf(top, name)?.kids, undefined, `${name}: no kids`);
  assert.ok(!folderOf(top, "build") && !folderOf(top, "ws") && !folderOf(top, "图") && !folderOf(top, "空"), "folders the column does not list have no pair to be");
  assert.ok(rowOf(top, "旧"), "the old Gallery document listed as one document");
  // A level below: its own pairs, the attachments' assets/ none.
  const plan = await level("计划");
  assert.deepEqual(kidsAt(plan), { "孙.md": { dir: "计划/孙", count: 1 } });
  assert.deepEqual(pairedAt(plan), ["孙"]);
  assert.equal((await level("方案")).documents[0].name, "调研.md", "the folder's level reads as ever");
  // 移动到…'s list (folder/dirs, S3): a paired folder said as its page (its id, name, format), the rest no page's.
  const dirs = await at.get("/__gallery/folder/dirs");
  assert.equal(dirs.status, 200, JSON.stringify(dirs.body));
  const pages = dirs.body.pages ?? {};
  assert.deepEqual([pages["方案"]?.name, pages["方案"]?.format, pages["方案"]?.id], ["方案.md", "markdown", rowOf(top, "方案.md").id], JSON.stringify(pages));
  assert.deepEqual([pages["计划"]?.name, pages["计划"]?.format, pages["计划/孙"]?.name], ["计划.html", "gallery-html", "孙.md"], JSON.stringify(pages));
  for (const dir of ["双", "about", "数据", "项目", "别的"]) assert.equal(pages[dir], undefined, `${dir}/: no page's`);
  // In the sidebar's order (sub-tree's check): a level's folders shown as folders first, then the paired ones where their pages
  // stand among its documents (Latin names before Han ones, as the tree sorts them); each folder's own right under it.
  const rootDirs = dirs.body.dirs.filter((dir) => !dir.includes("/"));
  const drawn = [...top.folders.filter((each) => !each.paired).map((each) => each.path), ...top.documents.filter((each) => each.kids).map((each) => each.kids.dir)];
  // (0.5.5: 图/ holds a picture alone, which the column lists too; its page 图.md stands after 媒体.md)
  assert.deepEqual(rootDirs, [...drawn, "图"], JSON.stringify({ dirs: dirs.body.dirs, drawn }));
  assert.equal(pages["图"]?.name, "图.md", "a folder of pictures beside its page is said as that page too");
  const planAt = dirs.body.dirs.indexOf("计划");
  const grandAt = dirs.body.dirs.indexOf("计划/孙");
  assert.ok(planAt >= 0 && grandAt > planAt && dirs.body.dirs.slice(planAt + 1, grandAt).every((dir) => dir.startsWith("计划/")), `a folder's own right under it: ${JSON.stringify(dirs.body.dirs)}`);

  // Where the settings put pictures: no page's.
  assert.equal((await at.post("/__gallery/folder/settings", { attachments: "媒体" })).status, 200);
  assert.equal(rowOf(await level(""), "媒体.md").kids, undefined, "the attachments' place");
  await at.post("/__gallery/folder/settings", { attachments: "" });
  assert.deepEqual(rowOf(await level(""), "媒体.md").kids, { dir: "媒体", count: 1 }, "an attachments' place no longer: a page's");

  // A folder Gallery made, nothing in it yet: a pair of count 0.
  await fs.writeFile(path.join(at.root, "草稿.md"), "d\n");
  await at.runtime.refresh();
  const made = await at.post("/__gallery/folder/mkdir", { dir: "" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal((await at.post("/__gallery/folder/rename", { dir: made.body.dir, name: "草稿" })).status, 200);
  top = await level("");
  assert.deepEqual(rowOf(top, "草稿.md").kids, { dir: "草稿", count: 0 }, JSON.stringify(top.folders));
  assert.equal(folderOf(top, "草稿").paired, true);
  // A folder made in it (the page's ＋ › 新建文件夹, S3): still count 0, its `folders` says the one (the sidebar's arrow opens it).
  const inner = await at.post("/__gallery/folder/mkdir", { dir: "草稿" });
  assert.equal(inner.status, 200, JSON.stringify(inner.body));
  top = await level("");
  assert.deepEqual(rowOf(top, "草稿.md").kids, { dir: "草稿", count: 0, folders: 1 }, JSON.stringify(top.documents));

  // The order: the page among the documents where the reader put it, the folder among the folders.
  const ids = top.documents.map((doc) => doc.id);
  const reversed = [...ids].reverse();
  const ordered = await at.post("/__gallery/folder/order", { dir: "", docs: reversed });
  assert.equal(ordered.status, 200);
  assert.deepEqual(ordered.body.documents.map((doc) => doc.id), reversed, "the order as it was");
  assert.deepEqual(rowOf(ordered.body, "方案.md").kids, { dir: "方案", count: 1 }, "the order's answer pairs too");

  // The settings: on by default, off written as false, on again the key taken out; off, no pair.
  const settingsFile = path.join(process.env.GALLERY_DATA_DIR, "folders", at.id.slice(3), "settings.json");
  assert.equal((await at.get("/__gallery/folder/settings")).body.settings.subpages, true);
  assert.equal("subpages" in JSON.parse(await fs.readFile(settingsFile, "utf8")), false, "never written while on");
  const told = trees.length;
  const off = await at.post("/__gallery/folder/settings", { subpages: false });
  assert.deepEqual([off.status, off.body.settings.subpages], [200, false]);
  assert.equal(JSON.parse(await fs.readFile(settingsFile, "utf8")).subpages, false);
  assert.ok(trees.length > told, "the workbench told: its levels read again");
  top = await level("");
  assert.deepEqual([kidsAt(top), pairedAt(top)], [{}, []], "off: no pair");
  assert.equal(top.subpages, false, "off: the level says so (the sidebar offers no ＋ and no middle on a page)");
  assert.equal((await at.post("/__gallery/folder/settings", { subpages: "no" })).status, 400);
  const on = await at.post("/__gallery/folder/settings", { subpages: true });
  assert.deepEqual([on.status, on.body.settings.subpages], [200, true]);
  assert.equal("subpages" in JSON.parse(await fs.readFile(settingsFile, "utf8")), false, "on again: the key taken out");
  assert.deepEqual(rowOf(await level(""), "方案.md").kids, { dir: "方案", count: 1 });

  // Another program's change seen at the next read: a .git made in a paired folder (no folder <id> for it: its names change no pair's).
  await fs.mkdir(path.join(at.root, "方案", ".git"));
  assert.equal(rowOf(await level(""), "方案.md").kids, undefined, "a project now");
  await fs.rm(path.join(at.root, "方案", ".git"), { recursive: true });
  // Another page of the name: neither pairs.
  await at.write("方案.html", await html("方案"));
  await at.runtime.refresh();
  top = await level("");
  assert.equal(rowOf(top, "方案.md").kids, undefined, JSON.stringify(top.documents.map((doc) => [doc.name, doc.format])));
  assert.equal(folderOf(top, "方案").paired, undefined);
} finally {
  await at.close();
}

// A link in a page's place (a junction on Windows): never followed, no page's.
{
  const other = await openFolder({ files: { "外面/x.md": "x\n" } });
  const linked = await openFolder({ files: { "链.md": "l\n", "真/x.md": "x\n" } });
  try {
    const link = path.join(linked.root, "链");
    const made = await fs.symlink(path.join(other.root, "外面"), link, process.platform === "win32" ? "junction" : "dir").then(() => true, () => false);
    assert.ok(made || process.platform !== "win32", "a junction made");
    if (made) {
      await linked.runtime.refresh();
      const top = (await linked.get("/__gallery/folder/tree?dir=")).body;
      assert.equal(top.documents.find((doc) => doc.name === "链.md")?.kids, undefined, JSON.stringify(top));
      assert.ok(!top.folders.some((each) => each.name === "链"), "the scan follows no link");
    }
  } finally {
    await linked.close();
    await other.close();
  }
}

// ---------- a card's 设置…: the documents to choose from ----------
{
  const reads = [];
  const levels = {
    "": { ok: true, folders: [{ name: "方案", path: "方案", paired: true }, { name: "别的", path: "别的" }], documents: [{ id: "doc-a", name: "方案.md", format: "markdown", kids: { dir: "方案", count: 2 } }, { id: "doc-b", name: "表.csv", format: "csv" }] },
    方案: { ok: true, folders: [{ name: "调研", path: "方案/调研", paired: true }], documents: [{ id: "doc-c", name: "调研.html", format: "gallery-html", kids: { dir: "方案/调研", count: 1 } }] },
    "方案/调研": { ok: true, folders: [], documents: [{ id: "doc-d", name: "访谈.md", format: "markdown" }] },
    别的: { ok: true, folders: [], documents: [{ id: "doc-e", name: "x.md", format: "markdown" }] },
  };
  const answer = { folders: { on: true, list: { "fp-aaaa": { name: "笔记" } }, unified: { default: { id: null } } }, outline: { groups: [{ folder: "fp-aaaa" }] } };
  const found = await folderDocuments(answer, { read: async (id, dir) => { reads.push(dir); return levels[dir] ?? null; } });
  assert.deepEqual(found.map((each) => [each.slug, each.title, each.dir]), [["doc-a", "方案", ""], ["doc-c", "调研", "方案"], ["doc-e", "x", "别的"], ["doc-d", "访谈", "方案/调研"]], JSON.stringify(found));
  assert.deepEqual(reads, ["", "方案", "别的", "方案/调研"], "each level read once: a paired folder's, by its folder or by its page's kids");
  // A page's folder that is not among the level's folders (an answer that hides it): its subpages listed all the same.
  const hidden = { ...levels, "": { ...levels[""], folders: [{ name: "别的", path: "别的" }] }, 方案: { ...levels.方案, folders: [] } };
  const again = await folderDocuments(answer, { read: async (id, dir) => hidden[dir] ?? null });
  assert.deepEqual(again.map((each) => each.slug).sort(), ["doc-a", "doc-c", "doc-d", "doc-e"]);
  // A folder just added: a level whose documents are not all registered yet is asked again; one that stays so is waited for only so long.
  let looks = 0;
  let waited = 0;
  const wait = async (ms) => { waited += ms; };
  const early = { ...levels[""], documents: [], coverage: { state: "running", direct: "pending" } };
  const late = await folderDocuments(answer, { wait, read: async (id, dir) => (dir === "" && ++looks < 4 ? early : levels[dir] ?? null) });
  assert.deepEqual([late.map((each) => each.slug), looks], [found.map((each) => each.slug), 4]);
  waited = 0;
  const never = await folderDocuments(answer, { wait, read: async (id, dir) => (levels[dir] ? { ...levels[dir], coverage: { state: "running", direct: "pending" } } : null) });
  assert.deepEqual([never.map((each) => each.slug), waited <= 1500], [found.map((each) => each.slug), true], "taken as it is then");
}

console.log("subpages: the rule, the tree's kids and paired, the settings' subpages, a card's list of documents");
