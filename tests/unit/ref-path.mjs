import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { REF_PATH_WITHIN, REF_ROOTS_MOST, refPathOf } from "../../src/server/ref-path.mjs";

// The path a copied reference names a file by (src/server/ref-path.mjs; docs/folders.md "Copying a reference"; the page reads it as
// `config.ref`: tests/unit/code-files.mjs checks the page's config, the scenario textCopyRefViews the clipboard):
//   - a file opened by itself: its whole path, `full`, in the system's own separators;
//   - a file of a folder: its path in the folder, "/" between its parts, unless another registered folder holds a file at that same
//     path: then its whole path;
//   - the look at the other folders: a file only (a directory of that name is no file), the file's own folder never counted as
//     another, at most REF_ROOTS_MOST of them, REF_PATH_WITHIN ms for all, an error or a late answer counted as no file.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-ref-path-"));
const write = async (file, text = "x\n") => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const mine = path.join(temporary, "mine");
const other = path.join(temporary, "other");
const lonely = path.join(temporary, "lonely");
await write(path.join(mine, "src", "app.ts"));
await write(path.join(mine, "only-here.ts"));
await write(path.join(other, "src", "app.ts"));
await write(path.join(lonely, "src", "util.ts"));
await fs.mkdir(path.join(lonely, "src", "app.ts", "inside"), { recursive: true }); // a directory where the file would be

try {
  // ---------- a file opened by itself: its whole path ----------
  assert.deepEqual(await refPathOf({ root: mine, relative: "only-here.ts", loose: true, roots: [mine, other] }), { path: path.join(mine, "only-here.ts"), full: true }, "a file opened by itself: its whole path, the system's separators");
  assert.deepEqual(await refPathOf({ root: mine, relative: "only-here.ts", loose: true }), { path: path.join(mine, "only-here.ts"), full: true }, "no roots asked of it");
  let asked = 0;
  await refPathOf({ root: mine, relative: "a.ts", loose: true, roots: () => { asked += 1; return [other]; } });
  assert.equal(asked, 0, "a file opened by itself asks nothing of the other folders");

  // ---------- a file of a folder: its path in the folder, unless another folder has that path ----------
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: [mine] }), { path: "src/app.ts", full: false }, "the only folder: the path in the folder, / between its parts");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: [mine, lonely] }), { path: "src/app.ts", full: false }, "another folder with no such file (and a directory of that name there): the path in the folder");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: [mine, other] }), { path: path.join(mine, "src", "app.ts"), full: true }, "another folder with a file at that path: the whole path");
  assert.deepEqual(await refPathOf({ root: other, relative: "src/app.ts", roots: [mine, other] }), { path: path.join(other, "src", "app.ts"), full: true }, "and from the other side");
  assert.deepEqual(await refPathOf({ root: mine, relative: "only-here.ts", roots: [mine, other, lonely] }), { path: "only-here.ts", full: false }, "a path that only this folder has: the path in the folder");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: [] }), { path: "src/app.ts", full: false }, "no roots given at all");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts" }), { path: "src/app.ts", full: false }, "none asked");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src//./app.ts", roots: [mine] }), { path: "src/app.ts", full: false }, "empty and . parts of a path left out");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: async () => [mine, other] }), { path: path.join(mine, "src", "app.ts"), full: true }, "the roots from an async function");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: () => [other] }), { path: path.join(mine, "src", "app.ts"), full: true }, "or a sync one");

  // ---------- the file's own folder is never another one ----------
  const looked = [];
  const record = async (file) => {
    looked.push(file);
    return { isFile: () => false };
  };
  await refPathOf({ root: mine, relative: "src/app.ts", roots: [mine, `${mine}${path.sep}`, path.join(mine, "x", ".."), other, other, `${other}${path.sep}`], stat: record });
  assert.deepEqual(looked, [path.join(other, "src", "app.ts")], "the folder itself under another spelling (a trailing separator, a ..), and one folder twice: looked at once, and not itself");
  looked.length = 0;
  await refPathOf({ root: "/Users/me/Project", relative: "a.ts", roots: ["/Users/me/project", "/Users/me/Other"], stat: record, platform: "darwin" });
  assert.equal(looked.length, 1, "macOS and Windows: a letter's case is no other folder");
  looked.length = 0;
  await refPathOf({ root: "/Users/me/Project", relative: "a.ts", roots: ["/Users/me/project", "/Users/me/Other"], stat: record, platform: "linux" });
  assert.equal(looked.length, 2, "elsewhere: another case is another folder");

  // ---------- what cannot be read, or is late: no file ----------
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: [other], stat: async () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); } }), { path: "src/app.ts", full: false }, "a folder that cannot be read: no file");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: () => { throw new Error("no registry"); } }), { path: "src/app.ts", full: false }, "the roots failing: the path in the folder");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: async () => { throw new Error("no registry"); } }), { path: "src/app.ts", full: false }, "or failing late");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: "not a list" }), { path: "src/app.ts", full: false }, "not a list of roots: none");
  assert.deepEqual(await refPathOf({ root: mine, relative: "src/app.ts", roots: [null, 5, "", other] }), { path: path.join(mine, "src", "app.ts"), full: true }, "a root that is no path passed over");
  {
    const began = Date.now();
    const answer = await refPathOf({ root: mine, relative: "src/app.ts", roots: [other, lonely], stat: () => new Promise(() => {}), within: 40 });
    const took = Date.now() - began;
    assert.deepEqual(answer, { path: "src/app.ts", full: false }, "a look that never answers: the path in the folder");
    assert.ok(took >= 30 && took < 1500, `after the time given, not long after it (${took} ms)`);
  }
  {
    const began = Date.now();
    await refPathOf({ root: mine, relative: "src/app.ts", roots: [other] });
    assert.ok(Date.now() - began < REF_PATH_WITHIN + 500, "an answer of a real stat comes at once");
  }
  {
    // The slow one of two is never waited for past the time: the answer of the quick one does not wait, and counts only if it finds.
    const answer = await refPathOf({ root: mine, relative: "src/app.ts", roots: [other, lonely], stat: (file) => (file.startsWith(other) ? Promise.resolve({ isFile: () => true }) : new Promise(() => {})), within: 5000 });
    assert.equal(answer.full, true, "one folder having the file is enough, the other not waited for");
  }

  // ---------- at most REF_ROOTS_MOST other folders ----------
  assert.equal(REF_ROOTS_MOST, 32, "the limit of the plan");
  const roots = Array.from({ length: 40 }, (_, at) => path.join(temporary, `many-${at}`));
  const has = (at) => (file) => (file.startsWith(roots[at] + path.sep) ? Promise.resolve({ isFile: () => true }) : Promise.resolve({ isFile: () => false }));
  const seen = [];
  const watch = (inner) => (file) => {
    seen.push(file);
    return inner(file);
  };
  assert.equal((await refPathOf({ root: mine, relative: "a.ts", roots: [mine, ...roots], stat: watch(has(31)) })).full, true, "the 32nd of the other folders is looked at");
  assert.equal(seen.length, 32, "and no more than 32 are");
  assert.equal((await refPathOf({ root: mine, relative: "a.ts", roots: [mine, ...roots], stat: has(32) })).full, false, "the 33rd is not");
  assert.equal((await refPathOf({ root: mine, relative: "a.ts", roots: [mine, ...roots], stat: has(32), most: 33 })).full, true, "(the limit is a parameter)");

  // ---------- a path that leaves its folder, or is none: as it was given, nothing looked at ----------
  const none = [];
  for (const relative of ["../x.ts", "src/../../x.ts", "", "/", undefined, null, 5]) {
    const answer = await refPathOf({ root: mine, relative, roots: [other], stat: async (file) => { none.push(file); return { isFile: () => true }; } });
    assert.deepEqual(answer, { path: typeof relative === "string" ? relative : "", full: false }, `${JSON.stringify(relative)}: given back, not made a path`);
  }
  assert.deepEqual(none, [], "no stat of a path that is no path in a folder");
  assert.deepEqual(await refPathOf({ root: "", relative: "a.ts", roots: [other] }), { path: "a.ts", full: false }, "no root: the path as it is");
  assert.deepEqual(await refPathOf({ root: mine, relative: "x\0y.ts", roots: [other] }), { path: "x\0y.ts", full: false }, "a NUL in a name: not looked at");
  assert.deepEqual(await refPathOf(), { path: "", full: false }, "nothing given");
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("ref-path: ok");
