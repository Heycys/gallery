import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// 2.1 of the 0.5.2 file tree (docs/folders.md "Quick open"; ./src/server/folder-names.mjs): what quick open finds by a file's name,
// each list in its own reach, through a folder's runtime (names()) and across folders (projects.mjs namesAcross).
//   1. the problem record's sample: B holds 6,001 Python files (file00000.py … file06000.py), 全部文件 on: file00008.py and
//      file06000.py found first by their whole names (until 0.5.2 the walk stopped at 5,000 names a root, and which it missed
//      depended on the order the disk listed them in); a registered deep note found by its name and by its path, 全部文件 off.
//   2. a format the folder hides: 60 of its files answering better take no place of the one shown (asked before the best are taken),
//      全部文件 on or off.
//   3. a secret's name is never listed: by the walk, by a level 全部文件 listed, by its whole name or its whole path.
//   4. the walk's reach: a .gitignore'd folder and file, a folder the settings exclude, none found; a dot folder found as 全部文件 lists
//      it, a version store's not; a link (a junction out of the folder) neither entered nor found. A level 全部文件 listed is found
//      (it was shown), the folders below it not (a level looked at widens no walk); told changed, what it showed is let go.
//   5. the same name in three folders: each found, the shallower first; the whole path first of them; a whole path with "..", or
//      through a link, is no file (asked on the disk past the walk's lists, each folder on its way plain and in the folder).
//   6. across folders: one folder that does not answer holds the others NAMES_AFTER ms past the first answer at most, NAMES_MOST in
//      all; `roots` says it is "waiting" and the answer `pending`; one of no runtime is none of them. Then over HTTP: two folders,
//      each in `roots` with its state.

const { NAMES_AFTER, NAMES_MOST, namesAcross } = await import("../../src/server/projects.mjs");

const DATA = process.env.GALLERY_DATA_DIR;
const closers = [];
// A folder's names asked as the panel asks them (again while `pending`, a second at most each time), the last answer.
const asked = async (at, words, options = {}) => {
  let answer = await at.runtime.names(words, options);
  for (const end = Date.now() + 20000; answer.pending && Date.now() < end; answer = await at.runtime.names(words, options)) await new Promise((resolve) => setTimeout(resolve, 100));
  return answer;
};
const paths = (answer) => answer.results.map((result) => result.path);

try {
  // ---------- 1. the 2.1 sample ----------
  {
    const files = {
      "A/pack099/memo099-099.md": "# memo 99-99\n", "A/pack000/memo000-000.md": "# memo 0-0\n", "notes.md": "# 笔记\n", "script.py": "print(1)\n",
    };
    const at = await openFolder({ files });
    closers.push(at);
    const B = path.join(at.root, "B");
    await fs.mkdir(B, { recursive: true });
    const names = Array.from({ length: 6001 }, (_, index) => `file${String(index).padStart(5, "0")}.py`);
    for (let from = 0; from < names.length; from += 250) await Promise.all(names.slice(from, from + 250).map((name) => fs.writeFile(path.join(B, name), "x = 1\n")));
    await at.runtime.noticed(["B"]); // (its watcher's news: 0.5.4, the names are the folder's own reads')
    for (const name of ["file00008.py", "file06000.py"]) {
      const started = performance.now();
      const answer = await asked(at, name, { all: true });
      assert.equal(paths(answer)[0], `B/${name}`, `${name}: found first, 全部文件 on: ${JSON.stringify(paths(answer).slice(0, 3))}`);
      assert.equal(answer.results[0].format, "code", "…by its path, the format its name says");
      assert.equal(answer.cut, false, "the walk read the folder whole (6,000 names and more)");
      assert.equal(answer.state, "complete");
      assert.ok(performance.now() - started < 15000, "in time");
    }
    assert.ok(at.runtime.store().list().every((doc) => !doc.path.startsWith("B/")), "none of them registered by a find");
    // a registered deep note, 全部文件 off: by its name, by its whole path (case alike)
    const deep = await asked(at, "memo099-099.md");
    assert.equal(paths(deep)[0], "A/pack099/memo099-099.md", "the registered deep note by its whole name");
    assert.equal(deep.results[0].doc?.id, at.idOf("A/pack099/memo099-099.md"), "…with its row");
    assert.equal(paths(await asked(at, "a/PACK099/memo099-099.md"))[0], "A/pack099/memo099-099.md", "…and by its whole path, case alike");
    assert.ok(!paths(await asked(at, "file06000.py")).length, "全部文件 off: the code files are no document's");
    // more answered than listed: said apart from how far it asked (01 §5: hasMoreMatches and coverage apart)
    const many = await asked(at, "file", { all: true });
    assert.equal(many.results.length, 50, "50 listed");
    assert.equal(many.more, true, "…`more`: more answered");
    assert.equal(many.state, "complete", "…every name asked all the same");
  }

  // ---------- 2. a hidden format takes no place ----------
  {
    const files = { "annual-report.md": "# 年报\n" };
    for (let index = 0; index < 60; index++) files[`tables/report-${String(index).padStart(2, "0")}.csv`] = "a,b\n1,2\n";
    const at = await openFolder({ files });
    closers.push(at);
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["csv"] })).status, 200);
    for (const all of [false, true]) {
      const answer = await asked(at, "report", { all });
      assert.ok(paths(answer).includes("annual-report.md"), `全部文件 ${all ? "on" : "off"}: the one shown is listed though 60 hidden ones answer better: ${JSON.stringify(paths(answer).slice(0, 5))}`);
      assert.ok(!paths(answer).some((each) => each.endsWith(".csv")), "…and none of the hidden");
    }
  }

  // ---------- 3. secrets, 4. the walk's reach, 5. the same name and whole paths ----------
  {
    const at = await openFolder({
      files: {
        "README.md": "# r\n", ".gitignore": "logs/\n*.log\n", "debug.log": "x", "keep/trace.log": "x", "logs/app.txt": "x", "logs/deep/x.txt": "x",
        "private/secret-plan.txt": "x", "src/plan.ts": "x", ".github/workflows/ci.yml": "on: push\n", ".git/config": "[core]\n", ".git/plan-hook.ts": "x",
        "node_modules/plan/index.js": "x", ".env": "SECRET=1\n", "keys/server.pem": "-----", "keys/ok.md": "# ok\n", ".claude/id_rsa": "-----",
        "a/readme.md": "# a\n", "b/readme.md": "# b\n",
      },
    });
    closers.push(at);
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-names-outside-"));
    closers.push({ close: () => fs.rm(outside, { recursive: true, force: true }) });
    await fs.writeFile(path.join(outside, "outside-plan.md"), "# 外面\n");
    await fs.symlink(outside, path.join(at.root, "linked"), "junction");
    assert.equal((await at.post("/__gallery/folder/settings", { exclude: ["private"] })).status, 200);
    const all = { all: true };
    // 3. secrets: by the walk, by their whole names and paths, in a dot folder, through a level 全部文件 listed
    assert.equal((await at.get("/__gallery/folder/entries?dir=keys")).status, 200, "全部文件 lists keys/");
    assert.equal((await at.get("/__gallery/folder/entries?dir=")).status, 200, "…and the root");
    for (const words of [".env", "env", "server.pem", "keys/server.pem", "pem", "id_rsa", ".claude/id_rsa"]) {
      for (const options of [{}, all, { previews: true }]) {
        const answer = await asked(at, words, options);
        assert.ok(!paths(answer).some((each) => /(^|\/)(\.env|server\.pem|id_rsa)$/.test(each)), `a secret is never listed (${words}, ${JSON.stringify(options)}): ${JSON.stringify(paths(answer))}`);
      }
    }
    assert.ok(paths(await asked(at, "ok.md", all)).includes("keys/ok.md"), "(the folder of the secret is read: its other file found)");
    // 4. the walk's reach
    const plan = paths(await asked(at, "plan", all));
    assert.ok(plan.includes("src/plan.ts"), "a plain file found");
    assert.ok(!plan.includes("private/secret-plan.txt"), "a folder the settings exclude: not entered");
    assert.ok(!plan.includes(".git/plan-hook.ts") && !plan.includes("node_modules/plan/index.js"), "a version store's and a dependency's folder: not entered");
    assert.ok(!plan.some((each) => each.startsWith("linked/")), "a link: not followed");
    assert.ok(paths(await asked(at, "ci.yml", all)).includes(".github/workflows/ci.yml"), "a dot folder read as 全部文件 lists it");
    assert.ok(!paths(await asked(at, "config", all)).includes(".git/config"), "…not .git");
    // a .gitignore'd file: none by the walk; the root's level 全部文件 listed shows debug.log, so that it is found (it was shown)
    assert.ok(paths(await asked(at, "debug.log", all)).includes("debug.log"), "a file of a level 全部文件 listed is found, .gitignore'd as it is");
    assert.ok(!paths(await asked(at, "trace.log", all)).includes("keep/trace.log"), "a .gitignore'd file of a level not listed: not found");
    assert.ok(!paths(await asked(at, "app.txt", all)).includes("logs/app.txt"), "a .gitignore'd folder: not entered");
    assert.ok(!paths(await asked(at, "debug.log")).includes("debug.log"), "全部文件 off: the levels it listed are not asked");
    assert.equal((await at.get("/__gallery/folder/entries?dir=logs")).status, 200, "全部文件 lists logs/");
    assert.ok(paths(await asked(at, "app.txt", all)).includes("logs/app.txt"), "listed: its file found");
    assert.ok(!paths(await asked(at, "x.txt", all)).includes("logs/deep/x.txt"), "…the folders below it still not (a level looked at widens no walk)");
    await fs.rm(path.join(at.root, "logs", "app.txt"));
    await at.runtime.noticed(["logs/app.txt"]);
    assert.ok(!paths(await asked(at, "app.txt", all)).includes("logs/app.txt"), "its level told changed: what it showed let go");
    // the walk follows the watcher's news level by level: a file come, one gone
    await at.write("src/later-plan.ts", "export {};\n");
    assert.ok(paths(await asked(at, "later-plan", all)).includes("src/later-plan.ts"), "a file come since: found");
    await fs.rm(path.join(at.root, "src", "plan.ts"));
    await at.runtime.noticed(["src/plan.ts"]);
    assert.ok(!paths(await asked(at, "plan.ts", all)).includes("src/plan.ts"), "a file gone: not found");
    // 5. the same name in three folders; whole paths
    const readme = paths(await asked(at, "readme.md"));
    assert.deepEqual(readme.slice(0, 3), ["README.md", "a/readme.md", "b/readme.md"], "the same name: each found, the shallower first");
    assert.equal(paths(await asked(at, "b/readme.md"))[0], "b/readme.md", "the whole path first");
    for (const words of ["src/../README.md", "keys/../README.md", "linked/outside-plan.md", "./linked/outside-plan.md"]) {
      const answer = await asked(at, words, all);
      assert.ok(!paths(answer).some((each) => each.includes("..") || each.startsWith("linked/")), `${words}: no file of it: ${JSON.stringify(paths(answer))}`);
    }
    // a whole path the walk does not list (past its lists: here a folder it reads all the same, so the disk is asked) found as the
    // folder spells it; one it may not reach (excluded, .gitignore'd, a version store's) not
    assert.equal(paths(await asked(at, "KEYS/OK.MD", all))[0], "keys/ok.md", "a whole path case alike: as the folder spells it");
    for (const words of ["private/secret-plan.txt", "logs/deep/x.txt", ".git/config"]) assert.ok(!paths(await asked(at, words, all)).includes(words), `${words}: none by its whole path either`);
  }

  // ---------- 6. across folders ----------
  {
    const answer = (results, extra = {}) => ({ results, pending: false, cut: false, state: "complete", ...extra });
    // one folder never answers: the others' answer after NAMES_AFTER at most
    let started = performance.now();
    let across = await namesAcross(["fast", "slow"], (id) => (id === "fast" ? answer([{ path: "a.md", name: "a.md", score: 1 }]) : new Promise(() => {})), { words: "a", nameOf: (id) => id.toUpperCase() });
    let took = performance.now() - started;
    assert.ok(took < NAMES_AFTER + 200, `the fast folder's answer within ${NAMES_AFTER} ms of its own (${Math.round(took)} ms)`);
    assert.deepEqual(across.results, [{ path: "a.md", name: "a.md", score: 1, folder: "fast" }], "its results, each with its folder");
    assert.equal(across.pending, true, "pending: one did not answer");
    assert.deepEqual(across.roots, [{ id: "fast", name: "FAST", state: "complete" }, { id: "slow", name: "SLOW", state: "waiting" }], "roots: the one that did not answer said");
    // one answers late, the other never: NAMES_MOST in all
    started = performance.now();
    across = await namesAcross(["late", "slow"], (id) => (id === "late" ? new Promise((resolve) => setTimeout(() => resolve(answer([])), 700)) : new Promise(() => {})), { words: "a" });
    took = performance.now() - started;
    assert.ok(took >= NAMES_MOST - 50 && took < NAMES_MOST + 200, `${NAMES_MOST} ms in all at most (${Math.round(took)} ms)`);
    assert.deepEqual(across.roots.map((root) => root.state), ["complete", "waiting"]);
    // all answer: at once, nothing waiting; a folder of no runtime is none of the roots; a folder's own state and coverage carried
    started = performance.now();
    across = await namesAcross(["a", "b", "gone"], (id) => (id === "gone" ? null : id === "a" ? answer([], { pending: true, state: "running" }) : answer([], { cut: true, state: "partial", coverage: { reasons: ["budget"], read: 200000 } })), { words: "a" });
    assert.ok(performance.now() - started < 200, "all answered: no wait");
    assert.deepEqual(across.roots, [{ id: "a", name: null, state: "running" }, { id: "b", name: null, state: "partial", coverage: { reasons: ["budget"], read: 200000 } }], "each folder's own state");
    assert.deepEqual([across.pending, across.cut], [true, true]);
    assert.equal((await namesAcross(["a"], () => answer([]), {})).roots, undefined, "no words (a warm-up): no roots");
    const failing = await namesAcross(["x"], () => { throw new Error("no"); }, { words: "a" });
    assert.deepEqual([failing.results, failing.roots], [[], []], "a folder whose ask throws: none, no wait");
    // a folder whose own answer always comes NAMES_AFTER past the fastest one's (a big folder, a slower machine): its late answer is the
    // next ask's of the same words (the review of 2.1: asked anew each time, it was cut off each time and its files never shown)
    const late = new Map();
    let bigAsked = 0;
    const slowly = (id) => (id === "small" ? answer([]) : new Promise((resolve) => { bigAsked += 1; setTimeout(() => resolve(answer([{ path: "file06000.py", name: "file06000.py", score: 1000 }])), NAMES_AFTER + 150); }));
    across = await namesAcross(["small", "big"], slowly, { words: "file06000.py", kept: late });
    assert.deepEqual([across.results.length, across.pending, across.roots[1].state], [0, true, "waiting"], "the first ask: the big folder late");
    await new Promise((resolve) => setTimeout(resolve, 400));
    across = await namesAcross(["small", "big"], slowly, { words: "file06000.py", kept: late });
    assert.deepEqual([across.results.map((result) => result.folder), across.pending, across.roots[1].state, bigAsked], [["big"], false, "complete", 1], "the next ask: its late answer, not asked again");
    // one that does not answer at all is asked once, its ask waited for again, never one more a time
    let hung = 0;
    const never = (id) => (id === "small" ? answer([]) : (hung += 1, new Promise(() => {})));
    for (let time = 0; time < 3; time++) await namesAcross(["small", "hung"], never, { words: "x", kept: late });
    assert.equal(hung, 1, "a folder that does not answer: asked once");
    await namesAcross(["small", "hung"], never, { words: "y", kept: late });
    assert.equal(hung, 2, "…and again for other words");

    // over HTTP: 我的文档 and one folder added, each in `roots`
    const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-names-roots-"));
    process.env.GALLERY_DATA_DIR = path.join(base, "data");
    process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
    process.env.GALLERY_DEFAULT_WORKSPACE = path.join(base, "我的文档");
    process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
    await fs.mkdir(path.join(base, "我的文档"), { recursive: true });
    await fs.writeFile(path.join(base, "我的文档", "周报.md"), "# 周报\n");
    await fs.mkdir(path.join(base, "项目"), { recursive: true });
    await fs.writeFile(path.join(base, "项目", "周报-附录.md"), "# 附录\n");
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: { log() {}, warn() {}, info() {}, error() {} } });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const added = await (await fetch(`${origin}/__gallery/workspace/folder-add`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify({ path: path.join(base, "项目"), after: "docs" }) })).json();
      assert.ok(added.ok && added.id, JSON.stringify(added));
      let body = null;
      await until(async () => {
        body = await (await fetch(`${origin}/__gallery/workspace/names?q=${encodeURIComponent("周报")}`)).json();
        return !body.pending && body.results.length >= 2;
      }, 20000);
      assert.deepEqual(body.results.map((result) => result.path).sort(), ["周报-附录.md", "周报.md"], "both folders' files");
      assert.equal(body.roots.length, 2, `each folder in roots: ${JSON.stringify(body.roots)}`);
      assert.ok(body.roots.some((root) => root.id === added.id && root.name === "项目" && root.state === "complete"), "the added folder by its name, complete");
      assert.ok(body.roots.every((root) => root.state === "complete"), "…and 我的文档");
    } finally {
      await server.close();
      for (const [name, value] of Object.entries(kept)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await fs.rm(base, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    }
  }
} finally {
  for (const closer of closers.reverse()) await closer.close().catch(() => {});
}
console.log("folder-names-scope: ok");
