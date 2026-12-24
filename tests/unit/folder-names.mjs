import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// A8 of the workbench plan (docs/folders.md "Quick open"): a folder's files found by their names and paths alone
// (./src/server/folder-names.mjs; the runtime's names(), the workbench service's GET /__gallery/workspace/names reads it).
//   1. ranking: an exact name or stem first, a name that begins with the words, a word begun in the name (a letter after a dash, a
//      capital), the middle of a name, a folder's name, the letters in order; every word of a query must be found, upper and lower
//      case alike, Chinese by its characters; the shorter name and the shallower path first; at most `limit`; none for no words.
//   2. what is never listed: a secret by its name (.env, a private key), whatever finds it.
//   3. walkNames: breadth first, a version store's and a dependency's folder not entered, a link not followed, a secret file not
//      listed, at most `most` entries read and `incomplete` said once more were left.
//   4. createFolderNames: the registry's files and the walk's as one list (a file of both once), the walk made once and kept (2.1 of
//      the 0.5.2 file tree: the levels touched read again alone, a folder gone let go, a new one read; every level again once old, never
//      twice at once), none made without `all`, `pending` while the registry is not open or the walk is on its way, `cut` past its limit,
//      a level that fails still answering (its progress partial), close. 4a: the exact names (a whole name of five words, a whole
//      path, NFC) first, `more` apart; 4b: previews; 4c: a walk past 5,000 names goes on (the 6,001 files of one level); 4d: levels
//      read at once, never past `most` together, one larger than its share read again by itself; 4e (the review of 2.1): a whole walk
//      again (the settings, a .gitignore changed) whose root lands last lists nothing the root's .gitignore names, nor finds it by its
//      whole path meanwhile; a level read in part (cut) takes its .gitignore all the same; at the budget, a touched empty level leaves
//      the other touched levels read (never "running" with nothing running).
//   5. the runtime: names() of a folder's files (a registered file with its row, one opened by its path too, a hidden format's, none
//      of an assets/ folder, an old Gallery document or a secret), with `all` the disk's files with no record listed by their path and
//      format, never registered by it; nothing but names read.

const { rankNames, fileScore, wordScore, wordsOf, secretName, walkNames, createFolderNames, createNameWalk, MOST_NAMES, MOST_FOUND, WALK_PARALLEL } = await import("../../src/server/folder-names.mjs");

const DATA = process.env.GALLERY_DATA_DIR;
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (text === null) await fs.mkdir(file, { recursive: true });
    else await fs.writeFile(file, text);
  }
};
const at = (path_) => ({ path: path_, name: path_.slice(path_.lastIndexOf("/") + 1) });
const order = (files, query, options) => rankNames(files.map(at), query, options).map((file) => file.path);
const closers = [];

try {
  // ---------- 1. ranking ----------
  assert.deepEqual(wordsOf("  Read  ME "), ["read", "me"], "words: lower case, blanks split them");
  assert.deepEqual(wordsOf("a b c d e f"), ["a", "b", "c", "d"], "at most four");
  assert.deepEqual(wordsOf(""), []);
  const list = ["README.md", "docs/readme-zh.md", "docs/guides/Reading list.md", "src/spread.ts", "journal/a/b/c/d/readme.txt", "docs/area/thread.md", "r-e-a-d-m-e.md", "docs/read/me.md"];
  assert.deepEqual(order(list, "readme").slice(0, 3), ["README.md", "journal/a/b/c/d/readme.txt", "docs/readme-zh.md"], "the exact stem first (the shallower first), then a name that begins with it");
  assert.equal(order(list, "readme.md")[0], "README.md", "the exact name first");
  assert.ok(wordScore("read", "docs/readme-zh.md", "docs/readme-zh.md", "docs/readme-zh.md") > 0);
  assert.equal(wordScore("rea", "README.md", "readme.md", "readme.md"), 800, "begins the name: 800");
  assert.equal(wordScore("adm", "README.md", "readme.md", "readme.md"), 500, "the middle of a name: 500");
  assert.equal(wordScore("md", "README.md", "readme.md", "readme.md"), 650, "the extension is a word begun after the dot: 650");
  assert.equal(wordScore("list", "Reading list.md", "reading list.md", "docs/guides/reading list.md"), 650, "a word begun in the name: 650");
  assert.equal(wordScore("thr", "thread.md", "thread.md", "docs/area/thread.md"), 800);
  assert.equal(wordScore("guides", "x.md", "x.md", "docs/guides/x.md"), 350, "a folder's name begun: 350");
  assert.equal(wordScore("uide", "x.md", "x.md", "docs/guides/x.md"), 300, "inside a folder's name: 300");
  assert.equal(wordScore("RdMe", "README.md", "readme.md", "readme.md"), -1, "(the words are lower case by then: an upper case letter finds nothing)");
  assert.ok(wordScore("rdme", "README.md", "readme.md", "readme.md") >= 150 && wordScore("rdme", "README.md", "readme.md", "readme.md") <= 200, "the letters in order in the name: 150 to 200");
  assert.ok(wordScore("rdme", "README.md", "readme.md", "readme.md") < wordScore("adm", "README.md", "readme.md", "readme.md"), "…below a word found as it is");
  assert.equal(wordScore("z", "README.md", "readme.md", "readme.md"), -1, "a letter alone is found as it is or not at all");
  assert.ok(order(list, "rdme").includes("README.md"), "the letters in order find README.md");
  assert.ok(!order(list, "rdmez").includes("README.md"), "a letter not there: none");
  // every word must be found, in the name or the path
  assert.deepEqual(order(list, "docs zh"), ["docs/readme-zh.md"], "two words: the folder's and the name's");
  assert.deepEqual(order(list, "read me guides"), [], "a word not found anywhere: none");
  assert.deepEqual(order(list, "docs/read").slice(0, 2).sort(), ["docs/read/me.md", "docs/readme-zh.md"], "a path as a word: the files in it first, the letters in order in a path after them");
  assert.equal(wordScore("old", "plan-notes.md", "plan-notes.md", "docs/plan-notes.md"), -1, "three letters far apart in a long path are not found");
  assert.ok(wordScore("dme", "x.md", "x.md", "d/m/e/x.md") > 0 && wordScore("dme", "x.md", "x.md", "d/m/e/x.md") < 100, "…close together in a path they are, below a word found as it is");
  assert.equal(wordScore("rdmea", "README.md", "readme.md", "readme.md"), -1);
  // Chinese by its characters, upper and lower case alike
  const cn = ["笔记/周报.md", "周报-2026.md", "周 报.md", "other/Weekly.MD"];
  assert.deepEqual(order(cn, "周报").slice(0, 2), ["笔记/周报.md", "周报-2026.md"], "Chinese: the exact stem first, then the name that begins with it");
  assert.deepEqual(order(cn, "WEEKLY"), ["other/Weekly.MD"], "upper case words find lower case names");
  assert.equal(fileScore(at("a.md"), []), -1, "no words: none");
  assert.deepEqual(rankNames(list.map(at), "   "), [], "a blank query lists nothing");
  assert.deepEqual(rankNames(list.map(at), ""), []);
  // shorter and shallower first; the same score by the name's length, then the path; limit
  const same = ["a/b/notes.md", "notes.md", "a/notes.md", "notes-and-more.md"];
  assert.deepEqual(order(same, "notes"), ["notes.md", "a/notes.md", "a/b/notes.md", "notes-and-more.md"], "the same name by depth, a longer name after");
  assert.equal(order(same, "notes", { limit: 2 }).length, 2, "limit");
  assert.equal(order(Array.from({ length: 200 }, (_, index) => `f${index}/x.md`), "x", {}).length, MOST_FOUND, "at most MOST_FOUND by default");
  assert.deepEqual(order(same, "notes"), order([...same].reverse(), "notes"), "the same list in any order");

  // ---------- 2. secrets ----------
  for (const name of [".env", ".env.local", ".ENV.production", "id_rsa", "id_ed25519", "server.pem", "tls.KEY", "cert.p12", "a.pfx", "x.jks", "x.keystore", ".npmrc", ".netrc", ".pypirc"]) assert.equal(secretName(name), true, `${name}: secret`);
  for (const name of ["env.md", "environment.ts", "key.md", "keys.json", "id_rsa.pub", "monkey.md", "pem.txt", "README.md", ".gitignore", ".envrc.md"]) assert.equal(secretName(name), false, `${name}: not`);

  // ---------- 3. walkNames ----------
  {
    const root = path.join(DATA, "names-walk");
    await put(root, {
      "README.md": "# r\n", "b.txt": "b", "src/app.ts": "x", "src/lib/util.ts": "x", ".github/workflows/ci.yml": "on: push\n", ".claude/plan.md": "# p\n",
      ".git/config": "[core]\n", "node_modules/pkg/index.js": "x", "dist/out.js": "x", ".env": "SECRET=1\n", "keys/server.pem": "-----", "keys/ok.md": "# ok\n", "empty": null,
    });
    const outside = path.join(DATA, "names-outside");
    await put(outside, { "outside.md": "# 外面\n" });
    await fs.symlink(outside, path.join(root, "linked"), "junction");
    const walked = await walkNames(root);
    assert.equal(walked.incomplete, false);
    const paths = walked.files.map((file) => file.path).sort();
    assert.deepEqual(paths, [".claude/plan.md", ".github/workflows/ci.yml", "README.md", "b.txt", "keys/ok.md", "src/app.ts", "src/lib/util.ts"], "the files of the folder: a dot folder as any, no .git, no node_modules, no dist, no secret, no link's");
    assert.ok(walked.files.every((file) => file.name === file.path.slice(file.path.lastIndexOf("/") + 1)), "each with its name");
    // breadth first: the files of a level before those of the level below it (the shallow files first when the walk stops short)
    const depth = walked.files.map((file) => file.path.split("/").length);
    assert.deepEqual(depth, [...depth].sort((a, b) => a - b), "breadth first");
    const cut = await walkNames(root, { most: 5 });
    assert.equal(cut.incomplete, true, "stopped at its limit: said");
    assert.ok(cut.files.length <= 5 && cut.files.every((file) => !file.path.includes("/")), "…the shallow files kept (the first level is longer than the limit)");
    assert.deepEqual((await walkNames(path.join(root, "none"))).files, [], "a folder that is not there: nothing, no error");
    assert.equal(MOST_NAMES, 200000, "2.1: 200,000 names a root (5,000 until 0.5.2: the walk past it, 4c below)");
  }

  // ---------- 4. createFolderNames (2.1: the walk kept level by level, read again by the levels touched) ----------
  {
    // A disk of levels in memory (createNameWalk's readLevel): a folder is { name: null }, a file { name: "" }.
    const disk = {
      "": { src: null, docs: null, lib: null, "README.md": "" },
      src: { "app.ts": "" },
      docs: { "Plan.md": "" },
      lib: { "z.ts": "" },
    };
    let failing = null;
    let slow = null;
    const readLevel = async (dir, { readMost }) => {
      await slow;
      if (failing === dir) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      const level = disk[dir];
      if (!level) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      const entries = Object.entries(level).map(([name, kind]) => ({ name, kind: kind === null ? "directory" : "other" }));
      return { entries: entries.slice(0, readMost), more: entries.length > readMost };
    };
    let time = 1000;
    const registry = [{ id: "doc-1", path: "docs/Plan.md", name: "Plan.md" }, { id: "doc-2", path: "README.md", name: "README.md" }];
    let open = true;
    const names = createFolderNames({ root: "/nowhere", registered: () => registry, ready: () => open, ttl: 100, now: () => time, readLevel });
    const ids = (found) => found.results.map((file) => file.id ?? file.path);
    // no `all`: the registry's alone, no walk made
    let found = await names.find("plan");
    assert.deepEqual(ids(found), ["doc-1"], "the registry's file");
    assert.equal(names.walks, 0, "no walk without `all`");
    assert.deepEqual([found.pending, found.cut, found.walk], [false, false, undefined]);
    // with `all`: both, a file of both once (as the registry's), the walk made once
    found = await names.find("plan", { all: true });
    assert.deepEqual(ids(found), ["doc-1"], "a file of both: once, the registry's");
    found = await names.find("ts", { all: true });
    assert.deepEqual(ids(found).sort(), ["lib/z.ts", "src/app.ts"], "a file of the walk alone listed by its path");
    assert.equal(names.walks, 1, "the walk kept");
    assert.equal(found.walk.state, "complete", "its progress: done");
    const empty = await names.find("", { all: true });
    assert.deepEqual([empty.results, empty.pending, empty.cut], [[], false, false], "no words: nothing listed");
    // touched: only the levels it names read again (a file come, one gone)
    const reads = names.walk.reads;
    disk.src = { "app.ts": "", "later.ts": "" };
    delete disk.lib["z.ts"];
    names.touch(["src/later.ts", "lib/z.ts"]);
    found = await names.find("ts", { all: true });
    assert.deepEqual(ids(found).sort(), ["src/app.ts", "src/later.ts"], "the new file found, the one gone not");
    assert.equal(names.walk.reads - reads, 2, "two levels read again, no other");
    assert.equal(names.walks, 1, "…no whole walk");
    // a folder gone: its levels let go; a folder come: read
    delete disk.lib;
    disk[""] = { src: null, docs: null, more: null, "README.md": "" };
    disk.more = { "deep.ts": "" };
    names.touch(["lib", "more"]);
    found = await names.find("ts", { all: true });
    assert.deepEqual(ids(found).sort(), ["more/deep.ts", "src/app.ts", "src/later.ts"], "a folder gone lets its files go, a new one is read");
    // old (ttl): served from what was read and every level read again in the background, once
    time += 500;
    slow = new Promise((resolve) => setTimeout(resolve, 400));
    found = await names.find("app", { all: true, wait: 0 });
    assert.deepEqual(ids(found), ["src/app.ts"], "an old walk still answers");
    assert.equal(found.pending, true, "…said still on its way");
    await names.find("app", { all: true, wait: 0 });
    assert.equal(names.walks, 2, "read again once, however many asked meanwhile");
    await slow;
    await names.walk.settled(2000);
    slow = null;
    names.warm();
    names.warm();
    assert.equal(names.walks, 2, "warm: nothing when the walk is new");
    time += 500;
    names.warm();
    await names.walk.settled(2000);
    assert.equal(names.walks, 3, "warm: a walk made when old");
    // `cut`: the walk stopped at its limit (every name read counted), and goes on once there is room
    {
      const small = createFolderNames({ root: "/nowhere", registered: () => [], most: 4, readLevel });
      const cut = await small.find("ts", { all: true });
      assert.equal(cut.cut, true, "past its limit: cut");
      assert.deepEqual(cut.walk.reasons, ["budget"], "…for the budget");
      assert.ok(cut.walk.read <= 4, "no more names read than its limit");
      await small.close();
    }
    // pending: the registry not open; the walk's files still answer
    open = false;
    found = await names.find("app", { all: true });
    assert.deepEqual([found.pending, ids(found)], [true, ["src/app.ts"]], "the registry not open: pending, the walk's files all the same");
    found = await names.find("plan");
    assert.deepEqual([found.pending, found.results.length], [true, 0], "…and with no walk, none");
    open = true;
    // a level that does not read: what it had stays, said why, read again when touched
    failing = "src";
    names.touch(["src/app.ts"]);
    found = await names.find("app", { all: true });
    assert.deepEqual(ids(found), ["src/app.ts"], "a level that failed: the files read before stay");
    assert.deepEqual([found.cut, found.walk.state, found.walk.reasons], [false, "partial", ["io"]], "…said not whole, not for the budget");
    failing = null;
    names.touch(["src/app.ts"]);
    found = await names.find("app", { all: true });
    assert.equal(found.walk.state, "complete", "read again: whole");
    // the first walk of a root that is not there: no files, no error
    const fresh = createFolderNames({ root: "/x", registered: () => [], readLevel: async () => { throw Object.assign(new Error("no"), { code: "ENOENT" }); } });
    assert.deepEqual((await fresh.find("a", { all: true })).results, []);
    await fresh.close();
    await names.close();
    assert.deepEqual(await names.find("app", { all: true }), { results: [], pending: false, cut: false }, "closed: nothing, no walk");
  }

  // ---------- 4a. the exact names: a whole name of many words, a whole path, before the words; `more` apart ----------
  {
    const registry = [
      { id: "d1", path: "memos/My weekly plan for the team.md", name: "My weekly plan for the team.md" },
      { id: "d2", path: "memos/plan.md", name: "plan.md" },
      ...Array.from({ length: 60 }, (_, index) => ({ id: `p${index}`, path: `p/${index}/plan-${index}.md`, name: `plan-${index}.md` })),
    ];
    const names = createFolderNames({ root: "/nowhere", registered: () => registry });
    const first = (found) => found.results[0]?.id;
    assert.equal(first(await names.find("my weekly plan for the team.md")), "d1", "a whole name of more than four words: first");
    assert.equal(first(await names.find("MEMOS/plan.md")), "d2", "a whole path, case alike: first");
    assert.equal(first(await names.find("memos\\plan.md")), "d2", "…with backslashes too");
    const many = await names.find("plan");
    assert.equal(many.results.length, MOST_FOUND, "at most MOST_FOUND listed");
    assert.equal(many.more, true, "…`more` says there were more");
    assert.equal(many.pending, false, "…the folder's names all asked");
    assert.equal((await names.find("weekly")).more, undefined, "no more: none said");
    // a name the disk spells decomposed is found as typed (NFC)
    const nfd = createFolderNames({ root: "/nowhere", registered: () => [{ id: "n1", path: "cafe\u0301.md", name: "cafe\u0301.md" }] });
    assert.equal(first(await nfd.find("caf\u00e9.md")), "n1", "NFD on the disk, NFC typed");
    await names.close();
    await nfd.close();
  }

  // ---------- 4c. the walk past 5,000 names goes on (2.1; the old limit's own test was the constant) ----------
  {
    const wide = Array.from({ length: 6001 }, (_, index) => `file${String(index).padStart(5, "0")}.py`);
    const readLevel = async (dir) => (dir === "" ? { entries: [{ name: "B", kind: "directory" }], more: false } : { entries: wide.map((name) => ({ name, kind: "other" })), more: false });
    const walked = await walkNames("/nowhere", { readLevel });
    assert.equal(walked.files.length, 6001, "6,001 files of one level: all of them");
    assert.equal(walked.incomplete, false);
    const names = createFolderNames({ root: "/nowhere", registered: () => [], readLevel });
    for (const name of ["file00008.py", "file06000.py"]) assert.equal((await names.find(name, { all: true })).results[0]?.path, `B/${name}`, `${name}: found first`);
    await names.close();
  }

  // Folders without end (a disk that makes them up): entered a hundred deep, no further, and said ("deep").
  {
    let asked = 0;
    const walk = createNameWalk({ root: "/nowhere", readLevel: async () => { asked++; return { entries: [{ name: "a", kind: "directory" }, { name: "n.txt", kind: "other" }], more: false }; } });
    walk.start();
    await walk.settled(5000);
    const { state, reasons, files } = walk.progress();
    assert.deepEqual([asked, state, reasons, files], [101, "partial", ["deep"], 101]);
    walk.close();
  }

  // ---------- 4d. levels read at once (WALK_PARALLEL): never past `most` together, a level larger than its half read again by itself ----------
  {
    const disk = { "": [["big", "directory"], ["small", "directory"], ...Array.from({ length: 40 }, (_, index) => [`d${index}`, "directory"])] };
    disk.big = Array.from({ length: 700 }, (_, index) => [`b${index}.txt`, "other"]);
    disk.small = [["s.txt", "other"]];
    for (let index = 0; index < 40; index++) disk[`d${index}`] = Array.from({ length: 30 }, (_, at) => [`f${at}.txt`, "other"]);
    let flying = 0;
    let most = 0;
    const readLevel = async (dir, { readMost }) => {
      flying += 1;
      most = Math.max(most, flying);
      await new Promise((resolve) => setTimeout(resolve, 2));
      flying -= 1;
      const entries = disk[dir].map(([name, kind]) => ({ name, kind }));
      return { entries: entries.slice(0, readMost), more: entries.length > readMost };
    };
    const whole = await walkNames("/nowhere", { readLevel, most: 3000 });
    assert.equal(whole.files.length, 700 + 1 + 40 * 30, "every file: the level larger than its share read again whole");
    assert.equal(whole.incomplete, false, "…and none of it said cut");
    assert.ok(most > 1 && most <= WALK_PARALLEL, `levels read at once, ${WALK_PARALLEL} at most (${most})`);
    for (const budget of [100, 742, 1000, 1500]) {
      const names = createFolderNames({ root: "/nowhere", registered: () => [], readLevel, most: budget });
      const found = await names.find("txt", { all: true, wait: 5000 });
      assert.ok(found.walk.read <= budget, `never past most together (${found.walk.read} of ${budget})`);
      assert.equal(found.cut, true, `${budget}: cut`);
      await names.close();
    }
  }

  // ---------- 4e. the rules of a whole walk again, of a level read in part; the budget's edge (the review of 2.1) ----------
  {
    const root = path.join(DATA, "names-rules");
    await put(root, { ".gitignore": "*.log\nignored/\n", "a/x/keep.md": "", "a/x/y.log": "", "a/x/ignored/inside.md": "" });
    const { readLevelNames } = await import("../../src/server/folder-entries.mjs");
    let slowRoot = false;
    const readLevel = async (dir, options) => {
      if (dir === "" && slowRoot) await new Promise((resolve) => setTimeout(resolve, 150));
      return readLevelNames(dir ? path.join(root, ...dir.split("/")) : root, options);
    };
    const walk = createNameWalk({ root, readLevel, slice: Infinity });
    closers.push(walk);
    const listed = () => [...walk.table.values()].map((row) => row.path).sort();
    walk.start();
    while (walk.running) await walk.settled(5000);
    assert.deepEqual(listed(), [".gitignore", "a/x/keep.md"], "the first walk: nothing the .gitignore names");
    slowRoot = true;
    walk.touch(null);
    walk.start(); // every level read again, eight at once, the root's last
    assert.equal(await walk.exactOnDisk("a/x/y.log"), null, "by its whole path while the root is read again: none (its .gitignore in the new rules first)");
    while (walk.running) await walk.settled(5000);
    assert.deepEqual(listed(), [".gitignore", "a/x/keep.md"], "a whole walk again: a deep level that lands first lists nothing the root's .gitignore names");

    // a level read in part (cut at the budget): its .gitignore all the same, though the names read hold none of it
    const part = path.join(DATA, "names-part");
    await put(part, { ".gitignore": "-05*\n", ...Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`-${String(index).padStart(3, "0")}`, ""])) });
    const cut = await walkNames(part, { most: 70 });
    assert.equal(cut.incomplete, true);
    assert.deepEqual(cut.files.filter((file) => file.name.startsWith("-05")), [], "a level cut: none its .gitignore names (read before its own name)");

    // at the budget: a touched empty level has no room, the others touched are read all the same
    const disk = new Map([["", [["empty", "directory"], ["b", "directory"], ["big", "directory"]]], ["empty", []], ["b", [["one.md", "other"]]], ["big", Array.from({ length: 300 }, (_, index) => [`f${index}.md`, "other"])]]);
    const fake = async (dir, { readMost }) => {
      const entries = (disk.get(dir) ?? []).map(([name, kind]) => ({ name, kind }));
      return { entries: entries.slice(0, readMost), more: entries.length > readMost };
    };
    const edge = createNameWalk({ root: "/nowhere", readLevel: fake, most: 100, slice: Infinity, parallel: 1 });
    closers.push(edge);
    edge.start();
    while (edge.running) await edge.settled(5000);
    assert.equal(edge.progress().state, "partial");
    edge.touch(["empty/x", "b/one.md"]);
    edge.start();
    while (edge.running) await edge.settled(5000);
    assert.deepEqual([edge.progress().state, edge.progress().reasons], ["partial", ["budget"]], "every level touched read: partial at its budget, not running");
  }

  // ---------- 4b. previews: 文档's quick open finds the walk's pictures, PDFs, sounds and videos by their names (the plan's D2) ----------
  {
    const walked = ["shots/plan.png", "papers/Plan.PDF", "src/plan.ts", "docs/Plan.md", "talk/plan.mp4"];
    // The levels of these paths (createNameWalk's readLevel), each folder of them a level.
    const levelsOf = (paths) => async (dir, { readMost }) => {
      const here = new Map();
      for (const each of paths) {
        const rest = dir ? (each.startsWith(`${dir}/`) ? each.slice(dir.length + 1) : null) : each;
        if (rest === null) continue;
        const [name, ...below] = rest.split("/");
        here.set(name, below.length ? "directory" : "other");
      }
      const entries = [...here].map(([name, kind]) => ({ name, kind }));
      return { entries: entries.slice(0, readMost), more: entries.length > readMost };
    };
    const names = createFolderNames({ root: "/nowhere", registered: () => [{ id: "doc-1", path: "docs/Plan.md", name: "Plan.md" }], readLevel: levelsOf(walked) });
    const ids = (found) => found.results.map((file) => file.id ?? file.path).sort();
    assert.deepEqual(ids(await names.find("plan")), ["doc-1"], "no previews: the registry's alone");
    assert.equal(names.walks, 0);
    assert.deepEqual(ids(await names.find("plan", { previews: true })), ["doc-1", "papers/Plan.PDF", "shots/plan.png", "talk/plan.mp4"], "previews: the walk's previews too, never its code");
    assert.deepEqual(ids(await names.find("plan", { previews: true, all: true })), ["doc-1", "papers/Plan.PDF", "shots/plan.png", "src/plan.ts", "talk/plan.mp4"], "with all: every file of the walk");
    assert.equal(names.walks, 1, "one walk for both");
    const only = createFolderNames({ root: "/nowhere", registered: () => [], most: 6, readLevel: levelsOf(walked), previewed: (file) => file.path.startsWith("talk/") });
    const told = await only.find("plan", { previews: true });
    assert.deepEqual(ids(told).filter((each) => each.startsWith("talk/")), ids(told), "the runtime's own choice of previews (previewed)");
    assert.equal(told.cut, true, "a walk cut short says so");
    await names.close();
    await only.close();
  }

  // ---------- 5. the runtime ----------
  {
    const at5 = await openFolder({
      files: {
        "README.md": "# r\n", "docs/Plan.md": "# plan\n", "docs/plan-notes.md": "# n\n", "data/table.csv": "a,b\n1,2\n", "page.html": "<!doctype html><html><head><title>p</title></head><body><p>x</p></body></html>",
        "assets/plan-image.md": "# attachment\n", ".claude/plan.md": "# agent plan\n", "src/plan.ts": "export {};\n", "old/doc.html": "<!doctype html><html><head><title>旧</title></head><body><main class=\"doc-page\"><h1>旧</h1></main></body></html>", "old/doc.json": "{}",
        ".env": "SECRET=1\n", "node_modules/plan/index.js": "x\n",
        "shots/roadmap.png": "png", "papers/roadmap.pdf": "%PDF-1.4\n", "assets/roadmap-paste.png": "png", "src/roadmap.ts": "export {};\n",
      },
    });
    closers.push(at5);
    const runtime = at5.runtime;
    const before = runtime.store().list({ explicit: true }).map((doc) => doc.path).sort().join(",");
    let read = await runtime.names("plan");
    assert.deepEqual([read.pending, read.cut], [false, false]);
    const paths = read.results.map((file) => file.path);
    assert.deepEqual(paths.slice(0, 2), ["docs/Plan.md", "docs/plan-notes.md"], "the exact stem first, then the one that begins with it", JSON.stringify(paths));
    assert.ok(!paths.includes("assets/plan-image.md"), "none of an assets/ folder (no sidebar lists it)");
    assert.ok(!paths.includes(".claude/plan.md") && !paths.includes("src/plan.ts") && !paths.includes("node_modules/plan/index.js"), "none the scan does not list, without `all`");
    const plan = read.results[0];
    assert.equal(plan.doc.id, at5.idOf("docs/Plan.md"), "a registered file: its row (id)");
    assert.deepEqual([plan.doc.name, plan.doc.path, plan.doc.dir, plan.doc.format], ["Plan.md", "docs/Plan.md", "docs", "markdown"]);
    assert.ok(Number.isFinite(plan.score) && plan.name === "Plan.md");
    assert.equal(plan.format, undefined, "a registered file's format is its row's");
    assert.equal((await runtime.names("TABLE csv")).results[0].doc.format, "csv", "a CSV is found by its name");
    assert.equal((await runtime.names("page")).results[0].doc.format, "web-html", "a plain page too");
    assert.ok(runtime.store().list({ explicit: true }).some((doc) => doc.format === "gallery-legacy"), "(the old document is in the registry)");
    assert.deepEqual((await runtime.names("old")).results.map((file) => file.path), [], "an old Gallery document and its data file are none of it (its folder is one document elsewhere, read only)");
    assert.deepEqual((await runtime.names("env")).results.map((file) => file.path), [], "a secret is none, nor is a folder of dependencies");
    assert.deepEqual((await runtime.names("   ")).results, [], "no words: none");
    // `all`: the disk's files with no record, by their path and the format their name says; nothing is registered by it
    read = await runtime.names("plan", { all: true });
    const listed = Object.fromEntries(read.results.map((file) => [file.path, file]));
    assert.deepEqual(Object.keys(listed).sort(), [".claude/plan.md", "assets/plan-image.md", "docs/Plan.md", "docs/plan-notes.md", "src/plan.ts"], "with `all`: the files no column lists (.claude, code, assets/'s), not node_modules");
    assert.equal(listed["src/plan.ts"].doc, undefined, "a file with no record: no row");
    assert.equal(listed["src/plan.ts"].format, "code", "…the format its name says");
    assert.equal(listed[".claude/plan.md"].format, "markdown");
    assert.equal(listed["docs/Plan.md"].doc.id, at5.idOf("docs/Plan.md"), "…a file with a record still its row, once");
    assert.equal(runtime.store().list({ explicit: true }).map((doc) => doc.path).sort().join(","), before, "nothing registered by a find");
    // a file opened by its path (explicit): found without `all`, with its row
    const located = await at5.post("/__gallery/folder/locate", { path: ".claude/plan.md" });
    assert.equal(located.status, 200);
    read = await runtime.names("plan");
    assert.ok(read.results.some((file) => file.path === ".claude/plan.md" && file.doc?.id === located.body.doc.id), "one opened by its path is found, with its row");
    // a file made later: found once the walk is touched (a settled batch of the watcher's)
    await at5.write("src/later-plan.ts", "export {};\n");
    await runtime.names("later", { all: true }); // the walk read again in the background
    await until(async () => (await runtime.names("later", { all: true })).results.some((file) => file.path === "src/later-plan.ts"), 8000); // a file made since: found after the folder's news
    // a format 文件夹设置… hides is none of it, as the search
    assert.equal((await at5.post("/__gallery/folder/settings", { hidden: ["csv"] })).status, 200);
    assert.deepEqual((await runtime.names("table")).results.map((file) => file.path), [], "a format the folder hides: none");
    assert.equal((await at5.post("/__gallery/folder/settings", { hidden: [] })).status, 200);
    assert.deepEqual((await runtime.names("table")).results.map((file) => file.path), ["data/table.csv"], "shown again: found");
    // previews (文档's quick open): the pictures, PDFs, sounds, videos by their names, each with its kind; none of an assets/ folder
    assert.deepEqual((await runtime.names("roadmap")).results.map((file) => file.path), [], "no previews, no all: none of them");
    const previews = await runtime.names("roadmap", { previews: true });
    assert.deepEqual(previews.results.map((file) => [file.path, file.preview, file.format, file.doc]).sort(), [["papers/roadmap.pdf", "pdf", undefined, undefined], ["shots/roadmap.png", "image", undefined, undefined]], "a picture and a PDF, each its kind; not the code, not a page's attachment");
    const every = await runtime.names("roadmap", { all: true });
    assert.deepEqual(every.results.map((file) => [file.path, file.preview ?? file.format]).sort(), [["assets/roadmap-paste.png", "image"], ["papers/roadmap.pdf", "pdf"], ["shots/roadmap.png", "image"], ["src/roadmap.ts", "code"]], "with all: every file, a preview's kind said too");
    assert.equal(runtime.store().list({ explicit: true }).map((doc) => doc.path).sort().join(","), runtime.store().list({ explicit: true }).filter((doc) => !/roadmap/.test(doc.path)).map((doc) => doc.path).sort().join(","), "no preview registered");
  }
} finally {
  for (const closer of closers) await closer.close().catch(() => {});
}
console.log("folder-names: ok");
