import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// What the public repository will hold stays checkable before anything is exported: the files an export of the working tree would
// take (the maintainers' export script's own rule, kept in tree.mjs beside it: every file git tracks or would track, less the
// private top-level entries) are looked through, as they are on the disk, committed or not, by the same rules the scan of the
// exported tree uses (scan-rules.mjs): machine paths, mail addresses, the names of private projects, pointers into private folders,
// the account name. A hit counts unless the list kept beside the scan holds it: scan-accepted.json (read by someone, found fine).
// There was a second list, scan-pending.json (what was there when this check was added, counted for each file and string, a
// baseline that never grew); the clean-up before the release emptied the tree and deleted it, and a missing one reads as empty
// (the functions that read and count it are still tried below). So a change adds nothing new to what a publish would stop at.
// The list and the scan are in the private notes folder, which a public checkout does not have: there the check says so and is done. The rules themselves are tried on
// made-up text first, so that a rule that stopped finding anything cannot pass.

const root = path.resolve(import.meta.dirname, "..", "..");
// The private folder is named by its parts: a plain path to it written here would be one of the pointers this checks for.
const privateDirectory = path.join(root, "notes", "public-repo");
const rulesFile = path.join(privateDirectory, "scan-rules.mjs");
const treeFile = path.join(privateDirectory, "tree.mjs");

if (!fs.existsSync(rulesFile) || !fs.existsSync(treeFile)) {
  console.log("public-tree: this checkout has no private notes folder (it is the public repository): nothing to look through");
} else {
  const rules = await import(pathToFileURL(rulesFile).href);
  const { workTreeFiles } = await import(pathToFileURL(treeFile).href);
  const { KINDS, beyondPending, pendingOf, pendingText, pendingTotal, readAccepted, readPending, readable, scanText, unaccepted } = rules;
  // What the scan tells of a pointer: the folder and the first letter after it (the string a list is kept by).
  const told = (letter) => ["notes", letter].join("/");
  const kindOf = (key) => KINDS.find((kind) => kind.key === key);
  const hitsOf = (shown, text) => scanText(shown, text).flatMap((list, k) => list.map((each) => ({ kind: KINDS[k], ...each })));

  // ---------- the rules find what they are for, and let the fine ones by ----------
  {
    const pointer = ["notes", "plans", "x.md"].join("/");
    const windows = ["D:", "code", "x"].join("\\");
    const mail = ["someone", "corp.test"].join("@");
    const project = ["notion", "lite"].join("-");
    const home = `/${["Users", "someone"].join("/")}/`;
    const text = [
      `// see ${pointer}`,
      `const here = "${windows}";`,
      `const who = "${mail}";`,
      `// ported from ${project}`,
      `const dir = "${home}x";`,
      "const own = ['D:/work/SampleRepo/a', 'C:/Users/me/a', '/Users/me/a', 'a@example.com'];",
    ].join("\n");
    const found = hitsOf("src/a.mjs", text).sort((a, b) => a.line - b.line);
    assert.deepEqual(found.map((each) => [each.kind.key, each.line, each.told]), [["pointer", 1, told("p")], ["windows", 2, windows], ["mail", 3, mail], ["project", 4, project], ["home", 5, home]], "each kind found on its line, the made-up samples of the scan let by");
    assert.ok(found.every((each) => each.file === "src/a.mjs" && each.where === `src/a.mjs:${each.line}`), "where it was found");
    assert.equal(scanText("package-lock.json", mail), null, "the lock file is not read");
    assert.equal(scanText("desktop/package-lock.json", mail), null, "nor one in a folder");
    // The two shapes the desktop app's files name the publisher and the author in are fine, and no other place for the name is.
    const account = ["Hey", "cys"].join("");
    const accountHits = (shown, line) => hitsOf(shown, line).filter((each) => each.kind.key === "account").length;
    assert.equal(accountHits("desktop/electron-builder.yml", `  owner: ${account}`) + accountHits("desktop/package.json", `  "author": "${account}",`), 0, "the publisher and the author of the desktop app are let by");
    assert.equal(accountHits("src/a.mjs", `const by = "${account}";`) + accountHits("desktop/electron-builder.yml", `  owner: ${account}-x`) + accountHits("desktop/package.json", `  "name": "${account}",`), 3, "any other form of the account name is found");
    assert.equal(scanText("src/a.bin", `a\u0000${mail}`), null, "a text with a NUL byte is none");
    assert.ok(readable("src/a.mjs") && !readable("src/a.png") && !readable("release/a.mjs") && !readable("public/a.js"), "a binary name and a built folder are not read");
    // The mail rule does not cost a pass for every character of a long run of address characters (the first one did: 6 seconds on a
    // log of 120 KB in one line, which tests/fixtures holds), and still finds an address at the end of one.
    const started = Date.now();
    const long = hitsOf("a.log", `${"a".repeat(200_000)} ${mail}`);
    assert.deepEqual(long.map((each) => each.told), [mail], "an address after a long line");
    assert.ok(Date.now() - started < 4000, `a line of 200 KB took ${Date.now() - started} ms: the scan's patterns must be linear in a line`);
    for (const never of ["project", "pointer"]) assert.ok(kindOf(never).never(never === "pointer" ? told("p") : "x"), `${never} is never accepted`);
    assert.equal(kindOf("pointer").never(".claude/"), false, "the place a skill is installed may be accepted");
    for (const kind of KINDS) assert.ok(kind.fix && kind.fix.length > 10, `${kind.key} says how to put it right`);
  }

  // ---------- the lists: what is accepted, what is pending, what is new ----------
  {
    const pointer = ["notes", "status", "x.md"].join("/");
    const two = hitsOf("docs/a.md", `see ${pointer}\nsee ${pointer}`);
    const wrong = unaccepted(KINDS.map((kind) => two.filter((each) => each.kind === kind)), readAccepted());
    assert.equal(wrong.length, 2, "a pointer is accepted by no list");
    assert.equal(beyondPending(wrong, {}).length, 2, "with no baseline everything is new");
    const baseline = pendingOf(wrong.slice(0, 1));
    assert.deepEqual(baseline.pointer, { "docs/a.md": { [told("s")]: 1 } }, "counted for each file and string");
    assert.equal(beyondPending(wrong, baseline).length, 1, "one covered, the second one new");
    assert.equal(beyondPending(wrong, pendingOf(wrong)).length, 0, "both covered");
    assert.equal(beyondPending(wrong.map((each) => ({ ...each, file: "docs/b.md" })), pendingOf(wrong)).length, 2, "a file the baseline does not know is new");
    assert.equal(beyondPending(wrong.slice(0, 1), pendingOf(wrong)).length, 0, "fewer than there were is fine");
    assert.deepEqual(JSON.parse(pendingText(pendingOf(wrong))), pendingOf(wrong), "the baseline's text reads back");
    assert.equal(pendingTotal(pendingOf(wrong)), 2, "and counts what it holds");
    assert.deepEqual(JSON.parse(pendingText({})), Object.fromEntries(KINDS.map((kind) => [kind.key, {}])), "an empty one has each kind");
  }

  // ---------- the working tree ----------
  const started = Date.now();
  const picked = workTreeFiles(root);
  const problems = [];
  if (picked.unknown.length) problems.push(`top-level entries that are neither public nor private (an export stops at them): ${picked.unknown.join(", ")}: say which in tree.mjs of the private notes folder, beside the export`);
  assert.ok(picked.files.length > 500 && picked.files.includes("src/cli/gallery.mjs") && picked.files.includes("README.md"), `the files an export would take: ${picked.files.length}`);
  assert.ok(!picked.files.some((file) => /^(?:notes|CLAUDE\.md|reports|\.claude)(?:\/|$)/.test(file)), "no private file among them");

  const found = KINDS.map(() => []);
  let looked = 0;
  for (const shown of picked.files.filter(readable)) {
    const hits = scanText(shown, fs.readFileSync(path.join(root, shown), "utf8"));
    looked += 1;
    if (hits) hits.forEach((list, k) => found[k].push(...list));
  }
  const pending = readPending();
  const accepted = readAccepted();
  const everything = unaccepted(found, accepted);
  const fresh = beyondPending(everything, pending).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  if (fresh.length) {
    const lines = fresh.slice(0, 40).map((each) => `  ${each.where}  ${each.hit}  | ${each.context}`.slice(0, 260));
    const kinds = [...new Set(fresh.map((each) => each.kind))];
    problems.push([
      `${fresh.length} new hit(s) a publish would stop at (not accepted):`,
      ...lines,
      ...(fresh.length > 40 ? [`  … ${fresh.length - 40} more`] : []),
      "How to put each right:",
      ...kinds.map((kind) => `  ${kind.name}: ${kind.fix}`),
      "A made-up sample that has to stay: read it, then run the scan over the working tree with --tree --accept (it adds only what is new). Never run it with --pending to make a failure go away: the baseline file is gone, the tree is clean, and nothing new is to be written down as waiting.",
    ].join("\n"));
  }
  if (problems.length) {
    console.error(`public-tree: ${problems.join("\n")}`);
    process.exit(1);
  }
  console.log(`Checked the public tree: ${picked.files.length} files an export would take from the working tree (${looked} text files looked through, ${Date.now() - started} ms), nothing new (${everything.length} not accepted in all${pendingTotal(pending) ? `, ${pendingTotal(pending)} of them pending` : ""}).`);
}
