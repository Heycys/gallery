import { openFolder, galleryText } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Subpages' S2a (docs/folders.md "Subpages"): what makes a page's subpages and what renames a page with its folder of its name,
// on a folder's runtime as the server drives it. 新建、新建文件夹、导入 `under` a page (the folder made first, taken away again when
// nothing could be made in it; the refusals of a page that can have none); the names 新建, a copy and a first title give avoid a
// folder of their stem (同名文件夹也算被占); a rename of a page takes its folder along (its links and its subpages' written from where
// they stand, the others' asked once; its order, its icon), refused where the folder could not have the new name, put back where
// the file could not be renamed, asked first where the folder holds files of others'; a first title takes a draft's folder along;
// a rename that converts takes it too, and its 撤销 brings it back.

const exists = (target) => fs.access(target).then(() => true, () => false);
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const caseless = process.platform === "win32" || process.platform === "darwin";
const opened = [];
const busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
// `side` with its store's `name` calls answered by `instead(real, ...args)` (a failure of the disk's, another program's write meanwhile).
const failing = (side, overrides) => ({ ...side, store: new Proxy(side.store, { get: (target, key) => (overrides[key] ? (...args) => overrides[key](target[key].bind(target), ...args) : typeof target[key] === "function" ? target[key].bind(target) : target[key]) }) });
const outside = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-subpages-life-"));

try {
  // ---------- new, 新建文件夹 and 导入 under a page ----------
  {
    const at = await openFolder({
      files: {
        "方案.md": "# 方案\n",
        "表.csv": "a,b\n1,2\n",
        "双.md": "# 双\n",
        "build.md": "# build\n",
        "文件.md": "# 文件\n",
        "文件": "not a folder",
        "项目.md": "# 项目\n",
        "项目/.git/HEAD": "ref: refs/heads/main\n",
        "项目/src/a.ts": "export {};\n",
        "未命名/旧.md": "# 旧\n",
        "新建文件夹.md": "# 新建文件夹\n",
      },
    });
    opened.push(at);
    await fs.writeFile(path.join(at.root, "双.html"), await galleryText("双"));
    await at.runtime.refresh();
    const plan = at.idOf("方案.md");

    // The folder made first (madeDir), the page made in it, its row at that folder's end.
    const first = await at.post("/__gallery/folder/new", { under: plan, format: "markdown" });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.doc.path, first.body.madeDir], ["方案/未命名.md", "方案"], "made in the page's folder, the folder made for it");
    assert.ok(await exists(path.join(at.root, "方案", "未命名.md")));
    const named = await at.post("/__gallery/folder/new", { under: plan, format: "markdown", name: "a.md" });
    assert.equal(named.status, 200, JSON.stringify(named.body));
    assert.equal(named.body.madeDir, undefined, "the folder there already: none made");
    let level = (await at.get("/__gallery/folder/tree?dir=%E6%96%B9%E6%A1%88")).body;
    assert.deepEqual(level.documents.map((doc) => doc.name), ["未命名.md", "a.md"], "新的子页面写在最后 (4.9 of the plan), whatever its name");
    const third = await at.post("/__gallery/folder/new", { under: plan, format: "markdown", place: { after: first.body.doc.id } });
    level = (await at.get("/__gallery/folder/tree?dir=%E6%96%B9%E6%A1%88")).body;
    assert.deepEqual(level.documents.map((doc) => doc.name), ["未命名.md", third.body.doc.name, "a.md"], "place.after one in that folder: right below it");
    const root = (await at.get("/__gallery/folder/tree?dir=")).body;
    assert.deepEqual(root.documents.find((doc) => doc.id === plan).kids, { dir: "方案", count: 3 }, "the tree pairs them");

    // What can have none: refused, nothing made.
    const refusedUnder = async (page, reason, words) => {
      const before = (await fs.readdir(at.root)).sort();
      const out = await at.post("/__gallery/folder/new", { under: at.idOf(page), format: "markdown" });
      assert.equal(out.body?.reason, reason, `${page}: ${JSON.stringify(out.body)}`);
      if (words) assert.match(out.body.message, words, page);
      assert.deepEqual((await fs.readdir(at.root)).sort(), before, `${page}: nothing made`);
    };
    await refusedUnder("表.csv", "format", /只有 Gallery 文档和 Markdown/);
    await refusedUnder("双.md", "ambiguous", /两个叫「双」的页面/);
    await refusedUnder("build.md", "passed", /侧栏不列出叫「build」的文件夹/);
    await refusedUnder("文件.md", "taken", /已经有叫「文件」的文件/);
    await refusedUnder("项目.md", "taken", /项目（里面有 \.git/);
    assert.equal((await at.post("/__gallery/folder/new", { under: "doc-nothere", format: "markdown" })).status, 404, "no such page");

    // A failure making the page: the folder made for it taken away again (empty), never one that was there.
    const solo = await at.post("/__gallery/folder/new", { dir: "", format: "markdown", name: "独.md" });
    const soloId = solo.body.doc.id;
    const broken = failing(at.runtime.side(), { create: async () => { throw busy(); } });
    await assert.rejects(() => at.runtime.lifecycle.create(broken, { under: soloId, format: "markdown" }), /EBUSY/);
    assert.equal(await exists(path.join(at.root, "独")), false, "the folder made for it taken away");
    await assert.rejects(() => at.runtime.lifecycle.create(broken, { under: plan, format: "markdown" }), /EBUSY/);
    assert.ok(await exists(path.join(at.root, "方案", "a.md")), "a folder that was there left as it was");

    // 新建's names avoid a folder of their stem: 未命名/ there (no page of it), 未命名 2.md.
    const draft = await at.post("/__gallery/folder/new", { dir: "", format: "markdown" });
    assert.equal(draft.body.doc.name, "未命名 2.md", "同名文件夹也算被占");
    // 新建文件夹 avoids a page's stem: 新建文件夹.md there, 新建文件夹 2.
    const folder = await at.post("/__gallery/folder/mkdir", { dir: "" });
    assert.equal(folder.body.name, "新建文件夹 2", JSON.stringify(folder.body));
    // 新建文件夹 under a page: in its folder, the folder made first.
    const inside = await at.post("/__gallery/folder/mkdir", { under: soloId });
    assert.deepEqual([inside.status, inside.body.dir, inside.body.madeDir], [200, "独/新建文件夹", "独"], JSON.stringify(inside.body));

    // 导入 under a page: into its folder, made first; an import that fails takes the made folder away.
    const source = path.join(outside, "外来.md");
    await fs.writeFile(source, "# 外来\n\n一段。\n");
    const another = (await at.post("/__gallery/folder/new", { dir: "", format: "markdown", name: "收.md" })).body.doc.id;
    const imported = await at.post("/__gallery/folder/import", { under: another, path: source });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.equal(imported.body.madeDir, "收");
    assert.ok(imported.body.docs.every((doc) => doc.path.startsWith("收/")), JSON.stringify(imported.body.docs));
    const third2 = (await at.post("/__gallery/folder/new", { dir: "", format: "markdown", name: "空.md" })).body.doc.id;
    const failed = await at.post("/__gallery/folder/import", { under: third2, path: path.join(outside, "没有.md") });
    assert.equal(failed.status, 400, JSON.stringify(failed.body));
    assert.equal(await exists(path.join(at.root, "空")), false, "the folder made for a failed import taken away");

    // 同名文件夹作为子页面 off: none made under a page.
    assert.equal((await at.post("/__gallery/folder/settings", { subpages: false })).status, 200);
    assert.equal((await at.post("/__gallery/folder/new", { under: third2, format: "markdown" })).body.reason, "off");
    await at.post("/__gallery/folder/settings", { subpages: true });
  }

  // ---------- a copy's and a first title's names ----------
  {
    const at = await openFolder({ files: { "周报.md": "# 周报\n", "周报 副本/x.md": "# x\n", "计划/y.md": "# y\n" } });
    opened.push(at);
    const copy = await at.post("/__gallery/folder/duplicate", { slug: at.idOf("周报.md") });
    assert.equal(copy.body.doc.name, "周报 副本 2.md", "a copy's name avoids a folder of its stem");
    const draft = (await at.post("/__gallery/folder/new", { dir: "", format: "markdown" })).body.doc.id;
    const titled = await at.post("/__gallery/folder/titled", { slug: draft, title: "计划" });
    assert.deepEqual([titled.body.renamed, titled.body.doc.name], [true, "计划 2.md"], "a first title never pairs a draft with a folder it has nothing to do with");
    assert.equal(at.idOf("计划 2.md"), draft);

    // A draft with subpages already: its first title takes its folder along, their links written, asked of no one.
    const parent = (await at.post("/__gallery/folder/new", { dir: "", format: "markdown" })).body.doc;
    const child = (await at.post("/__gallery/folder/new", { under: parent.id, format: "markdown" })).body.doc;
    const stem = parent.name.slice(0, -3);
    await at.write(parent.path, `# \n\n看 [子](${encodeURI(stem)}/${encodeURI(child.name)})\n`);
    await at.write(child.path, `# 子\n\n回 [父](../${encodeURI(parent.name)})\n`);
    const moved = await at.post("/__gallery/folder/titled", { slug: parent.id, title: "预算" });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([moved.body.renamed, moved.body.doc.name, moved.body.folder], [true, "预算.md", { from: stem, to: "预算" }], JSON.stringify(moved.body));
    assert.equal(at.idOf("预算.md"), parent.id);
    assert.equal(at.idOf(`预算/${child.name}`), child.id, "its subpage's record moved with the folder");
    assert.equal(await exists(path.join(at.root, stem)), false);
    assert.match(await at.file("预算.md"), new RegExp(`\\(${encodeURI("预算")}/${encodeURI(child.name)}\\)`), "its link into its folder written");
    assert.match(await at.file(`预算/${child.name}`), new RegExp(`\\(\\.\\./${encodeURI("预算.md")}\\)`), "its subpage's link to it written");
    // A draft whose folder holds files of others': its name kept (its rename asks then).
    const mixed = (await at.post("/__gallery/folder/new", { dir: "", format: "markdown" })).body.doc;
    await at.post("/__gallery/folder/new", { under: mixed.id, format: "markdown" });
    await fs.writeFile(path.join(at.root, mixed.name.slice(0, -3), "code.ts"), "export {};\n");
    const kept = await at.post("/__gallery/folder/titled", { slug: mixed.id, title: "混" });
    assert.deepEqual([kept.body.renamed, kept.body.doc.name], [false, mixed.name], "a mixed folder: the draft keeps its name");
  }

  // ---------- a page renamed with its folder ----------
  {
    const at = await openFolder({
      files: {
        "方案.md": "# 方案\n\n看 [调研](方案/调研.md)，图 ![图](方案/assets/p.png)\n",
        "方案/调研.md": "# 调研\n\n回 [方案](../方案.md)，图 ![图](assets/p.png)\n",
        "方案/assets/p.png": PNG,
        "方案/深/更深.md": "# 更深\n\n回 [方案](../../方案.md)\n",
        "别的.md": "# 别的\n\n[方案](方案.md) 和 [调研](方案/调研.md)\n",
        "占/x.md": "# x\n",
        "乙.md": "# 乙\n",
      },
    });
    opened.push(at);
    const page = at.idOf("方案.md");
    const sub = at.idOf("方案/调研.md");
    const deep = at.idOf("方案/深/更深.md");
    const other = at.idOf("别的.md");
    await at.post("/__gallery/folder/dir-icon", { dir: "方案", icon: "📁" });
    await at.post("/__gallery/folder/order", { dir: "方案", docs: [sub] });

    // The others' links asked once (the page's and its subpages' never: they are its own).
    const asked = await at.post("/__gallery/folder/rename", { slug: page, name: "计划" });
    assert.deepEqual([asked.body.ask, asked.body.count], [true, 1], JSON.stringify(asked.body));
    assert.ok(await exists(path.join(at.root, "方案.md")) && (await exists(path.join(at.root, "方案"))), "asked: nothing done");
    const done = await at.post("/__gallery/folder/rename", { slug: page, name: "计划", links: "update" });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual([done.body.renamed, done.body.doc.name, done.body.folder], [true, "计划.md", { from: "方案", to: "计划" }]);
    assert.deepEqual([at.idOf("计划.md"), at.idOf("计划/调研.md"), at.idOf("计划/深/更深.md")], [page, sub, deep], "the ids the same");
    assert.equal(await exists(path.join(at.root, "方案")), false);
    assert.equal(await at.file("计划.md"), "# 方案\n\n看 [调研](计划/调研.md)，图 ![图](计划/assets/p.png)\n", "the page's own links");
    assert.equal(await at.file("计划/调研.md"), "# 调研\n\n回 [方案](../计划.md)，图 ![图](assets/p.png)\n", "its subpage's own: no question");
    assert.equal(await at.file("计划/深/更深.md"), "# 更深\n\n回 [方案](../../计划.md)\n", "one deeper too");
    assert.equal(await at.file("别的.md"), "# 别的\n\n[方案](计划.md) 和 [调研](计划/调研.md)\n", "the others' as answered");
    const root = (await at.get("/__gallery/folder/tree?dir=")).body;
    assert.equal(root.folders.find((each) => each.path === "计划")?.icon, "📁", "its folder's icon followed it");
    assert.deepEqual(root.documents.find((doc) => doc.id === page).kids, { dir: "计划", count: 2 }, "still a pair (its row's count: the documents in it, assets/ not)");
    const order = JSON.parse(await fs.readFile(path.join(process.env.GALLERY_DATA_DIR, "folders", at.id.slice(3), "order.json"), "utf8"));
    assert.ok(order.dirs["计划"]?.docs.includes(sub) && !order.dirs["方案"], `its order followed it: ${JSON.stringify(order)}`);
    assert.equal(other, at.idOf("别的.md"));

    // Refused where the folder could not have the new name: nothing done.
    const refused = async (name, reason, words) => {
      const out = await at.post("/__gallery/folder/rename", { slug: page, name, links: "keep" });
      assert.equal(out.body?.reason, reason, `${name}: ${JSON.stringify(out.body)}`);
      if (words) assert.match(out.body.message, words, name);
      assert.ok(await exists(path.join(at.root, "计划.md")) && (await exists(path.join(at.root, "计划", "调研.md"))), `${name}: nothing done`);
    };
    await refused("占", "taken", /已经有「占」文件夹了/);
    await refused("assets", "name", /放图片的文件夹/);
    await refused("build", "name", /侧栏不列出叫「build」的文件夹/);
    await at.write("乙.html", await galleryText("乙"));
    await fs.rm(path.join(at.root, "乙.md"));
    await at.runtime.refresh();
    await refused("乙", "ambiguous", /两个同名的页面/);

    // Only its case changed: its folder's case with it.
    if (caseless) {
      const cased = await at.post("/__gallery/folder/rename", { slug: page, name: "Plan", links: "keep" });
      assert.equal(cased.status, 200, JSON.stringify(cased.body));
      const again = await at.post("/__gallery/folder/rename", { slug: page, name: "plan", links: "keep" });
      assert.deepEqual([again.status, again.body.folder], [200, { from: "Plan", to: "plan" }], JSON.stringify(again.body));
      const names = await fs.readdir(at.root);
      assert.ok(names.includes("plan") && names.includes("plan.md") && !names.includes("Plan"), names.join());
      assert.equal(at.idOf("plan/调研.md"), sub);
      await at.post("/__gallery/folder/rename", { slug: page, name: "计划", links: "keep" });
    }

    // The file not renamed (another program holds it): its folder back, nothing done.
    const side = at.runtime.side();
    const life = at.runtime.lifecycle;
    const kept = await life.rename(failing(side, { rename: async () => { throw busy(); } }), { fileId: page, name: "丙", links: "keep" });
    assert.deepEqual([kept.reason, kept.message?.text], ["busy", "「{0}」没能改名：可能正被别的程序打开着（例如 Excel），或者没有权限。什么都没改，关掉那个程序再试"], "said in the reader's words");
    assert.ok(await exists(path.join(at.root, "计划.md")) && (await exists(path.join(at.root, "计划", "调研.md"))) && !(await exists(path.join(at.root, "丙"))), "the folder back");
    assert.equal(at.idOf("计划/调研.md"), sub, "its records where they were");
    // The folder not renamed (a file in it held open): nothing done.
    const held = await life.rename(failing(side, { renameDir: async () => { throw busy(); } }), { fileId: page, name: "丙", links: "keep" });
    assert.equal(held.reason, "busy", JSON.stringify(held));
    assert.ok(await exists(path.join(at.root, "计划.md")) && !(await exists(path.join(at.root, "丙"))));
    // Another program made a folder of the new name meanwhile: never over it.
    const raced = await life.rename(failing(side, { renameDir: async (real, from, to) => { await fs.mkdir(path.join(at.root, ...to.split("/")), { recursive: true }); return real(from, to); } }), { fileId: page, name: "丁", links: "keep" });
    assert.equal(raced.reason, "taken", JSON.stringify(raced));
    assert.ok(await exists(path.join(at.root, "计划", "调研.md")) && (await fs.readdir(path.join(at.root, "丁"))).length === 0, "the other program's folder untouched");
    await fs.rmdir(path.join(at.root, "丁"));
    // The file not renamed and the folder cannot go back either (another program made a folder of its old name meanwhile): it is
    // left beside its old name, said where, its records with it.
    let calls = 0;
    const stuck = await life.rename(failing(side, {
      rename: async () => false,
      renameDir: async (real, from, to) => {
        if (++calls === 2) await fs.mkdir(path.join(at.root, ...to.split("/")));
        return real(from, to);
      },
    }), { fileId: page, name: "戊", links: "keep" });
    assert.equal(stuck.reason, "left", JSON.stringify(stuck));
    assert.equal(stuck.left, "计划 2", "beside its old name, a free one");
    assert.equal(at.idOf("计划 2/调研.md"), sub, "its records followed it");
    assert.ok(await exists(path.join(at.root, "计划.md")), "the file where it was");
    await fs.rmdir(path.join(at.root, "计划"));
    await fs.rename(path.join(at.root, "计划 2"), path.join(at.root, "计划"));
    await at.runtime.refresh();

    // A folder holding files of others': asked first; "without" the page alone (the pair parted), "with" both.
    await fs.writeFile(path.join(at.root, "计划", "代码.ts"), "export {};\n");
    const mixed = await at.post("/__gallery/folder/rename", { slug: page, name: "己", links: "keep" });
    assert.deepEqual([mixed.body.ask, mixed.body.folder, mixed.body.others, mixed.body.names], ["mixed", "计划", 1, ["代码.ts"]], JSON.stringify(mixed.body));
    assert.ok(await exists(path.join(at.root, "计划.md")), "asked: nothing done");
    const alone = await at.post("/__gallery/folder/rename", { slug: page, name: "己", links: "keep", folder: "without" });
    assert.deepEqual([alone.status, alone.body.doc.name, alone.body.folder], [200, "己.md", undefined], JSON.stringify(alone.body));
    assert.ok(await exists(path.join(at.root, "计划", "代码.ts")), "its folder left where it is");
    await at.post("/__gallery/folder/rename", { slug: page, name: "计划", links: "keep" });
    const along = await at.post("/__gallery/folder/rename", { slug: page, name: "庚", links: "keep", folder: "with" });
    assert.deepEqual([along.status, along.body.folder], [200, { from: "计划", to: "庚" }], JSON.stringify(along.body));
    assert.ok(await exists(path.join(at.root, "庚", "代码.ts")));
    await fs.rm(path.join(at.root, "庚", "代码.ts"));

    // A path past what Windows' programs open: refused before anything is renamed.
    const long = await life.rename({ ...side, platform: "win32" }, { fileId: page, name: "长".repeat(10) + "a".repeat(Math.max(1, 255 - at.root.length)), links: "keep" });
    assert.equal(long.reason, "long", JSON.stringify(long));
    assert.ok(await exists(path.join(at.root, "庚.md")));
  }

  // ---------- the cap: past what is looked at, counted as files of others' ----------
  {
    const { createDocumentLifecycle } = await import("../../src/server/document-lifecycle.mjs");
    const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
    const { createDocumentStates } = await import("../../src/server/document-states.mjs");
    const few = createDocumentLifecycle({ files: sharedFileRegistry(), states: createDocumentStates(), logger: { warn() {}, info() {} }, subpageLookMost: 2 });
    const at = await openFolder({ files: { "页.md": "# 页\n", "页/a.md": "# a\n", "页/b.md": "# b\n", "页/c.md": "# c\n" }, lifecycle: few });
    opened.push(at);
    const out = await few.rename(at.runtime.side(), { fileId: at.idOf("页.md"), name: "叶", links: "keep" });
    assert.deepEqual([out.ask, out.cut], ["mixed", true], JSON.stringify(out));
  }

  // ---------- a rename that converts takes the folder along; its 撤销 brings it back ----------
  {
    const at = await openFolder({ files: { "转.md": "# 转\n\n看 [子](转/子.md)\n", "转/子.md": "# 子\n\n回 [转](../转.md)\n" } });
    opened.push(at);
    const page = at.idOf("转.md");
    const sub = at.idOf("转/子.md");
    let out = await at.post("/__gallery/folder/convert", { slug: page, to: "gallery-html", name: "换.html" });
    if (out.body?.ask === "lossy") out = await at.post("/__gallery/folder/convert", { slug: page, to: "gallery-html", name: "换.html", confirm: out.body.version });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.deepEqual([out.body.doc.name, out.body.folder], ["换.html", { from: "转", to: "换" }], JSON.stringify(out.body));
    assert.equal(at.idOf("换/子.md"), sub, "its subpage's record moved with the folder");
    assert.equal(await exists(path.join(at.root, "转")), false);
    assert.equal(await at.file("换/子.md"), "# 子\n\n回 [转](../换.html)\n", "its subpage's link to it written");
    assert.match(await at.file("换.html"), /href="换\/子\.md"/, "the new file's link into its folder written");
    const back = await at.post("/__gallery/folder/unconvert", { undo: out.body.undo });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual([back.body.folder, back.body.folderLeft], [{ from: "换", to: "转" }, undefined], "the way the folder went back said (the sidebar's open folder follows it)");
    assert.ok(await exists(path.join(at.root, "转.md")) && (await exists(path.join(at.root, "转", "子.md"))) && !(await exists(path.join(at.root, "换"))), "both back");
    assert.equal(at.idOf("转/子.md"), sub);
    assert.equal(await at.file("转/子.md"), "# 子\n\n回 [转](../转.md)\n", "its subpage's link written back");
    assert.equal(await at.file("转.md"), "# 转\n\n看 [子](转/子.md)\n", "the original as it was");

    // Another program's 转/ made before the 撤销: the folder left at 换 with its subpage (folderLeft, no `folder`), the other's untouched.
    out = await at.post("/__gallery/folder/convert", { slug: page, to: "gallery-html", name: "换.html" });
    if (out.body?.ask === "lossy") out = await at.post("/__gallery/folder/convert", { slug: page, to: "gallery-html", name: "换.html", confirm: out.body.version });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    await fs.mkdir(path.join(at.root, "转"));
    const left = await at.post("/__gallery/folder/unconvert", { undo: out.body.undo });
    assert.equal(left.status, 200, JSON.stringify(left.body));
    assert.deepEqual([left.body.folderLeft, left.body.folder], ["换", undefined], JSON.stringify(left.body));
    assert.ok((await exists(path.join(at.root, "转.md"))) && (await exists(path.join(at.root, "换", "子.md"))), "the page back, its folder left at 换");
    assert.deepEqual(await fs.readdir(path.join(at.root, "转")), [], "the other program's folder untouched");
    assert.equal(at.idOf("换/子.md"), sub, "its subpage's record where the file is");
  }
} finally {
  for (const at of opened) await at.close().catch(() => {});
  await fs.rm(outside, { recursive: true, force: true }).catch(() => {});
}
console.log("subpages-life: ok");
