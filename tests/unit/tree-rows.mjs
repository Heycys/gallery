import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { ANCHORS_MOST, BUFFER, END, HEAD, LEVEL_PAGE, WINDOW_FROM, allIn, anchorsFrom, buildRows, columnWindow, createTreeModel, gapKind, gapNotes, heldIn, kidsDirOf, docRef, levelKey, levelOrder, mergeLevelPage, namelessPages, refKey, listsAny, pagesWanted, pickFact, rowCount, rowTops, shownLevels, viewByDefault, waitsAt } from "../../src/shared/tree-rows.mjs";
import { withoutCovered } from "../../src/shared/selection.mjs";

// The rows of a local folder's column as one flat list (src/shared/tree-rows.mjs, the file tree's step ④, 0.5.2;
// docs/workbench.md "Local folder columns"): what the column draws, worked out from the levels read, what is expanded and what is on its
// way to the bin; choosing (the range of a Shift+click, the next row for ↑ ↓, a row's facts), dragging (where a drop lands) and finding a row
// read it instead of the page. The column draws exactly these rows (SidebarFolder.tsx ColumnRows, one flat list), from what each row carries
// (its item, a note's facts), and reads the levels they show (shownLevels); tests/browser/scenarios/sidebar-select.mjs checks the two side by side.

const C = "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa";
const open = (...dirs) => Object.fromEntries(dirs.map((dir) => [levelKey(C, dir), true]));
const doc = (id, path, format = "markdown", extra = {}) => ({ id, name: path.slice(path.lastIndexOf("/") + 1), path, format, ...extra });
const dir = (path, extra = {}) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, ...extra });
const keys = (rows) => rows.map((row) => row.key);

// ---- 文档: the order the column draws ----
// Folders first, then documents; an expanded folder's level under its row; assets/ and a page's paired folder no rows of their own;
// a page with subpages (count > 0, or folders of its own) has a chevron, its level drawn under it after its databases.
const levels = {
  "": {
    folders: [dir("a"), dir("assets"), dir("plan", { paired: true }), dir("z")],
    documents: [doc("p1", "plan.md", "markdown", { kids: { dir: "plan", count: 2 } }), doc("d1", "one.md"), doc("h1", "site.html", "web-html", { kids: { dir: "site", count: 1 } })],
  },
  a: { folders: [dir("a/deep")], documents: [doc("d2", "a/two.md")] },
  "a/deep": { folders: [], documents: [doc("d3", "a/deep/three.md")] },
  plan: { folders: [], documents: [doc("k1", "plan/child.md"), doc("k2", "plan/other.md")] },
  z: { folders: [], documents: [doc("dz", "z/zz.md")] },
};
let rows = buildRows({ view: "documents", column: C, levels, expanded: open("a", "a/deep", "plan"), databases: { doc: "p1", keys: ["#1", "blk"] } });
assert.deepEqual(keys(rows), [
  "dir:a", "dir:a/deep", "doc:d3", "doc:d2", "dir:z",
  "doc:p1", "db:p1:#1", "db:p1:blk", "doc:k1", "doc:k2",
  "doc:d1", "doc:h1",
], "folders first, an expanded level under its row, assets/ and the paired plan/ no rows, a page's databases then its subpages");
const byKey = (key) => rows.find((row) => row.key === key);
assert.deepEqual([byKey("dir:a/deep").depth, byKey("doc:d3").depth, byKey("doc:k1").depth, byKey("db:p1:#1").depth], [1, 2, 1, 1]);
assert.deepEqual([byKey("doc:k1").up, byKey("doc:d3").up, byKey("dir:a").up, byKey("db:p1:blk").up], ["doc:p1", "dir:a/deep", null, "doc:p1"]);
assert.equal(byKey("doc:k1").parent, "plan", "a subpage's level is the page's folder of them");
assert.equal(byKey("dir:z").expanded, false, "z folded: its document no row");
assert.ok(byKey("doc:p1").page && byKey("doc:p1").expandable && byKey("doc:p1").expanded && byKey("doc:p1").kids === "plan" && byKey("doc:p1").kidsCount === 2);
assert.ok(!byKey("doc:h1").page && byKey("doc:h1").kids === undefined && !byKey("doc:h1").expandable, "a plain page never has subpages");
assert.ok(!byKey("db:p1:#1").pick && byKey("db:p1:#1").scope === null, "a database row is never chosen, never dragged");
assert.ok(rows.filter((row) => row.kind !== "db").every((row) => row.pick && row.scope === "folder"), "every other row of 文档: chosen, dragged");
// What the column draws a row from: the level's own object (a folder's, a document's); a database row its document's file id.
assert.ok(byKey("dir:a").item === levels[""].folders[0] && byKey("doc:p1").item === levels[""].documents[0] && byKey("doc:k1").item === levels.plan.documents[0], "each row carries what its level said of it");
assert.ok(byKey("db:p1:blk").id === "p1" && byKey("db:p1:blk").db === "blk" && byKey("db:p1:blk").item === undefined);
// The levels it reads: its root and the one under each expanded row (a folder's, a page's folder of subpages), top to bottom.
assert.deepEqual(shownLevels(rows), [{ dir: "", dim: false }, { dir: "a", dim: false }, { dir: "a/deep", dim: false }, { dir: "plan", dim: false }]);
// Subpages off in the folder's settings: no page, no chevron, its folder of them listed as a folder (the server no longer pairs it).
rows = buildRows({ view: "documents", column: C, levels: { "": { ...levels[""], subpages: false } }, expanded: open("plan") });
assert.ok(!rows.find((row) => row.key === "doc:p1").page && rows.find((row) => row.key === "doc:p1").kids === undefined);
// A page whose folder holds no documents but folders still has its chevron (kids.folders).
rows = buildRows({ view: "documents", column: C, levels: { "": { folders: [], documents: [doc("p", "p.md", "markdown", { kids: { dir: "p", count: 0, folders: 1 } }), doc("q", "q.md", "markdown", { kids: { dir: "q", count: 0 } })] } } });
assert.deepEqual(rows.map((row) => row.expandable), [true, false]);
assert.equal(rows[1].kids, "q", "an empty folder of subpages is still what the page stands for (data-kids)");

// Notes: a level being read, one that failed; at the first level the column's empty note, what the read did not reach. A level being read is said once it
// has kept the reader waiting (`late`, 0.5.4), and only while it has no row to show.
rows = buildRows({ view: "documents", column: C, levels: {}, expanded: {} });
assert.deepEqual(keys(rows), [], "nothing read yet: nothing said at once");
assert.deepEqual(keys(buildRows({ view: "documents", column: C, levels: {}, expanded: {}, late: (at) => at === "" })), ["note:loading:"], "after a while: one note");
assert.deepEqual(keys(buildRows({ view: "all", column: C, levels: {}, expanded: {}, late: () => true })), ["note:loading:"], "全部文件 the same");
rows = buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [] }, a: "loading" }, expanded: open("a") });
assert.deepEqual(keys(rows), ["dir:a"], "a level expanded and not read: nothing said at once");
assert.deepEqual(shownLevels(rows), [{ dir: "", dim: false }, { dir: "a", dim: false }], "a level expanded and not read yet: one to read");
const slow = buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [] }, a: { folders: [], documents: [], pending: true, coverage: { state: "running", direct: "pending" } } }, expanded: open("a"), late: (at) => at === "a" });
assert.deepEqual([keys(slow), slow[1].depth, slow[1].pick], [["dir:a", "note:loading:a"], 1, false], "answered before it was read, no row: said after a while at its depth, nothing to choose");
rows = buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [] }, a: { folders: [dir("a/b")], documents: [], pending: true, coverage: { state: "running", direct: "pending" } } }, expanded: open("a"), late: () => true });
assert.deepEqual(keys(rows), ["dir:a", "dir:a/b"], "rows to show (the registry's): nothing said of the rest");
assert.deepEqual([waitsAt(undefined, true), waitsAt("loading", false), waitsAt({ error: "x" }, true), waitsAt({ folders: [], documents: [], pending: true }, true), waitsAt({ folders: [], documents: [], pending: true }, false), waitsAt({ folders: [dir("a")], documents: [], pending: true }, true)], [true, true, false, true, false, false], "which levels keep a reader waiting");
rows = buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [] }, a: { error: "EACCES" } }, expanded: open("a") });
assert.deepEqual(keys(rows), ["dir:a", "note:error:a"]);
assert.ok(rows[1].error === "EACCES" && rows[1].depth === 1, "a level that failed: why, at its depth");
rows = buildRows({ view: "documents", column: C, levels: { "": { folders: [], documents: [] } } });
assert.deepEqual(keys(rows), ["note:empty:"]);
rows = buildRows({ view: "documents", column: C, levels: { "": { folders: [], documents: [], pending: true } } });
assert.deepEqual(keys(rows), [], "still reading the first time: not the empty note");
const coverage = { state: "partial", reasons: { budget: 2, denied: 1, changed: 1, io: 2 }, gaps: [{ path: "Z", reason: "budget" }] };
rows = buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [], coverage }, a: { folders: [], documents: [], coverage } }, expanded: open("a") });
assert.deepEqual(keys(rows), ["dir:a", "note:gaps-denied:", "note:gaps-other:"], "gaps said at the first level alone, one line for each kind (FolderGaps); a folder too deep, or one of too many, none (0.5.4: it is read as it is opened)");
assert.ok(rows.slice(1).every((row) => row.coverage === coverage), "each line carries what the read did not reach, its words' facts");
assert.deepEqual(gapNotes({ state: "partial", reasons: { denied: 1 }, gaps: [{ path: "", reason: "denied" }] }), ["gaps-root"]);
assert.deepEqual(gapNotes({ state: "partial", reasons: { cancelled: 3 } }), ["gaps-other"]);
assert.deepEqual(["budget", "denied", "changed", "offline", "io", "cancelled"].map(gapKind), ["budget", "denied", "other", "other", "other", "other"]);
assert.deepEqual(gapNotes({ state: "partial", cut: true, reasons: { budget: 40 }, gaps: [{ path: "Z", reason: "budget" }] }), []);

// On their way to the bin (trashingAt): the row and what it holds not drawn.
rows = buildRows({ view: "documents", column: C, levels, expanded: open("a", "a/deep"), hidden: (path) => path === "a" || path.startsWith("a/") || path === "one.md" });
assert.deepEqual(keys(rows), ["dir:z", "doc:p1", "doc:h1"]);

// ---- 全部文件 ----
const entries = {
  "": {
    cut: 0,
    folders: [dir(".git", { dim: "vcs" }), dir("docs", { listed: true }), dir("node_modules", { dim: "dependency" }), dir("raw")],
    files: [{ name: "a.md", path: "a.md", format: "markdown", doc: doc("fa", "a.md") }, { name: "pic.png", path: "pic.png" }, { name: "short", path: "short", link: true }],
  },
  ".git": { cut: 0, folders: [dir(".git/refs")], files: [{ name: "config", path: ".git/config" }] },
  ".git/refs": { cut: 0, folders: [], files: [{ name: "HEAD", path: ".git/refs/HEAD" }] },
  node_modules: { cut: 3, more: true, folders: [dir("node_modules/x")], files: [] },
  "node_modules/x": { cut: 0, folders: [], files: [{ name: "i.js", path: "node_modules/x/i.js" }] },
  raw: { cut: 0, dim: "vcs", folders: [], files: [{ name: "r.txt", path: "raw/r.txt" }] },
};
rows = buildRows({ view: "all", column: C, levels: entries, expanded: open(".git", ".git/refs", "node_modules", "node_modules/x", "raw") });
assert.deepEqual(keys(rows), [
  "dir:.git", "dir:.git/refs", "file:.git/refs/HEAD", "file:.git/config",
  "dir:docs",
  "dir:node_modules", "dir:node_modules/x", "file:node_modules/x/i.js", "note:cut:node_modules",
  "dir:raw", "file:raw/r.txt",
  "doc:fa", "file:pic.png", "file:short",
]);
const all = (key) => rows.find((row) => row.key === key);
assert.ok(all("dir:.git").item === entries[""].folders[0] && all("doc:fa").item === entries[""].files[0].doc && all("file:pic.png").item === entries[""].files[1], "a registered file is drawn from its document, the others from the file");
assert.deepEqual([all("note:cut:node_modules").cut, all("note:cut:node_modules").more, all("note:cut:node_modules").depth], [3, true, 1], "a level listed in part: at least how many not listed");
// Greyed levels (nothing watches them) are read again each time they come into view: shownLevels says which are.
assert.deepEqual(shownLevels(rows), [{ dir: "", dim: false }, { dir: ".git", dim: true }, { dir: ".git/refs", dim: true }, { dir: "node_modules", dim: true }, { dir: "node_modules/x", dim: true }, { dir: "raw", dim: false }]);
assert.deepEqual([all("dir:.git").dim, all("dir:.git/refs").dim, all("file:.git/refs/HEAD").dim, all("file:node_modules/x/i.js").dim], ["vcs", "vcs", "vcs", "dependency"], "greyed: its own reason, else the nearest greyed folder's above it");
assert.equal(all("file:raw/r.txt").dim, "dim", "in a level the server says is greyed, with no greyed folder above it: dim");
assert.equal(all("dir:raw").dim, undefined, "the folder itself not greyed");
assert.deepEqual([all("dir:docs").scope, all("dir:raw").scope, all("doc:fa").scope, all("file:pic.png").scope], ["folder", "entry", "folder", "entry"], "only 文档's folders and documents are dragged");
assert.ok(all("file:short").link && !all("doc:fa").page, "a link; a document of 全部文件 has no subpages");
assert.deepEqual(pickFact(all("file:.git/refs/HEAD")), { kind: "file", path: ".git/refs/HEAD", name: "HEAD", dim: "vcs" });
assert.deepEqual(pickFact(all("file:short")), { kind: "file", path: "short", name: "short", link: true });
assert.deepEqual(pickFact(all("doc:fa")), { kind: "doc", path: "a.md", name: "a.md", format: "markdown" });
assert.equal(pickFact(all("note:cut:node_modules")), null, "a note: no fact");
rows = buildRows({ view: "all", column: C, levels: { "": { cut: 0, folders: [], files: [] } } });
assert.deepEqual(keys(rows), ["note:empty:"]);

// ---- facts of 文档 ----
rows = buildRows({ view: "documents", column: C, levels, expanded: open("plan") });
let model = createTreeModel(rows);
assert.deepEqual(pickFact(model.row("doc:p1")), { kind: "doc", path: "plan.md", name: "plan.md", format: "markdown", kids: "plan" }, "a page's fact names its folder of subpages (what goes with it)");
assert.deepEqual(pickFact(model.row("dir:a")), { kind: "dir", path: "a", name: "a" });

// ---- the range of a Shift+click: row 3 to row 300 ----
// A column of 20 folders of 30 documents each and 40 at its root; every other folder open: the range takes every row shown between its
// ends (the open folders' documents among them), never a document of a folded folder.
const big = { "": { folders: [], documents: [] } };
for (let f = 0; f < 20; f++) {
  const name = `f${String(f).padStart(2, "0")}`;
  big[""].folders.push(dir(name));
  big[name] = { folders: [], documents: Array.from({ length: 30 }, (_, n) => doc(`${name}-${n}`, `${name}/n${String(n).padStart(2, "0")}.md`)) };
}
for (let n = 0; n < 40; n++) big[""].documents.push(doc(`r${n}`, `r${String(n).padStart(2, "0")}.md`));
const opened = open(...big[""].folders.filter((_, f) => f % 2 === 0).map((folder) => folder.path));
model = createTreeModel(buildRows({ view: "documents", column: C, levels: big, expanded: opened }));
const picks = model.picks();
assert.equal(picks.length, 20 + 10 * 30 + 40, "the rows shown: the folders, the open ones' documents, the root's");
const range = model.range(picks[2], picks[299]);
assert.equal(range.length, 298);
assert.deepEqual(range, picks.slice(2, 300), "row 3 to row 300, both in, top to bottom");
assert.ok(range.includes("doc:f02-5") && range.includes("dir:f03"), "an open folder's documents between the ends are in");
assert.ok(!range.some((key) => key.startsWith("doc:f01-") || key.startsWith("doc:f03-")), "a folded folder's documents are not");
assert.deepEqual(model.range(picks[299], picks[2]), range, "upwards: the same rows");
assert.deepEqual(model.range("doc:f01-3", picks[5]), [picks[5]], "an anchor folded away: the row alone");
assert.deepEqual(model.range(null, picks[5]), [picks[5]]);
assert.deepEqual(model.range(picks[0], "doc:f01-3"), [], "a row not shown: nothing");
// A folder chosen with its rows: what it holds goes with it, never twice (selection.mjs withoutCovered over the model's facts).
const pathOf = (key) => model.row(key)?.path;
assert.deepEqual(withoutCovered(model.range("dir:f00", "doc:f00-29"), pathOf), ["dir:f00"], "the folder and its documents: the folder alone");
assert.deepEqual(withoutCovered(model.range("doc:f00-28", "doc:f02-0"), pathOf).slice(0, 4), ["doc:f00-28", "doc:f00-29", "dir:f01", "dir:f02"]);

// ↑ ↓ and the rows above: next skips what is never chosen (a database, a note); ancestors the rows a row is drawn under.
model = createTreeModel(buildRows({ view: "documents", column: C, levels, expanded: open("a", "a/deep", "plan"), databases: { doc: "p1", keys: ["#1"] } }));
assert.equal(model.next("doc:p1", 1), "doc:k1", "down from a page past its database");
assert.equal(model.next("doc:k1", -1), "doc:p1");
assert.equal(model.next("dir:a", -1), null, "the top: nothing above");
assert.equal(model.next("doc:h1", 1), null, "the bottom: nothing below");
assert.equal(model.next("db:p1:#1", 1), null, "a database row is none of them");
assert.deepEqual(model.ancestors("doc:d3"), ["dir:a/deep", "dir:a"]);
assert.deepEqual(model.ancestors("doc:k2"), ["doc:p1"], "a subpage is under its page");
assert.deepEqual(model.ancestors("dir:a"), []);
assert.equal(model.indexOf("doc:d3"), 2);
assert.equal(model.rowAt(2).key, "doc:d3");
assert.equal(model.rowAtPath("a/deep/three.md").key, "doc:d3");
assert.equal(model.indexOf("doc:dz"), -1, "a folded folder's: no row");
const loading = createTreeModel(buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [] }, a: "loading" }, expanded: open("a") }));
assert.deepEqual(loading.picks(), ["dir:a"], "a level being read: no row to choose");

// ---- where a drop lands (useTreeDnd.ts's rules) ----
const docs = {
  "": { folders: [dir("a"), dir("b")], documents: [doc("p1", "plan.md", "markdown", { kids: { dir: "plan", count: 1 } }), doc("x", "x.md"), doc("w", "w.html", "web-html"), doc("y", "y.md")] },
  a: { folders: [dir("a/in")], documents: [doc("ad", "a/ad.md")] },
  "a/in": { folders: [], documents: [] },
  b: { folders: [], documents: [] },
  plan: { folders: [], documents: [doc("k", "plan/k.md")] },
};
model = createTreeModel(buildRows({ view: "documents", column: C, levels: docs, expanded: open("a", "plan") }));
const docX = { key: "doc:x", path: "x.md", dir: false };
const docAd = { key: "doc:ad", path: "a/ad.md", dir: false };
const dirB = { key: "dir:b", path: "b", dir: true };
const dirA = { key: "dir:a", path: "a", dir: true };
// A document on a document that is no page: before or after it by its halves; on a page (a Markdown, a Gallery document): its quarters.
assert.deepEqual(model.resolveDrop("doc:w", 0.3, docX), { dir: "", pos: "before", ref: "w", spot: "doc:w", level: 0 });
assert.deepEqual(model.resolveDrop("doc:w", 0.6, docX), { dir: "", pos: "after", ref: "w", spot: "doc:w", level: 0 });
assert.deepEqual(model.resolveDrop("doc:y", 0.2, docX), { dir: "", pos: "before", ref: "y", spot: "doc:y", level: 0 });
assert.deepEqual(model.resolveDrop("doc:y", 0.8, docX), { dir: "", pos: "after", ref: "y", spot: "doc:y", level: 0 });
assert.deepEqual(model.resolveDrop("doc:w", 0.5, docAd), { dir: "", pos: "after", ref: "w", spot: "doc:w", level: 0 }, "from another level: placed there (a move)");
// A document on a folder's row: into it, anywhere; into the folder it is in already: no drop.
assert.deepEqual(model.resolveDrop("dir:b", 0.1, docX), { dir: "b", pos: "inside", spot: "dir:b", level: 0 });
assert.equal(model.resolveDrop("dir:a", 0.5, docAd), null, "a/ad.md into a: it is there");
// A folder on a folder: its top quarter before, its bottom after (open: first in it), its middle into it.
assert.deepEqual(model.resolveDrop("dir:a", 0.2, dirB), { dir: "", pos: "before", ref: "a", spot: "dir:a", level: 0 });
assert.deepEqual(model.resolveDrop("dir:a", 0.9, dirB), { dir: "a", pos: "start", spot: "dir:a", level: 1, linePos: "after" }, "the bottom of an open folder: first in it");
assert.deepEqual(model.resolveDrop("dir:b", 0.9, dirA), { dir: "", pos: "after", ref: "b", spot: "dir:b", level: 0 }, "the bottom of a folded one: after it");
assert.deepEqual(model.resolveDrop("dir:a", 0.5, dirB), { dir: "a", pos: "inside", spot: "dir:a", level: 0 });
assert.equal(model.resolveDrop("dir:a/in", 0.5, dirA), null, "a folder never into itself or what it holds");
assert.equal(model.resolveDrop("dir:a", 0.5, dirA), null, "nor on its own row");
// A folder on a document's row: into the folder that document is in (on a page's quarters; its middle makes the folder a subpage's).
assert.deepEqual(model.resolveDrop("doc:ad", 0.1, dirB), { dir: "a", pos: "inside", spot: "dir:a", level: 0 });
assert.deepEqual(model.resolveDrop("doc:ad", 0.5, dirB), { dir: "a/ad", pos: "inside", spot: "doc:ad", level: 1, under: "ad" });
assert.equal(model.resolveDrop("doc:w", 0.5, dirB), null, "the root, where b is already");
// A page's row: the middle half makes the dragged its subpage, the quarters before and after it, the bottom of an open one first of its subpages.
assert.deepEqual(model.resolveDrop("doc:p1", 0.5, docX), { dir: "plan", pos: "inside", spot: "doc:p1", level: 0, under: "p1" });
assert.deepEqual(model.resolveDrop("doc:p1", 0.1, docX), { dir: "", pos: "before", ref: "p1", spot: "doc:p1", level: 0 });
assert.deepEqual(model.resolveDrop("doc:p1", 0.9, docX), { dir: "plan", pos: "start", spot: "doc:p1", level: 1, linePos: "after" });
assert.deepEqual(model.resolveDrop("doc:y", 0.5, docX), { dir: "y", pos: "inside", spot: "doc:y", level: 0, under: "y" }, "a page with no folder of subpages yet: its folder to be, named as the page");
assert.deepEqual(model.resolveDrop("doc:p1", 0.1, dirB), null, "a folder on a page: into the page's level, where it is already");
assert.deepEqual(model.resolveDrop("doc:k", 0.1, dirB), { dir: "plan", pos: "inside", spot: "doc:p1", level: 0, under: "p1" }, "a folder on a subpage: into the page's folder, drawn on the page");
assert.equal(model.resolveDrop("doc:k", 0.5, { key: "doc:p1", path: "plan.md", dir: false, kids: "plan" }), null, "a page never into its own subpages");
// The title, below the last row.
assert.deepEqual(model.resolveDrop(HEAD, 0, docAd), { dir: "", pos: "inside", spot: HEAD, level: 0 });
assert.equal(model.resolveDrop(HEAD, 0, docX), null, "into the root, where it is");
assert.deepEqual(model.resolveDrop(END, 1, docX), { dir: "", pos: "end", spot: END, level: 0, linePos: "after" });
assert.equal(model.resolveDrop(END, 1, dirB), null, "a folder below the last row: into the root, where it is");
assert.deepEqual(model.resolveDrop(END, 1, { key: "dir:a/in", path: "a/in", dir: true }), { dir: "", pos: "inside", spot: HEAD, level: 0 });
// A row no drag takes, an unknown key.
assert.equal(model.resolveDrop("note:loading:", 0.5, docX), null);
assert.equal(model.resolveDrop("doc:nope", 0.5, docX), null);
// A choice dragged together: none of it a place to drop; into the folder all of it is in already, no; a page with no folder of subpages yet, no.
const many = { paths: new Set(["x.md", "a/ad.md"]), dirs: [], kids: [], parents: new Set(["", "a"]) };
assert.equal(model.resolveDrop("doc:ad", 0.5, { ...docX, many }), null, "a chosen row");
assert.deepEqual(model.resolveDrop("dir:b", 0.5, { ...docX, many }), { dir: "b", pos: "inside", spot: "dir:b", level: 0 });
assert.deepEqual(model.resolveDrop("doc:y", 0.5, { ...docX, many }), { dir: "", pos: "after", ref: "y", spot: "doc:y", level: 0 }, "no folder of subpages yet: a choice takes its place beside the page");
assert.deepEqual(model.resolveDrop("doc:p1", 0.5, { ...docX, many }), { dir: "plan", pos: "inside", spot: "doc:p1", level: 0 }, "into the page's folder of subpages, as a batch's move (no under)");
const inRoot = { paths: new Set(["x.md", "y.md"]), dirs: [], kids: [], parents: new Set([""]) };
assert.equal(model.resolveDrop(HEAD, 0, { ...docX, many: inRoot }), null, "all in the root already");
const withDir = { paths: new Set(["a", "x.md"]), dirs: ["a"], kids: [], parents: new Set([""]) };
assert.equal(model.resolveDrop("doc:ad", 0.2, { ...docX, many: withDir }), null, "inside a chosen folder");
assert.ok(heldIn(withDir, "a/in") && !heldIn(withDir, "ab") && heldIn({ ...withDir, kids: ["plan"] }, "plan"), "what a choice holds");
assert.ok(allIn(inRoot, "") && !allIn(many, ""));
assert.equal(kidsDirOf("notes/周报.md", "markdown"), "notes/周报");
assert.equal(kidsDirOf("w.html", "web-html"), null);
// From another column: always into a folder.
assert.deepEqual(model.resolveAcross("dir:b"), { dir: "b", pos: "inside", spot: "dir:b", level: 0 });
assert.deepEqual(model.resolveAcross("doc:ad"), { dir: "a", pos: "inside", spot: "dir:a", level: 0 });
assert.deepEqual(model.resolveAcross("doc:p1"), { dir: "plan", pos: "inside", spot: "doc:p1", level: 0 }, "a page with subpages: into its folder of them");
assert.deepEqual(model.resolveAcross("doc:x"), { dir: "", pos: "inside", spot: HEAD, level: 0 });
assert.deepEqual(model.resolveAcross(null), { dir: "", pos: "inside", spot: HEAD, level: 0 });
// 全部文件: a file's row and a folder 文档 does not list take no drop; a document's and a listed folder's do.
model = createTreeModel(buildRows({ view: "all", column: C, levels: entries, expanded: {} }));
assert.equal(model.resolveDrop("file:pic.png", 0.5, docX), null);
assert.equal(model.resolveDrop("dir:raw", 0.5, docX), null);
assert.deepEqual(model.resolveDrop("dir:docs", 0.5, docX), { dir: "docs", pos: "inside", spot: "dir:docs", level: 0 });
assert.deepEqual(model.resolveDrop("doc:fa", 0.7, { key: "doc:zz", path: "zz.md", dir: false }), { dir: "", pos: "after", ref: "fa", spot: "doc:fa", level: 0 });

// A level's order as the server keeps it: every document and folder of it, those 文档 does not draw too (folder/order sends them whole).
assert.deepEqual(levelOrder(levels[""]), { docs: ["p1", "d1", "h1"], folders: ["a", "assets", "plan", "z"] });
// The files of the folder's own formats (0.5.2, 添加新格式; docs/folders.md "A folder's own formats"): after the level's documents, 全部文件's
// file rows (kind "file", key file:<path>, dragged as an entry), in a whole level and in one read by pages; never a document of slotDocs'.
{
  const file = (path) => ({ name: path.slice(path.lastIndexOf("/") + 1), path });
  const own = buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [doc("d1", "one.md")], files: [file("ext.vsix"), file("main.py")] }, a: { folders: [], documents: [], files: [file("a/run.py")] } }, expanded: open("a") });
  assert.deepEqual(keys(own), ["dir:a", "file:a/run.py", "doc:d1", "file:ext.vsix", "file:main.py"], "after the documents, a level of them alone not empty");
  const row = own.find((each) => each.key === "file:main.py");
  assert.deepEqual([row.kind, row.pick, row.scope, row.depth, row.parent, row.expandable], ["file", true, "entry", 0, "", false]);
  assert.deepEqual(keys(buildRows({ view: "documents", column: C, levels: { "": { folders: [], documents: [], files: [file("x.vsix")] } } })), ["file:x.vsix"], "no empty note");
  const answer = { ok: true, dir: "", view: "documents", version: "c1", total: 2, start: 0, coverage: { state: "complete" },
    rows: [{ key: "doc:d1", kind: "doc", id: "d1", name: "one.md", path: "one.md", format: "markdown" }, { key: "file:main.py", kind: "file", name: "main.py", path: "main.py", format: "code" }] };
  const whole = mergeLevelPage("documents", undefined, answer, 1);
  assert.deepEqual([whole.level.documents.map((each) => each.id), whole.level.files, whole.docs.map((each) => each.id)], [["d1"], [{ name: "main.py", path: "main.py", format: "code" }], ["d1"]], "a whole answer: its files apart, no document");
  const paged = mergeLevelPage("documents", undefined, { ...answer, total: 400, rows: [...answer.rows, ...Array.from({ length: 198 }, (_, at) => ({ key: `file:f${at}.py`, kind: "file", name: `f${at}.py`, path: `f${at}.py` }))] }, 1);
  assert.deepEqual([paged.level.pages.rows[1].kind, paged.docs.length], ["file", 1], "by pages: a file's place a file's");
  assert.deepEqual(keys(buildRows({ view: "documents", column: C, levels: { "": paged.level } })).slice(0, 3), ["doc:d1", "file:main.py", "file:f0.py"]);
}

assert.equal(levelOrder("loading"), null);
assert.equal(levelOrder({ error: "x" }), null);
assert.equal(levelOrder(undefined), null);

// ---- A level read by pages (folder/level, 0.5.2 ⑤): what a page answer does to what the column has read ----
const docRow = (n) => ({ key: `doc:f${n}`, kind: "doc", id: `f${n}`, name: `file${String(n).padStart(5, "0")}.md`, path: `big/file${String(n).padStart(5, "0")}.md`, format: "markdown" });
const pageOf = (version, total, start, count, extra = {}) => ({ ok: true, dir: "big", view: "documents", version, total, start, rows: Array.from({ length: Math.max(0, Math.min(count, total - start)) }, (_, at) => docRow(start + at)), coverage: { state: "complete" }, ...extra });
// One answer holding the whole level from its start: the level as folder/tree gave it (no pages), a page's subpages' folder among the folders again.
const small = { ok: true, dir: "", view: "documents", version: "e1:0", total: 3, start: 0, coverage: { state: "complete" }, extras: "yes",
  rows: [{ key: "dir:a", kind: "dir", name: "a", path: "a", count: 2 }, { key: "doc:p1", kind: "doc", id: "p1", name: "plan.md", path: "plan.md", format: "markdown", kids: { dir: "plan", count: 2 } }, { key: "doc:d1", kind: "doc", id: "d1", name: "one.md", path: "one.md", format: "markdown" }] };
let merged = mergeLevelPage("documents", undefined, small, 1);
assert.equal(merged.whole, true);
assert.equal(merged.level.pages, undefined, "a level of one page has no pages: drawn and ordered as before");
assert.deepEqual(merged.level.folders, [{ name: "a", path: "a", count: 2 }, { name: "plan", path: "plan", count: 2, paired: true }], "the page's folder of subpages back among the folders, paired");
assert.deepEqual(merged.level.documents.map((each) => each.id), ["p1", "d1"]);
assert.equal(merged.level.extras, "yes");
assert.deepEqual(merged.docs.map((each) => each.id), ["p1", "d1"]);
assert.deepEqual(keys(buildRows({ view: "documents", column: C, levels: { "": merged.level } })), ["dir:a", "doc:p1", "doc:d1"], "the paired folder no row of its own");
// More rows than one answer holds: pages; the rest of the level holes, one row for each run of places not read.
merged = mergeLevelPage("documents", "loading", pageOf("e1:5", 6001, 0, WINDOW_FROM), 1);
assert.equal(merged.whole, false);
assert.deepEqual([merged.level.pages.total, merged.level.pages.loaded, merged.level.pages.version, merged.level.documents.length], [6001, WINDOW_FROM, "e1:5", WINDOW_FROM]);
assert.equal(merged.docs.length, WINDOW_FROM, "this page's documents to add");
let paged = merged.level;
const bigLevels = { "": { folders: [dir("big")], documents: [] }, big: paged };
let bigRows = buildRows({ view: "documents", column: C, levels: bigLevels, expanded: open("big") });
assert.equal(bigRows.length, 1 + WINDOW_FROM + 1);
const tail = bigRows.at(-1);
assert.deepEqual([tail.kind, tail.key, tail.start, tail.span, tail.depth, tail.parent, tail.up, tail.pick, tail.scope], ["hole", `hole:big:${WINDOW_FROM}`, WINDOW_FROM, 6001 - WINDOW_FROM, 1, "big", "dir:big", false, null], "a hole: never chosen, never dropped on");
assert.equal(pickFact(tail), null);
assert.equal(rowCount(bigRows), 1 + 6001, "a hole counts as the rows it stands for");
assert.deepEqual(shownLevels(bigRows), [{ dir: "", dim: false }, { dir: "big", dim: false }]);
// A page further on, of the same version: added in its place; the hole split in two.
merged = mergeLevelPage("documents", paged, pageOf("e1:5", 6001, 4000, LEVEL_PAGE), 2);
assert.equal(merged.reset, false);
assert.equal(merged.level.pages.loaded, WINDOW_FROM + LEVEL_PAGE);
assert.equal(merged.level.pages.seq, 1, "the version's own request number kept");
assert.deepEqual(merged.docs.map((each) => each.id), Array.from({ length: LEVEL_PAGE }, (_, at) => `f${4000 + at}`), "added only: the level is not whole");
assert.ok(paged.pages.rows[4000] === undefined, "what was read before is never changed in place");
paged = merged.level;
bigRows = buildRows({ view: "documents", column: C, levels: { ...bigLevels, big: paged }, expanded: open("big") });
assert.deepEqual(bigRows.filter((row) => row.kind === "hole").map((row) => [row.start, row.span]), [[WINDOW_FROM, 4000 - WINDOW_FROM], [4200, 1801]]);
let bigModel = createTreeModel(bigRows);
assert.deepEqual(bigModel.holesBetween("doc:f2", "doc:f4100").map((row) => row.start), [WINDOW_FROM], "a Shift range over places not read: their hole");
assert.deepEqual(bigModel.holesBetween("doc:f4100", "doc:f2").map((row) => row.start), [WINDOW_FROM]);
assert.deepEqual(bigModel.holes().map((row) => row.start), [WINDOW_FROM, 4200]);
assert.deepEqual(bigModel.range("doc:f298", "doc:f4000"), ["doc:f298", "doc:f299", "doc:f4000"], "the range's keys the rows read");
assert.deepEqual(bigModel.step(`doc:f${WINDOW_FROM - 1}`, 1), { hole: bigRows.find((row) => row.start === WINDOW_FROM) }, "↓ into rows not read: the hole");
assert.deepEqual(bigModel.step("doc:f4000", -1).hole.start, WINDOW_FROM);
assert.deepEqual(bigModel.step("doc:f0", 1), { key: "doc:f1" });
assert.deepEqual(bigModel.step("doc:f0", -1), { key: "dir:big" });
// The pages to ask for: the starts of those holding a place not read.
assert.deepEqual(pagesWanted(paged.pages, 250, 420), [200, 400], "200–299 read (the first answer), 300–399 not: the page from 200; 400–419 the page from 400");
assert.deepEqual(pagesWanted(paged.pages, 4000, 4200), [], "read");
assert.deepEqual(pagesWanted(paged.pages, 5990, 7000), [5800, 6000], "clamped to the level");
assert.deepEqual(pagesWanted(undefined, 0, 10), [], "a level read whole asks for nothing");
// An answer of another version: a newer request's starts the level again with its rows alone; an older request's is dropped.
merged = mergeLevelPage("documents", paged, pageOf("e1:9", 6002, 4000, LEVEL_PAGE), 3);
assert.equal(merged.reset, true);
assert.deepEqual([merged.level.pages.version, merged.level.pages.total, merged.level.pages.loaded, merged.level.pages.seq], ["e1:9", 6002, LEVEL_PAGE, 3], "stale: the old pages dropped");
assert.equal(merged.whole, false);
assert.equal(mergeLevelPage("documents", merged.level, pageOf("e1:5", 6001, 0, LEVEL_PAGE), 2), null, "an answer of the old version, sent before the new one was seen: dropped");
// Every row read at one version: whole (all its documents, so that the workspace takes the level's difference).
let filled = mergeLevelPage("documents", undefined, pageOf("v", 450, 0, WINDOW_FROM), 1).level;
merged = mergeLevelPage("documents", filled, pageOf("v", 450, 200, LEVEL_PAGE), 2);
assert.equal(merged.whole, false);
merged = mergeLevelPage("documents", merged.level, pageOf("v", 450, 400, LEVEL_PAGE), 3);
assert.equal(merged.whole, true);
assert.equal(merged.docs.length, 450, "every document of the level, for the whole difference");
assert.equal(merged.level.documents.length, 450);
assert.deepEqual(keys(buildRows({ view: "documents", column: C, levels: { "": merged.level } })).slice(0, 2), ["doc:f0", "doc:f1"], "a level read whole by pages drawn from its places");
assert.equal(levelOrder(merged.level), null, "a level read by pages has no order of the workbench's: a drag moves by its anchor");
// Shrunk to one page: whole again, as before (no pages).
merged = mergeLevelPage("documents", merged.level, pageOf("w", 120, 0, WINDOW_FROM), 4);
assert.equal(merged.level.pages, undefined);
assert.equal(merged.reset, true);
assert.equal(mergeLevelPage("documents", merged.level, pageOf("v", 450, 400, LEVEL_PAGE), 3), null, "a late tail cannot restore pages after a shrink");
assert.equal(mergeLevelPage("documents", merged.level, pageOf("x", 121, 0, LEVEL_PAGE), 5).level.documents.length, 121, "a newer refresh still wins");
assert.equal(mergeLevelPage("documents", merged.level, pageOf("y", 450, 0, LEVEL_PAGE), 6).level.pages.total, 450, "the level can grow back into pages");
// 全部文件: folders and files (a file the registry knows its `doc`), its facts; a hole of a greyed level greyed with it.
const allPage = { ok: true, dir: "node_modules", view: "all", version: "e1:2", total: 5001, start: 0, dim: "dependency", cut: 0,
  rows: [{ key: "dir:node_modules/a", kind: "dir", name: "a", path: "node_modules/a" }, { key: "file:node_modules/x.js", kind: "file", name: "x.js", path: "node_modules/x.js", format: "code" }, { key: "doc:r1", kind: "doc", name: "r.md", path: "node_modules/r.md", doc: { id: "r1", name: "r.md", path: "node_modules/r.md", format: "markdown" } }] };
merged = mergeLevelPage("all", undefined, allPage, 1);
assert.deepEqual([merged.level.dim, merged.level.cut, merged.level.folders.length, merged.level.files.length], ["dependency", 0, 1, 2]);
assert.deepEqual(merged.docs.map((each) => each.id), ["r1"]);
const allRows = buildRows({ view: "all", column: C, levels: { "": { folders: [{ name: "node_modules", path: "node_modules", dim: "dependency" }], files: [], cut: 0 }, node_modules: merged.level }, expanded: open("node_modules") });
assert.deepEqual(allRows.map((row) => [row.kind, row.dim ?? null]), [["dir", "dependency"], ["dir", "dependency"], ["file", "dependency"], ["doc", "dependency"], ["hole", "dependency"]], "a hole of a greyed level says why, as its rows will");

// ---- The window: which rows a long column draws ----
const pitch = 31;
// A level of 6,001 files (all read) under a folder, in a box 21 rows high: the rows in view and BUFFER rows on each side.
const many6001 = mergeLevelPage("documents", undefined, { ...pageOf("v", 6001, 0, 6001), start: 0 }, 1).level;
const longRows = buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("big")], documents: [] }, big: many6001 }, expanded: open("big") });
let tops = rowTops(longRows, pitch);
assert.equal(tops[longRows.length], 6002 * pitch, "the column's height: every row's pitch");
let win = columnWindow({ rows: longRows, tops, pitch, top: 0, height: 21 * pitch });
assert.equal(win.windowed, true);
assert.equal(win.units.length, 21 + BUFFER, "at the top: the rows in view and the buffer below");
win = columnWindow({ rows: longRows, tops, pitch, top: 3000 * pitch + 12, height: 21 * pitch });
assert.equal(win.units.length, 21 + 2 * BUFFER, "in the middle, scrolled to no whole row: the rows in view and the buffer on each side (37)");
assert.equal(win.units[0].index, 3000 - BUFFER);
assert.equal(win.from, (3000 - BUFFER) * pitch, "the band in whole rows: it moves once a row scrolled");
assert.deepEqual(columnWindow({ rows: longRows, tops, pitch, top: 3000 * pitch + 20, height: 21 * pitch }).from, win.from);
win = columnWindow({ rows: longRows, tops, pitch, top: 6002 * pitch - 21 * pitch, height: 21 * pitch });
assert.equal(longRows[win.units.at(-1).index].name, "file06000.md", "at the bottom: the last row");
// Rows pinned (the focus, the row being renamed, the one dragged) stay drawn outside the band, in their places (above it first, below it last).
win = columnWindow({ rows: longRows, tops, pitch, top: 3000 * pitch, height: 21 * pitch, pinned: [5, 3005, 5999] });
assert.deepEqual(win.units[0], { index: 5, pinned: true }, "pinned above the band: drawn first (said so)");
assert.deepEqual(win.units.at(-1), { index: 5999, pinned: true }, "pinned below the band: drawn last");
assert.ok(win.units.every((unit, at) => at === 0 || unit.index >= win.units[at - 1].index), "the units top to bottom");
assert.equal(win.units.filter((unit) => unit.index === 3005).length, 1);
// The column starting below the box's top (negative top): nothing above it drawn.
win = columnWindow({ rows: longRows, tops, pitch, top: -400, height: 21 * pitch });
assert.equal(win.from, 0);
assert.ok(win.units.length < 21);
// WINDOW_FROM rows or fewer: drawn whole, the same path (every row a unit).
const fewRows = longRows.slice(0, WINDOW_FROM);
win = columnWindow({ rows: fewRows, tops: rowTops(fewRows, pitch), pitch, top: 0, height: 5 * pitch });
assert.equal(win.windowed, false);
assert.equal(win.units.length, WINDOW_FROM);
// …a level by pages in it (one that came down to 260 rows, 200 read): its hole each of its rows a unit too (drawn waiting, their page asked
// for), never one unit drawn as nothing (the review of 052-ft4-window)
const shrunk = mergeLevelPage("documents", undefined, pageOf("s", 260, 0, LEVEL_PAGE), 1).level;
const shrunkRows = buildRows({ view: "documents", column: C, levels: { "": shrunk } });
win = columnWindow({ rows: shrunkRows, tops: rowTops(shrunkRows, pitch), pitch, top: 0, height: 5 * pitch });
assert.equal(win.windowed, false);
assert.deepEqual([win.units.length, win.units.filter((unit) => unit.slot !== undefined).length, win.units.at(-1).slot], [260, 60, 59], "260 units, the hole's 60 rows each one");
// Holes: each of their rows in the band a unit of its own (`slot`), the rows around them as rows.
tops = rowTops(bigRows, pitch);
assert.equal(tops[bigRows.length], (1 + 6001) * pitch, "a hole as high as the rows it stands for");
win = columnWindow({ rows: bigRows, tops, pitch, top: 290 * pitch, height: 21 * pitch });
const holeAt = bigRows.findIndex((row) => row.kind === "hole");
assert.deepEqual(win.units.filter((unit) => unit.slot !== undefined).map((unit) => [unit.index, unit.slot]).slice(0, 3), [[holeAt, 0], [holeAt, 1], [holeAt, 2]]);
assert.equal(win.units.filter((unit) => unit.slot === undefined).at(-1).index, holeAt - 1, "the last row read before the hole");
win = columnWindow({ rows: bigRows, tops, pitch, top: 2000 * pitch, height: 21 * pitch });
assert.ok(win.units.every((unit) => unit.index === holeAt) && win.units[0].slot === 2000 - 1 - WINDOW_FROM - BUFFER, "deep in a hole: its rows in view");
// A note's own height (measured), a row's for one not measured yet.
const withNote = [{ key: "note:gaps-denied:", kind: "note", note: "gaps-denied", depth: 0 }, ...longRows.slice(1, 400), { key: "note:loading:big/x", kind: "note", note: "loading", depth: 1 }];
tops = rowTops(withNote, pitch, new Map([["note:gaps-denied:", 44]]));
assert.deepEqual([tops[1], tops[2], tops[withNote.length] - tops[withNote.length - 1]], [44, 44 + pitch, pitch]);

// ---- what a column lists while its reader has not said (the user's, 2026-12-27) ----
{
  const root = (level) => ({ folders: [], documents: [], extras: "yes", ...level });
  const paged = (total) => root({ pages: { version: "v", total, rows: [], loaded: 0, seq: 1 } });
  // Something of 文档's own: a document, a folder holding one, a file of the folder's own formats.
  for (const level of [{ documents: [doc("d1", "a.md")] }, { folders: [dir("笔记")] }, { files: [{ name: "x.vsix", path: "x.vsix" }] }]) {
    assert.ok(listsAny(root(level)));
    assert.equal(viewByDefault(root(level)), "documents");
  }
  assert.equal(viewByDefault(paged(3)), "documents", "by pages: its rows counted");
  // Nothing of it, and other files on the disk: 全部文件. An assets/ folder and a page's paired folder are no rows of 文档.
  for (const level of [root({}), root({ folders: [dir("assets"), dir("p", { paired: true })] }), paged(0), root({ coverage: { state: "partial" } })]) assert.equal(viewByDefault(level), "all");
  assert.ok(!listsAny(root({ documents: [doc("d1", "a.md")] }), () => true), "on its way to the bin: not drawn");
  // Not known yet, or nothing at all to list: not said.
  for (const level of [undefined, "loading", { error: "x" }, root({ pending: true }), root({ unsettled: true, folders: [dir("空")] }), root({ coverage: { direct: "pending" } }), root({ extras: "unknown" }), root({ extras: "no" }), root({ extras: undefined })]) {
    assert.equal(viewByDefault(level), null, JSON.stringify(level));
  }
}

// ---- the rows that hold a column's place (0.5.4: the row on top may be an empty folder, gone when its level settles) ----
{
  const many = Array.from({ length: 1000 }, (_, at) => ({ key: `dir:d${at}`, kind: "dir", parent: "", path: `d${at}`, pick: true, depth: 0 }));
  const at = rowTops(many, pitch);
  const held = anchorsFrom({ rows: many, tops: at, top: 500 * pitch + 10, height: 10 * pitch });
  assert.deepEqual([held[0], held[1].key, held[1].delta], [{ key: "dir:d500", parent: "", pick: true, delta: 10 }, "dir:d501", 10 - pitch], "from the top down, each with where it stands");
  assert.deepEqual(held.slice(0, 11).map((each) => each.key), Array.from({ length: 11 }, (_, index) => `dir:d${500 + index}`), "what is in view first");
  assert.deepEqual(held.slice(11, 15).map((each) => each.key), ["dir:d511", "dir:d499", "dir:d512", "dir:d498"], "then the nearest below and above, in turn");
  assert.equal(held.length, ANCHORS_MOST);
  // Every other one gone, the one on top among them: the first left stands where it stood.
  const left = createTreeModel(many.filter((_, index) => index % 2));
  const first = held.find((each) => left.indexOf(each.key) >= 0);
  assert.deepEqual([first.key, rowTops(left.rows, pitch)[left.indexOf(first.key)] + first.delta], ["dir:d501", 250 * pitch + 10 - pitch], "the scroll that keeps it there");
  // Everything in view gone: the nearest one left.
  const far = createTreeModel(many.filter((_, index) => index < 480 || index > 520));
  assert.equal(held.find((each) => far.indexOf(each.key) >= 0).key, "dir:d521");
  assert.deepEqual(anchorsFrom({ rows: many, tops: at, top: 0, height: 300 }), [], "at the column's top: nothing to hold");
  assert.equal(anchorsFrom({ rows: many, tops: at, top: 1000 * pitch + 50, height: 300 })[0].key, "dir:d999", "scrolled past the column: its last row");
  // Rows not read are no row to hold on to: the next one read.
  const holes = [many[0], { key: "hole:0", kind: "hole", parent: "", span: 400, start: 1, depth: 0 }, many[401], many[402]];
  assert.deepEqual(anchorsFrom({ rows: holes, tops: rowTops(holes, pitch), top: 100 * pitch, height: 300 }).map((each) => each.key), ["dir:d401", "dir:d0", "dir:d402"]);
}

// ---- a document listed by its name, before the server has registered it (0.5.4) ----
{
  const light = (path, extra = {}) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, format: "markdown", ...extra });
  const before = { "": { folders: [dir("a")], documents: [light("one.md"), light("plan.md", { kids: { dir: "plan", count: 0, folders: 1 } }), doc("z", "z.md")], pending: true } };
  const named = buildRows({ view: "documents", column: C, levels: before, expanded: open("plan"), databases: { doc: "undefined", keys: ["#1"] } });
  assert.deepEqual(keys(named), ["dir:a", "file:one.md", "file:plan.md", "doc:z"], "its key its path, in its place");
  assert.deepEqual(named.slice(1, 3).map((row) => [row.kind, row.scope, row.pick, row.id, row.format, row.expandable, row.page]), [["doc", "folder", true, undefined, "markdown", false, true], ["doc", "folder", true, undefined, "markdown", true, true]], "a document's row like any other, dragged and dropped on too");
  assert.equal(pickFact(named[1]).kind, "doc", "chosen as a document, by its path");
  assert.deepEqual(levelOrder(before[""]).docs, ["file:one.md", "file:plan.md", "z"], "in its level's order by its row's key");
  assert.deepEqual([refKey("file:one.md"), refKey("z"), docRef({ path: "one.md" }), docRef({ id: "z", path: "z.md" })], ["file:one.md", "doc:z", "file:one.md", "z"]);
  // One dragged, and dropped beside: told by its row's key.
  const column = createTreeModel(named);
  assert.deepEqual(column.resolveDrop("file:one.md", 0.9, { key: "doc:z", path: "z.md", dir: false }), { dir: "", pos: "after", ref: "file:one.md", spot: "file:one.md", level: 0 });
  assert.deepEqual(column.resolveDrop("doc:z", 0.1, { key: "file:one.md", path: "one.md", dir: false }), { dir: "", pos: "before", ref: "z", spot: "doc:z", level: 0 });
  assert.equal(column.resolveDrop("file:one.md", 0.1, { key: "file:one.md", path: "one.md", dir: false }), null, "never beside itself");
  assert.deepEqual(column.resolveDrop("file:one.md", 0.5, { key: "doc:z", path: "z.md", dir: false }), { dir: "one", pos: "inside", spot: "file:one.md", level: 0, under: "file:one.md" }, "a page with no id yet takes a subpage");
  // 全部文件: a file the column lists with no id is its row there too; a file it does not list as ever.
  const entries = { "": { cut: 0, folders: [], files: [{ name: "a.json", path: "a.json", doc: { name: "a.json", path: "a.json", format: "json", light: true } }, { name: "x.bin", path: "x.bin" }] } };
  const whole = buildRows({ view: "all", column: C, levels: entries, expanded: open() });
  assert.deepEqual(whole.map((row) => [row.key, row.kind, row.scope, row.id]), [["file:a.json", "doc", "folder", undefined], ["file:x.bin", "file", "entry", undefined]]);
  assert.deepEqual(whole.map((row) => pickFact(row).kind), ["doc", "file"]);
  const after = createTreeModel(buildRows({ view: "documents", column: C, levels: { "": { folders: [dir("a")], documents: [doc("o", "one.md"), doc("p", "plan.md", "markdown", { kids: { dir: "plan", count: 2 } }), doc("z", "z.md")] } } }));
  assert.deepEqual(after.rows.map((row) => row.key), ["dir:a", "doc:o", "doc:p", "doc:z"], "registered: the same rows in the same places");
  assert.deepEqual([after.keyNow("file:one.md"), after.indexOf("file:one.md"), after.row("file:one.md").id, after.pickIndex("file:one.md"), after.next("file:one.md", 1), after.step("file:plan.md", 1)], ["doc:o", 1, "o", 1, "doc:p", { key: "doc:z" }], "found by the key it had");
  assert.deepEqual(after.range("file:one.md", "doc:z"), ["doc:o", "doc:p", "doc:z"], "a range from it");
  assert.equal(after.indexOf("file:gone.md"), -1);
  const page = { version: "v1", total: 3, start: 0, rows: [{ key: "dir:a", kind: "dir", name: "a", path: "a" }, { key: "file:one.md", kind: "doc", name: "one.md", path: "one.md", format: "markdown" }, { key: "file:x.foo", kind: "file", name: "x.foo", path: "x.foo" }], pending: true, unsettled: true };
  const read = mergeLevelPage("documents", undefined, page, 1);
  // Pages read before their documents were registered and out of view since: read again as they come into view (the version never moved).
  const slots = Array.from({ length: LEVEL_PAGE * 3 }, (_, at) => (at < LEVEL_PAGE * 2 ? { kind: "doc", item: light(`n${at}.md`) } : undefined));
  slots[0] = { kind: "doc", item: doc("n", "n0.md") };
  assert.deepEqual(namelessPages({ version: "v", total: slots.length, rows: slots, loaded: LEVEL_PAGE * 2, seq: 1 }), [0, LEVEL_PAGE], "a page with one of them left, never one not read");
  assert.deepEqual([namelessPages(undefined), namelessPages({ version: "v", total: 1, rows: [slots[0]], loaded: 1, seq: 1 })], [[], []]);
  assert.deepEqual([read.level.documents.length, read.level.files.length, read.docs, read.level.unsettled], [1, 1, [], true], "an answer's: a document's row, nothing to learn of it yet; the level's word that empty folders wait there");
}

console.log("tree-rows: the column's rows, their order and facts, Shift's range, ↑ ↓, where a drop lands, a level's order, pages, the window: ok");
