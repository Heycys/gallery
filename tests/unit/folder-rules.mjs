import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ignore from "ignore";
import { RESULTS_KEPT, rulesOf, scanFolder, skippedName } from "../../src/server/folder-scan.mjs";

// The rules a folder's reads ask of each name (docs/folders.md "What a column lists"; src/server/folder-scan.mjs rulesOf), as they
// cost less since 0.5.4 (lf-whole of the large folders' plan):
//   1. The random check: check() says of every path what asking the ignore package each time, its answers kept, said before it (a
//      reference written out here), with .gitignore files at any depth, exclusions or none, a folder, a file or either, the names
//      asked or not, while its answers are let go every RESULTS_KEPT paths.
//   2. Nothing excluded and no .gitignore: the package is never asked.
//   3. Its answers are let go: RESULTS_KEPT paths' at most are kept while a folder of more is read, none of a read's once it is done.
const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-rules-")));
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};

try {
  // ---------- 1. the random check ----------
  const reference = (loaded, exclude) => {
    const excluded = ignore().add(exclude);
    const ignores = new Map([...loaded].map(([dir, text]) => [dir, ignore().add(text)]));
    return (relative, directory, names) => {
      if (names && relative.split("/").some((part) => skippedName(part))) return "name";
      if ((directory === null ? [relative, `${relative}/`] : [directory ? `${relative}/` : relative]).some((each) => excluded.ignores(each))) return "exclude";
      const parts = relative.split("/");
      let verdict = null;
      for (let at = 0; at < parts.length; at++) {
        const rules = ignores.get(parts.slice(0, at).join("/"));
        if (!rules) continue;
        const rest = parts.slice(at).join("/");
        for (const each of directory === null ? [rest, `${rest}/`] : [directory ? `${rest}/` : rest]) {
          const result = rules.test(each);
          if (result.ignored) verdict = "gitignore";
          else if (result.unignored) verdict = null;
        }
      }
      return verdict;
    };
  };
  const NAMES = ["a", "b", "papers", "Data", "x.md", "y.txt", ".hid", "build", "日志", "c d"];
  const PATTERNS = ["a", "/a", "a/", "*.txt", "!x.md", "papers/*", "!papers/x.md", "**/b", "Data/**", "日志", "!a/b", "c\\ d", "# said", "*"];
  let asked = 0;
  const said = new Map();
  for (let seed = 1; seed <= 60; seed++) {
    let state = seed * 7919;
    const random = (most) => ((state = (state * 1103515245 + 12345) % 2147483648) >> 8) % most;
    const some = (list, most) => Array.from({ length: 1 + random(most) }, () => list[random(list.length)]);
    const exclude = seed % 3 ? [] : some(PATTERNS.slice(0, -1), 3);
    const loaded = new Map();
    const root = path.join(temporary, `seed-${seed}`);
    await fs.mkdir(root, { recursive: true });
    const rules = rulesOf(root, { exclude, gitignore: true });
    for (let count = random(4); count > 0; count--) {
      const dir = random(3) ? some(NAMES, 3).filter((name) => !name.includes(".")).join("/") : "";
      const text = some(PATTERNS, 4).join("\n");
      await put(root, { [dir ? `${dir}/.gitignore` : ".gitignore"]: text });
      loaded.set(dir, text);
      await rules.load(dir);
    }
    const plain = reference(loaded, exclude);
    for (let round = 0; round < 400; round++) {
      const relative = some(NAMES, 5).join("/");
      const directory = [true, false, null][random(3)];
      const names = random(4) > 0;
      const expected = plain(relative, directory, names);
      assert.equal(rules.check(relative, directory, { names }), expected, `seed ${seed}: ${relative} ${directory} ${names} ${JSON.stringify([exclude, [...loaded]])}`);
      if (!relative.split("/").slice(0, -1).some((part) => skippedName(part)) && names) assert.equal(rules.check(relative, directory, { names: "own" }), expected, `its own name alone: ${relative}`);
      said.set(expected, (said.get(expected) ?? 0) + 1);
      asked++;
    }
  }
  assert.ok(["name", "exclude", "gitignore", null].every((why) => said.get(why) > 200), `each answer met: ${JSON.stringify([...said])}`);
  assert.ok(asked > 2 * RESULTS_KEPT, "the answers let go on the way");

  // ---------- 2. and 3. the package asked, its answers let go ----------
  const prototype = Object.getPrototypeOf(ignore());
  const own = { ignores: prototype.ignores, test: prototype.test };
  const used = new Set();
  let calls = 0;
  let most = 0;
  const kept = (rules) => Object.keys(rules._testCache).length + Object.keys(rules._ignoreCache).length;
  for (const name of ["ignores", "test"]) prototype[name] = function counted(...args) {
    calls++;
    used.add(this);
    const answer = own[name].apply(this, args);
    if (calls % 500 === 0) most = Math.max(most, [...used].reduce((sum, rules) => sum + kept(rules), 0));
    return answer;
  };
  try {
    const root = path.join(temporary, "many");
    for (let dir = 0; dir < 25; dir++) {
      await fs.mkdir(path.join(root, `d${dir}`), { recursive: true });
      await Promise.all(Array.from({ length: 1000 }, (_, at) => fs.writeFile(path.join(root, `d${dir}`, `n-${at}.md`), "")));
    }
    assert.equal((await scanFolder(root, { settings: { exclude: [], gitignore: true } })).docs.size, 25_000);
    assert.equal(calls, 0, "nothing excluded, no .gitignore: never asked");

    await put(root, { ".gitignore": "*.log\n", "d3/.gitignore": "n-1.md\n" });
    const read = await scanFolder(root, { settings: { exclude: ["d4/n-2.md"], gitignore: true } });
    assert.equal(read.docs.size, 24_998);
    assert.ok(calls > 25_000, `${calls}`);
    // (each path is one answer of the exclusions', one of a .gitignore's, and the folders above it)
    assert.ok(most <= 2.5 * RESULTS_KEPT, `its answers kept while it reads: ${most} at most`);
    assert.equal([...used].reduce((sum, rules) => sum + kept(rules), 0), 0, "none kept once it is read");
  } finally {
    Object.assign(prototype, own);
  }
  console.log("folder-rules: every answer as the ignore package gives it, never asked where nothing is excluded, its answers let go.");
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
