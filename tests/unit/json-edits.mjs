import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { applyJsonOp, invertJsonOp, jsonOpUnits, jsonStyle, placeOf, planAgain, relocateJsonOp, sameNode, wasDigest, wireOp } from "../../src/shared/json-edits.mjs";
import { DEPTH_MOST, asciiStyle, keysAt, nodeAt, parseJson } from "../../src/shared/json-tree.mjs";
import { strictText, textDigest, withUnits } from "../../src/shared/text-units.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { brokenSaid, lineColumn, tooLarge, treeRefusalSaid } from "../../src/editor/page/text-view/json-said.mjs";
import { rngOf } from "../fixtures/formats/generate.mjs";
import { materialize, readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { checkEdit, randomOp, randomText, randomTree } from "../fixtures/json-ops.mjs";
import { createTally, judgeWrite, unitEdits } from "./format-corpus-kit.mjs";

// A .json edited (MF-7; docs/folders.md "Plain text"):
//   - the tree's edits (src/shared/json-edits.mjs), each written as the units of the file's own text: a value (its type changed
//     or not), a key renamed, an entry or item added (at the end, the start, between; into an empty object or array, laid out as
//     the file lays them out), one deleted (first, between, last, the only one); an indent of two spaces, four, a tab; LF, CRLF;
//     a byte-order mark; a file on one line, with and without spaces; \u escapes kept and written as the file writes them;
//     numbers as written; a key written twice named by its occurrence; refusals (a key twice, an empty key, keys that moved, a
//     place gone, a value that holds something, no JSON value, a text that does not read);
//   - random edits of random files held to tests/fixtures/json-ops.mjs checkEdit (the probe json-edit-fuzz.mjs does many more);
//   - through a folder's runtime (POST /__gallery/folder/text-edit with { tree }): the corpus's JSON samples (tests/fixtures/
//     formats/) edited at random, each write told correct, refused or corrupt (format-corpus-kit.mjs: never a silent corruption,
//     the three rates printed); a stale one a conflict; the text of a file with a line past 1 MB read only while its tree
//     edits; its versions kept (a restore putting the first back, its undo);
//   - the page's words (src/editor/page/text-view/json.mjs): where a text stops reading (its line and column), a depth past the
//     limit said apart, every refusal said;
//   - MF-7's review: a key and a delete held to the value the page saw (`was`, #0, #8); an edit put again where its keys lead
//     (relocateJsonOp: never through an array or a key written twice that changed) and one taken back (invertJsonOp, #2, #12);
//     a line break put in as the line it goes on ends (a file of mixed endings, #5); a backslash before u no \u escape (#5); the
//     route's writes held to a reading of their own (a small applier here and V8's JSON.parse, not jsonOpUnits' own check, #6);
//   - MF-7's recheck: a key's and a delete's `was` sent as a digest (wasDigest, wireOp: sameNode's sameness, a number written
//     otherwise changed, a string's escapes not; each random edit refused or written alike as sent, #1), a 413 said in the
//     server's words (#1); 再写一次's plan stops at the first edit it cannot put (planAgain, #0); an edit's answer says whether
//     the text it left edits (a line past 1 MB made and taken away, #2, #7; one past 100 KB shown simplified, still edited: the
//     size tiers of 2026-12-12);
//   - MF-7's second recheck: a delete taken back puts its own bytes back (`raw`, #0: the file byte for byte as it was, a
//     megabyte of ones and zeros sent as a little more than its bytes, never past the route's body; 再写一次 too, never written
//     again as the file writes), a `raw` that is not exactly the value refused; a text batch's answer and one answered from its
//     receipt say whether the text they left edits (a .txt's the limited tier).

const BOM = "﻿";
const apply = (text, op) => {
  const made = jsonOpUnits(text, op);
  assert.ok(made.edits, `written: ${JSON.stringify(made)} of ${JSON.stringify(op)}`);
  return withUnits(text, made.edits);
};
const treeOf = (text) => parseJson(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).value;
// An edit of the value at `path` (a key's and a delete's `was` the value there, as the page sends it).
const op = (text, kind, path, rest = {}) => {
  const tree = treeOf(text);
  return { kind, path, keys: keysAt(tree, path), ...(kind === "key" || kind === "delete" ? { was: nodeAt(tree, path) } : {}), ...rest };
};
// What an edit makes of tree `tree`, worked out here on its own (none of json-edits.mjs: MF-7's review #6), for one it took.
function ownApply(tree, edit) {
  const copy = structuredClone(tree);
  const holderOf = (path) => path.reduce((node, step) => (node[0] === "o" ? node[1][step][1] : node[1][step]), copy);
  if (edit.kind === "value") {
    if (!edit.path.length) return edit.node;
    const holder = holderOf(edit.path.slice(0, -1));
    if (holder[0] === "o") holder[1][edit.path.at(-1)][1] = edit.node;
    else holder[1][edit.path.at(-1)] = edit.node;
    return copy;
  }
  if (edit.kind === "add") {
    const holder = holderOf(edit.path);
    holder[1].splice(edit.at ?? holder[1].length, 0, holder[0] === "o" ? [edit.key, edit.node] : edit.node);
    return copy;
  }
  const holder = holderOf(edit.path.slice(0, -1));
  if (edit.kind === "delete") holder[1].splice(edit.path.at(-1), 1);
  else holder[1][edit.path.at(-1)][0] = edit.words;
  return copy;
}
// A tree as V8's JSON.parse reads it (a key written twice: its last value at its first place).
const v8Of = (node) => node[0] === "s" ? node[1] : node[0] === "n" ? Number(node[1]) : node[0] === "b" ? node[1] : node[0] === "z" ? null : node[0] === "a" ? node[1].map(v8Of) : Object.fromEntries(node[1].map(([key, value]) => [key, v8Of(value)]));

// ---------- the edits ----------
{
  const PRETTY = '{\n  "name": "gallery",\n  "port": 8080,\n  "tags": [\n    "a",\n    "b"\n  ],\n  "nested": {\n    "ok": true\n  }\n}\n';
  const tree = treeOf(PRETTY);
  // A value, its type changed, a key renamed: its characters alone.
  assert.equal(apply(PRETTY, op(PRETTY, "value", [1], { was: ["n", "8080"], node: ["n", "9090"] })), PRETTY.replace("8080", "9090"));
  assert.equal(apply(PRETTY, op(PRETTY, "value", [1], { was: ["n", "8080"], node: ["s", "8080"] })), PRETTY.replace("8080", '"8080"'), "a number made a string: quoted");
  assert.equal(apply(PRETTY, op(PRETTY, "value", [0], { was: ["s", "gallery"], node: ["z"] })), PRETTY.replace('"gallery"', "null"));
  assert.equal(apply(PRETTY, op(PRETTY, "value", [2, 0], { was: ["s", "a"], node: ["o", []] })), PRETTY.replace('    "a",', "    {},"), "a string made an empty object");
  assert.equal(apply(PRETTY, op(PRETTY, "key", [0], { words: "title" })), PRETTY.replace('"name"', '"title"'));
  assert.equal(apply(PRETTY, op(PRETTY, "key", [0], { words: 'say "hi" 中' })), PRETTY.replace('"name"', '"say \\"hi\\" 中"'), "a key's quotes escaped");
  // Added: at the end, the start, between; each on its line at its neighbours' indent.
  assert.equal(apply(PRETTY, op(PRETTY, "add", [], { key: "debug", node: ["b", true] })), PRETTY.replace("  }\n}\n", '  },\n  "debug": true\n}\n'));
  assert.equal(apply(PRETTY, op(PRETTY, "add", [], { key: "first", node: ["n", "1"], at: 0 })), PRETTY.replace('{\n  "name"', '{\n  "first": 1,\n  "name"'));
  assert.equal(apply(PRETTY, op(PRETTY, "add", [2], { node: ["s", "x"], at: 1 })), PRETTY.replace('    "a",\n    "b"', '    "a",\n    "x",\n    "b"'));
  assert.equal(apply(PRETTY, op(PRETTY, "add", [3], { key: "level", node: ["n", "3"] })), PRETTY.replace('    "ok": true\n', '    "ok": true,\n    "level": 3\n'), "nested: one level deeper");
  // An object added with something in it: laid out a line an entry, at its place's indent.
  assert.equal(apply(PRETTY, op(PRETTY, "add", [], { key: "o", node: ["o", [["k", ["a", [["n", "1"]]]]]] })), PRETTY.replace("  }\n}\n", '  },\n  "o": {\n    "k": [\n      1\n    ]\n  }\n}\n'));
  // Deleted: the first, one between, the last, the only one.
  assert.equal(apply(PRETTY, op(PRETTY, "delete", [0])), PRETTY.replace('  "name": "gallery",\n', ""));
  assert.equal(apply(PRETTY, op(PRETTY, "delete", [2])), PRETTY.replace('  "tags": [\n    "a",\n    "b"\n  ],\n', ""));
  assert.equal(apply(PRETTY, op(PRETTY, "delete", [3])), PRETTY.replace(',\n  "nested": {\n    "ok": true\n  }', ""));
  assert.equal(apply(PRETTY, op(PRETTY, "delete", [3, 0])), PRETTY.replace('{\n    "ok": true\n  }', "{}"), "the only one: {}");
  // Into an empty object or array: on lines of their own in a file laid out so, on one line in one that is not.
  const EMPTY = '{\n  "a": {},\n  "b": []\n}\n';
  assert.equal(apply(EMPTY, op(EMPTY, "add", [0], { key: "k", node: ["z"] })), '{\n  "a": {\n    "k": null\n  },\n  "b": []\n}\n');
  assert.equal(apply(EMPTY, op(EMPTY, "add", [1], { node: ["n", "1"] })), '{\n  "a": {},\n  "b": [\n    1\n  ]\n}\n');
  assert.equal(apply("{}", op("{}", "add", [], { key: "a", node: ["n", "1"] })), '{\n  "a": 1\n}', "a file of {} alone: a line an entry, two spaces");
  // Tabs, CRLF, a byte-order mark, no final line ending.
  const TABS = '{\r\n\t"list": [\r\n\t\t1\r\n\t]\r\n}';
  assert.equal(apply(TABS, op(TABS, "add", [0], { node: ["n", "2"] })), '{\r\n\t"list": [\r\n\t\t1,\r\n\t\t2\r\n\t]\r\n}');
  assert.equal(apply(TABS, op(TABS, "add", [], { key: "x", node: ["a", [["b", false]]] })), '{\r\n\t"list": [\r\n\t\t1\r\n\t],\r\n\t"x": [\r\n\t\tfalse\r\n\t]\r\n}');
  const MARKED = `${BOM}{\r\n    "a": 1\r\n}\r\n`;
  assert.equal(apply(MARKED, op(MARKED, "add", [], { key: "b", node: ["n", "2"] })), `${BOM}{\r\n    "a": 1,\r\n    "b": 2\r\n}\r\n`, "four spaces, CRLF, the mark kept");
  assert.equal(apply(MARKED, op(MARKED, "key", [0], { words: "z" })), `${BOM}{\r\n    "z": 1\r\n}\r\n`);
  // On one line: the file's commas and colons.
  assert.equal(apply('{"a":1,"b":[1,2]}', op('{"a":1,"b":[1,2]}', "add", [], { key: "c", node: ["o", [["d", ["n", "1"]]]] })), '{"a":1,"b":[1,2],"c":{"d":1}}');
  assert.equal(apply('{"a": 1, "b": [1, 2]}', op('{"a": 1, "b": [1, 2]}', "add", [1], { node: ["n", "3"], at: 0 })), '{"a": 1, "b": [3, 1, 2]}');
  assert.equal(apply('[1]', op("[1]", "add", [], { node: ["n", "2"] })), "[1,2]", "one item, no spaces anywhere: none");
  assert.equal(apply('{"a": [1]}', op('{"a": [1]}', "add", [0], { node: ["n", "2"] })), '{"a": [1, 2]}', "one item, the file's spaces elsewhere: a space");
  // \u escapes: a file spelling what is not ASCII so writes what is put in so; one with raw characters writes them raw.
  const ASCII = '{"name": "\\u4e2d\\u6587", "n": 1}\n';
  assert.equal(apply(ASCII, op(ASCII, "value", [1], { was: ["n", "1"], node: ["s", "日本 😀"] })), '{"name": "\\u4e2d\\u6587", "n": "\\u65e5\\u672c \\ud83d\\ude00"}\n');
  assert.equal(apply('{"a": "中"}', op('{"a": "中"}', "value", [0], { was: ["s", "中"], node: ["s", "文"] })), '{"a": "文"}');
  // Numbers as written: those not edited keep their text (past 2^53, trailing zeros, 1e400).
  const NUMBERS = "[12345678901234567890, 1.50, 1e400, -0]";
  assert.equal(apply(NUMBERS, op(NUMBERS, "value", [3], { was: ["n", "-0"], node: ["n", "0"] })), "[12345678901234567890, 1.50, 1e400, 0]");
  // A key written twice: named by its occurrence, the other untouched; renamed onto one the object has: refused.
  const TWICE = '{"a":1,"a":2,"b":3}';
  assert.equal(apply(TWICE, op(TWICE, "value", [1], { was: ["n", "2"], node: ["n", "20"] })), '{"a":1,"a":20,"b":3}');
  assert.equal(apply(TWICE, op(TWICE, "key", [0], { words: "z" })), '{"z":1,"a":2,"b":3}');
  assert.deepEqual(jsonOpUnits(TWICE, op(TWICE, "key", [2], { words: "a" })), { refused: "duplicate-key" });
  assert.deepEqual(jsonOpUnits(TWICE, { kind: "value", path: [0], keys: [["a", 1]], was: ["n", "1"], node: ["n", "9"] }), { refused: "changed" }, "the second a's keys at the first's place: changed");
  // A root that is a scalar: the whole value.
  assert.equal(apply("42\n", op("42\n", "value", [], { was: ["n", "42"], node: ["s", "x"] })), '"x"\n');
  // Refused, each for its reason, nothing made.
  const refused = (text, edit, reason, why) => assert.deepEqual(jsonOpUnits(text, edit), { refused: reason }, why ?? reason);
  refused(PRETTY, op(PRETTY, "add", [], { key: "port", node: ["z"] }), "duplicate-key");
  refused(PRETTY, op(PRETTY, "add", [], { key: "", node: ["z"] }), "empty-key");
  refused(PRETTY, op(PRETTY, "key", [0], { words: "" }), "empty-key");
  refused(PRETTY, op(PRETTY, "add", [2], { node: ["z"], at: 3 }), "path", "past the end");
  refused(PRETTY, op(PRETTY, "add", [0], { node: ["z"] }), "path", "into a string");
  refused(PRETTY, op(PRETTY, "value", [2], { was: tree[1][2][1], node: ["z"] }), "value", "an array with items: not replaced whole");
  refused(PRETTY, op(PRETTY, "value", [1], { was: ["n", "8080"], node: ["n", "08"] }), "node", "no JSON number");
  refused(PRETTY, op(PRETTY, "value", [1], { was: ["n", "8080"], node: ["a", [["z"]]] }), "node", "a value that holds something put whole");
  refused(PRETTY, op(PRETTY, "value", [1], { was: ["n", "80"], node: ["n", "1"] }), "changed", "the value the page saw is not the file's");
  refused(PRETTY, { kind: "delete", path: [0], keys: [["port", 0]] }, "changed", "keys that moved");
  refused(PRETTY, { kind: "rename", path: [0], keys: [] }, "body");
  refused(PRETTY, { kind: "add", path: [], keys: [], node: ["z"] }, "body", "an object's add with no key");
  refused('{"a":1,}', { kind: "delete", path: [0], keys: [["a", 0]] }, "bad");
  refused(`${"[".repeat(402)}${"]".repeat(402)}`, { kind: "add", path: [], keys: [], node: ["z"] }, "bad", "past the depth: not read");
  const atLimit = `${"[".repeat(401)}${"]".repeat(401)}`;
  refused(atLimit, { kind: "add", path: Array(400).fill(0), keys: Array(400).fill(0), node: ["n", "1"] }, "node", "a value put past the depth the reader takes");
  assert.ok(jsonOpUnits(atLimit, { kind: "add", path: Array(399).fill(0), keys: Array(399).fill(0), node: ["n", "1"] }).edits, "beside the deepest: written");
  // Nothing changes: no units.
  assert.deepEqual(jsonOpUnits(PRETTY, op(PRETTY, "value", [1], { was: ["n", "8080"], node: ["n", "8080"] })).edits, []);
  assert.deepEqual(jsonOpUnits(PRETTY, op(PRETTY, "key", [1], { words: "port" })).edits, []);
  // applyJsonOp leaves the tree it is given as it was.
  const before = JSON.stringify(tree);
  applyJsonOp(tree, op(PRETTY, "delete", [2]));
  assert.equal(JSON.stringify(tree), before);
  // The file's style; where a value stands.
  assert.deepEqual(jsonStyle(PRETTY, parseJson(PRETTY, { spans: true }).spans), { eol: "\n", pretty: true, unit: "  ", colon: ": ", comma: ", ", ascii: false });
  assert.deepEqual(placeOf(PRETTY, [1]), { from: PRETTY.indexOf('"port"'), to: PRETTY.indexOf("8080") + 4 });
  assert.deepEqual(placeOf(`${BOM}[1, 2]`, [1]), { from: 5, to: 6 }, "past the mark");
}

// ---------- Astra's review of 2026-12-12, Medium 2: a string's characters that change alone ----------
// A value's or a key's string edited: its characters that change replaced, the others spelt as the file spells them (\u, \/,
// \" kept); what is put in spelt as that string spells (\u escapes where it spells what is not ASCII so, raw where it has raw
// characters, the file's way where it has neither); a character of two code units never cut; a number still written whole.
{
  const BS = "\\"; // one backslash, spelt so that what follows reads plainly
  const KEPT = `{\r\n  "key": "a${BS}u0062C",\r"num": 9007199254740993,\n "dup":1,"dup":2}`;
  const tree = treeOf(KEPT);
  const at = (edit) => apply(KEPT, { ...edit, keys: keysAt(tree, edit.path) });
  assert.equal(at({ kind: "value", path: [0], was: ["s", "abC"], node: ["s", "abD"] }), KEPT.replace("C", "D"), "only its last character: its escape of b kept");
  // The string `raw` of a file (`other`: another value of it, which says the file's way) made to read `words`: as it is written then.
  const spelt = (raw, words, other = "0") => {
    const text = `{"k": ${raw}, "x": ${other}}`;
    const read = treeOf(text);
    return apply(text, { kind: "value", path: [0], keys: keysAt(read, [0]), was: nodeAt(read, [0]), node: ["s", words] }).slice(6, -(other.length + 8));
  };
  assert.equal(spelt(`"http:${BS}/${BS}/a${BS}/b"`, "http://a/c"), `"http:${BS}/${BS}/a${BS}/c"`, "escaped slashes kept");
  assert.equal(spelt(`"say ${BS}"hi${BS}""`, 'say "ho"'), `"say ${BS}"ho${BS}""`, "an escaped quote kept, the one put in escaped");
  assert.equal(spelt(`"${BS}u4e2d${BS}u6587"`, "中文字"), `"${BS}u4e2d${BS}u6587${BS}u5b57"`, "a string of u escapes: what is put in so");
  assert.equal(spelt(`"中${BS}u6587"`, "中文字"), `"中${BS}u6587字"`, "a string with raw characters: what is put in raw");
  assert.equal(spelt('"ab"', "abé"), '"abé"', "neither: the file's way (raw here)");
  assert.equal(spelt('"ab"', "abé", `"${BS}u00e9"`), `"ab${BS}u00e9"`, "neither: the file's way (u escapes there)");
  assert.equal(spelt('"😀x"', "😁x"), '"😁x"', "a character of two code units changed whole");
  assert.equal(spelt(`"${BS}ud83d${BS}ude00x"`, "😁x"), `"${BS}ud83d${BS}ude01x"`, "as its escapes spell it");
  assert.equal(spelt(`"a${BS}tb"`, "a\tbc"), `"a${BS}tbc"`, "a control character's escape kept");
  assert.equal(spelt('"a"', "a\nb"), `"a${BS}nb"`, "one put in escaped as JSON must");
  // A key: the same.
  const keyed = `{"a${BS}u0062": 1}`;
  assert.equal(apply(keyed, op(keyed, "key", [0], { words: "abc" })), `{"a${BS}u0062c": 1}`, "a key's escape kept");
  // A number, true, null, a type changed: the whole value, as ever.
  assert.equal(at({ kind: "value", path: [1], was: ["n", "9007199254740993"], node: ["n", "9007199254740994"] }), KEPT.replace("9007199254740993", "9007199254740994"));
  assert.equal(at({ kind: "value", path: [0], was: ["s", "abC"], node: ["n", "5"] }), KEPT.replace(`"a${BS}u0062C"`, "5"));
}

// ---------- MF-7's review: was, putting again, taking back, line endings, \u ----------
{
  const LIST = '{"list": ["a", "b", "c"]}';
  // A delete and a key hold the value the page saw: another one there, or none said, refused.
  assert.deepEqual(jsonOpUnits(LIST, { kind: "delete", path: [0, 1], keys: [["list", 0], 1], was: ["s", "a"] }), { refused: "changed" }, "a delete of a value not the page's");
  assert.deepEqual(jsonOpUnits(LIST, { kind: "delete", path: [0, 1], keys: [["list", 0], 1] }), { refused: "changed" }, "a delete with no value the page saw");
  assert.deepEqual(jsonOpUnits(LIST, { kind: "key", path: [0], keys: [["list", 0]], was: ["a", []], words: "l" }), { refused: "changed" }, "a key whose value is not the page's");
  assert.equal(apply(LIST, op(LIST, "delete", [0, 1])), '{"list": ["a", "c"]}');
  // Put again (再写一次) where its keys lead now: never through an array that changed (an item put in or taken out before it), nor
  // a key written twice in an object that changed; by its key in an object, its value held to the one it saw.
  const listOp = op(LIST, "value", [0, 1], { was: ["s", "b"], node: ["s", "B"] });
  const before = treeOf(LIST);
  assert.equal(relocateJsonOp(listOp, before, treeOf('{"list": ["x", "a", "b", "c"]}')), null, "an item put in before it: not put again");
  assert.equal(relocateJsonOp(listOp, before, treeOf('{"list": ["b", "c"]}')), null, "an item taken out before it");
  assert.equal(relocateJsonOp(op(LIST, "delete", [0, 1]), before, treeOf('{"list": ["x", "a", "b", "c"]}')), null, "a delete");
  const RECORDS = '{"list": [{"id": 1, "name": "a"}, {"id": 2, "name": "b"}]}';
  assert.equal(relocateJsonOp(op(RECORDS, "value", [0, 1, 1], { was: ["s", "b"], node: ["s", "B"] }), treeOf(RECORDS), treeOf('{"list": [{"id": 0, "name": "z"}, {"id": 1, "name": "a"}, {"id": 2, "name": "b"}]}')), null, "a record put in before it");
  const moved = relocateJsonOp(listOp, before, treeOf('{"first": 0, "list": ["a", "b", "c"]}'));
  assert.deepEqual([moved.path, moved.keys], [[1, 1], [["list", 0], 1]], "a key put in before its object's: found by its key");
  assert.equal(apply('{"first": 0, "list": ["a", "b", "c"]}', moved), '{"first": 0, "list": ["a", "B", "c"]}');
  const OBJECT = '{"a": 1, "v": "old"}';
  const objectOp = op(OBJECT, "value", [1], { was: ["s", "old"], node: ["s", "mine"] });
  const changed = relocateJsonOp(objectOp, treeOf(OBJECT), treeOf('{"a": 1, "v": "theirs"}'));
  assert.deepEqual(jsonOpUnits('{"a": 1, "v": "theirs"}', changed), { refused: "changed" }, "a value changed since: not written over");
  const TWICE = '{"a": "first", "a": "second"}';
  assert.equal(relocateJsonOp(op(TWICE, "value", [1], { was: ["s", "second"], node: ["s", "x"] }), treeOf(TWICE), treeOf('{"a": "zero", "a": "first", "a": "second"}')), null, "a key written twice, its object changed");
  assert.ok(relocateJsonOp(op(TWICE, "value", [1], { was: ["s", "second"], node: ["s", "x"] }), treeOf(TWICE), treeOf(TWICE)), "the same object: put again");
  const addAt = relocateJsonOp(op(OBJECT, "add", [], { key: "k", node: ["z"], at: 2 }), treeOf(OBJECT), treeOf('{"a": 1}'));
  assert.equal(addAt.at, 1, "an add's place in an object within it");
  assert.equal(relocateJsonOp(op(LIST, "add", [0], { node: ["z"], at: 1 }), before, treeOf('{"list": ["x", "a", "b", "c"]}')), null, "an add into an array that changed");
  // Taken back (Ctrl+Z where the text is read only): each edit's inverse leaves the tree it found.
  for (const [text, edit] of [
    [OBJECT, op(OBJECT, "value", [1], { was: ["s", "old"], node: ["n", "2"] })],
    [OBJECT, op(OBJECT, "key", [1], { words: "w" })],
    [OBJECT, op(OBJECT, "delete", [0])],
    [OBJECT, op(OBJECT, "add", [], { key: "k", node: ["o", [["x", ["a", []]]]], at: 1 })],
    [LIST, op(LIST, "delete", [0, 2])],
    [LIST, op(LIST, "add", [0], { node: ["s", "z"], at: 0 })],
  ]) {
    const after = apply(text, edit);
    const back = invertJsonOp(edit, treeOf(after));
    assert.ok(sameNode(treeOf(apply(after, back)), treeOf(text)), `${JSON.stringify(edit)} taken back by ${JSON.stringify(back)}`);
  }
  // A line break put in as the line it goes on ends (a file of mixed endings: MF-7's review #5).
  assert.equal(apply('{\r\n  "a": {},\n  "b": 1\n}\n', op('{\r\n  "a": {},\n  "b": 1\n}\n', "add", [0], { key: "k", node: ["z"] })), '{\r\n  "a": {\n    "k": null\n  },\n  "b": 1\n}\n');
  assert.equal(apply('{\n  "a": {},\r\n  "b": 1\r\n}\r\n', op('{\n  "a": {},\r\n  "b": 1\r\n}\r\n', "add", [0], { key: "k", node: ["z"] })), '{\n  "a": {\r\n    "k": null\r\n  },\r\n  "b": 1\r\n}\r\n');
  assert.equal(apply('{\r\n  "a": 1,\n  "b": 2\n}', op('{\r\n  "a": 1,\n  "b": 2\n}', "add", [], { key: "c", node: ["a", [["n", "1"]]] })), '{\r\n  "a": 1,\n  "b": 2,\n  "c": [\n    1\n  ]\n}');
  // A backslash written before u is no \u escape: words put in written raw (MF-7's review #5).
  assert.equal(asciiStyle('"\\\\u0041"'), false, "a backslash and u0041");
  assert.equal(asciiStyle('"\\\\\\u4e2d"'), true, "a backslash, then an escape");
  assert.equal(apply('["\\\\u0041", "x"]', op('["\\\\u0041", "x"]', "add", [], { node: ["s", "中"] })), '["\\\\u0041", "x", "中"]');
  const PATTERN = '{"pattern": "[\\\\u4e00-\\\\u9fa5]"}';
  assert.equal(apply(PATTERN, op(PATTERN, "add", [], { key: "名", node: ["s", "中文"] })), '{"pattern": "[\\\\u4e00-\\\\u9fa5]", "名": "中文"}', "a regular expression's \\u: its file's raw characters kept");
  // A key's and a delete's `was` sent as a digest (MF-7's recheck #1): sameNode's sameness, a scalar or an empty one as it is.
  const HELD = '{"o": {"n": 1.0, "s": "\\u0041"}, "x": 0}';
  const seen = treeOf(HELD);
  const digest = wasDigest(nodeAt(seen, [0]));
  assert.deepEqual([digest[0], digest[1], typeof digest[2], digest[3].length], ["#", "o", "number", 28], JSON.stringify(digest));
  assert.ok(JSON.stringify(digest).length < 60, "a few dozen bytes");
  assert.deepEqual(wasDigest(["s", "a"]), ["s", "a"], "a scalar as it is");
  assert.deepEqual(wasDigest(["a", []]), ["a", []], "an empty array as it is");
  assert.deepEqual(wireOp(op(HELD, "value", [1], { was: ["n", "0"], node: ["n", "1"] })).was, ["n", "0"], "a value's was as it is");
  const sentDelete = wireOp(op(HELD, "delete", [0]));
  assert.equal(sentDelete.was[0], "#");
  assert.equal(apply(HELD, sentDelete), '{"x": 0}', "a delete held to its digest: written");
  assert.equal(apply(HELD, wireOp(op(HELD, "key", [0], { words: "p" }))), '{"p": {"n": 1.0, "s": "\\u0041"}, "x": 0}', "a key held to its digest");
  assert.deepEqual(jsonOpUnits('{"o": {"n": 1, "s": "A"}, "x": 0}', sentDelete), { refused: "changed" }, "a number written otherwise: changed");
  assert.equal(apply('{"o": {"n": 1.0, "s": "A"}, "x": 0}', sentDelete), '{"x": 0}', "a string's escapes otherwise: the same");
  assert.deepEqual(jsonOpUnits('{"o": {"n": 1.0, "s": "B"}, "x": 0}', sentDelete), { refused: "changed" }, "a string changed");
  assert.deepEqual(jsonOpUnits('{"o": [1.0, "A"], "x": 0}', sentDelete), { refused: "changed" }, "an array where the object was");
  for (const bad of [["#", "o", digest[2], "0".repeat(28)], ["#", "o", digest[2] + 1, digest[3]], ["#", "a", digest[2], digest[3]], ["#", "o"], ["#", "o", "12", digest[3]]]) {
    assert.deepEqual(jsonOpUnits(HELD, { ...sentDelete, was: bad }), { refused: "changed" }, `a digest not its: ${JSON.stringify(bad)}`);
  }
  // A request past the route's body: the server's words, never "no JSON value" (MF-7's recheck #1).
  assert.equal(tooLarge("body", "这次的修改太大，一次存不下"), true);
  assert.equal(tooLarge("body", null), false);
  assert.equal(tooLarge("node", "x"), false);
  assert.match(treeRefusalSaid("body", "这次的修改太大，一次存不下"), /这次的修改太大/);
  assert.doesNotMatch(treeRefusalSaid("body", "这次的修改太大，一次存不下"), /不是一个 JSON 值/);
  // 再写一次's plan (MF-7's recheck #0): once an edit cannot be put, it and every one after it are missed (those were made on a
  // text that holds it: a key it put in, here one another program wrote too, with a value of its own).
  const BASE = '{"a": 1}';
  const addK = op(BASE, "add", [], { key: "k", node: ["z"] });
  const afterAdd = apply(BASE, addK);
  const setK = op(afterAdd, "value", [1], { was: ["z"], node: ["s", "mine"] });
  const afterSet = apply(afterAdd, setK);
  const delA = op(afterSet, "delete", [0]);
  const entries = [{ op: addK, before: BASE, after: afterAdd }, { op: setK, before: afterAdd, after: afterSet }, { op: delA, before: afterSet, after: apply(afterSet, delA) }];
  const clean = planAgain(entries, BASE);
  assert.deepEqual([clean.missed, clean.planned.length, clean.text], [0, 3, '{"k": "mine"}'], "the file as it was: all put again");
  const theirs = planAgain(entries, '{"a": 1, "k": null, "b": 2}');
  assert.deepEqual([theirs.missed, theirs.planned.length, theirs.text], [3, 0, '{"a": 1, "k": null, "b": 2}'], "the add refused (theirs has k): the value and the delete after it missed too, their k untouched");
  const setA = op(afterAdd, "value", [0], { was: ["n", "1"], node: ["n", "2"] });
  const partly = planAgain([entries[0], { op: setA, before: afterAdd, after: apply(afterAdd, setA) }, entries[2]], '{"a": 5}');
  assert.deepEqual([partly.missed, partly.planned.length, partly.text], [2, 1, '{"a": 5, "k": null}'], "one missed: the ones after it too");
  assert.deepEqual([planAgain(entries, "{").tree, planAgain(entries, "{").missed], [null, 3], "a text that does not read: all missed");

  // A delete taken back puts its own bytes back (MF-7's second recheck #0): `raw`, the value as the text it was made on writes it,
  // sent with its tree's digest; put back where it was, the file byte for byte as it was (a separator as its neighbours': a list
  // spaced unevenly gets one of its own back, not the one taken out; the only one in its object or array laid out as the file is).
  for (const text of [
    '{\n  "a": [1, 2, 3],\n  "b": {"x": 1.50, "y": "\\u4e2d"},\n  "c": 0\n}\n',
    '{\r\n\t"a": [\r\n\t\t1\r\n\t],\r\n\t"b": 2\r\n}',
    `${BOM}[{"k": [ ]}, [1, [2, [3]]], "s"]`,
    '{"only": {"deep": [true, null]}, "z": 1}',
  ]) {
    const tree = treeOf(text);
    const paths = [];
    const walk = (node, path) => {
      if (path.length) paths.push(path);
      if (node[0] === "o") node[1].forEach(([, value], at) => walk(value, [...path, at]));
      if (node[0] === "a") node[1].forEach((value, at) => walk(value, [...path, at]));
    };
    walk(tree, []);
    for (const path of paths) {
      const deleted = op(text, "delete", path);
      const after = apply(text, wireOp(deleted));
      const back = invertJsonOp(deleted, treeOf(after), { text });
      assert.ok(text.slice(placeOf(text, path).from, placeOf(text, path).to).endsWith(back.raw) && sameNode(parseJson(back.raw).value, nodeAt(tree, path)), `its raw the value's own text: ${JSON.stringify(path)}`);
      assert.equal(apply(after, wireOp(back)), text, `${JSON.stringify(text)} ${JSON.stringify(path)}: taken back byte for byte`);
      assert.equal(apply(after, back), text, "the page's own (its tree, not a digest) alike");
    }
  }
  // A megabyte of ones and zeros on one line: its tree past the route's body, its bytes not.
  const mask = Array.from({ length: 870_000 }, (_, at) => ((at * 7919) % 3 === 0 ? 1 : 0));
  const MASK = `{"mask":${JSON.stringify(mask)},"pad":"${"x".repeat(110_000)}","name":"m"}`;
  const maskDelete = op(MASK, "delete", [0]);
  assert.ok(JSON.stringify(wireOp(maskDelete)).length < 400, "the delete sent small");
  const maskLeft = apply(MASK, wireOp(maskDelete));
  const maskBack = invertJsonOp(maskDelete, treeOf(maskLeft), { text: MASK });
  assert.ok(JSON.stringify({ ...maskBack, raw: undefined }).length > 8 * 1024 * 1024, "its tree alone past 8 MiB (the route's body)");
  const maskSent = JSON.stringify(wireOp(maskBack));
  assert.ok(maskSent.length < JSON.stringify(mask).length + 400, `sent: its bytes and a little more (${maskSent.length})`);
  assert.equal(apply(maskLeft, JSON.parse(maskSent)), MASK, "taken back byte for byte");
  // A `raw` that is not exactly the value its node is: refused "node", nothing written.
  const PLAIN = '{"a": [1, 2], "b": 0}';
  const plainDelete = op(PLAIN, "delete", [0]);
  const plainLeft = apply(PLAIN, plainDelete);
  const plainBack = invertJsonOp(plainDelete, treeOf(plainLeft), { text: PLAIN });
  assert.equal(plainBack.raw, "[1, 2]");
  for (const raw of [" [1, 2]", "[1, 2] ", "[1, 2]\n", `${BOM}[1, 2]`, "[1, 2] [3]", "[1, 2],", "[1, 3]", "[1, 2.0]", "[1, 2", "", 5, null]) {
    assert.deepEqual(jsonOpUnits(plainLeft, wireOp({ ...plainBack, raw })), { refused: "node" }, `raw ${JSON.stringify(raw)}: refused`);
    assert.deepEqual(jsonOpUnits(plainLeft, { ...plainBack, raw }), { refused: "node" }, `raw ${JSON.stringify(raw)}, its tree: refused`);
  }
  assert.deepEqual(jsonOpUnits(plainLeft, wireOp({ ...plainBack, node: ["a", [["n", "1"]]] })), { refused: "node" }, "a node that is not the raw's");
  // Nested past the depth where it goes: refused as its tree would be.
  const DEEP = `${"[".repeat(DEPTH_MOST)}${"]".repeat(DEPTH_MOST)}`;
  const deepPath = Array.from({ length: DEPTH_MOST - 1 }, () => 0);
  const deepAdd = { kind: "add", path: deepPath, keys: keysAt(treeOf(DEEP), deepPath), node: ["a", [["a", []]]], raw: "[[]]", at: 0 };
  assert.deepEqual(jsonOpUnits(DEEP, wireOp(deepAdd)), { refused: "node" }, "past the depth: refused");
  assert.deepEqual(jsonOpUnits(DEEP, { ...deepAdd, raw: undefined }), { refused: "node" }, "as its tree is");
  // 再写一次 of that undo on a file written meanwhile: its own bytes where its keys lead, never laid out as the file lays them out
  // (a megabyte of ones and zeros a line each made it four times as long).
  const ODD = '{\n  "mask": [0,1,0,1,\n    1,0],\n  "name": "m"\n}\n';
  const oddDelete = op(ODD, "delete", [0]);
  const oddLeft = apply(ODD, oddDelete);
  const oddBack = invertJsonOp(oddDelete, treeOf(oddLeft), { text: ODD });
  const theirsNow = oddLeft.replace('"m"', '"agent"');
  const replanned = planAgain([{ op: oddBack, before: oddLeft, after: ODD }], theirsNow);
  assert.deepEqual([replanned.missed, replanned.text], [0, '{\n  "mask": [0,1,0,1,\n    1,0],\n  "name": "agent"\n}\n'], "put again: its own bytes");
  assert.equal(typeof replanned.planned[0].op.raw, "string", "the op put again keeps its raw");

  // The file's style looked at by a cursor: a root of many small arrays costs no more than one look each (MF-7's review #4).
  const many = `[${Array.from({ length: 300_000 }, () => "[]").join(",")}]`;
  const begun = performance.now();
  jsonStyle(many, parseJson(many, { spans: true }).spans);
  assert.ok(performance.now() - begun < 500, `the style of 300,000 arrays: ${Math.round(performance.now() - begun)} ms`);
}

// ---------- random edits of random files ----------
{
  const random = rngOf(5);
  const counts = { written: 0, same: 0, refused: 0 };
  for (let file = 0; file < 400; file++) {
    let text = randomText(random, randomTree(random, 1 + Math.floor(random() * 4)));
    for (let step = 0; step < 8; step++) {
      let edit = null;
      for (let tries = 0; tries < 6 && !edit; tries++) edit = randomOp(random, treeOf(text));
      if (!edit) break;
      const result = checkEdit(text, edit);
      counts[result.outcome]++;
      // As the page sends it (a key's and a delete's was a digest: MF-7's recheck #1): refused or written alike.
      assert.deepEqual(jsonOpUnits(text, wireOp(edit)), jsonOpUnits(text, edit), `sent: ${JSON.stringify(edit).slice(0, 200)}`);
      text = result.text;
    }
  }
  assert.ok(counts.written > 2000 && counts.refused > 50, JSON.stringify(counts));
  console.log(`Random edits of random files: ${counts.written} written, ${counts.same} unchanged, ${counts.refused} refused; none failed.`);
}

// ---------- the page's words ----------
{
  assert.deepEqual(lineColumn("a\r\nb\rc\nd", 7), { line: 4, column: 1 });
  const broken = '{\n  "a": [1, 2,]\n}';
  const said = brokenSaid(broken, parseJson(broken).error);
  assert.deepEqual([said.line, said.column], [2, 14]);
  assert.match(said.words, /^JSON 语法错误：第 2 行第 14 列，这里不该是「]」。$/);
  const deep = `${"[".repeat(402)}${"]".repeat(402)}`;
  assert.equal(brokenSaid(deep, parseJson(deep).error).deep, true, "past the depth: said apart");
  assert.equal(brokenSaid("  \n", parseJson("  \n").error).empty, true);
  for (const reason of ["changed", "duplicate-key", "empty-key", "path", "value", "node", "body", "bad", "check", "large", "missing", "format", "units"]) assert.ok(treeRefusalSaid(reason).length > 4, reason);
}

// ---------- through a folder's runtime ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-json-edits-"));
const root = path.join(temporary, "corpus");
const state = path.join(temporary, "state");
const samples = samplesOf("json");
materialize(root, (sample) => samples.includes(sample));
const longLine = `${JSON.stringify(Array.from({ length: 180_000 }, (_, at) => at))}\n`; // a line past 1 MB
await fs.writeFile(path.join(root, "long-line.json"), longLine);
// One whose tree makes a line past 1 MB and takes it away again (an edit's answer: MF-7's recheck #2, #7); one a line past 100 KB.
const TIER = '{\n  "a": 1\n}\n';
await fs.writeFile(path.join(root, "tier.json"), TIER);
await fs.writeFile(path.join(root, "simple.json"), TIER);
// A megabyte of ones and zeros on a line (MF-7's second recheck #0), and a .txt a line past 1 MB is typed into (its answer).
const MASK_FILE = `{"mask":${JSON.stringify(Array.from({ length: 870_000 }, (_, at) => ((at * 7919) % 3 === 0 ? 1 : 0)))},"pad":"${"x".repeat(1_100_000)}","name":"m"}`; // its pad alone a line past 1 MB
await fs.writeFile(path.join(root, "mask.json"), MASK_FILE);
await fs.writeFile(path.join(root, "grow.txt"), "一行\n");
// A file of its own for the versions (the samples' have more than history.mjs keeps all of: KEEP_ALL): the corpus's CRLF one.
await fs.writeFile(path.join(root, "versions.json"), readSample("json/crlf-bom-pretty.json"));
const TOKEN = "f".repeat(32);
const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-eee555", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
let requests = 0;
const request = () => `req-${(++requests).toString(36).padStart(8, "0")}`;
const tally = createTally();
const texts = createTally();
const counts = { random: 0, refusedHere: 0, bad: 0, checked: 0 };

try {
  for (const sample of samples) {
    const file = path.join(root, ...sample.file.split("/"));
    const slug = idOf(sample.file);
    assert.ok(slug, `${sample.file}: listed`);
    const original = readSample(sample);
    const text = strictText(original);
    const read = treeOf(text);
    const random = rngOf(sample.file.length * 7 + 3);
    for (let round = 0; round < 24; round++) {
      await fs.writeFile(file, original);
      const fresh = (await post("/__gallery/folder/text-read", { slug })).body;
      assert.equal(fresh.editable, true, `${sample.file}: edits (${fresh.why})`);
      // A file that does not read as JSON: an edit of its tree refused ("bad"), the file as it was.
      const edit = read ? randomOp(random, read) : { kind: "delete", path: [0], keys: [0] };
      if (!edit) continue;
      const made = jsonOpUnits(text, edit);
      const answer = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, tree: edit });
      const after = await fs.readFile(file);
      const accepted = answer.body?.ok === true && answer.body?.wrote === true;
      const label = `${sample.file} ${JSON.stringify(edit).slice(0, 300)} -> ${JSON.stringify(answer.body).slice(0, 200)}`;
      if (made.refused) {
        // Refused here: refused there, for the same reason, nothing written.
        assert.equal(answer.body?.conflicts?.[0]?.reason, made.refused, label);
        counts.refusedHere++;
        if (made.refused === "bad") counts.bad++;
        tally.add(sample, judgeWrite({ before: original, after, edits: [], units: true, accepted }), label);
        continue;
      }
      assert.ok(accepted || made.same, label);
      // The bytes on disk read on their own (MF-7's review #6: not jsonOpUnits' own check): the tree this unit's applier makes, and
      // V8's reading of it; checkEdit's holds (bytes outside the edit, line endings).
      if (accepted) {
        const wrote = parseJson(strictText(after).replace(/^\uFEFF/, "")).value;
        assert.ok(wrote && JSON.stringify(wrote) === JSON.stringify(ownApply(read, edit)), `the file written is the tree the edit makes: ${label}`);
        assert.equal(JSON.stringify(JSON.parse(strictText(after).replace(/^\uFEFF/, ""))), JSON.stringify(v8Of(ownApply(read, edit))), `V8 reads it so: ${label}`);
        checkEdit(text, edit);
        counts.checked++;
      }
      tally.add(sample, judgeWrite({ before: original, after, edits: made.edits, units: true, accepted: accepted || made.same }), label);
      counts.random++;
    }
    // The text view's units (MF-3's, a .json's text as a .txt's: a file that does not read as JSON edits in its text).
    for (const [seed, edits] of unitEdits(text, { seed: 9, count: 6 }).entries()) {
      await fs.writeFile(file, original);
      const fresh = (await post("/__gallery/folder/text-read", { slug })).body;
      const answer = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, units: edits });
      texts.add(sample, judgeWrite({ before: original, after: await fs.readFile(file), edits, units: true, accepted: answer.body?.ok === true && answer.body?.wrote === true }), `units ${seed} ${JSON.stringify(edits)}`);
    }
    await fs.writeFile(file, original);
  }
  console.log(`The JSON samples' text edits through the route (the text view's units):`);
  console.log(texts.line());
  texts.assertNoSilentCorruption({ minimum: 80 });
  console.log(`The JSON samples' tree edits through the route (${samples.length} samples; ${counts.random} written or unchanged, ${counts.refusedHere} refused, ${counts.bad} of them a file that does not read):`);
  console.log(tally.line());
  tally.assertNoSilentCorruption({ minimum: 300 });
  assert.ok(counts.checked >= 150, `writes read on their own: ${counts.checked}`);
  console.log(`  ${counts.checked} of the writes read on their own (this unit's applier, V8's JSON.parse, checkEdit).`);
  assert.ok(tally.counts().correct >= (tally.counts().total - counts.bad) * 0.75, `most of the edits of files that read written: ${tally.report()}`);

  // ---------- a stale edit, the text of a long line, the versions ----------
  const slug = idOf("versions.json");
  const file = path.join(root, "versions.json");
  const original = await fs.readFile(file);
  const page = await fetch(`${origin}/generated/${slug}.html`).then((response) => response.text());
  assert.ok(page.includes("text-view/index.mjs") && page.includes('"tree":true'), "its page served, its tree on (its first version kept)");
  const fresh = (await post("/__gallery/folder/text-read", { slug })).body;
  const text = strictText(original);
  const rename = op(text, "key", [1], { words: "版本" });
  const one = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, tree: rename });
  assert.equal(one.body.wrote, true, JSON.stringify(one.body));
  assert.equal(await fs.readFile(file, "utf8"), text.replace('"version"', '"版本"'), "the key renamed, the mark and CRLF kept");
  assert.equal(one.body.version.source, `h:${await textDigest(await fs.readFile(file, "utf8"))}`, "its version of the bytes written");
  const stale = await post("/__gallery/folder/text-edit", { slug, version: fresh.version, request: request(), base: fresh.sse, tree: op(text, "delete", [0]) });
  assert.deepEqual([stale.body.ok, stale.body.wrote, stale.body.conflicts?.[0]?.reason], [true, false, "changed"], "of a text that is no more: a conflict");
  const now = (await post("/__gallery/folder/text-read", { slug })).body;
  for (const malformed of [{ slug, version: now.version, request: request(), base: now.sse, tree: [] }, { slug, version: now.version, request: request(), base: now.sse }, { slug, version: now.version, request: request(), base: now.sse, tree: "x" }]) {
    assert.equal((await post("/__gallery/folder/text-edit", malformed)).status, 400, JSON.stringify(malformed));
  }
  const shapeless = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, tree: { kind: "nope" } });
  assert.equal(shapeless.body.conflicts?.[0]?.reason, "body", JSON.stringify(shapeless.body));
  const versions = (await post("/__gallery/edit/history", { slug, action: "versions" })).body;
  assert.ok(versions.ok && versions.versions.length >= 2, JSON.stringify(versions));
  const restored = await post("/__gallery/edit/history", { slug, action: "restore", version: versions.versions.at(-1).id, request: request() });
  assert.equal(restored.body.ok, true, JSON.stringify(restored.body));
  assert.deepEqual(await fs.readFile(file), original, "restored: the first version's bytes");
  const undone = await post("/__gallery/edit/history", { slug, action: "undo", undo: restored.body.undo, request: request() });
  assert.equal(undone.body.ok, true, JSON.stringify(undone.body));
  assert.ok((await fs.readFile(file, "utf8")).includes('"版本"'), "the restore undone");

  // A line past 1 MB: its text read only (units refused), its tree edits (up to 10 MB), its text shown simplified.
  const longSlug = idOf("long-line.json");
  const longFile = path.join(root, "long-line.json");
  const long = (await post("/__gallery/folder/text-read", { slug: longSlug })).body;
  assert.deepEqual([long.editable, long.why, long.tier, long.tree, long.treeEdit, long.simple, long.opens], [false, "long-line", "edit", true, true, true, "tree"]);
  assert.equal((await post("/__gallery/folder/text-edit", { slug: longSlug, version: long.version, request: request(), base: long.sse, units: [{ start: 1, end: 2, text: "9" }] })).status, 400, "its text read only");
  const item = await post("/__gallery/folder/text-edit", { slug: longSlug, version: long.version, request: request(), base: long.sse, tree: op(longLine, "value", [5], { was: ["n", "5"], node: ["n", "500"] }) });
  assert.equal(item.body.wrote, true, JSON.stringify(item.body));
  assert.equal(await fs.readFile(longFile, "utf8"), longLine.replace("[0,1,2,3,4,5,", "[0,1,2,3,4,500,"), "its tree edits: the item written, the rest of the line as it was");
  assert.deepEqual([item.body.editable, item.body.why], [false, "long-line"], "its answer: its text still read only");
  // An edit's answer says whether the text it left edits (MF-7's recheck #2, #7): a line past 1 MB made, then taken away.
  const tierSlug = idOf("tier.json");
  const small = (await post("/__gallery/folder/text-read", { slug: tierSlug })).body;
  assert.deepEqual([small.editable, small.why], [true, null]);
  const lengthen = await post("/__gallery/folder/text-edit", { slug: tierSlug, version: small.version, request: request(), base: small.sse, tree: op(TIER, "value", [0], { was: ["n", "1"], node: ["s", "x".repeat(1_200_000)] }) });
  assert.deepEqual([lengthen.body.wrote, lengthen.body.editable, lengthen.body.why], [true, false, "long-line"], JSON.stringify(lengthen.body).slice(0, 300));
  const lengthened = (await post("/__gallery/folder/text-read", { slug: tierSlug })).body;
  assert.deepEqual([lengthened.editable, lengthened.why], [false, "long-line"], "a read says the same");
  const shorten = await post("/__gallery/folder/text-edit", { slug: tierSlug, version: lengthened.version, request: request(), base: lengthened.sse, tree: op(lengthened.text, "value", [0], { was: ["s", "x".repeat(1_200_000)], node: ["n", "2"] }) });
  assert.deepEqual([shorten.body.wrote, shorten.body.editable, shorten.body.why], [true, true, null], JSON.stringify(shorten.body).slice(0, 300));
  // The text view's batch that makes a line past 1 MB: its answer says so too (MF-7's second recheck: the page read only at once).
  const shortened = (await post("/__gallery/folder/text-read", { slug: tierSlug })).body;
  const typedLong = await post("/__gallery/folder/text-edit", { slug: tierSlug, version: shortened.version, request: request(), base: shortened.sse, units: [{ start: 9, end: 10, text: `"${"y".repeat(1_200_000)}"` }] });
  assert.deepEqual([typedLong.body.wrote, typedLong.body.editable, typedLong.body.why, typedLong.body.tier, typedLong.body.view], [true, false, "long-line", "edit", false], JSON.stringify(typedLong.body).slice(0, 300));
  // A request sent again (its first answer lost on the way): answered from its receipt, saying the same of the file.
  const growSlug = idOf("grow.txt");
  const grow = (await post("/__gallery/folder/text-read", { slug: growSlug })).body;
  const growBody = { slug: growSlug, version: grow.version, request: request(), base: grow.sse, units: [{ start: 2, end: 2, text: "z".repeat(1_100_000) }] };
  const grown = await post("/__gallery/folder/text-edit", growBody);
  assert.deepEqual([grown.body.wrote, grown.body.editable, grown.body.why, grown.body.tier, grown.body.view], [true, false, "long-line", "limited", true], `a .txt: the limited tier ${JSON.stringify(grown.body).slice(0, 300)}`);
  // A line past 100 KB made by the tree: edited all the same, shown simplified (its answer and a read say so), and taken away.
  const simpleSlug = idOf("simple.json");
  const plain = (await post("/__gallery/folder/text-read", { slug: simpleSlug })).body;
  const widened = await post("/__gallery/folder/text-edit", { slug: simpleSlug, version: plain.version, request: request(), base: plain.sse, tree: op(TIER, "value", [0], { was: ["n", "1"], node: ["s", "x".repeat(120_000)] }) });
  assert.deepEqual([widened.body.wrote, widened.body.editable, widened.body.why, widened.body.simple, widened.body.treeEdit, widened.body.tier], [true, true, null, true, true, "edit"], JSON.stringify(widened.body).slice(0, 300));
  const widenedRead = (await post("/__gallery/folder/text-read", { slug: simpleSlug })).body;
  assert.deepEqual([widenedRead.editable, widenedRead.simple], [true, true], "a read says the same");
  const narrowed = await post("/__gallery/folder/text-edit", { slug: simpleSlug, version: widenedRead.version, request: request(), base: widenedRead.sse, units: [{ start: 10, end: 120_010, text: "y" }] });
  assert.deepEqual([narrowed.body.wrote, narrowed.body.editable, narrowed.body.simple], [true, true, false], JSON.stringify(narrowed.body).slice(0, 300));
  const maskSlug = idOf("mask.json");
  const maskRead = (await post("/__gallery/folder/text-read", { slug: maskSlug })).body;
  assert.deepEqual([maskRead.editable, maskRead.why], [false, "long-line"]);
  const maskTree = treeOf(MASK_FILE);
  const maskDelete = { kind: "delete", path: [0], keys: keysAt(maskTree, [0]), was: nodeAt(maskTree, [0]) };
  const maskBody = { slug: maskSlug, version: maskRead.version, request: request(), base: maskRead.sse, tree: wireOp(maskDelete) };
  const deleted = await post("/__gallery/folder/text-edit", maskBody);
  assert.deepEqual([deleted.body.wrote, deleted.body.editable, deleted.body.why], [true, false, "long-line"], JSON.stringify(deleted.body).slice(0, 300));
  const replay = await post("/__gallery/folder/text-edit", maskBody);
  assert.deepEqual([replay.body.wrote, replay.body.editable, replay.body.why, replay.body.size], [true, false, "long-line", deleted.body.size], `answered from its receipt: ${JSON.stringify(replay.body).slice(0, 300)}`);
  // Taken back (Ctrl+Z, its text read only): its tree alone past the route's body (413), its own bytes written, byte for byte.
  const maskLeft = (await post("/__gallery/folder/text-read", { slug: maskSlug })).body;
  const maskBack = invertJsonOp(maskDelete, treeOf(maskLeft.text), { text: MASK_FILE });
  const tooBig = await post("/__gallery/folder/text-edit", { slug: maskSlug, version: maskLeft.version, request: request(), base: maskLeft.sse, tree: { ...maskBack, raw: undefined } });
  assert.equal(tooBig.status, 413, "its tree: past the route's body");
  const putBack = await post("/__gallery/folder/text-edit", { slug: maskSlug, version: maskLeft.version, request: request(), base: maskLeft.sse, tree: wireOp(maskBack) });
  assert.equal(putBack.body.wrote, true, JSON.stringify(putBack.body).slice(0, 300));
  assert.equal(await fs.readFile(path.join(root, "mask.json"), "utf8"), MASK_FILE, "its bytes put back: the file byte for byte as it was");
} finally {
  server.close();
  await runtime.close?.();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a .json's edits (MF-7): a value, its type, a key, an add (end, start, between, into an empty object or array, a value that holds something laid out as the file lays them out), a delete (first, between, last, the only one), as the units of the file's own text: its indent of two spaces, four or a tab, LF and CRLF, a byte-order mark, one line with and without spaces, \\u escapes written as the file writes them, numbers as written, a key written twice named by its occurrence; the refusals (a key twice, an empty key, keys that moved, a place gone, a value that holds something, no JSON value, a text that does not read, past the depth); random edits of random files held to checkEdit; the corpus's JSON samples through POST /__gallery/folder/text-edit (no silent corruption, the three rates); a stale edit a conflict, malformed ones refused; its versions kept, a restore and its undo; a line past 1 MB: its text read only, its tree edits; a line past 100 KB shown simplified, edited; the page's words for a syntax error, a depth past the limit, each refusal; MF-7's review: a delete and a key held to the value seen, an edit put again only where its way did not change, each edit taken back, line breaks as the line ends, a backslash before u no escape, the style found by a cursor, the route's writes read on their own; MF-7's recheck: a key's and a delete's was sent as a digest, a 413 said in the server's words, 再写一次 stopping at its first miss, an edit's answer saying whether its text edits; MF-7's second recheck: a delete taken back by its own bytes (byte for byte, a megabyte of ones and zeros within the route's body, 再写一次 too), a raw not the value refused, a text batch's answer and a receipt's saying whether the text edits; Astra's review's Medium 2: a string's or a key's characters that change alone, the others spelt as the file spells them (its escapes kept) and what is put in spelt as that string spells.");
