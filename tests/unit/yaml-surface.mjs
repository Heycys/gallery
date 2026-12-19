import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ChangeSet, Text } from "@codemirror/state";
import { shownText, strictText, textDigest, textLayout, unitsOfChanges } from "../../src/shared/text-units.mjs";
import { createTextSaver } from "../../src/editor/page/text-view/saving.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { TEXT_PLUGINS } from "../../src/server/folder-text.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { rngOf } from "../fixtures/formats/generate.mjs";
import { materialize, readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { createTally, judgeWrite, unitEdits } from "./format-corpus-kit.mjs";

// A YAML on the text surface (MF-8; docs/folders.md "Plain text"):
//   - no page of another format loads its outline's module (src/formats/yaml/outline.mjs): a folder's Markdown (with front
//     matter), .txt and JSON pages served and the folder searched in a process of its own (./fixtures/yaml-zero-load.mjs), the
//     kind's counter untouched till a YAML's outline is asked, then its worker started once and the outline read once (never in
//     the server's thread: the module's own counter untouched), the same bytes' outline kept;
//   - the outline and its problems (yamlOutline): the corpus's YAML samples, an alias bomb never expanded (nine levels, and thirty
//     levels of a thousand aliases each, in the time of its few nodes), every budget (20 MB, 50,000 nodes, 100 levels, the lexemes,
//     the documents, 1,000 stray errors, 400 levels of the parser's stack; the time a safety net only: the budget counted of the
//     text, MF-8's review), past one before the composer no outline and no problem, past the nodes or the depth after it the
//     problems all the same, an indent written wrong 390 times the same answer each time; the longest slice the event loop waits
//     (399 KB of `}`, 95,000 tagged empty items, an indent written wrong a thousand times); a flow collection
//     left open said at its bracket; a complex key walked; the first 100 problems of more; the places of a problem in the editor's
//     text (a mark, CRLF), a key written twice, an alias of no anchor, a tag of the file's own said nothing of;
//   - MF-8's recheck: the directives (%TAG lines and the copies the documents make) counted before the composer, the page's and the
//     command's bounds; a problem's words cut (a long header's line, a long %TAG prefix used a hundred times: the answer small),
//     the tags said as before; the outlines' worker (src/server/text-kinds/yaml.mjs): one runner for every folder's kind, one
//     text at a time, kept answers, a reading that hangs ended ("time"), one that throws "failed", neither kept, a heap run out
//     "memory" in a process of its own that lives on;
//   - the words of each problem (src/formats/yaml/problems.mjs) the page's too (src/editor/page/text-view/yaml.mjs);
//   - the routes of a folder's runtime: the corpus's YAML samples written through POST /__gallery/folder/text-edit (units
//     straight, the editor's changes mapped, typing while batches are out: three rates, never a silent corruption), each
//     outline's `sse` the bytes it read; a syntax error written, its problem at its line and column; a file past the budget
//     edited all the same, its outline `over`; one of 3 MB edited and outlined (the size tiers of 2026-12-12); one past 20 MB
//     streamed, its outline "bytes" (its text never read for it); one past 20 MB, not UTF-8 or with a line past 1 MB shown on its
//     MF-9 tier (view, no outline asked by its page: MF-8's merge); one with a line past 100 KB edited, shown simplified (its
//     language's base alone: its gutter of problems and its Tab, no colors; no wrapping); an indent written wrong a hundred
//     times, its problems said; an outline asked without its rows; a .txt's and a tokenless ask refused; its versions kept, a
//     restore and its undo.

const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const BOM = String.fromCharCode(0xfeff);

// ---------- no page of another format loads the outline ----------
{
  const { stdout } = await run(process.execPath, ["--max-old-space-size=2048", path.join(projectRoot, "tests", "unit", "fixtures", "yaml-zero-load.mjs")], { cwd: projectRoot, env: { ...process.env, GALLERY_LANGUAGE: "zh" }, timeout: 120_000 });
  const steps = JSON.parse(stdout.trim().split("\n").at(-1));
  for (const name of ["note.md", "notes.txt", "conf.json", "ci.yaml"]) assert.deepEqual(steps[`page ${name}`], [200, [null, null]], `${name}'s page served, the outline's module and its kind never loaded`);
  assert.deepEqual(steps.search, [["ci.yaml", "conf.json", "note.md", "notes.txt"], [null, null]], "the folder searched (a YAML's text too), the module never loaded");
  // MF-8's recheck: the outline read in the kind's worker, never in the server's thread.
  assert.deepEqual(steps["outline ci.yaml"], [200, null, 4, [null, { workers: 1, outlines: 1 }]], "a YAML's outline asked: its worker started once, the outline read once, nothing of it in the server's thread");
  assert.deepEqual(steps["outline ci.yaml again"], [200, true, [null, { workers: 1, outlines: 1 }]], "the same bytes again: the outline kept, not read again");
  assert.deepEqual([steps["outline notes.txt"][0], steps["outline note.md"][0]], [404, 404], "no outline of a .txt or a Markdown file");
}

// ---------- the outline and its problems ----------
const { PROBLEMS_MOST, YAML_BUDGET, YAML_CHECK_BUDGET, outlineCounter, yamlOutline } = await import("../../src/formats/yaml/outline.mjs");
const { YAML_PROBLEM_WORDS } = await import("../../src/formats/yaml/problems.mjs");
{
  const builds = outlineCounter().builds;
  const outlines = {};
  for (const sample of samplesOf("yaml")) outlines[sample.file] = await yamlOutline(readSample(sample).toString("utf8"));
  for (const [file, made] of Object.entries(outlines)) {
    assert.equal(made.over, null, `${file}: within the budget`);
    const invalid = samplesOf("yaml").find((sample) => sample.file === file).traits.includes("invalid");
    assert.equal(made.problems.some((problem) => problem.severity === "error"), invalid, `${file}: ${invalid ? "an error" : "no error"} (${JSON.stringify(made.problems)})`);
    const froms = made.rows.map((row) => row.from);
    assert.deepEqual(froms, [...froms].sort((a, b) => a - b), `${file}: the rows in the text's order`);
  }
  assert.equal(outlineCounter().builds, builds + samplesOf("yaml").length, "each outline counted");
  const at = (file) => outlines[file].problems.map(({ code, line, column }) => `${code}@${line}:${column}`);
  assert.deepEqual(at("yaml/invalid-indent.yaml"), ["BAD_INDENT@3:1"]);
  assert.deepEqual(at("yaml/invalid-tab.yaml"), ["TAB_AS_INDENT@2:1"]);
  assert.deepEqual(at("yaml/duplicate-keys.yaml"), ["DUPLICATE_KEY@3:1"]);
  assert.equal(outlines["yaml/multi-document.yaml"].documents, 3);
  assert.deepEqual(outlines["yaml/multi-document.yaml"].rows.filter((row) => row.kind === "doc").map((row) => [row.label, row.depth]), [["1", 0], ["2", 0], ["3", 0]], "a document of several: a row each");
  assert.deepEqual(at("yaml/flow-tags-astral.yaml"), [], "!Ref, a tag of the file's own: nothing said");
  const anchors = outlines["yaml/anchors-aliases.yaml"].rows;
  assert.ok(anchors.some((row) => row.label === "defaults" && row.anchor === "defaults") && anchors.filter((row) => row.alias === "defaults").length === 2, "anchors and aliases as references");
  assert.equal(anchors.find((row) => row.label === "again").alias, "items");
  // The alias bomb (about 387 million leaves in 414 bytes): its rows the few it is written as, every alias a reference.
  const bomb = outlines["yaml/alias-bomb.yaml"];
  assert.equal(bomb.rows.length, 90);
  assert.equal(bomb.rows.filter((row) => row.alias).length, 72, "eight levels of nine aliases, none expanded");
  // Thirty levels of a thousand aliases of the one before (1000^29 leaves): read in the time and memory of its 30,030 nodes.
  const deepBomb = Array.from({ length: 30 }, (_, level) => `l${level}: &l${level} [${level ? Array(1000).fill(`*l${level - 1}`).join(", ") : "x"}]`).join("\n") + "\n";
  const heap = process.memoryUsage().heapUsed;
  const started = performance.now();
  const big = await yamlOutline(deepBomb);
  assert.ok(performance.now() - started < 5000, `the bomb read in ${Math.round(performance.now() - started)} ms`);
  assert.ok(process.memoryUsage().heapUsed - heap < 400_000_000, "no expansion's memory");
  assert.deepEqual([big.over, big.rows.length, big.rows.filter((row) => row.alias).length], [null, 29_031, 29_000]);

  // The budget, counted of the text (never of the clock: the same text always within it or always past it, MF-8's review): past
  // the bytes, the lexemes, the documents, the nodes' estimate or the depth while it is parsed, no outline and no problem (the
  // text alone, `checked` false).
  const overOf = async (text, budget) => (await yamlOutline(text, budget ? { budget: { ...YAML_BUDGET, ...budget } } : {})).over;
  assert.equal(YAML_BUDGET.bytes, 20_000_000, "the outline's bytes: those a YAML edits up to (the size tiers of 2026-12-12)");
  assert.equal(await overOf(`a: ${"x".repeat(YAML_BUDGET.bytes)}\n`), "bytes", "past 20 MB");
  assert.equal(await overOf(`a: "${"中".repeat(6_700_000)}"\n`), "bytes", "past 20 MB of UTF-8 (fewer UTF-16 units)");
  assert.equal(await overOf(`a: "${"中".repeat(700_000)}"\n`), null, "2.1 MB: outlined (2 MB was its bound before the size tiers)");
  assert.equal(await overOf(Array.from({ length: 24_999 }, (_, at) => `k${at}: v`).join("\n")), null, "49,998 nodes");
  assert.equal(await overOf(Array.from({ length: 25_001 }, (_, at) => `k${at}: v`).join("\n")), "nodes", "50,002 nodes");
  assert.equal(await overOf(`[${Array.from({ length: 60_000 }, (_, at) => at).join(",")}]`), "nodes", "a flow sequence of 60,000");
  assert.equal(await overOf(Array.from({ length: 100 }, (_, at) => `${" ".repeat(at)}k${at}:`).join("\n") + " x\n"), null, "100 levels");
  assert.equal(await overOf(Array.from({ length: 101 }, (_, at) => `${" ".repeat(at)}k${at}:`).join("\n") + " x\n"), "depth", "101 levels");
  assert.equal(await overOf(`${"- ".repeat(5000)}x\n`), "depth", "5,000 levels of a compact sequence");
  assert.equal(await overOf(`${"[".repeat(100_000)}${"]".repeat(100_000)}\n`), "depth", "100,000 levels of brackets, closed");
  assert.equal(await overOf(`${"{a: ".repeat(50_000)}\n`), "depth", "and left open");
  assert.equal(await overOf(Array.from({ length: 1001 }, (_, at) => `---\na: ${at}`).join("\n")), "documents");
  assert.equal(await overOf(`a: 1\n${"\n".repeat(1_900_000)}`), "lexemes", "1.9 MB of blank lines");
  // The clock a wide safety net only (10 s of work, a machine stalled): past it, "time".
  let clock = 0;
  assert.equal((await yamlOutline(Array.from({ length: 5000 }, (_, at) => `k${at}: v`).join("\n"), { now: () => (clock += 20_000) })).over, "time", "past its time");
  assert.equal(YAML_CHECK_BUDGET.ms, Infinity, "gallery check: no clock");
  let yields = 0;
  await yamlOutline(Array.from({ length: 5000 }, (_, at) => `k${at}: v`).join("\n"), { yieldTo: async () => void yields++ });
  assert.ok(yields >= 4, `the event loop given its turns (${yields})`);
  for (const text of [`a: "${"中".repeat(6_700_000)}"\n`, `${"- ".repeat(5000)}x\n`]) {
    const made = await yamlOutline(text);
    assert.deepEqual([made.checked, made.problems], [false, []], "past the budget before the composer: not checked, no problem said");
  }

  // The longest the event loop waits for one slice of the reading (MF-8's review: 399 KB of `}` held the server ~5 s, its
  // problems' stack traces and places): the work of each slice bounded by counts, its time well under any budget.
  const sliced = async (text, options = {}) => {
    let longest = 0;
    let last = performance.now();
    const made = await yamlOutline(text, {
      ...options,
      yieldTo: async () => {
        longest = Math.max(longest, performance.now() - last);
        await new Promise((resolve) => setImmediate(resolve));
        last = performance.now();
      },
    });
    return { made, longest: Math.max(longest, performance.now() - last) };
  };
  const braces = await sliced(`${"}".repeat(399_000)}\n`);
  assert.ok(braces.longest < 250, `399 KB of }: its longest slice ${Math.round(braces.longest)} ms`);
  assert.deepEqual([braces.made.over, braces.made.checked, braces.made.least, braces.made.errors, braces.made.problems.length], ["errors", true, true, YAML_BUDGET.errors + 1, PROBLEMS_MOST], "past 1000 stray errors: the reading stops, the first 100 said, at least 1001");
  assert.deepEqual(braces.made.problems.slice(0, 2).map(({ code, line, column }) => `${code}@${line}:${column}`), ["UNEXPECTED_TOKEN@1:1", "UNEXPECTED_TOKEN@1:2"]);
  assert.equal((await yamlOutline(`${"}".repeat(399_000)}\n`, { budget: YAML_CHECK_BUDGET, rows: false })).over, "errors", "the command's the same: its errors' bound");
  const dashes = "- !x\n".repeat(95_000);
  const served = await sliced(dashes);
  assert.deepEqual([served.made.over, served.made.checked], ["nodes", false], "95,000 tagged empty items: past the page's nodes");
  const commanded = await sliced(dashes, { budget: YAML_CHECK_BUDGET, rows: false });
  assert.deepEqual([commanded.made.over, commanded.made.checked, commanded.made.rows, commanded.made.errors], [null, true, null, 0], "the command's budget reads them all, no rows");
  assert.ok(served.longest < 250 && commanded.longest < 1000, `their longest slices ${Math.round(served.longest)}, ${Math.round(commanded.longest)} ms`);
  // The same text, the same answer, however busy the machine (no part of the budget is the clock's).
  const busy = await yamlOutline(Array.from({ length: 24_999 }, (_, at) => `k${at}: v`).join("\n"), { now: () => (clock += 100) });
  assert.deepEqual([busy.over, busy.rows.length], [null, 24_999], "a slow clock: within the budget all the same");

  // An indent written wrong on a hundred lines (2 KB): the package nests a level each as it recovers; that is no depth of the
  // text's (the parser's stack read for its real nesting), so it is checked, its errors said, the outline past its depth.
  const badIndent = (count) => `a:\n${Array.from({ length: count }, (_, at) => `  k${at}: v\n   j${at}: w\n`).join("")}`;
  const wrong = await yamlOutline(badIndent(100));
  assert.deepEqual([wrong.over, wrong.checked, wrong.rows, wrong.errors, wrong.least, wrong.problems.length], ["depth", true, null, 200, false, PROBLEMS_MOST], "checked: 200 errors, the first 100 said");
  assert.deepEqual(wrong.problems.slice(0, 1).map(({ code, line, column }) => `${code}@${line}:${column}`), ["BLOCK_AS_IMPLICIT_KEY@2:7"]);
  const wrongCheck = await yamlOutline(badIndent(100), { budget: YAML_CHECK_BUDGET, rows: false });
  assert.deepEqual([wrongCheck.over, wrongCheck.checked, wrongCheck.errors], [null, true, 200], "the command: within its depth");
  // 390 lines so (394 levels of the parser's stack): checked, the same answer each time (the composer far from its own stack).
  const many390 = [];
  for (let again = 0; again < 3; again++) many390.push((await yamlOutline(badIndent(390), { budget: YAML_CHECK_BUDGET, rows: false })).errors);
  assert.deepEqual(many390, [780, 780, 780], "390 lines so: checked, the same each time");
  // A thousand lines so: nested past 400 levels, never given to the composer (past about 850 it ran out of stack, its errors then
  // 2,000 once and 1,867 the next time): not checked, by both budgets.
  const thousand = await sliced(badIndent(1000));
  assert.deepEqual([thousand.made.over, thousand.made.checked, thousand.made.errors], ["nesting", false, 0], "a thousand lines so: past the nesting, not read");
  assert.equal((await yamlOutline(badIndent(1000), { budget: YAML_CHECK_BUDGET, rows: false })).over, "nesting", "the command's the same");
  assert.ok(thousand.longest < 1000, `its longest slice ${Math.round(thousand.longest)} ms`);
  // Past the nodes after the composer (counted exactly by the walk): no rows, the problems all found.
  const late = await yamlOutline(`${Array.from({ length: 25_000 }, (_, at) => `k${at}: v`).join("\n")}\nk3: again\n`, { budget: { ...YAML_BUDGET, nodes: 50_002 } });
  assert.deepEqual([late.over, late.checked, late.problems.map(({ code, line }) => `${code}@${line}`)], ["nodes", true, ["DUPLICATE_KEY@25001"]], "past the nodes in the walk: checked");
  // A flow collection left open: said as such, at its `[` or `{` (never "the indent is wrong" at the line after).
  const kinds = async (text) => (await yamlOutline(text)).problems.filter((problem) => problem.severity === "error").map(({ kind, line, column }) => `${kind}@${line}:${column}`);
  assert.deepEqual(await kinds("a: [1, 2\nb: 3\n"), ["FLOW_UNCLOSED@1:4"], "a sequence left open");
  assert.deepEqual(await kinds("a: {x: 1\nb: 2\n"), ["FLOW_UNCLOSED@1:4"], "a map left open");
  assert.deepEqual(await kinds("[a, b\n"), ["FLOW_UNCLOSED@1:1"], "at the top");
  // A hundred keys written twice: 99 errors, the first 100 kept of any more.
  const many = await yamlOutline(`${Array.from({ length: 300 }, () => "a: 1").join("\n")}\n`);
  assert.deepEqual([many.errors, many.problems.length, many.problems[0].line, many.problems.at(-1).line], [299, PROBLEMS_MOST, 2, 101], "299 errors, the first 100 by their places");

  // The places of a problem are the editor's (no mark, "\n" lines; a lone CR a line break, as YAML and the editor read it).
  const placed = await yamlOutline(`${BOM}a:\r\n  b: 1\r\n c: 2\r\n`);
  assert.deepEqual(placed.problems.map(({ code, from, line, column }) => [code, from, line, column]), [["BAD_INDENT", 10, 3, 1]]);
  assert.deepEqual((await yamlOutline("a: 1\rb:\r  c: 2\r")).problems, [], "lone CRs: lines");
  assert.deepEqual((await yamlOutline("x: 😀😀\nb: 1\nb: 2\n")).problems.map(({ line, column }) => [line, column]), [[3, 1]]);
  // Keys written twice by the package's own rule (two scalars of one value): a number and its text are two keys; NaN never one.
  const dups = async (text) => (await yamlOutline(text)).problems.filter((problem) => problem.code === "DUPLICATE_KEY").map((problem) => problem.line);
  assert.deepEqual(await dups("a: 1\nb:\n  c: 1\n  c: 2\n"), [4], "in a nested map");
  assert.deepEqual(await dups("{x: 1, y: 2, x: 3}\n"), [1], "in a flow map");
  assert.deepEqual(await dups("1: a\n'1': b\ntrue: c\n'true': d\n"), [], "a number and its text, a boolean and its text");
  assert.deepEqual(await dups("~: a\nnull: b\n"), [2], "two nulls");
  assert.deepEqual(await dups(".nan: a\n.nan: b\n"), [], "NaN");
  assert.deepEqual(await dups(Array.from({ length: 20_000 }, (_, at) => `k${at}: v`).join("\n") + "\nk7: again\n"), [20_001], "among 20,000 keys (no quadratic check)");
  // An alias of no anchor before it, in its own document.
  const aliases = async (text) => (await yamlOutline(text)).problems.filter((problem) => problem.code === "ALIAS_UNDEFINED").map(({ line, column }) => `${line}:${column}`);
  assert.deepEqual(await aliases("a: *b\n"), ["1:4"]);
  assert.deepEqual(await aliases("b: *x\na: &x 1\n"), ["1:4"], "the anchor after it");
  assert.deepEqual(await aliases("a: &x 1\n---\nb: *x\n"), ["3:4"], "an anchor of another document");
  assert.deepEqual(await aliases("a: &x 1\nb: *x\nc: [*x, {d: *x}]\n"), []);
  // A complex key (`?`): walked as any node (its nodes counted, its depth, its keys written twice, its anchors and aliases),
  // never listed as rows.
  assert.deepEqual(await aliases("? [&k a]\n: 1\nb: *k\n"), [], "an anchor in a key");
  assert.deepEqual(await aliases("? [*z]\n: 1\n"), ["1:4"], "an alias of none in a key");
  assert.deepEqual(await dups("? {a: 1, a: 2}\n: v\n"), [1], "a key written twice in a key");
  const keyed = await yamlOutline("? [a, b]\n: 1\nc: 2\n");
  assert.deepEqual(keyed.rows.map((row) => [row.label, row.depth]), [["[…]", 0], ["c", 0]], "its rows: the map's keys only, a complex one said […]");
  assert.equal((await yamlOutline(`? ${"[".repeat(120)}${"]".repeat(120)}\n: v\n`)).over, "depth", "a key nested past the depth");
  assert.deepEqual((await yamlOutline("a: !!int x\n")).problems.map(({ severity, code }) => [severity, code]), [["warning", "TAG_RESOLVE_FAILED"]], "a tag of YAML's own that fails: a warning");
  // A row's words: a value cut on one line, a map item's first pair, an empty key.
  const rows = (await yamlOutline(`- name: 结账\n  run: |\n    npm ci\n    npm test\n- "${"长".repeat(100)}"\n- ? \n  : v\n`)).rows;
  assert.deepEqual(rows[0], { depth: 0, kind: "item", label: "", value: "name: 结账", anchor: null, alias: null, container: "map", from: 2, line: 1 }, "an item's place its value's");
  assert.equal(rows.find((row) => row.label === "run").value, "npm ci npm test");
  assert.ok(rows.find((row) => row.kind === "item" && row.value?.startsWith("长")).value.endsWith("…"));
}

// ---------- MF-8's recheck: the directives counted, a problem's words cut, the tags said of the tag as written ----------
{
  const { MESSAGE_MOST } = await import("../../src/formats/yaml/outline.mjs");
  // YAML 1.1's %TAG handles copied into each document after them (845 KB held the server 25 s, 1.8 MB ran it out of memory):
  // the lines and their copies counted before the composer, 50,000 for a page and 1,000,000 for the command.
  const tags = (lines, documents) => `%YAML 1.1\n${Array.from({ length: lines }, (_, at) => `%TAG !t${at}! x:`).join("\n")}\n${"---\na\n".repeat(documents)}`;
  const pick = (made) => [made.over, made.checked, made.documents];
  assert.deepEqual(pick(await yamlOutline(tags(49, 999))), [null, true, 999], "50 directive lines and 999 documents: 50,000, within");
  assert.deepEqual(pick(await yamlOutline(tags(49, 1000))), ["directives", false, 0], "and 1,000 documents: 50,050, past it, not checked");
  assert.deepEqual(pick(await yamlOutline(tags(48, 1000))), [null, true, 1000], "49 lines and 1,000 documents: within");
  assert.deepEqual(pick(await yamlOutline(tags(49, 19_999), { budget: YAML_CHECK_BUDGET, rows: false })), [null, true, 19_999], "the command: 1,000,000, within");
  const started = performance.now();
  assert.deepEqual(pick(await yamlOutline(tags(50, 19_999), { budget: YAML_CHECK_BUDGET, rows: false })), ["directives", false, 0], "the command: past it, not checked");
  assert.ok(performance.now() - started < 2000, `past it: said before the composer (${Math.round(performance.now() - started)} ms)`);
  assert.equal((await yamlOutline(`%TAG !a! x:\n---\na\n...\n%TAG !b! y:\n---\nb\n`)).over, null, "a block of directives after a document: counted again from there");
  // A problem's words: one line, cut to MESSAGE_MOST with "…" (a block scalar's header on a line of 300,000 characters was said
  // whole); a stray's text cut the same.
  const header = (await yamlOutline(`name: demo\ndescription: |${"这是一段很长的说明，".repeat(30_000)}\n  more\n`)).problems;
  assert.ok(header.length === 1 && header[0].message.length === MESSAGE_MOST + 1 && header[0].message.endsWith("…") && header[0].message.startsWith("Block scalar header"), JSON.stringify(header.map((problem) => problem.message.length)));
  // A %TAG prefix of 100,000 characters used a hundred times: each warning's words cut (an answer of 10 MB before), the answer small.
  const prefixed = await yamlOutline(`%TAG !e! ${"x".repeat(100_000)}:\n---\n${Array.from({ length: 100 }, (_, at) => `k${at}: !e!v ${at}`).join("\n")}\n`);
  assert.deepEqual([prefixed.warnings, prefixed.problems.length], [100, 100]);
  assert.ok(prefixed.problems.every((problem) => problem.code === "TAG_RESOLVE_FAILED" && problem.message.length <= MESSAGE_MOST + 1), "each said cut");
  assert.ok(JSON.stringify(prefixed).length < 100_000, `the answer ${JSON.stringify(prefixed).length} characters`);
  // Which tags are said, as before (the package's rule, worked out of the tag as written): a tag of the file's own (!Ref, a handle
  // whose prefix is `!…`, a verbatim `!<!foo>`) nothing; one of YAML's or of a URI prefix, "Unresolved tag: " and its name.
  const tagSaid = async (text) => (await yamlOutline(text)).problems.map(({ severity, code, message }) => `${severity} ${code} ${message}`);
  assert.deepEqual(await tagSaid("a: !Ref x\n"), []);
  assert.deepEqual(await tagSaid("a: !!int x\n"), ["warning TAG_RESOLVE_FAILED Unresolved tag: tag:yaml.org,2002:int"]);
  assert.deepEqual(await tagSaid("%TAG !m! !my-\n---\na: !m!thing 1\n"), [], "a handle of a local prefix");
  assert.deepEqual(await tagSaid("%TAG !e! tag:example.com,2000:\n---\na: !e!f%C3%A9 1\n"), ["warning TAG_RESOLVE_FAILED Unresolved tag: tag:example.com,2000:fé"], "a URI prefix, its suffix decoded");
  assert.deepEqual(await tagSaid("a: !<tag:example.com,2000:v> 1\n"), ["warning TAG_RESOLVE_FAILED Unresolved tag: tag:example.com,2000:v"], "verbatim");
  assert.deepEqual(await tagSaid("a: !<!foo> 1\nb: !<tag:yaml.org,2002:str> 1\n"), [], "verbatim, local or known");
}

// ---------- the outlines' worker (MF-8's recheck): one for the whole server, its heap held, its time bounded ----------
{
  const { createOutlineRunner, createYamlKind, kindCounter } = await import("../../src/server/text-kinds/yaml.mjs");
  const script = new URL("./fixtures/yaml-outline-test-worker.mjs", import.meta.url);
  assert.equal(createYamlKind().runner, createYamlKind().runner, "every folder's kind asks the server's one runner (its queue and its kept answers)");
  const runner = createOutlineRunner({ script, timeout: 1000 });
  let counted = kindCounter();
  const since = () => {
    const now = kindCounter();
    const made = { workers: now.workers - counted.workers, outlines: now.outlines - counted.outlines };
    counted = now;
    return made;
  };
  // Two texts asked at once: read one after the other, by one worker; the same bytes again kept, not read again.
  const [one, two] = await Promise.all([runner.outline("sleep 200", "a"), runner.outline("sleep 200", "b")]);
  assert.ok(two.started >= one.ended, `one at a time: ${JSON.stringify([one.started, one.ended, two.started])}`);
  assert.equal(await runner.outline("sleep 200", "a"), one, "kept");
  assert.deepEqual(since(), { workers: 1, outlines: 2 });
  // A reading that never ends: ended past the timeout, "time", not kept (asked again, read again by a new worker).
  const hung = performance.now();
  assert.equal((await runner.outline("hang", "h")).over, "time");
  assert.ok(performance.now() - hung < 5000, `ended in ${Math.round(performance.now() - hung)} ms`);
  assert.equal((await runner.outline("hang", "h")).over, "time", "asked again: read again");
  assert.deepEqual(since(), { workers: 1, outlines: 0 }, "the first read in the worker up, ended; the second in a new one, ended");
  // A reading that threw: "failed", not kept; the worker lives on.
  assert.deepEqual([(await runner.outline("throw", "t")).over, (await runner.outline("throw", "t")).over], ["failed", "failed"]);
  assert.deepEqual(since(), { workers: 1, outlines: 2 }, "read twice, one worker");
  assert.equal((await runner.outline("sleep 0", "after")).over, null, "the next text read");
  // Its heap run out (a process of its own, started with no heap flag: a process's flag is its workers' heap too): "memory",
  // kept (the same bytes not read again), the process alive, the next text read by a new worker.
  const { stdout } = await run(process.execPath, [path.join(projectRoot, "tests", "unit", "fixtures", "yaml-runner-memory.mjs")], { cwd: projectRoot, env: { ...process.env, NODE_OPTIONS: "" }, timeout: 120_000 });
  assert.deepEqual(JSON.parse(stdout.trim().split("\n").at(-1)), { first: "memory", again: "memory", next: "read", counter: { workers: 2, outlines: 1 } });
}

// ---------- the words of a problem: the command's and the page's ----------
{
  const page = await fs.readFile(path.join(projectRoot, "src", "editor", "page", "text-view", "yaml.mjs"), "utf8");
  for (const [code, words] of Object.entries(YAML_PROBLEM_WORDS)) assert.ok(page.includes(`${code}: () => t("${words}")`), `${code}: the page says the command's words`);
  const pageCodes = [...page.matchAll(/^ {2}([A-Z_0-9]+): \(\) => t\(/gm)].map((match) => match[1]);
  assert.deepEqual(pageCodes, Object.keys(YAML_PROBLEM_WORDS), "the same codes, in the same order");
  assert.deepEqual([TEXT_PLUGINS.yaml.edit, TEXT_PLUGINS.yaml.kind, TEXT_PLUGINS.json.edit, TEXT_PLUGINS.json.kind], [true, "yaml", true, undefined]);
}

// ---------- the routes ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-yaml-surface-"));
const root = path.join(temporary, "corpus");
const samples = samplesOf("yaml");
materialize(root, (sample) => samples.includes(sample));
await fs.writeFile(path.join(root, "over-nodes.yaml"), Array.from({ length: 30_000 }, (_, at) => `key${at}: value ${at}`).join("\n") + "\n");
// An indent written wrong on a hundred lines (2 KB, MF-8's review: its outline said nothing, the depth judged by the package's
// recovery): its problems said all the same.
await fs.writeFile(path.join(root, "bad-indent.yaml"), `a:\n${Array.from({ length: 100 }, (_, at) => `  k${at}: v\n   j${at}: w\n`).join("")}`);
// Past 20 MB (short lines: streamed, not the limited tier); 3 MB of long records (edited, outlined: the size tiers of 2026-12-12).
await fs.writeFile(path.join(root, "big.yaml"), "k: v\n".repeat(4_000_001));
await fs.writeFile(path.join(root, "mid.yaml"), Array.from({ length: 375 }, (_, at) => `note${at}: ${"x".repeat(8000)}\n`).join(""));
await fs.writeFile(path.join(root, "latin.yaml"), Buffer.from("name: café\n", "latin1")); // not UTF-8
await fs.writeFile(path.join(root, "long.yaml"), `a: ${"x".repeat(1_000_010)}\n`); // a line past 1 MB
await fs.writeFile(path.join(root, "simple.yaml"), `a: ${"x".repeat(110_000)}\nb: 1\n`); // a line past 100 KB: simplified, edited
await fs.writeFile(path.join(root, "plain.txt"), "a: 1\n");
await fs.writeFile(path.join(root, "history.yml"), readSample("yaml/crlf-bom.yml")); // its versions alone (the corpus's samples have many)
const TOKEN = "e".repeat(32);
const runtime = createFolderRuntime({ id: "fp-yyy888", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body, headers = { "X-Gallery-Token": TOKEN }) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
let requests = 0;
const request = () => `req-${(++requests).toString(36).padStart(8, "0")}`;
const tally = createTally();
const typing = createTally();
const counts = { units: 0, mapped: 0, typed: 0, outlines: 0, resets: 0 };
const PUTS = ["", "x", "新", "😀", "\n", "a\nb", "  ", "# 注释\n", ": ", "- "];

try {
  for (const sample of samples) {
    const file = path.join(root, ...sample.file.split("/"));
    const slug = idOf(sample.file);
    assert.ok(slug, `${sample.file}: listed`);
    const original = readSample(sample);
    const text = strictText(original);
    const now = async () => (await post("/__gallery/folder/text-read", { slug })).body;
    // The sample's bytes again. Bytes that are the file's now and more (an edit took its end away) would read to the server as
    // another program's append (MF-3's review, its fourth: the file `live` for 20 s, an edit of another length held, 409 held, the
    // saver waiting it out past the round's settle): written then as the reader's own whole text, through the route.
    const reset = async () => {
      const before = await fs.readFile(file).catch(() => null);
      if (before && before.length < original.length && original.subarray(0, before.length).equals(before)) {
        const fresh = await now();
        const answer = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, units: [{ start: 0, end: fresh.text.length, text }] });
        if (answer.body?.ok === true && answer.body?.wrote === true && (await fs.readFile(file)).equals(original)) {
          counts.resets++;
          return;
        }
      }
      await fs.writeFile(file, original);
    };
    const first = await now();
    assert.deepEqual([first.editable, first.why], [true, null], `${sample.file}: edits`);
    // The outline of the bytes it read (its sse the page's, the file's).
    const outlined = async () => {
      const answer = (await post("/__gallery/folder/text-outline", { slug })).body;
      const fresh = await now();
      assert.equal(answer.sse, fresh.sse, `${sample.file}: the outline's bytes the file's`);
      counts.outlines++;
      return answer;
    };
    assert.equal((await outlined()).over, null);
    // Units straight (the corpus kit's: every awkward place, every kind of text).
    for (const [seed, edits] of unitEdits(text, { seed: 8, count: 12 }).entries()) {
      await reset();
      const fresh = await now();
      const answer = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, units: edits });
      const after = await fs.readFile(file);
      tally.add(sample, judgeWrite({ before: original, after, edits, units: true, accepted: answer.body?.ok === true && answer.body?.wrote === true }), `units ${seed} ${JSON.stringify(edits)}`);
      counts.units++;
      if (seed % 4 === 0) await outlined();
    }
    // The editor's changes (of its text: no mark, "\n" breaks), mapped as the page maps them, written; the file shown as the editor.
    const random = rngOf(13);
    for (let round = 0; round < 12; round++) {
      await reset();
      const fresh = await now();
      const layout = textLayout(fresh.text);
      const changes = [];
      let floor = 0;
      for (let each = 0, wanted = 1 + Math.floor(random() * 3); each < wanted && floor <= layout.shown.length; each++) {
        const from = floor + Math.floor(random() * (layout.shown.length - floor + 1));
        const to = Math.min(layout.shown.length, from + (random() < 0.5 ? 0 : Math.floor(random() * 12)));
        changes.push({ from, to, text: PUTS[Math.floor(random() * PUTS.length)] });
        floor = to + 1;
      }
      let made = null;
      try {
        made = unitsOfChanges(layout, changes);
      } catch (error) {
        assert.equal(error.code, "UNFIT");
      }
      const label = `mapped ${round} ${JSON.stringify(changes)}`;
      if (!made || !made.units.length) {
        tally.add(sample, judgeWrite({ before: original, after: await fs.readFile(file), edits: [], units: true, accepted: false }), label);
        continue;
      }
      const answer = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, units: made.units });
      const after = await fs.readFile(file);
      const accepted = answer.body?.ok === true && answer.body?.wrote === true;
      const verdict = judgeWrite({ before: original, after, edits: made.units, units: true, accepted });
      let expectedShown = layout.shown;
      for (const change of [...changes].sort((a, b) => b.from - a.from)) expectedShown = expectedShown.slice(0, change.from) + change.text.replace(/\r\n?/g, "\n") + expectedShown.slice(change.to);
      if (accepted && verdict.outcome === "correct" && shownText(strictText(after)) !== expectedShown) Object.assign(verdict, { outcome: "corrupt", why: "the file's shown text is not the editor's" });
      if (accepted && verdict.outcome === "correct" && strictText(after).startsWith(BOM) !== text.startsWith(BOM)) Object.assign(verdict, { outcome: "corrupt", why: "its byte-order mark lost or added" });
      tally.add(sample, verdict, label);
      counts.mapped++;
      if (round % 4 === 0) await outlined();
    }
    // Typing while batches are out: the page's saver over the route, thirty changes a few ms apart; the file ends as the editor,
    // every comment and line ending it did not touch kept (the shown text is the editor's, the bytes outside its edits the file's).
    await reset();
    const fresh = await now();
    let doc = Text.of(textLayout(fresh.text).shown.split("\n"));
    const saver = createTextSaver({
      original: fresh.text, hash: fresh.sse, version: fresh.version, ChangeSet,
      send: async (body) => (await post("/__gallery/folder/text-edit", { slug, ...body })).body ?? { ok: false, reason: "busy" },
      read: async () => (await post("/__gallery/folder/text-read", { slug })).body,
      docText: () => doc.toString(), delay: 3, longest: 15, retry: [5, 10],
    });
    const typed = rngOf(29);
    for (let at = 0; at < 30; at++) {
      const from = Math.floor(typed() * (doc.length + 1));
      const to = Math.min(doc.length, from + (typed() < 0.6 ? 0 : Math.floor(typed() * 5)));
      const whole = (place) => (place > 0 && place < doc.length && /[\uDC00-\uDFFF]/.test(doc.sliceString(place, place + 1)) ? place - 1 : place);
      const changes = ChangeSet.of([{ from: whole(from), to: Math.max(whole(from), whole(to)), insert: PUTS[Math.floor(typed() * PUTS.length)] || "字" }], doc.length);
      doc = changes.apply(doc);
      saver.local(changes);
      await sleep(typed() < 0.5 ? 1 : 6);
    }
    const settled = await saver.settled(15000);
    const after = await fs.readFile(file);
    let afterText = null;
    try {
      afterText = strictText(after);
    } catch {}
    const eolsKept = (() => {
      const layout = textLayout(text);
      if (layout.eol !== "crlf" && layout.eol !== "lf") return true;
      const others = layout.eol === "crlf" ? /\r(?!\n)|(?<!\r)\n/ : /\r/;
      return afterText !== null && !others.test(afterText);
    })();
    const ok = settled && !saver.state.paused && afterText !== null && shownText(afterText) === doc.toString() && afterText.startsWith(BOM) === text.startsWith(BOM) && eolsKept;
    typing.add(sample, ok ? { outcome: "correct", why: "" } : saver.state.paused && afterText === text ? { outcome: "refused", why: "" } : { outcome: "corrupt", why: `typing: settled ${settled}, paused ${JSON.stringify(saver.state.paused)}, eols ${eolsKept}` }, "typing while out");
    counts.typed++;
    // The outline of what was typed: of the file's bytes now (whatever its syntax became).
    const typedOutline = await outlined();
    assert.equal(typedOutline.sse, await textDigest(afterText ?? ""));
    await reset();
  }
  console.log(`A YAML on the text surface (${samples.length} samples; ${counts.units} units straight, ${counts.mapped} editor changes mapped, ${counts.outlines} outlines of the bytes written, ${counts.resets} resets that would read as an append written through the route):`);
  console.log(tally.line());
  console.log(`Typing while a batch is out (${counts.typed} samples):`);
  console.log(typing.line());
  tally.assertNoSilentCorruption({ minimum: 150 });
  typing.assertNoSilentCorruption({ minimum: 10 });
  assert.equal(typing.counts().refused, 0, "typing: no refusal (the file is no one else's)");
  assert.ok(tally.counts().correct >= tally.counts().total * 0.6, `most writes written: ${tally.report()}`);

  // ---------- a syntax error written: its problem at its line and column, of the bytes written ----------
  const slug = idOf("history.yml");
  const file = path.join(root, "history.yml");
  const original = await fs.readFile(file);
  const page = await fetch(`${origin}/generated/${slug}.html`).then((response) => response.text());
  const config = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(page)[1]);
  assert.deepEqual([config.format, config.editable, config.language, config.outline, config.history], ["yaml", true, "lang-yaml", true, true], "a YAML's page: it edits (its language's chunk), it has an outline and versions");
  let fresh = (await post("/__gallery/folder/text-read", { slug })).body;
  const itemAt = fresh.text.indexOf("  - two");
  const tabbed = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, units: [{ start: itemAt, end: itemAt + 2, text: "\t" }] });
  assert.equal(tabbed.body.wrote, true);
  const after = (await post("/__gallery/folder/text-outline", { slug })).body;
  assert.equal(after.sse, (await post("/__gallery/folder/text-read", { slug })).body.sse);
  assert.deepEqual(after.problems.map(({ code, line, column }) => [code, line, column])[0], ["TAB_AS_INDENT", 6, 1], "the tab at line 6 (a mark and CRLF: the editor's lines), first of what it makes of the line");
  assert.ok(after.problems.every((problem) => problem.line === 6), JSON.stringify(after.problems));
  assert.ok((await fs.readFile(file, "utf8")).includes("\r\n\t- two\r\n"), "written as asked, its CRLFs kept");
  // Its versions: the first served, the commit's; a restore puts the first's bytes back; its undo.
  const versions = (await post("/__gallery/edit/history", { slug, action: "versions" })).body;
  assert.ok(versions.ok && versions.versions.length >= 2, JSON.stringify(versions));
  const restored = await post("/__gallery/edit/history", { slug, action: "restore", version: versions.versions.at(-1).id, request: request() });
  assert.equal(restored.body.ok, true, JSON.stringify(restored.body));
  assert.equal(typeof restored.body.kept, "string", "the version kept before it, said (gallery history --restore names it to take the restore back)");
  assert.deepEqual(await fs.readFile(file), original, "restored: the first version's bytes");
  assert.deepEqual((await post("/__gallery/folder/text-outline", { slug })).body.problems, [], "its outline the restored text's");
  const undone = await post("/__gallery/edit/history", { slug, action: "undo", undo: restored.body.undo, request: request() });
  assert.equal(undone.body.ok, true, JSON.stringify(undone.body));
  assert.ok((await fs.readFile(file, "utf8")).includes("\t- two"), "the restore undone");

  // ---------- past the outline's budget: edited all the same, its outline `over` ----------
  const overSlug = idOf("over-nodes.yaml");
  fresh = (await post("/__gallery/folder/text-read", { slug: overSlug })).body;
  assert.deepEqual([fresh.editable, (await post("/__gallery/folder/text-outline", { slug: overSlug })).body.over], [true, "nodes"]);
  const edited = await post("/__gallery/folder/text-edit", { slug: overSlug, version: fresh.version, request: request(), base: fresh.sse, units: [{ start: 0, end: 0, text: "# 头\n" }] });
  assert.equal(edited.body.wrote, true, "past the budget: still edited");
  assert.ok((await fs.readFile(path.join(root, "over-nodes.yaml"), "utf8")).startsWith("# 头\nkey0: value 0\n"));
  // Past 20 MB: read only, its outline "bytes" (its size alone: never read for it); a .txt has none; a tokenless ask refused; a slug of nothing.
  const bigSlug = idOf("big.yaml");
  assert.deepEqual([(await post("/__gallery/folder/text-read", { slug: bigSlug })).body.editable, (await post("/__gallery/folder/text-outline", { slug: bigSlug })).body.over], [false, "bytes"]);
  // 3 MB: edited, outlined (its 375 records), its page small (the text fetched), no versions (past 2 MB).
  const midSlug = idOf("mid.yaml");
  const mid = (await post("/__gallery/folder/text-read", { slug: midSlug })).body;
  const midOutline = (await post("/__gallery/folder/text-outline", { slug: midSlug })).body;
  assert.deepEqual([mid.editable, mid.tier, mid.view, mid.simple, midOutline.over, midOutline.rows?.length, midOutline.sse], [true, "edit", false, false, null, 375, mid.sse], "3 MB: edited and outlined");
  const midConfig = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(await fetch(`${origin}/generated/${midSlug}.html`).then((response) => response.text()))[1]);
  assert.deepEqual([midConfig.fetch, midConfig.text, midConfig.version, midConfig.editable, midConfig.outline, midConfig.history, midConfig.language], [true, "", null, false, true, false, "lang-yaml"], "its page small, nothing edited before its text is read");
  // A line past 100 KB: edited, shown simplified (the page sets the language's base alone: the gutter of problems, Tab as spaces).
  const simpleSlug = idOf("simple.yaml");
  const simple = (await post("/__gallery/folder/text-read", { slug: simpleSlug })).body;
  assert.deepEqual([simple.editable, simple.view, simple.simple, simple.why], [true, false, true, null], "a line past 100 KB: edited, simplified");
  const simpleConfig = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(await fetch(`${origin}/generated/${simpleSlug}.html`).then((response) => response.text()))[1]);
  assert.deepEqual([simpleConfig.simple, simpleConfig.language, simpleConfig.wrap, simpleConfig.outline], [true, "lang-yaml", true, true], "its page: simplified (the page wraps no line while it is: `wrap` is the format's, back once the long line goes), its outline asked");
  // MF-9's tiers, a YAML by the .txt's rule (MF-8's merge): past 20 MB, not UTF-8, a line past 1 MB, shown read only (no saver, no
  // versions), its page asking for no outline and colouring nothing.
  for (const [name, why, tier] of [["big.yaml", "large", "stream"], ["latin.yaml", "encoding", "edit"], ["long.yaml", "long-line", "limited"]]) {
    const shownSlug = idOf(name);
    const read = (await post("/__gallery/folder/text-read", { slug: shownSlug })).body;
    assert.deepEqual([read.editable, read.view, read.why, read.tier], [false, true, why, tier], `${name}: shown on its tier`);
    const shownPage = await fetch(`${origin}/generated/${shownSlug}.html`).then((response) => response.text());
    const shownConfig = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(shownPage)[1]);
    assert.deepEqual([shownConfig.view, shownConfig.outline, shownConfig.language, shownConfig.history], [true, false, null, false], `${name}: its page asks for no outline`);
  }
  // An indent written wrong on a hundred lines: its problems said (200 errors, the first 100), no outline (nested so by the errors).
  const wrongSlug = idOf("bad-indent.yaml");
  const wrong = (await post("/__gallery/folder/text-outline", { slug: wrongSlug })).body;
  assert.deepEqual([wrong.over, wrong.checked, wrong.rows, wrong.errors, wrong.least, wrong.problems.length], ["depth", true, null, 200, false, 100], JSON.stringify({ ...wrong, problems: wrong.problems.length }));
  // Asked with no rows (a page whose outline is closed): the problems alone.
  const quiet = (await post("/__gallery/folder/text-outline", { slug: idOf("over-nodes.yaml"), rows: false })).body;
  const withRows = (await post("/__gallery/folder/text-outline", { slug: idOf("history.yml"), rows: false })).body;
  assert.deepEqual([quiet.rows, withRows.rows, withRows.checked], [null, null, true], "rows: false: none sent");
  assert.ok(Array.isArray((await post("/__gallery/folder/text-outline", { slug: idOf("history.yml") })).body.rows), "asked with them: sent");
  assert.equal((await post("/__gallery/folder/text-outline", { slug: idOf("plain.txt") })).status, 404);
  assert.equal((await post("/__gallery/folder/text-outline", { slug: "nosuchdocument" })).status, 404);
  assert.ok((await post("/__gallery/folder/text-outline", { slug }, {})).status >= 400, "no token: refused");
} finally {
  server.close();
  await runtime.close?.();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a YAML on the text surface (MF-8): no page of another format (a Markdown file with front matter, a .txt, a JSON) nor a search loads its outline's module, one YAML's outline loads it once and the same bytes' is kept; the corpus's YAML outlines (the rows in the text's order, a row a document of several, anchors and aliases as references, the alias bombs in the time of their few nodes), every budget (20 MB of UTF-8, 50,000 nodes, 100 levels, the lexemes, 1,000 documents, 1,000 stray errors, the time a safety net only; counted of the text, its slices short: 399 KB of } in one; nothing said past one before the composer, all said past the nodes or depth after it), an indent written wrong on a hundred lines checked, a flow collection left open said at its bracket, a complex key walked, the places of a problem in the editor's text, keys written twice by the package's rule, an alias of no anchor, a tag of the file's own; the words of each problem the page's; the corpus's YAML written through the routes (units straight, the editor's changes mapped, typing while batches are out: no silent corruption), each outline of the bytes written; a tab written and found at its line and column; its versions restored and the restore undone; past the budget edited, 3 MB edited and outlined, a line past 100 KB simplified, past 20 MB read only, an indent written wrong a hundred times said, an outline asked without its rows, a .txt's and a tokenless outline refused.");
