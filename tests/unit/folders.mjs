import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import nodeFs from "node:fs";
import { parse as parseHtml } from "parse5";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { recordsOnDisk } from "../registry-records.mjs";
import { FORMATS, extensionOf, formatOf, loadFormat } from "../../src/formats/registry.mjs";
import { syncBuiltinESMExports } from "node:module";
import { VAULT_UP, createNameFinder, detectDialect, filesNamed, previewFolder, readVaultApp, rulesOf, scanFolder, vaultOf, vaultPlace } from "../../src/server/folder-scan.mjs";
import { appInFolder, attachmentPlace, readObsidianApp } from "../../src/server/folder-attachments.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";
import { watchFolder } from "../../src/server/folder-watch.mjs";
import { startProductionServer } from "../../src/server/production.mjs";
import { DEFAULT_SETTINGS, addFolder, folderFacts, folderId, folderIds, folderKey, folderRefusal, folderRoot, foldersEnabled, foldersFile, foldersOf, foldersShown, folderStateDirectory, forgetFolder, readFolders, relativeKey } from "../../src/shared/folders.mjs";
import { isFileId, isFolderId as isBareFolderId } from "../../src/core/ids.mjs";
import { globalPlaces } from "../../src/shared/gallery-paths.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { documentWriter } from "./fixtures/data-writes.mjs";
import { appOutlineAndFile, validOutline, withFolders, withOutlineLock, writeAppOutline } from "../../src/shared/outline.mjs";
import { extensionIdPattern, groupOf, isExtensionId, validGroups } from "../../src/shared/outline-shape.mjs";
import { PROJECT_ID, bareFolderId, folderProjectId, isFolderId, isProjectId, isWorkspaceId, projectKind } from "../../src/shared/project-id.mjs";
import { projectItem, projectOfPath } from "../../src/shared/workspace-address.mjs";
import { writeOldMark } from "../fixtures/migration/old-workspace.mjs";
import { kitSourceDirectory } from "../../src/shared/paths.mjs";

// Local folders, stage P1a (docs/folders.md): the project id's two
// prefixes, the folders' registry and what refuses a folder, a document's id, what a column lists (the rules), the
// store and its write fence, the watcher's fallback, the outline's folder columns, and the runtime through a real
// server (the tree, a read-only page, the media route, the page's stream, 添加本地文件夹…'s two requests); stage P1b:
// the real view, the Markdown dialect of an Obsidian vault kept in settings.json, where links lead (resolve), an icon of
// the document's meta.json, the search of the folders' documents. Since stage 1b
// a folder's id is random and kept (fp-<26 base32>), a document's its file id (the FileRegistry's: tests/unit/file-registry.mjs
// holds its rules), each document's state by that id under the data folder's documents/. Last, the folders' fingerprints: adding them, reading their trees,
// opening their pages, following their links, serving their pictures and searching them change not one byte of them
// and add no file to them.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folders-"));
const saved = { data: process.env.GALLERY_DATA_DIR, home: process.env.GALLERY_DEFAULT_WORKSPACE, folders: process.env.GALLERY_FOLDERS };
process.env.GALLERY_DATA_DIR = path.join(temporary, "data");
process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
// Every file of a folder (relative path -> sha256 of its bytes), dot names and all.
async function fingerprint(root) {
  const found = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) found[path.relative(root, full)] = "link";
      else if (entry.isDirectory()) { found[`${path.relative(root, full)}/`] = "dir"; await walk(full); }
      else found[path.relative(root, full)] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  };
  await walk(root);
  return found;
}

// K2 of the Obsidian alignment (2026-12-16): the paths a step touches through node:fs (its promises, its synchronous calls
// and its callbacks, the named imports of node:fs and node:fs/promises among them: syncBuiltinESMExports), [call, path].
async function touched(step) {
  const seen = [];
  const wraps = [];
  const wrap = (owner, name) => {
    const own = owner[name];
    if (typeof own !== "function") return;
    const wrapped = function (target, ...rest) {
      seen.push([name, typeof target === "string" || target instanceof URL || Buffer.isBuffer(target) ? String(target) : ""]);
      return own.call(this, target, ...rest);
    };
    if (typeof own.native === "function") wrapped.native = function (target, ...rest) {
      seen.push([`${name}.native`, String(target)]);
      return own.native.call(this, target, ...rest);
    };
    owner[name] = wrapped;
    wraps.push(() => { owner[name] = own; });
  };
  for (const name of ["stat", "lstat", "open", "readFile", "readdir", "opendir", "realpath", "access", "watch"]) wrap(nodeFs.promises, name);
  for (const name of ["stat", "lstat", "open", "readFile", "readdir", "opendir", "realpath", "access", "statSync", "lstatSync", "openSync", "readFileSync", "readdirSync", "opendirSync", "realpathSync", "accessSync", "existsSync", "createReadStream", "watch", "watchFile"]) wrap(nodeFs, name);
  syncBuiltinESMExports();
  try {
    return { result: await step(), seen };
  } finally {
    for (const undo of wraps) undo();
    syncBuiltinESMExports();
  }
}
// What of `seen` (touched's) is outside folder `root` in vault `vault` and none of what K2 may read there: whether each
// .obsidian on the way up is a folder, the vault's .obsidian/app.json; with `way`, the folders on the way themselves by
// their stat or real path alone (folderRefusal's overlap check, by the identity of each folder above, and the real path
// of the folder added: older than K2, no read of anything in them).
function readOutside(seen, vault, root, { way = false } = {}) {
  const key = (target) => path.resolve(target).toLowerCase();
  const inside = (target, folder) => key(target) === key(folder) || key(target).startsWith(`${key(folder)}${path.sep}`);
  const ups = [];
  for (let at = path.dirname(path.resolve(root)); inside(at, vault); at = path.dirname(at)) ups.push(at);
  const marks = new Set(ups.map((at) => key(path.join(at, ".obsidian"))));
  const app = key(path.join(vault, ".obsidian", "app.json"));
  const looks = new Set(["stat", "lstat", "realpath", "realpathSync", "realpathSync.native", "statSync", "lstatSync"]);
  const reads = new Set(["open", "readFile", "openSync", "readFileSync", "createReadStream"]);
  return seen.filter(([, target]) => target && inside(target, vault) && !inside(target, root)).filter(([call, target]) => {
    const at = key(target);
    if (at === app) return !looks.has(call) && !reads.has(call);
    if (marks.has(at)) return !looks.has(call);
    return !(way && ups.some((up) => key(up) === at) && looks.has(call));
  });
}

let server = null;
try {
  // ---------- the project id ----------
  const FP = `fp-${"a".repeat(25)}q`; // a folder's project id: fp- and a folder id (src/core/ids.mjs)
  const FILE = `${"k".repeat(25)}a`; // a document's id: its file id
  assert.ok(isProjectId("ws-0a1b2c") && isProjectId(FP) && !isProjectId("xx-0a1b2c") && !isProjectId("fp-0a1b2c") && !isProjectId(`fp-${"a".repeat(25)}`), "fp- and 26 base32 characters: the old six hex digits are no folder's");
  assert.ok(isWorkspaceId("ws-abcdef") && !isWorkspaceId(FP) && isFolderId(FP) && !isFolderId("ws-abcdef"));
  assert.equal(projectKind(FP), "folder");
  assert.equal(projectKind("ws-123456"), "workspace");
  assert.equal(projectKind("docs"), null);
  assert.deepEqual([bareFolderId(FP), folderProjectId(bareFolderId(FP)), isBareFolderId(bareFolderId(FP))], [FP.slice(3), FP, true], "its folder id, the FolderRegistry's (src/core/ids.mjs)");
  assert.deepEqual(projectItem(`~${FP}/${FILE}`), { ws: FP, slug: FILE, base: `/~${FP}` }, "a local folder's document is addressed as a workspace's");
  assert.equal(projectOfPath(`/~${FP}/generated/${FILE}.html`), FP);
  assert.ok(!extensionIdPattern.test(FP) && !extensionIdPattern.test("ws-a1b2c3") && isExtensionId("fp-notes"), "an extension's id is never a project's (~fp-…/… is a folder's document)");
  const kitState = await fs.readFile(path.join(kitSourceDirectory, "state.js"), "utf8");
  assert.ok(kitState.includes(PROJECT_ID), "the kit's state.js spells out the shared project id");
  // No address of the source still names the workspaces' prefix alone (the 21 places of the plan, 2026-12-05).
  const sources = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(mjs|js|ts|tsx)$/.test(entry.name)) sources.push(full);
    }
  };
  await walk(path.join(kitSourceDirectory, "..", ".."));
  const hardWired = [];
  // (The kit's state.js spells the whole of PROJECT_ID out, held to it above.)
  for (const file of sources) if (!file.endsWith("project-id.mjs") && !file.endsWith("state.js") && (await fs.readFile(file, "utf8")).includes("ws-[0-9a-f]{6}")) hardWired.push(path.relative(path.join(kitSourceDirectory, "..", ".."), file));
  assert.deepEqual(hardWired, [], "every project id pattern comes from src/shared/project-id.mjs");

  // ---------- always on ----------
  assert.equal(foldersEnabled({}), true, "on everywhere, the release too");
  assert.equal(foldersEnabled({ GALLERY_FOLDERS: "1" }), true, "the old switch set: no matter");
  assert.equal(foldersEnabled({ GALLERY_FOLDERS: "0" }), true, "GALLERY_FOLDERS=0 passed over: every folder one");

  // ---------- the registry ----------
  assert.equal(folderId(path.join(temporary, "nowhere")), null, "a folder's id is the registry's: none for a folder not registered (never a hash of its path)");
  assert.equal(folderKey("D:\\Notes", "win32"), folderKey("d:\\notes", "win32"), "one key however a path is spelt on Windows");
  assert.equal(folderKey(path.join(temporary, "Notes"), "darwin"), path.resolve(temporary, "Notes").toLowerCase(), "and on macOS");
  assert.equal(folderKey(path.join(temporary, "café").normalize("NFD"), "linux"), folderKey(path.join(temporary, "café").normalize("NFC"), "linux"), "NFC: a name macOS keeps decomposed is the same");
  assert.notEqual(folderKey(path.join(temporary, "Notes"), "linux"), folderKey(path.join(temporary, "notes"), "linux"), "not on Linux");
  const parsed = foldersOf(JSON.stringify({ version: 2, folders: [{ id: FP.slice(3), root: path.join(temporary, "a") }, { id: `${"b".repeat(25)}a`, root: path.join(temporary, "a") }, { id: FP.slice(3), root: path.join(temporary, "b") }, { id: "fp-0a1b2c", root: path.join(temporary, "c") }, { root: "relative" }, 3] }));
  assert.deepEqual(parsed.folders.map((entry) => [entry.id, path.basename(entry.root)]), [[FP.slice(3), "a"]], "each id and each path once, absolute, an id that is none left out, entries that are none left out");
  assert.deepEqual(foldersOf("not json"), { version: 2, folders: [], forgotten: [], legacy: [] });
  const old = foldersOf(JSON.stringify({ version: 1, folders: [{ root: path.join(temporary, "old"), added: "2026-12-05T00:00:00.000Z" }] }));
  assert.deepEqual([old.folders, old.legacy.map((entry) => path.basename(entry.root))], [[], ["old"]], "an entry of version 1 (no id) set apart for the one-time move, no column shows it");

  // ---------- refusals (2.1 of the plan) ----------
  const notes = path.join(temporary, "notes");
  await write(path.join(notes, "README.md"), "# Notes\n\nFirst paragraph.\n");
  const empty = { folders: [] };
  const refusalOf = async (target, extra = {}) => (await folderRefusal(target, { registry: empty, home: path.join(temporary, "user-home"), data: path.join(temporary, "data"), ...extra }))?.reason ?? null;
  assert.equal(await refusalOf("notes"), "relative");
  assert.equal(await refusalOf(path.join(temporary, "nowhere")), "missing");
  assert.equal(await refusalOf(path.join(notes, "README.md")), "file");
  assert.equal(await refusalOf(path.parse(temporary).root), "drive");
  await fs.mkdir(path.join(temporary, "user-home"), { recursive: true });
  assert.equal(await refusalOf(path.join(temporary, "user-home")), "home");
  await fs.mkdir(path.join(temporary, "data", "folders"), { recursive: true });
  assert.equal(await refusalOf(path.join(temporary, "data")), "data");
  assert.equal(await refusalOf(path.join(temporary, "data", "folders")), "data", "a folder in Gallery's data folder");
  assert.equal(await refusalOf(temporary), "data", "a folder holding Gallery's data folder");
  const workspace = path.join(temporary, "a-workspace");
  await writeOldMark(workspace);
  // An old workspace is one to migrate (legacy, gallery migrate).
  assert.equal(await refusalOf(workspace), "legacy", "a Gallery workspace: migrated");
  assert.equal(await refusalOf(notes), null);
  const registered = { folders: [{ id: FP.slice(3), root: notes, added: new Date().toISOString() }] };
  assert.equal(await refusalOf(notes, { registry: registered }), "added");
  assert.equal((await folderRefusal(notes, { registry: registered, home: path.join(temporary, "user-home"), data: path.join(temporary, "data") }))?.id, FP, "with its project id");
  await fs.mkdir(path.join(notes, "inner"), { recursive: true });
  assert.equal(await refusalOf(path.join(notes, "inner"), { registry: registered }), "overlap", "a folder in an added one");
  assert.equal((await folderRefusal(path.dirname(notes), { registry: registered, home: path.join(temporary, "user-home"), data: path.join(os.tmpdir(), "elsewhere-data") }))?.reason, "overlap", "a folder holding an added one");

  // ---------- documents' paths as keys (their ids are the FileRegistry's: tests/unit/file-registry.mjs) ----------
  assert.equal(relativeKey("a\\b.md", "linux"), "a/b.md", "the same with either slash");
  assert.equal(relativeKey("A/B.md", "win32"), "a/b.md", "lower case on Windows");
  assert.equal(relativeKey("A/B.md", "linux"), "A/B.md", "not on Linux");
  assert.equal(relativeKey("café.md".normalize("NFD"), "linux"), "café.md".normalize("NFC"), "NFC");

  // ---------- what a column lists ----------
  const tree = path.join(temporary, "tree");
  await write(path.join(tree, "README.md"), "root");
  await write(path.join(tree, "10-ten.md"), "ten");
  await write(path.join(tree, "2-two.md"), "two");
  await write(path.join(tree, "中文.md"), "中文");
  await write(path.join(tree, "journal", "a.markdown"), "a");
  await write(path.join(tree, "journal", "deep", "b.MD"), "b");
  await write(path.join(tree, "journal", "image.png"), "png");
  await write(path.join(tree, "text.rtf"), "no format of Gallery's (a .txt is a plain text document from MF-1: folder-formats.mjs)");
  await write(path.join(tree, ".hidden", "x.md"), "dot folder");
  await write(path.join(tree, ".dot.md"), "dot file");
  await write(path.join(tree, "node_modules", "pkg", "README.md"), "a package");
  await write(path.join(tree, "dist", "out.md"), "a build");
  await write(path.join(tree, "Vendor", "v.md"), "vendor, any case");
  await write(path.join(tree, ".gitignore"), "ignored/\nsecret.md\n*.draft.md\n!keep.draft.md\n");
  await write(path.join(tree, "ignored", "i.md"), "ignored");
  await write(path.join(tree, "secret.md"), "ignored");
  await write(path.join(tree, "x.draft.md"), "ignored");
  await write(path.join(tree, "keep.draft.md"), "kept by a negation");
  await write(path.join(tree, "journal", ".gitignore"), "local.md\n");
  await write(path.join(tree, "journal", "local.md"), "ignored below");
  await write(path.join(tree, "excluded", "e.md"), "excluded by the settings");
  await write(path.join(tree, "inside-ws", "gallery.json"), "{}");
  await write(path.join(tree, "inside-ws", "w.md"), "a workspace's folder: skipped whole");
  await fs.mkdir(path.join(tree, ".obsidian"), { recursive: true });
  const outside = path.join(temporary, "outside");
  await write(path.join(outside, "o.md"), "outside");
  await write(path.join(outside, "secret.png"), "outside picture");
  await fs.symlink(outside, path.join(tree, "linked"), "junction");
  const settings = { exclude: ["excluded/"], gitignore: true };
  const read = await scanFolder(tree, { settings });
  assert.deepEqual([...read.docs.keys()].sort(), ["10-ten.md", "2-two.md", "README.md", "keep.draft.md", "journal/a.markdown", "journal/deep/b.MD", "中文.md"].sort(), "the documents it lists");
  assert.ok([...read.docs.values()].every((format) => format === "markdown"));
  assert.deepEqual([...read.folders].sort(), ["journal", "journal/deep"], "the folders holding documents");
  assert.equal(read.obsidian, true);
  assert.equal(read.gitignored, 4, "ignored/, secret.md, x.draft.md and journal/local.md");
  const rules = rulesOf(tree, settings);
  await rules.load("", await fs.readdir(tree));
  assert.equal(rules.check("node_modules/pkg/README.md", null), "name", "passed over by its path alone, no stat");
  assert.equal(rules.check(".hidden/x.md", null), "name");
  assert.equal(rules.check("secret.md", false), "gitignore");
  assert.equal(rules.check("keep.draft.md", false), null);
  assert.equal(rules.check("excluded/e.md", false), "exclude");
  assert.equal((await scanFolder(tree, { settings: { exclude: [], gitignore: false } })).docs.has("secret.md"), true, "the settings can say .gitignore does not count");
  const preview = await previewFolder(tree, settings);
  // The preview counts the old workspaces below the root too (inside-ws: one).
  assert.deepEqual(preview, { documents: 7, html: 0, data: 0, text: 0, legacy: 0, media: { image: 1 }, folders: 3, gitignored: 4, obsidian: true, cut: false, coverage: { state: "complete" }, workspaces: 1 }, "the card's preview: documents (none of them .html, none CSV or JSONL, none a plain text file, none an old Gallery document), its picture, the folders they are in, skipped, Obsidian");
  assert.deepEqual(FORMATS.map(({ id: format }) => format), ["markdown", "gallery-html", "web-html", "xlsx", "csv", "json", "jsonl", "yaml", "text", "latex", "code", "gallery-legacy"], "Markdown, from 2a a Gallery HTML document (never by its name: tests/unit/gallery-html.mjs), from stage P5 plain .html (tests/unit/folder-web.mjs), from stage P7 CSV and JSONL (tests/unit/folder-data.mjs), from X2 an Excel workbook (tests/unit/sheet-readonly.mjs), from MF-1 plain text, JSON and YAML (tests/unit/folder-formats.mjs), a LaTeX source (tests/unit/latex-files.mjs), from A2 code files (found when opened, never scanned: tests/unit/code-files.mjs), from 2b an old Gallery document in a folder (by its folder's names alone: tests/unit/gallery-file.mjs)");
  assert.equal(formatOf("a/B.MARKDOWN").id, "markdown");
  assert.equal(formatOf("a.mdx"), null, ".mdx is not listed in this version");
  assert.equal(extensionOf(".md"), "");
  assert.equal(typeof (await loadFormat(formatOf("a.md"))).view, "function");
  // The registry names the real renderer (P1b): Markdown's view of src/formats/markdown/, its title by the rule of 3.4.
  const shown = (await loadFormat(formatOf("a.md"))).view("Intro\n\n<script>alert(1)</script>\n\n![shot](assets/a%20b.png)\n", { doc: "doc-abcdefgh", name: "周报.md" });
  assert.equal(shown.title.text, "周报", "no heading: the file's name");
  assert.ok(shown.text.includes('data-doc-id="doc-abcdefgh"') && shown.text.includes('<h1 class="doc-title"></h1>') && shown.text.includes("<title>周报</title>"), "the file's name: the page's <title>, no words in its h1 (stage P2c: said in grey where it is served)");
  assert.ok(shown.text.includes("&lt;script&gt;alert(1)&lt;/script&gt;") && !shown.text.includes("<script>alert"), "an HTML block of nothing shown: its source, escaped");
  assert.ok(shown.text.includes('<figure class="doc-image"') && shown.text.includes('<img src="assets/a%20b.png" alt="shot">'), "a picture alone: a picture block, its address as written (served through the media route)");
  // The dialect worked out from the folder: an Obsidian vault has wikilinks, and soft breaks shown as breaks unless strictLineBreaks.
  assert.deepEqual(await detectDialect(tree), { obsidian: true, wikilinks: true, breaks: true });
  await write(path.join(tree, ".obsidian", "app.json"), JSON.stringify({ strictLineBreaks: true, attachmentFolderPath: "./attachments" }));
  assert.deepEqual(await detectDialect(tree), { obsidian: true, wikilinks: true, breaks: false, attachments: "./attachments" });
  await fs.rm(path.join(tree, ".obsidian", "app.json"));
  assert.deepEqual(await detectDialect(outside), { obsidian: false, wikilinks: false, breaks: false });

  // K2 (the Obsidian alignment, 2026-12-16): a folder of a vault added alone is the vault's. The nearest .obsidian folder up,
  // the folder itself first and VAULT_UP folders above it at most; its app.json read; links and attachments in the folder alone.
  {
    const vault = path.join(temporary, "k2", "V");
    const inner = path.join(vault, "a", "b");
    await write(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ strictLineBreaks: true, attachmentFolderPath: "a/b/files", useMarkdownLinks: true, newLinkFormat: "absolute" }));
    await write(path.join(vault, "根上的笔记.md"), "on the vault's root");
    await write(path.join(vault, "a", "旁边.md"), "beside the folder");
    await write(path.join(inner, "Inner.md"), "inner");
    const k2Before = await fingerprint(vault);
    assert.deepEqual(await vaultOf(inner), { dir: vault, up: 2, inner: "a/b" });
    assert.deepEqual(await vaultOf(vault), { dir: vault, up: 0, inner: "" }, "the vault itself");
    const { result: dialect, seen } = await touched(async () => ({
      dialect: await detectDialect(inner),
      app: await readObsidianApp(inner),
      preview: await previewFolder(inner),
      scan: await scanFolder(inner),
    }));
    assert.deepEqual(dialect.dialect, { obsidian: true, wikilinks: true, breaks: false, attachments: "files", vault: "../.." }, "the vault's dialect, its app.json read (strictLineBreaks), its attachments folder read into the folder, the way up kept");
    assert.deepEqual(dialect.app, { app: { strictLineBreaks: true, attachmentFolderPath: "files", useMarkdownLinks: true, newLinkFormat: "relative" }, problem: null, up: 2, file: "../../.obsidian/app.json" }, "its settings as they apply to the folder: the place in it, its links written from the document");
    assert.equal(dialect.preview.obsidian, true, "添加本地文件夹…'s preview: an Obsidian vault's");
    assert.deepEqual([...dialect.scan.docs.keys()], ["Inner.md"], "the folder's own documents alone, nothing of the vault's root nor of the folder beside");
    assert.deepEqual(readOutside(seen, vault, inner), [], `outside the folder: whether each .obsidian up is a folder, and the vault's app.json, nothing else: ${JSON.stringify(seen.filter(([, target]) => target.startsWith(vault)))}`);
    assert.ok(seen.some(([call, target]) => call === "open" && path.resolve(target) === path.join(vault, ".obsidian", "app.json")), "its app.json read by its handle");
    assert.deepEqual(await fingerprint(vault), k2Before, "the vault as it was");
    // A picture pasted there: the vault's place read into the folder; a place outside it (the vault's root among them) the folder's root.
    const app = dialect.app.app;
    assert.deepEqual([attachmentPlace({ docPath: "sub/Inner.md", app }).dir, attachmentPlace({ docPath: "sub/Inner.md", app }).link("i.png")], ["files", { src: "../files/i.png", wiki: false }], "in the folder, by a path from the document (never one from the vault's root)");
    assert.deepEqual(["a/b/files", "A/B/pics/x", "/", "", "attachments", "a/bb/x", "a/b", "./here", "./", "../up", "a/b/../c"].map((written) => vaultPlace(written, "a/b", "win32")), ["files", "pics/x", "/", "/", "/", "/", "/", "./here", "./", "/", "/"], "a vault's place as the folder has it");
    assert.equal(vaultPlace("A/B/pics", "a/b", "linux"), "/", "a case of its own where the disk has one");
    assert.deepEqual(appInFolder({ attachmentFolderPath: "x" }, ""), { attachmentFolderPath: "x" }, "the vault itself: as written");
    // Nearest first: an .obsidian folder of the folder's parent.
    await fs.mkdir(path.join(vault, "a", ".obsidian"));
    assert.deepEqual(await detectDialect(inner), { obsidian: true, wikilinks: true, breaks: true, vault: ".." }, "the nearest vault, its own settings (none: Obsidian's defaults)");
    await fs.rmdir(path.join(vault, "a", ".obsidian"));
    // An .obsidian that is a file is no vault: the next one up (here none).
    const plain = path.join(temporary, "k2", "W");
    await write(path.join(plain, ".obsidian"), "a file");
    await fs.mkdir(path.join(plain, "a"), { recursive: true });
    assert.deepEqual([await detectDialect(plain), await detectDialect(path.join(plain, "a"))], [{ obsidian: false, wikilinks: false, breaks: false }, { obsidian: false, wikilinks: false, breaks: false }], "a file called .obsidian: no vault");
    assert.equal((await readObsidianApp(path.join(plain, "a"))).app, null);
    // VAULT_UP folders up at most.
    assert.equal(VAULT_UP, 8);
    const eight = path.join(vault, ...Array.from({ length: 8 }, (_, at) => `d${at + 1}`));
    const nine = path.join(eight, "d9");
    await fs.mkdir(nine, { recursive: true });
    assert.equal((await detectDialect(eight)).vault, "../../../../../../../..", "eight folders up: the vault's");
    assert.deepEqual(await detectDialect(nine), { obsidian: false, wikilinks: false, breaks: false }, "nine: none");
    // A vault above whose .obsidian is a link (a junction out of it): a vault (Obsidian's defaults), its app.json counting for nothing, said.
    const linkedVault = path.join(temporary, "k2", "L");
    await write(path.join(temporary, "k2", "away", "app.json"), '{"strictLineBreaks":true}');
    await fs.mkdir(path.join(linkedVault, "a"), { recursive: true });
    await fs.symlink(path.join(temporary, "k2", "away"), path.join(linkedVault, ".obsidian"), "junction");
    assert.deepEqual(await readVaultApp(path.join(linkedVault, "a")), { vault: { dir: linkedVault, up: 1, inner: "a" }, app: {}, problem: "outside", file: "../.obsidian/app.json" });
    assert.equal((await detectDialect(path.join(linkedVault, "a"))).breaks, true, "its app.json not read");
  }
  assert.deepEqual(await filesNamed(tree, "README.MD"), ["README.md"], "a file by its name, case alike, where a column looks");
  assert.deepEqual(await filesNamed(tree, "README.md", { settings }), ["README.md"], "not in node_modules, not in an ignored folder");
  // Many asked at once (a page's pictures by their names alone): one walk for the first, one more for all the others, not one each.
  {
    let walks = 0;
    const find = createNameFinder(tree, () => { walks++; return { settings, rules: rulesOf(tree, settings) }; });
    const first = find("README.MD");
    await Promise.resolve();
    const others = Array.from({ length: 30 }, (_, at) => find(`none-${at}.png`));
    const again = find("readme.md");
    assert.deepEqual([await first, await again, (await Promise.all(others)).flat(), walks], [["README.md"], ["README.md"], [], 2]);
  }

  // ---------- the store and its fence ----------
  const storeId = folderProjectId(`${"s".repeat(25)}a`);
  const state = folderStateDirectory(storeId);
  const store = await openFolderStore({ id: storeId, root: tree });
  const firstRead = await store.reconcile(read.docs);
  assert.equal(firstRead.made.length, 7, "a first read gives every document its id");
  assert.equal(Object.keys(recordsOnDisk(process.env.GALLERY_DATA_DIR, "s".repeat(25) + "a")).length, 7, "kept among the FileRegistry's records of the folder (<data>/files.db)");
  assert.equal(nodeFs.existsSync(path.join(state, "docs.json")), false, "no docs.json: who a file is, is the registry's alone");
  const readmeId = store.idOf(path.join(tree, "README.md"));
  assert.ok(isFileId(readmeId), "its id a file id: random, 26 lower-case base32 characters (src/core/ids.mjs)");
  assert.equal(store.fileOf(readmeId), path.join(tree, "README.md"));
  const born = store.bornOf(readmeId);
  assert.ok(Math.abs(born - Date.now()) < 60_000, "born when Gallery first saw it");
  assert.ok(store.isSource(path.join(tree, "journal", "deep", "b.MD")) && !store.isSource(path.join(tree, "text.rtf")));
  const without = new Map(read.docs);
  without.delete("README.md");
  assert.deepEqual((await store.reconcile(without)).lost, ["README.md"]);
  assert.equal(store.fileOf(readmeId), null, "gone: no file");
  assert.equal(store.recordOf(readmeId).gone, true, "kept, marked missing");
  await store.reconcile(read.docs);
  assert.equal(store.idOf(path.join(tree, "README.md")), readmeId, "back as it was (the same inode, size and time): its old id again");
  assert.equal(store.bornOf(readmeId), born, "and its first birth");
  // The fence: a document, a file of assets/ beside one, the folder's data folder, a document's kept state; nothing else.
  assert.ok(store.allowed(path.join(tree, "README.md")));
  assert.ok(store.allowed(path.join(tree, "assets", "image-0123456789ab.png")), "an attachment beside a document");
  assert.ok(store.allowed(path.join(tree, "journal", "assets", "x.png")));
  assert.ok(store.allowed(path.join(state, "anything.json")));
  assert.ok(store.allowed(createDocumentStates().for(readmeId).meta), "what Gallery keeps of a document (documents/<file id>/)");
  for (const refused of [path.join(tree, "doc-abcdefgh", "doc.html"), path.join(tree, "new.md"), path.join(tree, "text.rtf"), path.join(tree, "assets", "deeper", "x.png"), path.join(outside, "o.md"), path.join(tree, "excluded", "e.md")]) {
    assert.equal(store.allowed(refused), false, `the fence refuses ${refused}`);
    await assert.rejects(store.write(refused, "x"), { code: "FENCE" });
  }
  assert.equal(await fs.access(path.join(tree, "doc-abcdefgh")).then(() => true, () => false), false, "nothing made in the user's folder by a refused write");
  const done = store.creating("new.md");
  assert.ok(store.allowed(path.join(tree, "new.md")), "a document being made");
  done();
  assert.equal(store.allowed(path.join(tree, "new.md")), false);
  // A write of a document: whole, its temp file not in the user's folder (same volume: the state's tmp/); the DocumentService's
  // (1c: tests/unit/fixtures/data-writes.mjs documentWriter), never the store's own.
  const twoFile = path.join(tree, "2-two.md");
  await assert.rejects(store.write(twoFile, "x"), { code: "FENCE" }, "a document's own file: no write of the store's");
  const writeDoc = documentWriter(store);
  assert.equal(await writeDoc(twoFile, "changed", { expect: "not what it holds" }), false, "held to what it holds");
  assert.equal(await writeDoc(twoFile, "two, written", { expect: "two" }), true);
  assert.equal(await fs.readFile(twoFile, "utf8"), "two, written");
  assert.ok(!(await fs.readdir(tree)).some((name) => name.endsWith(".tmp")), "no temp file left in the folder");
  await fs.writeFile(twoFile, "two");
  await fs.link(path.join(tree, "10-ten.md"), path.join(temporary, "ten-link.md"));
  await assert.rejects(writeDoc(path.join(tree, "10-ten.md"), "x"), { code: "LINKED" }, "a file with two names is never written");

  // ---------- the watcher ----------
  {
    const heard = [];
    const watcher = watchFolder(tree, (relative) => heard.push(relative), { folders: true });
    // 0.5.2: no walk of its own: the root as it starts, a folder once the runtime is about to read it (addDirs: tests/unit/folder-watch-dirs.mjs).
    assert.deepEqual(watcher.dirs, [""], "the root alone as it starts");
    watcher.addDirs(["journal", "journal/deep", "node_modules", "node_modules/pkg", ".git"]);
    assert.ok(watcher.folders.some((folder) => folder.endsWith(path.join("journal", "deep"))) && !watcher.folders.some((folder) => folder.includes("node_modules")), "one watch a folder, never of a folder passed over by name");
    await fs.writeFile(path.join(tree, "journal", "deep", "b.MD"), "b again");
    await fs.writeFile(path.join(tree, "journal", "deep", ".gitignore"), "*.tmp\n");
    await fs.writeFile(path.join(tree, "node_modules", "pkg", "README.md"), "not told");
    for (let tries = 0; tries < 50 && (!heard.includes("journal/deep/b.MD") || !heard.includes("journal/deep/.gitignore")); tries++) await new Promise((resolve) => setTimeout(resolve, 40));
    watcher.close();
    assert.ok(heard.includes("journal/deep/.gitignore"), "a nested .gitignore can change the listing");
    assert.ok(heard.includes("journal/deep/b.MD"), `a change told by its path: ${heard.join(", ")}`);
    assert.ok(!heard.some((relative) => relative?.startsWith("node_modules")), "news of node_modules never told");
    // Out of watches (Linux's ENOSPC): since 0.5.2 degraded (the levels kept looked at again), never the whole folder read again every 5 s.
    let whole = 0;
    let warned = 0;
    const noMore = () => { throw Object.assign(new Error("no space"), { code: "ENOSPC" }); };
    const degraded = watchFolder(tree, (relative) => { if (relative === null) whole++; }, { folders: true, watch: noMore, every: 20, recheckEvery: 20, onPoll: () => { warned = 100; }, onDegrade: () => { warned++; } });
    await new Promise((resolve) => setTimeout(resolve, 120));
    degraded.close();
    assert.ok(!degraded.polling && degraded.mode === "degraded" && warned === 1 && whole === 0, "ENOSPC: degraded and said once, the folder never read again whole");
  }

  // ---------- the outline's folder columns ----------
  assert.deepEqual(groupOf({ id: FP, folder: FP, title: " x ", workspace: "ws-000000" }), { id: FP, folder: FP, title: "x" }, "a folder's column keeps its place and the name the reader gave it (2026-12-13), nothing else");
  assert.deepEqual(groupOf({ id: FP, folder: FP, title: "  " }), { id: FP, folder: FP }, "an empty name: the folder's");
  assert.deepEqual(groupOf({ id: FP }), { id: FP }, "as an older Gallery writes it back: a column of the user's");
  assert.ok(validGroups([{ id: "docs" }, { id: FP, folder: FP }]));
  assert.ok(!validOutline({ groups: [{ id: "docs" }, { id: FP, folder: FP }], children: { "": [], [`:${FP}`]: ["weekly"] } }), "no entry of the outline in a folder's column");
  assert.ok(!validOutline({ groups: [{ id: "docs" }], children: { "": [`~${FP}/${FILE}`] } }), "a folder's document is no entry of the outline");
  await withOutlineLock(() => writeAppOutline({ groups: [{ id: "docs" }, { id: FP, folder: FP }], children: { "": [] } }));
  assert.deepEqual(JSON.parse(await fs.readFile(globalPlaces().workbench, "utf8")).groups[1], { id: FP, folder: FP }, "written with no children");
  await fs.rm(globalPlaces().workbench);
  const columns = [{ id: "docs" }, { id: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", folder: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa" }, { id: "g-abcd" }, { id: "fp-ccccccccccccccccccccccccca", folder: "fp-ccccccccccccccccccccccccca" }];
  assert.deepEqual(withFolders(columns, ["fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", "fp-bbbbbbbbbbbbbbbbbbbbbbbbba"]).map(({ id: column }) => column), ["docs", "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", "g-abcd", "fp-bbbbbbbbbbbbbbbbbbbbbbbbba"], "kept where it is, one no longer registered taken out, a new one last");
  assert.equal(withFolders(columns, null), columns, "local folders off: left as they are");
  assert.deepEqual(withFolders([{ id: "docs" }, { id: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", owner: "ws-aaaaaa" }, { id: "g-abcd" }], ["fp-aaaaaaaaaaaaaaaaaaaaaaaaaa"]), [{ id: "docs" }, { id: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", folder: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa" }, { id: "g-abcd" }], "as an older Gallery wrote it back: the folder's again, where it stands");

  // ---------- the registry, written ----------
  const added = await addFolder(notes);
  assert.deepEqual([isFolderId(added.id), added.added, folderId(notes)], [true, true, added.id], "a random id, kept: the registry says it of its path");
  assert.equal(readFolders().folders[0].root, nodeFs.realpathSync.native(notes), "its root kept as its real path");
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(folderStateDirectory(added.id), "settings.json"), "utf8")), DEFAULT_SETTINGS, "its settings in Gallery's data folder");
  assert.equal((await addFolder(notes)).added, false, "added again: answered, not registered twice");
  assert.equal(readFolders().folders.length, 1);
  assert.equal(folderRoot(added.id), notes);
  assert.deepEqual(foldersShown(), [added.id]);
  assert.deepEqual(folderFacts()[added.id], { name: "notes", root: notes, there: true });
  await assert.rejects(addFolder(workspace), (error) => error.refusal?.reason === "legacy");
  assert.equal(folderIds().size, 1);
  assert.deepEqual(await forgetFolder(added.id), [notes]);
  assert.deepEqual(readFolders().folders, []);
  assert.equal(nodeFs.existsSync(path.join(folderStateDirectory(added.id), "settings.json")), true, "forgotten: its state stays");
  assert.deepEqual(readFolders().forgotten.map((entry) => entry.id), [added.id.slice(3)], "kept among the forgotten, its id with it");
  const again = await addFolder(notes);
  assert.deepEqual([again.id, again.added, readFolders().forgotten], [added.id, true, []], "added again: the same folder, its id (and its documents' ids and state) again");
  await forgetFolder(again.id);
  await fs.rm(foldersFile(), { force: true });

  // ---------- the runtime, through a server ----------
  const home = process.env.GALLERY_DEFAULT_WORKSPACE;
  await writeOldMark(home); // 我的文档 an old workspace: to migrate
  const library = path.join(temporary, "library");
  await write(path.join(library, "2-plan.md"), "# Plan\n\nThe plan's words.\n");
  await write(path.join(library, "10-later.md"), "Later\nline two\n");
  await write(path.join(library, "日记.md"), "今天\n\n![图](pics/a.png)\n");
  await write(path.join(library, "pics", "a.png"), "PNGDATA");
  await write(path.join(library, "pics", "b.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  await write(path.join(library, "pics", "notes.rtf"), "not a picture (nor a document: a .txt is a plain text file from MF-1)");
  await write(path.join(library, "projects", "alpha", "notes.md"), "alpha");
  await write(path.join(library, "projects", "beta.md"), "beta");
  await write(path.join(library, "big.md"), "x".repeat(2_000_001));
  await fs.writeFile(path.join(library, "gbk.md"), Buffer.from([0xc4, 0xe3, 0xba, 0xc3])); // 你好 in GBK: no UTF-8
  await fs.symlink(outside, path.join(library, "out"), "junction");
  const before = await fingerprint(library);

  server = await startProductionServer({ port: 0, web: null, signals: false, log: { log() {}, warn() {}, error: console.error } });
  const origin = `http://127.0.0.1:${server.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));

  // 添加本地文件夹…: the preview first, nothing registered; then the add, the column right after the one the menu was opened on.
  const previewed = await post("folder-preview", { path: library });
  assert.equal(previewed.status, 200, JSON.stringify(previewed.body));
  assert.deepEqual([previewed.body.documents, previewed.body.folders, previewed.body.gitignored, previewed.body.obsidian], [7, 3, 0, false], JSON.stringify(previewed.body));
  assert.deepEqual(readFolders().folders, [], "the preview registers nothing");
  const refused = await post("folder-preview", { path: workspace });
  assert.deepEqual([refused.status, refused.body.reason], [409, "legacy"]);
  assert.match(refused.body.message, /gallery migrate|迁移/);
  assert.equal((await post("folder-add", { path: home, after: "docs" })).body.reason, "legacy", "the home workspace too");
  const userColumn = await post("outline", { outline: { groups: [{ id: "docs" }, { id: "g-user" }], children: { "": [], ":g-user": [] } } });
  assert.equal(userColumn.status, 200, JSON.stringify(userColumn.body));
  const made = await post("folder-add", { path: library, after: "docs" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const libraryId = folderId(library);
  assert.ok(isFolderId(libraryId));
  assert.deepEqual([made.body.id, made.body.column, made.body.existing], [libraryId, libraryId, false]);
  const outline = await (await fetch(`${origin}/__gallery/workspace/outline`)).json();
  assert.deepEqual(outline.outline.groups.map(({ id: column }) => column), ["docs", libraryId, "g-user"], "right after the column the menu was opened on");
  // The outline also says 我的文档 (unified: here an old workspace to migrate).
  const { unified: unifiedFacts, ...shownFolders } = outline.folders;
  assert.deepEqual(shownFolders, { on: true, list: { [libraryId]: { name: "library", root: library, there: true } }, loose: {}, previews: [], pageConflicts: {}, recent: { limit: 10, hidden: false, ids: [] } }, "the folders, the files opened by themselves (2b: none here; nor a picture, PDF or media file granted by itself) and the 临时文件 list (empty, its default limit)");
  assert.equal(unifiedFacts?.default?.old?.workspace, true, "我的文档, an old workspace");
  assert.equal((await post("folder-add", { path: library, after: "g-user" })).body.existing, true, "added before: only answered");
  assert.deepEqual((await appOutlineAndFile()).outline.groups.map(({ id: column }) => column), ["docs", libraryId, "g-user"], "and left where it is");
  assert.equal((await post("folder-preview", { path: path.join(library, "projects") })).body.reason, "overlap");

  // The tree, a folder at a time: folders first, names as a person reads them.
  const base = `${origin}/~${libraryId}`;
  const level = async (dir) => (await fetch(`${base}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
  const top = await level("");
  assert.deepEqual(top.folders.map(({ name }) => name), ["projects"], "pics holds no document: not listed");
  assert.deepEqual(top.documents.map(({ name }) => name), ["2-plan.md", "10-later.md", "big.md", "gbk.md", "日记.md"], "2- before 10-");
  assert.ok(top.documents.every(({ id: docId, format }) => isFileId(docId) && format === "markdown"));
  const projects = await level("projects");
  assert.deepEqual([projects.folders.map(({ path: dir }) => dir), projects.documents.map(({ path: file }) => file)], [["projects/alpha"], ["projects/beta.md"]]);
  assert.equal((await fetch(`${base}/__gallery/folder/tree?dir=..`)).status, 400, "no way out of the folder");
  assert.equal((await fetch(`${base}/__gallery/folder/tree?dir=nowhere`)).status, 404);
  assert.equal((await fetch(`${origin}/~${FP}/__gallery/folder/tree`)).status, 404, "a folder not registered");
  const planId = top.documents[0].id;
  assert.deepEqual((await (await fetch(`${base}/__gallery/folder/doc?id=${planId}`)).json()).doc, { id: planId, name: "2-plan.md", path: "2-plan.md", dir: "", format: "markdown" });

  // A document's page: the editor's (stage P2a-1: its edit map says the Markdown profile, no package's block in its
  // menus), its live stream, its title its opening heading.
  const page = await fetch(`${base}/generated/${planId}.html`);
  assert.equal(page.status, 200);
  assert.ok(page.headers.get("content-security-policy").includes("frame-ancestors 'self'"));
  const html = await page.text();
  assert.ok(/<h1 class="doc-title"[^>]*>Plan<\/h1>/.test(html) && html.includes("The plan's words."), "its title (its opening heading of plain words: the real view, P1b) and its text");
  assert.ok(html.includes("/src/editor/page/editor.mjs") && !html.includes("/src/editor/page/folder-page.mjs"), "the editor's page");
  const editMap = JSON.parse(/<script type="application\/json" id="doc-edit-map"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.deepEqual([editMap.slug, editMap.profile, editMap.components], [planId, "markdown", []], "its map: the Markdown profile, no package's block");
  assert.ok(html.includes(`/~${libraryId}/__gallery/events?slug=${planId}`), "its stream, under its folder's base");
  assert.ok(html.includes('class="doc-page"') && !html.includes("data-doc-present"));
  const diaryId = top.documents.find(({ name }) => name === "日记.md").id;
  const diary = await (await fetch(`${base}/generated/${diaryId}.html`)).text();
  assert.ok(diary.includes(`/~${libraryId}/__gallery/folder/file/${diaryId}?src=pics%2Fa.png`), "a picture through the folder's media route");
  const bigId = top.documents.find(({ name }) => name === "big.md").id;
  const bigPage = await (await fetch(`${base}/generated/${bigId}.html`)).text();
  // Over 2 MB (A6): the text page's raw view, not a page that says it cannot show the file (the editor's and the folder page's
  // modules are neither on it), its config saying why ("fallback") and its text the file's.
  const rawOnly = (html) => html.includes("/src/editor/page/text-view/index.mjs") && !html.includes("/src/editor/page/editor.mjs") && !html.includes("/src/editor/page/folder-page.mjs") && !html.includes("data-folder-problem");
  assert.ok(bigPage.includes('"fallback":"large"') && rawOnly(bigPage), "over 2 MB: its raw text page, a line saying why");
  // Its own stream (the source view's: "source <hash>") tells it the hash of the bytes its page reads (its text is not in a page past
  // 1 MB: it asks for it): no reload, again and again.
  const pageToken = /"token":"([^"]+)"/.exec(bigPage)?.[1];
  const bigRead = await (await fetch(`${base}/__gallery/folder/text-read`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": pageToken }, body: JSON.stringify({ slug: bigId, source: true }) })).json();
  // (Its one line of 2 MB is past TEXT_LINE_LIMIT: cut where the text page cuts a line, its cut marked, as any raw view's.)
  assert.ok(bigRead.ok && bigRead.fallback === "large" && bigRead.size === 2_000_001 && bigRead.view === true && bigRead.cuts.length === 1, `its text read for the raw page, the reason with it: ${JSON.stringify({ ...bigRead, text: String(bigRead.text).length })}`);
  const servedAt = bigRead.sse;
  const bigStream = new AbortController();
  const bigEvents = await fetch(`${base}/__gallery/events?slug=${bigId}&view=source`, { signal: bigStream.signal });
  const bigReader = bigEvents.body.getReader();
  let bigSaid = "";
  for (let tries = 0; tries < 20 && !/source [0-9a-f]{16}/.test(bigSaid); tries++) {
    const next = await Promise.race([bigReader.read(), new Promise((resolve) => setTimeout(() => resolve(null), 250))]);
    if (next?.value) bigSaid += new TextDecoder().decode(next.value);
  }
  bigStream.abort();
  assert.ok(servedAt && bigSaid.includes(`data: source ${servedAt}`), `a large file's page and its stream agree on its version: ${servedAt} / ${bigSaid}`);
  const gbkId = top.documents.find(({ name }) => name === "gbk.md").id;
  const gbkPage = await (await fetch(`${base}/generated/${gbkId}.html`)).text();
  assert.ok(gbkPage.includes('"fallback":"encoding"') && rawOnly(gbkPage), "not UTF-8: its raw text page too, read as the encoding it is");
  assert.equal((await fetch(`${base}/generated/${"z".repeat(25)}a.html`)).status, 404);

  // The media route (3.9): from the document's folder, the real path still in the folder, pictures alone, an SVG sandboxed.
  const media = (src, doc = diaryId) => fetch(`${base}/__gallery/folder/file/${doc}?src=${encodeURIComponent(src)}`);
  const png = await media("pics/a.png");
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.equal(await png.text(), "PNGDATA");
  const svg = await media("./pics/b.svg");
  assert.equal(svg.headers.get("content-security-policy"), "sandbox", "an SVG runs nothing");
  assert.equal((await media("pics/notes.rtf")).status, 404, "not a picture");
  assert.equal((await media("../outside/secret.png")).status, 404, "out of the folder by ..");
  assert.equal((await media("out/secret.png")).status, 404, "out of the folder by a link");
  assert.equal((await media("/pics/a.png")).status, 200, "/… from the folder's root");
  assert.equal((await media("https://example.com/a.png")).status, 404, "a web address is the page's to load, never the route's");
  assert.equal((await fetch(`${base}/__gallery/folder/doc?id=${planId}`, { method: "POST" })).status, 405, "it reads only");

  // A file changed: its page's stream is told the new version.
  const stream = new AbortController();
  const events = await fetch(`${base}/__gallery/events?slug=${planId}`, { signal: stream.signal });
  const reader = events.body.getReader();
  const decoder = new TextDecoder();
  let said = "";
  // One read waits at a time (a read given up on would take the next message with it): a write is told once its file is
  // quiet (stage P2a-1: the announcer's 1.5 s, as a workspace's), later than a read's half second.
  let reading = null;
  const hear = async (want) => {
    const until = Date.now() + 8000;
    while (!want.test(said) && Date.now() < until) {
      reading ??= reader.read();
      const next = await Promise.race([reading, new Promise((resolve) => setTimeout(() => resolve(null), 500))]);
      if (next === null) continue;
      reading = null;
      if (next.value) said += decoder.decode(next.value, { stream: true });
    }
    return want.test(said);
  };
  assert.ok(await hear(/data: report [0-9a-f]{16}/), "told its version as it connects");
  const first = /data: report ([0-9a-f]{16})/.exec(said)[1];
  said = "";
  await fs.writeFile(path.join(library, "2-plan.md"), "# Plan\n\nChanged by someone else.\n");
  const versions = () => [...said.matchAll(/data: report ([0-9a-f]{16})/g)].map((match) => match[1]);
  await hear(/data: report [0-9a-f]{16}/);
  assert.ok(versions().length && versions().every((version) => version !== first), `told the new version: ${said}`);
  stream.abort();
  await fs.writeFile(path.join(library, "2-plan.md"), "# Plan\n\nThe plan's words.\n");

  // A document added and one taken away: the tree follows.
  await write(path.join(library, "3-new.md"), "new");
  let names = [];
  for (let tries = 0; tries < 60; tries++) {
    names = (await level("")).documents.map(({ name }) => name);
    if (names.includes("3-new.md")) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(names.includes("3-new.md") && names.indexOf("3-new.md") === 1, `a new file listed in its place: ${names}`);
  await fs.rm(path.join(library, "3-new.md"));
  for (let tries = 0; tries < 60 && names.includes("3-new.md"); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    names = (await level("")).documents.map(({ name }) => name);
  }
  assert.ok(!names.includes("3-new.md"), "and one taken away gone");

  // The search reads the folder's files (in the background, from the first search on) and writes none of them.
  const searchFor = async (words) => {
    let answer = null;
    for (let tries = 0; tries < 80; tries++) {
      answer = await (await fetch(`${origin}/__gallery/workspace/search?q=${encodeURIComponent(words)}`)).json();
      if (!answer.pending) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return answer;
  };
  const planned = await searchFor("plan's words");
  assert.ok(planned.ok && !planned.pending, `every document read: ${JSON.stringify(planned).slice(0, 200)}`);
  const planHit = planned.results.find((result) => result.slug === `~${libraryId}/${planId}`);
  assert.ok(planHit && planHit.count === 1 && planHit.hits[0].text.includes("plan's words"), `a folder's document found by its words: ${JSON.stringify(planned.results)}`);
  assert.deepEqual([planHit.doc.id, planHit.doc.path, planHit.doc.folder, planHit.doc.title], [planId, "2-plan.md", libraryId, "Plan"], "with what the workbench lists it by");

  // ---------- an Obsidian vault: the dialect, links, an icon, the search, the fingerprint ----------
  const vault = path.join(temporary, "vault");
  await write(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ strictLineBreaks: false, attachmentFolderPath: "files" }));
  await write(path.join(vault, "Home.md"), [
    "---", "title: 首页", "tags: [a, b]", "---", "Intro line one", "line two", "",
    "See [[Other]], [[sub/Deep#第二部分|the second part]], [[Same]], [[Nowhere]] and [[#本页标题]].", "",
    "[md](sub/Deep.md#第二部分) [anchor](#本页标题) [up](../outside/o.md) [pic](files/p.png) [web](https://example.com) [dir](sub/) [rtf](notes.rtf) [deep](sub/Deep.md#deep)", "",
    "![[p.png]]", "", "Amid ![[q.png]] words.", "",
    "## 本页标题", "", "The word 独角兽 here.", "",
  ].join("\n"));
  await write(path.join(vault, "Other.md"), "# Other\n\nOther words, 独角兽 again.\n");
  await write(path.join(vault, "sub", "Deep.md"), "# Deep\n\n## 第一部分\n\nOne.\n\n## 第二部分\n\nTwo.\n");
  await write(path.join(vault, "x", "Same.md"), "x");
  await write(path.join(vault, "y", "Same.md"), "y");
  await write(path.join(vault, "files", "p.png"), "PNGP");
  await write(path.join(vault, "deep", "er", "q.png"), "PNGQ");
  await write(path.join(vault, "notes.rtf"), "text");
  await write(path.join(vault, "xss.md"), [
    "<script>window.__pwned = 1</script>", "", "<img src=x onerror=\"window.__pwned=1\">", "",
    "Inline <img src=x onerror=alert(1)> [js](javascript:alert(1)) [data](data:text/html,<script>alert(1)</script>) ![j](javascript:alert(1))", "",
    "<svg><script>alert(1)</script></svg>", "", "<iframe srcdoc=\"<script>alert(1)</script>\"></iframe>", "", "<style>body{display:none}</style>", "",
    "<div onclick=\"alert(1)\" style=\"x\">click</div>", "", "![up](../outside/secret.png) <img src=\"../outside/secret.png\">", "",
  ].join("\n"));
  const vaultBefore = await fingerprint(vault);
  assert.equal((await post("folder-add", { path: vault, after: libraryId })).status, 200);
  const vaultId = folderId(vault);
  const vaultBase = `${origin}/~${vaultId}`;
  const vaultTop = await (await fetch(`${vaultBase}/__gallery/folder/tree?dir=`)).json();
  const idNamed = (name) => vaultTop.documents.find((doc) => doc.name === name)?.id;
  const homeId = idNamed("Home.md");
  const otherId = idNamed("Other.md");
  const deepId = (await (await fetch(`${vaultBase}/__gallery/folder/tree?dir=sub`)).json()).documents[0].id;
  assert.ok(homeId && otherId && deepId);
  const project = JSON.parse(await fs.readFile(path.join(folderStateDirectory(vaultId), "settings.json"), "utf8"));
  assert.deepEqual(project.dialect, { obsidian: true, wikilinks: true, breaks: true, attachments: "files", detected: true }, "the dialect worked out and kept in settings.json");
  const libraryProject = JSON.parse(await fs.readFile(path.join(folderStateDirectory(libraryId), "settings.json"), "utf8"));
  assert.deepEqual(libraryProject.dialect, { obsidian: false, wikilinks: false, breaks: false, detected: true }, "CommonMark with GFM where it is no vault");

  // Its page: the front matter's bar, wikilinks, soft breaks as breaks, embeds through the media route.
  const homePage = await (await fetch(`${vaultBase}/generated/${homeId}.html`)).text();
  assert.match(homePage, /<h1 class="doc-title"[^>]*>首页<\/h1><div class="doc-md-front" contenteditable="false"/, "the front matter's title, its bar under it");
  assert.match(homePage, /Intro line one<br>line two/, "a soft line break shown as one");
  assert.match(homePage, /data-md-kind="wikilink"[^>]*data-md-href="Other">Other<\/span>/);
  assert.ok(homePage.includes(`/~${vaultId}/__gallery/folder/file/${homeId}?src=p.png&amp;wiki=1`) && homePage.includes('data-ge-src="p.png"'), "an embed through the media route, found as Obsidian finds it");
  const vaultMedia = (src, wiki = true) => fetch(`${vaultBase}/__gallery/folder/file/${homeId}?src=${encodeURIComponent(src)}${wiki ? "&wiki=1" : ""}`);
  assert.equal(await (await vaultMedia("p.png")).text(), "PNGP", "in the vault's attachments folder");
  assert.equal(await (await vaultMedia("q.png")).text(), "PNGQ", "the one file of its name");
  assert.equal((await vaultMedia("q.png", false)).status, 404, "a plain picture is looked for in its folder alone");
  assert.equal((await vaultMedia("../outside/secret.png")).status, 404, "out of the folder: refused, embed or not");

  // The XSS corpus, served: no script of the file's in the page (Gallery's own alone: the kit's and its data-doc-dev
  // ones), no handler, frame, style or address of another scheme in its main, and a picture out of the folder refused.
  const xssPage = await (await fetch(`${vaultBase}/generated/${idNamed("xss.md")}.html`)).text();
  const xssTree = parseHtml(xssPage);
  const scripts = [];
  const offending = [];
  let inMain = false;
  const visit = (node, main) => {
    for (const child of node.childNodes ?? []) {
      if (child.tagName === "script") scripts.push(child);
      const here = main || child.tagName === "main";
      if (here && child.tagName) {
        if (["script", "iframe", "object", "embed", "style", "svg", "form", "base", "meta"].includes(child.tagName)) offending.push(child.tagName);
        for (const { name, value } of child.attrs) if (/^on/i.test(name) || name === "srcdoc" || name === "style" || (["href", "src"].includes(name) && /^\s*(?:javascript|vbscript|data):/i.test(value))) offending.push(`${child.tagName}[${name}]`);
      }
      inMain ||= child.tagName === "main";
      visit(child, here);
      if (child.content) visit(child.content, here);
    }
  };
  visit(xssTree, false);
  assert.ok(inMain && offending.length === 0, `nothing of the file's alive in its main: ${offending.join(", ")}`);
  const foreign = scripts.filter((script) => !script.attrs.some(({ name, value }) => name === "data-doc-dev" || name === "data-doc-kit" || (name === "src" && /^\/(?:~fp-[a-z2-7]{26}\/)?(?:__gallery|kit|vendor)\//.test(value))));
  assert.deepEqual(foreign.map((script) => script.childNodes.map((text) => text.value).join("").slice(0, 60)), [], "every script of the page is Gallery's own");
  const outsideSrc = /src="([^"]*src=\.\.%2Foutside%2Fsecret\.png[^"]*)"/.exec(xssPage)?.[1].replaceAll("&amp;", "&");
  assert.ok(outsideSrc, "the picture out of the folder named through the media route");
  assert.equal((await fetch(`${origin}${outsideSrc}`)).status, 404, "and refused there");

  // Where its links lead (GET only).
  const resolve = async (query) => {
    const response = await fetch(`${vaultBase}/__gallery/folder/resolve?${new URLSearchParams({ from: homeId, ...query })}`);
    return { status: response.status, ...(await response.json()) };
  };
  const deepPage = await (await fetch(`${vaultBase}/generated/${deepId}.html`)).text();
  const secondPart = /<h2 data-block-id="([a-z][a-z0-9]{7})"[^>]*>第二部分<\/h2>/.exec(deepPage)?.[1];
  const ownHeading = /<h2 data-block-id="([a-z][a-z0-9]{7})"[^>]*>本页标题<\/h2>/.exec(homePage)?.[1];
  assert.ok(secondPart && ownHeading);
  const other = await resolve({ wiki: "Other" });
  assert.deepEqual([other.status, other.kind, other.doc.id, other.doc.path, other.block], [200, "doc", otherId, "Other.md", null], "a wikilink by its name");
  assert.deepEqual([(await resolve({ wiki: "sub/Deep#第二部分" })).block, (await resolve({ href: "sub/Deep.md#第二部分" })).block], [secondPart, secondPart], "at its heading, as a wikilink and as a Markdown link with GitHub's anchor");
  assert.equal((await resolve({ href: "sub/Deep.md#deep" })).block, "top", "the big title's anchor: the top");
  assert.equal((await resolve({ href: "sub/Deep.md#nowhere" })).anchor, "missing", "a heading not there: the document, said");
  const same = await resolve({ wiki: "Same" });
  assert.deepEqual([same.status, same.reason, same.paths], [409, "ambiguous", ["x/Same.md", "y/Same.md"]], "several of that name: none, said");
  assert.deepEqual([(await resolve({ wiki: "Nowhere" })).status, (await resolve({ wiki: "Nowhere" })).reason], [404, "missing"]);
  const local = await resolve({ wiki: "#本页标题" });
  assert.deepEqual([local.doc.id, local.block], [homeId, ownHeading], "[[#标题]] on its own page");
  assert.equal((await resolve({ href: "#本页标题" })).block, ownHeading);
  assert.equal((await resolve({ href: `#${encodeURIComponent("本页标题")}` })).block, ownHeading, "an anchor's %-escapes undone");
  assert.deepEqual([(await resolve({ href: "../outside/o.md" })).status, (await resolve({ href: "../outside/o.md" })).reason], [404, "outside"]);
  const picture = await resolve({ href: "files/p.png" });
  assert.equal(picture.kind, "other");
  assert.equal(await (await fetch(`${origin}${picture.picture}`)).text(), "PNGP", "a picture of the folder opens where the media route serves it");
  assert.deepEqual([(await resolve({ href: "notes.rtf" })).kind, (await resolve({ href: "notes.rtf" })).picture], ["other", undefined]);
  assert.equal((await resolve({ href: "sub/" })).kind, "folder");
  assert.deepEqual([(await resolve({ href: "https://example.com" })).kind, (await resolve({ href: "javascript:alert(1)" })).status], ["web", 400]);
  assert.equal((await fetch(`${vaultBase}/__gallery/folder/resolve?from=${homeId}&href=x.md`, { method: "POST" })).status, 405, "GET alone");
  assert.equal((await fetch(`${vaultBase}/__gallery/folder/resolve?from=${homeId}`)).status, 400, "a link or a wikilink, one of them");

  // An icon of the document's meta.json (Gallery's data folder, documents/<file id>/): its page's header and its row show it;
  // the folder holds nothing of it.
  const states = createDocumentStates();
  for (const [docId, icon] of [[otherId, "📘"], [deepId, "<b>no</b>"]]) await write(states.for(docId).meta, JSON.stringify({ version: 1, icon }));
  const otherPage = await (await fetch(`${vaultBase}/generated/${otherId}.html`)).text();
  assert.match(otherPage, /<header class="doc-header"[^>]*><div class="doc-icon"[^>]*><img alt="📘"/, "its icon first in its header");
  assert.ok(!(await (await fetch(`${vaultBase}/generated/${deepId}.html`)).text()).includes('class="doc-icon"'), "a value that is no icon: none");
  const iconRow = (await (await fetch(`${vaultBase}/__gallery/folder/tree?dir=`)).json()).documents.find((doc) => doc.id === otherId);
  assert.equal(iconRow.icon, "📘", "its row says its icon");
  assert.equal((await (await fetch(`${vaultBase}/__gallery/folder/doc?id=${otherId}`)).json()).doc.icon, "📘");

  // The search: both folders' documents, by their words and by their big titles.
  const unicorn = await searchFor("独角兽");
  const unicornSlugs = unicorn.results.map((result) => result.slug).sort();
  assert.deepEqual(unicornSlugs, [`~${vaultId}/${homeId}`, `~${vaultId}/${otherId}`].sort(), `its words found in the vault: ${JSON.stringify(unicorn.results)}`);
  assert.equal(unicorn.results.find((result) => result.doc.id === otherId).doc.icon, "📘", "with its icon");
  const titled = await searchFor("首页");
  assert.ok(titled.results.some((result) => result.doc?.id === homeId && result.title), "by the page's big title (the front matter's)");
  let indexed = false;
  for (let tries = 0; tries < 50 && !indexed; tries++) {
    indexed = nodeFs.existsSync(path.join(states.cache("search"), `${bareFolderId(vaultId)}.db`));
    if (!indexed) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(indexed, "the index kept in Gallery's data folder (a cache: cache/search/<folder id>.db), by each file's size and time");

  // K2 (the Obsidian alignment, 2026-12-16), through the server: a folder of a vault added alone, two folders below it. Its
  // dialect the vault's (kept in the machine's settings.json with the way up), its pages drawn by it, its links found in it
  // alone ([[根上的笔记]] of the vault's root: not found), the settings card's place this folder's root; nothing read outside it
  // but each .obsidian up and the vault's app.json (and, as before K2, the folders up by their identity, the overlap check).
  {
    const k2 = path.join(temporary, "k2-server", "V");
    const k2Root = path.join(k2, "a", "b");
    await write(path.join(k2, ".obsidian", "app.json"), JSON.stringify({ strictLineBreaks: true }));
    await write(path.join(k2, "根上的笔记.md"), "# 根上的笔记\n");
    await write(path.join(k2, "a", "旁边.md"), "beside\n");
    await write(path.join(k2Root, "Inner.md"), "Line one\nline two\n\nSee [[根上的笔记]] and [[Deeper]].\n");
    await write(path.join(k2Root, "sub", "Deeper.md"), "# Deeper\n");
    const k2Before = await fingerprint(k2);
    const { result: steps, seen } = await touched(async () => {
      const previewed = await post("folder-preview", { path: k2Root });
      const added = await post("folder-add", { path: k2Root, after: vaultId });
      const id = folderId(k2Root);
      const base = `${origin}/~${id}`;
      const listed = await (await fetch(`${base}/__gallery/folder/tree?dir=`)).json();
      const innerId = listed.documents.find((doc) => doc.name === "Inner.md")?.id;
      const page = await (await fetch(`${base}/generated/${innerId}.html`)).text();
      const wiki = async (target) => {
        const response = await fetch(`${base}/__gallery/folder/resolve?${new URLSearchParams({ from: innerId, wiki: target })}`);
        return { status: response.status, ...(await response.json()) };
      };
      return { previewed, added, id, listed, page, root: await wiki("根上的笔记"), deeper: await wiki("Deeper"), settings: await (await fetch(`${base}/__gallery/folder/settings`)).json() };
    });
    assert.deepEqual([steps.previewed.status, steps.previewed.body.obsidian, steps.previewed.body.documents], [200, true, 2], JSON.stringify(steps.previewed.body));
    assert.equal(steps.added.status, 200, JSON.stringify(steps.added.body));
    assert.deepEqual(steps.listed.documents.map((doc) => doc.name), ["Inner.md"], "its own documents alone");
    const kept = JSON.parse(await fs.readFile(path.join(folderStateDirectory(steps.id), "settings.json"), "utf8"));
    assert.deepEqual(kept.dialect, { obsidian: true, wikilinks: true, breaks: false, vault: "../..", detected: true }, "the vault's dialect, kept with the way up in Gallery's data folder");
    assert.match(steps.page, /data-md-kind="wikilink"[^>]*data-md-href="Deeper">Deeper<\/span>/, "a wikilink, as a vault's");
    assert.ok(steps.page.includes("Line one") && !/Line one<br>/.test(steps.page), "strictLineBreaks of the vault's app.json: a soft line break no break");
    assert.deepEqual([steps.root.status, steps.root.reason], [404, "missing"], "a note of the vault's root: not found, the folder's links read in it alone");
    assert.deepEqual([steps.deeper.status, steps.deeper.doc?.path], [200, "sub/Deeper.md"]);
    assert.deepEqual([steps.settings.defaults, steps.settings.unread], [{ attachments: "", obsidian: true, up: 2 }, []], "the card's place: this folder's root (the vault's is outside it)");
    assert.deepEqual(readOutside(seen, k2, k2Root, { way: true }), [], `outside the folder: ${JSON.stringify(seen.filter(([, target]) => target.startsWith(k2) && !target.startsWith(k2Root)))}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(await fingerprint(k2), k2Before, "the vault as it was, byte for byte");
  }

  // The fingerprint: everything above changed not one byte of the folder and put no file in it.
  for (const { id: docId } of [...top.documents, ...projects.documents]) await fetch(`${base}/generated/${docId}.html`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(await fingerprint(library), before, "the user's folder is as it was, byte for byte, not a file more");
  assert.deepEqual(await fingerprint(vault), vaultBefore, "the vault too: its pages opened, its links followed, its pictures served, searched");
  const kept = await fs.readdir(folderStateDirectory(libraryId));
  assert.ok(Object.keys(recordsOnDisk(process.env.GALLERY_DATA_DIR, libraryId.slice(3))).length > 0 && kept.includes("settings.json") && !kept.includes("docs.json"), "what Gallery keeps of it is in its data folder");
  assert.ok(top.documents.some(({ id: docId }) => nodeFs.existsSync(states.folder(docId))), "and what it keeps of each document opened, by its file id (documents/<file id>/)");
} finally {
  await server?.close?.();
  process.env.GALLERY_DATA_DIR = saved.data;
  process.env.GALLERY_DEFAULT_WORKSPACE = saved.home;
  if (saved.folders === undefined) delete process.env.GALLERY_FOLDERS; else process.env.GALLERY_FOLDERS = saved.folders;
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log("Checked local folders (P1a, P1b, 1b): the project id's prefixes, the registry (random ids, real paths) and its refusals, documents' paths as keys, what a column lists, the dialect, the store's fence, the watcher's fallback, the outline's folder columns, the runtime's tree, page, media and stream, 添加本地文件夹…, links, icons, the search, and the folders' fingerprints.");
