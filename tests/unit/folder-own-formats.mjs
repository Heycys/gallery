import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// A folder's own formats (0.5.2, 文件夹设置… › 显示的格式 › 添加新格式; docs/folders.md "A folder's own formats"):
//   1. what is typed (src/shared/custom-formats.mjs): the extensions apart by spaces, commas, 顿号 and semicolons, the dot written or not,
//      lower case, each once; what the card refuses, in one short line (no name, no extension, one that is no extension, one a built-in
//      format or another of the folder's own has, a name taken); the whole list a write gives (checkFormats); what settings.json keeps
//      (formatsOf: none where it says none, no example; those that hold up of a list: the id one the card makes, f- and letters),
//      `hidden` holding their ids after the built-in ones.
//   2. the scan: a file of one is the level's `custom`, no extra; none where the settings say none (a .vsix is no format's); the card's
//      count before a folder is added counts none of them (such a folder has no format of its own).
//   3. the runtime: GET folder/settings says them (none where settings.json has none: a .vsix not listed in 文档, 其他文件 at the foot);
//      a format the test adds is listed; 文档's level lists their files after its
//      documents as file rows (folder/level, ④), the folders holding one as its folders (no counts since 0.5.2), the root's `extras` "no"
//      where they are all that 全部文件 lists more; unticked (`hidden`): none listed, extras "yes"; a write of `formats` refused 400 for
//      what is wrong, settings.json as it was; a new format written: its files listed (the folder read again), a gone one's id taken
//      out of `hidden`; a file of one added or removed (the watcher's news): listed or gone, the workbench told; opened by its path
//      (folder/locate): its row its document's, which the column lists (no `unlisted`).

const custom = await import("../../src/shared/custom-formats.mjs");
const { folderSettingsIn } = await import("../../src/shared/folders.mjs");
const { previewFolder, scanFolder } = await import("../../src/server/folder-scan.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const closers = [];

try {
  // ---------- 1. what is typed ----------
  {
    const { splitExtensions, draftProblem, checkFormats, formatsOf, customFormatOf } = custom;
    const VSIX_FORMAT = { id: "f-vsix0001", name: "VSIX", extensions: [".vsix"] };
    assert.equal(custom.DEFAULT_FORMATS, undefined, "no default format: a folder has none of its own until its card adds one");
    assert.deepEqual(splitExtensions(" .py, pyi，*.PYW、 .py；txt;.R "), [".py", ".pyi", ".pyw", ".txt", ".r"], "spaces, commas, 顿号, semicolons; the dot or none; lower case; once");
    assert.deepEqual(splitExtensions(""), []);
    assert.equal(draftProblem({ name: "Python", extensions: [".py", ".pyi"] }, [VSIX_FORMAT]), null, "a code file's extension and one of no format: free");
    assert.equal(draftProblem({ name: "图片", extensions: [".png", ".jpg"] }), null, "a picture's: free");
    const said = (draft, others = []) => draftProblem(draft, others)?.message ?? null;
    assert.equal(said({ name: " ", extensions: [".py"] }), "写一个名称");
    assert.equal(said({ name: "Python", extensions: [] }), "写至少一个后缀");
    assert.equal(said({ name: "x".repeat(25), extensions: [".x"] }), "名称太长了");
    assert.equal(said({ name: "X", extensions: [".tar.gz"] }), "后缀「.tar.gz」不对", "a compound extension is none");
    assert.equal(said({ name: "X", extensions: [".md"] }), ".md 已经是「Markdown」的后缀");
    assert.equal(said({ name: "X", extensions: [".htm"] }), ".htm 已经是「网页」的后缀", "a Gallery document's .htm is 网页's card");
    assert.equal(said({ name: "X", extensions: [".log"] }), ".log 已经是「文本」的后缀");
    assert.equal(said({ name: "X", extensions: [".vsix"] }), null, "no format of the folder's own: .vsix is free");
    assert.equal(said({ name: "X", extensions: [".vsix"] }, [VSIX_FORMAT]), ".vsix 已经是「VSIX」的后缀", "another of the folder's own");
    assert.equal(said({ name: "vsix", extensions: [".v"] }, [VSIX_FORMAT]), "已经有叫「vsix」的格式", "a name taken (any case)");
    assert.equal(said({ name: "Markdown", extensions: [".v"] }), "已经有叫「Markdown」的格式", "a built-in card's name");
    assert.deepEqual(draftProblem({ name: "X", extensions: [".md"] }), { message: ".md 已经是「Markdown」的后缀", text: "{0} 已经是「{1}」的后缀", values: [".md", "Markdown"] }, "said()'s shape: the workbench says it in its language");

    const good = checkFormats([VSIX_FORMAT, { id: "f-abc12345", name: " Python ", extensions: ["py", ".PYI", ".py"] }]);
    assert.deepEqual(good.formats, [VSIX_FORMAT, { id: "f-abc12345", name: "Python", extensions: [".py", ".pyi"] }]);
    for (const [list, why] of [
      ["x", "no list"], [[{ id: "markdown", name: "A", extensions: [".a"] }], "a built-in format's id"], [[{ id: "image", name: "A", extensions: [".a"] }], "a preview's id"],
      [[{ id: "f-a", name: "A", extensions: [".a"] }, { id: "f-a", name: "B", extensions: [".b"] }], "an id twice"], [[{ id: "f-A B", name: "A", extensions: [".a"] }], "an id of other letters"],
      [[{ id: "vsix", name: "VSIX", extensions: [".vsix"] }], "the dropped example's id: none the card makes"], [[{ id: "a", name: "A", extensions: [".a"] }], "an id without the f-"],
      [[{ id: "f-a", name: "A", extensions: [3] }], "an extension no string"], [[{ id: "f-a", name: "A", extensions: [".a"] }, { id: "f-b", name: "B", extensions: [".A"] }], "two with one extension"],
      [Array.from({ length: 25 }, (_, at) => ({ id: `f-${at}`, name: `F${at}`, extensions: [`.e${at}`] })), "too many"],
    ]) assert.ok(checkFormats(list).problem, why);
    assert.deepEqual(formatsOf(undefined), [], "none said: none, no example");
    assert.deepEqual(formatsOf("x"), []);
    assert.deepEqual(formatsOf([]), [], "an empty list: none");
    assert.deepEqual(formatsOf([{ id: "f-a", name: "A", extensions: [".a"] }, { id: "f-b", name: "a", extensions: [".b"] }, 3, { id: "f-c", name: "C", extensions: [".md"] }]), [{ id: "f-a", name: "A", extensions: [".a"] }], "those that hold up, each against those before it");
    assert.deepEqual(formatsOf([{ id: "vsix", name: "VSIX", extensions: [".vsix"] }, VSIX_FORMAT]), [VSIX_FORMAT], "a settings.json an early build wrote (the example, id vsix): that one dropped, no id the card makes");
    assert.equal(customFormatOf([VSIX_FORMAT], "x/Material.VSIX"), "f-vsix0001", "any case");
    assert.equal(customFormatOf([VSIX_FORMAT], "vsix"), null, "no extension");
    assert.equal(customFormatOf(formatsOf(undefined), "x/Material.vsix"), null, "none said: a .vsix is no format's");
    assert.match(custom.newFormatId(), /^f-[a-z0-9]{8}$/);

    const state = path.join(DATA, "own-formats-settings");
    await fs.mkdir(state, { recursive: true });
    await fs.writeFile(path.join(state, "settings.json"), JSON.stringify({ version: 1 }));
    assert.deepEqual([folderSettingsIn(state).formats, folderSettingsIn(state).hidden], [[], []], "no formats said: none");
    await fs.writeFile(path.join(state, "settings.json"), JSON.stringify({ version: 1, formats: [{ id: "f-py", name: "Python", extensions: [".py"] }], hidden: ["f-py", "vsix", "json", "bogus"] }));
    assert.deepEqual(folderSettingsIn(state).hidden, ["json", "f-py"], "the built-in ones first, then its own, none it has not");
  }

  // ---------- 2. the scan, the card's count ----------
  const files = {
    "readme.md": "# r\n",
    "ext.vsix": "PK\u0003\u0004",
    "main.py": "print(1)\n",
    "types.pyi": "x: int\n",
    "pack.zip": "PK",
    "tools/build.py": "print(2)\n",
    "tools/deep/run.py": "print(3)\n",
    "assets/x.py": "print(4)\n",
    "node_modules/m/index.py": "print(5)\n",
  };
  const PYTHON = { id: "f-python01", name: "Python", extensions: [".py", ".pyi"] };
  const VSIX = { id: "f-vsix0001", name: "VSIX", extensions: [".vsix"] }; // a format of the test's own: no folder has one to begin with
  {
    const root = path.join(DATA, "own-formats-scan");
    for (const [relative, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
      await fs.writeFile(path.join(root, relative), text);
    }
    const plain = await scanFolder(root, { settings: { exclude: [], gitignore: true } });
    assert.deepEqual([...plain.custom], [], "none where the settings say none: the .vsix is no format's");
    assert.deepEqual([...plain.docs.keys()], ["readme.md"]);
    assert.equal(plain.extra, 8, "every name but readme.md is one 全部文件 lists more: the .vsix, the .py files, pack.zip, node_modules");
    const settings = { exclude: [], gitignore: true, formats: [VSIX, PYTHON] };
    const read = await scanFolder(root, { settings });
    assert.deepEqual([...read.custom.keys()].sort(), ["assets/x.py", "ext.vsix", "main.py", "tools/build.py", "tools/deep/run.py", "types.pyi"], "every file of one the rules let in (none in node_modules)");
    assert.deepEqual([...read.docs.keys()], ["readme.md"]);
    assert.equal(read.extra, 2, "pack.zip and node_modules: the extras, no file of its own formats among them");
    // The card's count before a folder is added: its documents alone (a new folder has no format of its own, a file of one is none the card counts).
    const counted = await previewFolder(root);
    assert.deepEqual([counted.documents, counted.custom, counted.folders], [1, undefined, 1], "the card's count: the documents, no file of an own format (the .vsix, the .py)");
    assert.deepEqual(await previewFolder(root, settings), counted, "formats a caller names change no count: the preview is of a folder with none");
  }

  // ---------- 3. the runtime ----------
  {
    const told = [];
    const at = await openFolder({ files, onTree: (ids, dirs) => told.push(dirs ?? null) });
    closers.push(at);
    const level = async (dir = "") => (await at.get(`/__gallery/folder/level?view=documents&dir=${encodeURIComponent(dir)}&start=0&limit=200`)).body;
    // A folder's row has no count since 0.5.2 (rows of no `count`: workbench.md "Local folder columns").
    const rows = async (dir = "") => (await level(dir)).rows.map((row) => `${row.kind}:${row.name}${row.count !== undefined ? `(${row.count})` : ""}`);
    const settingsNow = async () => (await at.get("/__gallery/folder/settings")).body.settings;
    const stored = async () => JSON.parse(await fs.readFile(path.join(DATA, "folders", at.id.slice(3), "settings.json"), "utf8").catch(() => "{}"));

    // No format written yet: none of its own, no file of the folder listed in 文档 but its documents (the .vsix not), 其他文件 at the foot.
    assert.deepEqual((await settingsNow()).formats, [], "GET settings: none, no example");
    assert.deepEqual(await rows(), ["doc:readme.md"], "the .vsix is no file row of 文档's: no format says it");
    assert.equal((await level()).extras, "yes", "ext.vsix, main.py, pack.zip…: 全部文件 lists more (其他文件 at the foot)");
    assert.equal((await stored()).formats, undefined, "settings.json says none of its own");

    // A format added (a first one): its file listed after the documents, a file row; the folder read again.
    const first = await at.post("/__gallery/folder/settings", { formats: [VSIX] });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(first.body.settings.formats, [VSIX]);
    assert.deepEqual(await rows(), ["doc:readme.md", "file:ext.vsix"], "its file listed after the documents, a file row (tools/ holds none it lists)");
    const vsixRow = (await level()).rows.find((row) => row.kind === "file");
    assert.deepEqual(vsixRow, { key: "file:ext.vsix", kind: "file", name: "ext.vsix", path: "ext.vsix" }, "a file of no format: no format said");
    assert.equal((await level()).extras, "yes", "main.py, pack.zip…: 全部文件 lists more");

    // Another added: its files listed, the folders holding them, counted; the folder read again.
    const wrote = await at.post("/__gallery/folder/settings", { formats: [VSIX, PYTHON] });
    assert.equal(wrote.status, 200, JSON.stringify(wrote.body));
    assert.deepEqual(wrote.body.settings.formats, [VSIX, PYTHON]);
    assert.deepEqual((await stored()).formats, [VSIX, PYTHON], "settings.json keeps the whole list");
    assert.deepEqual(await rows(), ["dir:tools", "doc:readme.md", "file:ext.vsix", "file:main.py", "file:types.pyi"], "a code file and one of no format, by name; assets/ none");
    assert.deepEqual(await rows("tools"), ["dir:deep", "file:build.py"], "a folder holding them alone is listed");
    assert.deepEqual((await level()).rows.find((row) => row.name === "main.py").format, "code", "its format by its name (its icon)");
    assert.equal((await at.get("/__gallery/folder/level?view=documents&dir=tools/deep&start=0&limit=200")).status, 200, "a level of them alone is one");

    // Nothing more than these, pack.zip and node_modules aside: extras "no" with them gone.
    await fs.rm(path.join(at.root, "pack.zip"));
    await fs.rm(path.join(at.root, "node_modules"), { recursive: true });
    await fs.rm(path.join(at.root, "assets"), { recursive: true });
    await at.runtime.refresh();
    assert.equal((await level()).extras, "no", "every name 全部文件 lists is 文档's");

    // Unticked: none listed, the folders holding them alone none, extras "yes"; ticked again: back.
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["f-python01"] })).status, 200);
    assert.deepEqual((await stored()).hidden, ["f-python01"]);
    assert.deepEqual(await rows(), ["doc:readme.md", "file:ext.vsix"], "unticked: its files and their folder none");
    assert.equal((await level()).extras, "yes");
    assert.equal((await at.get("/__gallery/folder/level?view=documents&dir=tools&start=0&limit=200")).status, 404, "its folder no level of 文档's");
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: [] })).status, 200);
    assert.deepEqual(await rows(), ["dir:tools", "doc:readme.md", "file:ext.vsix", "file:main.py", "file:types.pyi"]);
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["f-nothing"] })).status, 400, "an id it has not");

    // Refused: what the card would say, settings.json as it was.
    const before = await stored();
    for (const [formats, message] of [
      [[VSIX, PYTHON, { id: "f-md", name: "Notes", extensions: [".md"] }], ".md 已经是「Markdown」的后缀"],
      [[VSIX, { ...PYTHON, name: "" }], "写一个名称"],
      [[VSIX, { id: "f-x", name: "VSIX", extensions: [".x"] }], "已经有叫「VSIX」的格式"],
      [[VSIX, { id: "f-y", name: "Other", extensions: [".vsix"] }], ".vsix 已经是「Other」的后缀"], // each against the others: the first one checked says the other
      ["no", "添加的格式不对"],
    ]) {
      const refused = await at.post("/__gallery/folder/settings", { formats });
      assert.deepEqual([refused.status, refused.body.reason, refused.body.message], [400, "formats", message]);
    }
    assert.deepEqual(await stored(), before, "nothing written");

    // Quick open (names: the walk's files the column lists): a file of one found by its name, one of no format of the folder's none.
    const named = async (words) => (await at.runtime.names(words, { previews: true })).results.map((file) => file.path);
    assert.ok((await named("types")).includes("types.pyi") && (await named("main")).includes("main.py"), `quick open finds them: ${JSON.stringify([await named("types"), await named("main")])}`);
    assert.deepEqual(await named("pack"), [], "a file of no format of its own none");

    // News of the folder (its watcher's): a file of one added, listed, the workbench told its level; removed, gone.
    told.length = 0;
    await at.write("tools/deep/more.pyi", "y: int\n");
    assert.deepEqual(await rows("tools/deep"), ["file:more.pyi", "file:run.py"]);
    assert.ok(told.some((dirs) => dirs === null || dirs.includes("tools/deep")), `its level told: ${JSON.stringify(told)}`);
    assert.deepEqual(await rows(), ["dir:tools", "doc:readme.md", "file:ext.vsix", "file:main.py", "file:types.pyi"], "the folder above it, no count");
    await fs.rm(path.join(at.root, "tools", "deep", "more.pyi"));
    await at.runtime.noticed(["tools/deep/more.pyi"]);
    assert.deepEqual(await rows("tools/deep"), ["file:run.py"]);
    await fs.rm(path.join(at.root, "tools", "deep"), { recursive: true });
    await at.runtime.noticed(["tools/deep"]);
    assert.deepEqual(await rows("tools"), ["file:build.py"], "a folder of them gone");

    // Opened by its path (全部文件's way, folder/locate): its row its document's, which the column lists (no `unlisted`).
    const located = await at.post("/__gallery/folder/locate", { path: "main.py" });
    assert.equal(located.status, 200, JSON.stringify(located.body));
    assert.equal(located.body.doc.unlisted, undefined, "listed: a file of the folder's own formats");
    const opened = (await level()).rows.find((row) => row.path === "main.py");
    assert.deepEqual([opened.kind, opened.key, opened.id, opened.format], ["doc", `doc:${located.body.doc.id}`, located.body.doc.id, "code"], "its document's row now");
    const where = await at.get(`/__gallery/folder/where?view=documents&key=${encodeURIComponent(`doc:${located.body.doc.id}`)}`);
    assert.equal(where.status, 200, `found in 文档: ${JSON.stringify(where.body)}`);
    assert.equal((await at.get(`/__gallery/folder/where?view=documents&key=${encodeURIComponent("file:types.pyi")}`)).status, 200, "a file row found by its key");
    const firstDoc = await at.get("/__gallery/folder/first?dir=");
    assert.equal(firstDoc.body.doc?.name, "readme.md", "the first document is a document's, never a file's");

    // VSIX deleted, Python renamed: its id kept (hidden with it), the gone one's id out of `hidden`.
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["f-vsix0001"] })).status, 200);
    const renamed = { ...PYTHON, name: "Py", extensions: [".py"] };
    assert.equal((await at.post("/__gallery/folder/settings", { formats: [renamed] })).status, 200);
    assert.deepEqual([(await stored()).formats, (await stored()).hidden], [[renamed], []], "the gone one's id out of hidden");
    assert.deepEqual(await rows(), ["dir:tools", "doc:readme.md", "doc:main.py"], "read again: .pyi and .vsix none of them now, main.py its document's row");
  }
} finally {
  for (const at of closers) await at.close().catch(() => {});
}
console.log("folder-own-formats: ok");
