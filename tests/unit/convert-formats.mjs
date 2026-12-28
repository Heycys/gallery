import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseAllDocuments, parseDocument } from "yaml";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { inLanguage, told } from "../../src/shared/i18n/index.mjs";
import { parseJson } from "../../src/shared/json-tree.mjs";
import { CONVERTERS, convertDocument } from "../../src/transfer/convert/index.mjs";
import { csvRows, csvToJsonl, jsonlToCsv } from "../../src/transfer/convert/data.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";
import { jsonToYaml, numberWords, plainSafe, rereadYaml, yamlOf, yamlToJson } from "../../src/transfer/convert/config.mjs";
import { lossWords } from "../../src/transfer/convert/losses.mjs";

// 转换为 › of the data and configuration files (MF-18b; docs/folders.md "Converting"): a CSV and a JSONL into each other, a JSON
// and a YAML into each other (src/transfer/convert/data.mjs, config.mjs), each direction's text, what it counts as lost (the
// dialog's list, said in both languages), and what is no file of its format (unreadable: nothing converted). Then through a
// folder's lifecycle: a lossless one done, a lossy one asked about and done when confirmed, an unreadable one refused with its
// reason, a CSV read by the dialect its reader chose, 撤销, and a past-2-MB file listed `large`.

const chinese = (counts) => inLanguage("zh", () => lossWords(counts).map(told));
const english = (counts) => inLanguage("en", () => lossWords(counts).map(told));
const keys = (result) => Object.fromEntries(result.counts);
const said = (result) => inLanguage("zh", () => told(result.unreadable));

// ---------- a CSV as a JSONL ----------
{
  // Lossless: the header's cells the keys, each cell's words a string, a quoted comma and line break kept, CRLF read.
  const csv = csvToJsonl('名称,年龄,备注\r\n张三,18,"a,b"\r\n李四,19,"第一行\r\n第二行"\r\n', { name: "人.csv" });
  assert.equal(csv.text, '{"名称":"张三","年龄":"18","备注":"a,b"}\n{"名称":"李四","年龄":"19","备注":"第一行\\r\\n第二行"}\n');
  assert.deepEqual(csv.counts, [], "lossless");
  // The way back writes the same table (LF line ends, a cell holding a comma or a line break in quotes).
  assert.equal(jsonlToCsv(csv.text).text, '名称,年龄,备注\n张三,18,"a,b"\n李四,19,"第一行\r\n第二行"\n');
  // The reader's dialect and the detected one: a semicolon, a tab (a .tsv by its name), a header the reader said is none.
  assert.equal(csvToJsonl("a;b\n1;2\n", { name: "x.csv" }).text, '{"a":"1","b":"2"}\n');
  assert.equal(csvToJsonl("a\tb\n1\t2\n", { name: "x.tsv" }).text, '{"a":"1","b":"2"}\n');
  assert.equal(csvToJsonl("a,b\n1,2\n", { name: "x.csv", dialect: { delimiter: ";", quote: '"', header: true } }).text, '{"a,b":"1,2"}\n', "the reader's dialect wins over the detected one");
  assert.equal(csvToJsonl("名称,年龄\n张三,18\n", { name: "x.csv", dialect: { delimiter: ",", quote: '"', header: false } }).text, '{"列 1":"名称","列 2":"年龄"}\n{"列 1":"张三","列 2":"18"}\n', "no header: 列 N");
  assert.equal(csvToJsonl("1,2\n3,4\n", { name: "x.csv", language: "en" }).text, '{"Column 1":"1","Column 2":"2"}\n{"Column 1":"3","Column 2":"4"}\n', "in the file language");
  assert.deepEqual(csvToJsonl("1,2\n3,4\n").counts, [], "a header none is not a loss");
  // A quote of single quotes; no quote at all.
  assert.equal(csvToJsonl("a,b\n'x,y',2\n", { name: "x.csv", dialect: { delimiter: ",", quote: "'", header: true } }).text, '{"a":"x,y","b":"2"}\n');
  assert.equal(csvToJsonl('a,b\n"x,2\n', { name: "x.csv", dialect: { delimiter: ",", quote: "", header: true } }).text, '{"a":"\\"x","b":"2"}\n');
  // Blank lines are no rows; an empty file is an empty JSONL, lossless.
  assert.equal(csvToJsonl("a,b\n\n1,2\n\n").text, '{"a":"1","b":"2"}\n');
  assert.deepEqual(csvToJsonl(""), { text: "", counts: [] });
  // What is lost: a header written twice (numbered), an empty one (列 N), a row of fewer or more cells than the header, a header alone.
  const odd = csvToJsonl("a,a,,c\n1,2,3,4\n5,6\n7,8,9,10,11\n", { name: "x.csv" });
  assert.equal(odd.text, '{"a":"1","a 2":"2","列 3":"3","c":"4","列 5":""}\n{"a":"5","a 2":"6","列 3":"","c":"","列 5":""}\n{"a":"7","a 2":"8","列 3":"9","c":"10","列 5":"11"}\n');
  assert.deepEqual(keys(odd), { "csv-header-twice": 1, "csv-header-empty": 1, "csv-ragged": 2 });
  assert.deepEqual(chinese(odd.counts), ["重名的表头 1 个（后面的加了编号）", "空着的表头 1 个（用「列 N」做键）", "格数和表头不一样的行 2 行（少的补成空字符串，多出的格用「列 N」做键）"]);
  assert.ok(english(odd.counts).every((line) => !/[一-鿿]/.test(line)), english(odd.counts).join(" | "));
  const only = csvToJsonl("a,b,c\n", { name: "x.csv" });
  assert.deepEqual([only.text, keys(only)], ["", { "csv-header-only": 1 }], "a header with no row has nowhere to go");
  assert.deepEqual(csvToJsonl("名称\n").counts, [["csv-header-only", 1]], "a CSV of one column and no rows says so");
  // Not a CSV: a quote that never closes, the line said.
  const loose = csvToJsonl('a,b\n1,"2\n3,4\n', { name: "x.csv" });
  assert.equal(said(loose), "第 2 行的引号不成对，没有转换");
  assert.equal(csvToJsonl('a,b\n"x"y,2\n').unreadable?.text, "第 {0} 行的引号不成对，没有转换", "words after a closing quote");
  assert.ok(csvToJsonl('a,b\n1,"2\n').unreadable && !csvToJsonl('a,b\n1,"2\n').text, "nothing written");
  // The rows as the table reads them.
  assert.deepEqual(csvRows("a;b\n1;2\n").rows, [["a", "b"], ["1", "2"]]);
}

// ---------- a JSONL as a CSV ----------
{
  // Lossless: strings alone, the columns in the order each key first appears, LF, no BOM, a header line.
  const same = jsonlToCsv('{"b":"apple","a":"pear"}\n{"a":"fig","b":"kiwi"}\n');
  assert.deepEqual([same.text, same.counts], ["b,a\napple,pear\nkiwi,fig\n", []]);
  // A header the table would not take for one (every cell one letter, like its header): the first line would open as a row, said.
  assert.deepEqual(jsonlToCsv('{"b":"x","a":"y"}\n{"a":"z","b":"w"}\n').counts, [["header-guess", 1]]);
  assert.equal(jsonlToCsv('{"a":"1"}\r\n\r\n{"a":"2"}\r\n').text, "a\n1\n2\n", "CRLF and blank lines");
  assert.equal(jsonlToCsv("").text, "", "empty");
  // A cell holding a comma, a quote, a line break or any delimiter of the table's detection is in quotes; an empty cell of one column too.
  assert.equal(jsonlToCsv('{"a":"x,y","b":"say \\"hi\\""}\n{"a":"p;q","b":"r\\ns"}\n').text, 'a,b\n"x,y","say ""hi"""\n"p;q","r\ns"\n');
  assert.equal(jsonlToCsv('{"a":"x;y"}\n{"a":""}\n').text, 'a\n"x;y"\n""\n', "a one-column file's empty cell is no blank line, and a semicolon is not its delimiter");
  // What a table of text cannot hold, counted: numbers (as written), true and false, null, an object, an array, a key twice, a row without a key.
  const mixed = jsonlToCsv('{"a":1,"b":"x"}\n{"a":2.50,"c":[1,{"d":null}],"b":null}\n{"a":true,"a":false,"e":{"f":1}}\n');
  assert.equal(mixed.text, 'a,b,c,e\n1,x,,\n2.50,,"[1,{""d"":null}]",\nfalse,,,"{""f"":1}"\n');
  assert.deepEqual(keys(mixed), { "dup-keys": 1, "json-numbers": 2, "json-nulls": 1, "json-nested": 2, "json-bools": 1, "json-keys": 3 });
  assert.deepEqual(chinese(mixed.counts), ["嵌套的对象或数组 2 个（写成一段 JSON 文字）", "各行的键不一样：3 行缺一些列（缺的格是空的）", "数字 2 个（成为文字）", "true、false 1 个（成为文字）", "null 1 个（成为空格子）", "重复的键 1 处（只留下最后一个的值）"]);
  assert.ok(english(mixed.counts).every((line) => !/[一-鿿]/.test(line)), english(mixed.counts).join(" | "));
  assert.equal(english([["json-numbers", 1]])[0], "1 number (becomes text)");
  assert.equal(english([["json-keys", 2]])[0], "The lines don't all have the same keys: 2 rows are missing some columns (those cells are empty)");
  // A big number keeps its digits; -0 and 1e5 too.
  assert.equal(jsonlToCsv('{"n":12345678901234567890,"z":-0,"e":1e5}\n').text, "n,z,e\n12345678901234567890,-0,1e5\n");
  // The table reads what was written as meant; one whose header it would not take for one is said (numbers under numbers).
  const guessed = jsonlToCsv('{"2020":1,"2021":2}\n{"2020":3,"2021":4}\n');
  assert.ok(guessed.counts.some(([key]) => key === "header-guess"), JSON.stringify(guessed.counts));
  assert.ok(!jsonlToCsv('{"年":"abc","名":"bcdefg"}\n').counts.some(([key]) => key === "header-guess"));
  // Not a JSONL: a line that does not read, a line that is no object, objects with no key; the line said, nothing written.
  assert.equal(said(jsonlToCsv('{"a":1}\n{bad\n')), "第 2 行不是合法的 JSON，没有转换");
  assert.equal(said(jsonlToCsv('{"a":1}\n\n[1,2]\n')), "第 3 行不是一个 JSON 对象（表格的每一列要有名字），没有转换");
  assert.equal(said(jsonlToCsv('"x"\n')), "第 1 行不是一个 JSON 对象（表格的每一列要有名字），没有转换");
  assert.equal(said(jsonlToCsv("{}\n{}\n")), "每一行都是空对象，没有键可以做表头，没有转换");
  assert.equal(jsonlToCsv('{"a":1}\n{bad\n').text, "");
  // CSV → JSONL → CSV and JSONL → CSV → JSONL: a table of strings comes back the same.
  const table = "name,note\nAda,\"a,b\"\nBo,\n";
  assert.equal(jsonlToCsv(csvToJsonl(table).text).text, table);
  const lines = '{"p":"1","q":"2"}\n{"p":"3","q":"4"}\n';
  assert.equal(csvToJsonl(jsonlToCsv(lines).text).text, lines);
}

// ---------- a JSON as a YAML ----------
const nasty = ["yes", "No", "ON", "off", "y", "N", "true", "FALSE", "null", "Null", "~", "=", "<<", "0o17", "0x1F", "012", "1_000", "1:30", "2001-12-14", "2001-12-14 10:00:00", "1e3", "1e-7", "+1", "-1", ".5", ".inf", "-.inf", ".NaN", "e5", "E-2", "0b101", "", " ", " lead", "trail ", "a: b", "a #b", "ends:", "- item", "? q", "# c", "&anchor", "*alias", "!tag", "|", ">", "%dir", "@at", "`tick", "'single'", '"double"', "{a: 1}", "[1, 2]", "---", "...", "tab\there", "line\nbreak", "line\nbreak\n", "a\n\nb", "two\n\n", "\nlead", "cr\rlf", "bell\u0007", "del\u007f", "nel\u0085", "ls\u2028ps\u2029", "bom\ufeffx", "\ud800lone", "中文", "😀 emoji", "a\\b", "back\\"];
{
  const src = JSON.stringify({ name: "x", n: 1, flags: [true, false, null], nested: { a: [1, 2, { b: "c" }], empty: {}, list: [] }, text: "line1\nline2\n" });
  const out = jsonToYaml(src);
  assert.equal(out.text, "name: x\n\"n\": 1\nflags:\n  - true\n  - false\n  - null\nnested:\n  a:\n    - 1\n    - 2\n    - b: c\n  empty: {}\n  list: []\ntext: |\n  line1\n  line2\n");
  assert.deepEqual(out.counts, [], "lossless");
  assert.deepEqual(parseDocument(out.text).toJS(), JSON.parse(src), "read back as it was");
  // Numbers as written: 1.50, a big integer, -0, an exponent.
  assert.equal(jsonToYaml('{"a":1.50,"b":12345678901234567890,"c":-0,"d":1E5,"e":[0.1,-1.5e-3]}').text, "a: 1.50\nb: 12345678901234567890\nc: -0\nd: 1E5\ne:\n  - 0.1\n  - -1.5e-3\n");
  // A scalar, an empty collection and a string as the whole file.
  assert.equal(jsonToYaml("42").text, "42\n");
  assert.equal(jsonToYaml("null").text, "null\n");
  assert.equal(jsonToYaml('"hello"').text, "hello\n");
  assert.equal(jsonToYaml('"yes"').text, '"yes"\n');
  assert.equal(jsonToYaml("{}").text, "{}\n");
  assert.equal(jsonToYaml("[]").text, "[]\n");
  assert.equal(jsonToYaml('[[1,2],[3,[4]],{"a":[{"b":1}]}]').text, "- - 1\n  - 2\n- - 3\n  - - 4\n- a:\n    - b: 1\n");
  // A BOM-less text with white space around it.
  assert.equal(jsonToYaml('\n  {"a": 1}  \n').text, "a: 1\n");
  // Strings YAML 1.1 or 1.2 would read as something else are quoted; each reads back as the same string, in a value and as a key, by both.
  for (const text of nasty) {
    const tree = JSON.parse(JSON.stringify({ k: text, [text]: [text], list: [text] }));
    const made = jsonToYaml(JSON.stringify(tree));
    assert.deepEqual(made.counts, [], `${JSON.stringify(text)}: ${JSON.stringify(made.counts)}\n${made.text}`);
    for (const version of ["1.2", "1.1"]) {
      const read = parseDocument(made.text, { version });
      assert.equal(read.errors.length, 0, `${JSON.stringify(text)} in ${version}: ${read.errors[0]?.message}\n${made.text}`);
      assert.deepEqual(read.toJS(), tree, `${JSON.stringify(text)} in ${version}\n${made.text}`);
    }
  }
  // Plain where nothing could misread it, quoted where it could.
  assert.deepEqual(["hello world", "中文", "a.b", "snake_case", "x-y", "a#b", "a:b", "Zed"].map(plainSafe), Array(8).fill(true));
  assert.deepEqual(["", "yes", "1", "a: b", "a #b", "x:", "-a", ".a", "e1", " a", "a ", "{a}", "[a]"].map(plainSafe), Array(13).fill(false));
  assert.equal(jsonToYaml('{"s":"line\\nbreak","t":"two\\n\\n","u":"tab\\there","v":"a\\n b","w":"x\\n"}').text, 's: |-\n  line\n  break\nt: "two\\n\\n"\nu: "tab\\there"\nv: |-\n  a\n   b\nw: |\n  x\n', "block literals where nothing changes, quotes else");
  assert.equal(jsonToYaml('["a\\nb"]').text, "- |-\n  a\n  b\n", "a literal in a sequence");
  assert.equal(jsonToYaml('"a\\nb"').text, '"a\\nb"\n', "no literal at the root");
  // A key written twice: the last value in the first one's place, counted.
  const twice = jsonToYaml('{"a":1,"b":2,"a":3,"c":{"x":1,"x":2}}');
  assert.equal(twice.text, "a: 3\nb: 2\nc:\n  x: 2\n");
  assert.deepEqual(twice.counts, [["dup-keys", 2]]);
  assert.equal(chinese(twice.counts)[0], "重复的键 2 处（只留下最后一个的值）");
  // Not a JSON: a syntax error (its line), nesting past what a JSON reads here.
  assert.equal(said(jsonToYaml('{\n  "a": 1,\n  "b": \n}')), "这个 JSON 有语法错误（第 4 行），没有转换");
  assert.equal(said(jsonToYaml("")), "这个 JSON 有语法错误（第 1 行），没有转换");
  assert.equal(said(jsonToYaml(`${"[".repeat(405)}${"]".repeat(405)}`)), "嵌套超过 400 层，没有转换");
  assert.ok(!jsonToYaml("{").text);
  // The check after it: the YAML read back is the tree; a tree it is not is counted (and the text with every string quoted tried).
  assert.equal(rereadYaml(["o", [["a", ["s", "yes"]]]], "a: yes\n"), 1, "1.2 reads yes as a string, 1.1 as true: counted");
  assert.equal(rereadYaml(["o", [["a", ["s", "yes"]]]], 'a: "yes"\n'), 0);
  assert.equal(rereadYaml(["o", [["a", ["s", "x"]]]], "a: y\n"), 1);
  assert.equal(rereadYaml(["o", [["a", ["s", "x"]]]], "a: [\n"), 1, "a text the package cannot read");
  assert.equal(rereadYaml(["a", [["n", "1.0"]]], "- 1\n"), 1, "a number as other digits");
  assert.equal(rereadYaml(["o", [["a", ["n", "1"]]]], "a: !!str 1\n"), 1, "a tag");
  assert.equal(yamlOf(["a", [["s", "yes"], ["s", "x"]]], true), '- "yes"\n- "x"\n', "every string quoted");
  // A larger document, a few thousand random trees: nothing counted, read back as it was, by 1.2 and 1.1.
  let seed = 7;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const word = () => (random() < 0.5 ? pick(nasty) : Array.from({ length: Math.floor(random() * 5) }, () => pick(["a", "b", "z", "y", "n", " ", ":", "#", "-", "1", "e", "中", "\n", "'", '"', "\\", "~", ".", "?", "&"])).join(""));
  const value = (depth) => {
    const roll = random();
    if (depth > 3 || roll < 0.35) return word();
    if (roll < 0.45) return pick([0, 1, -1, 1.5, 1e21, 123456789]);
    if (roll < 0.5) return random() < 0.5;
    if (roll < 0.55) return null;
    if (roll < 0.78) return Object.fromEntries(Array.from({ length: Math.floor(random() * 4) }, () => [word(), value(depth + 1)]));
    return Array.from({ length: Math.floor(random() * 4) }, () => value(depth + 1));
  };
  for (let at = 0; at < 600; at++) {
    const tree = value(0);
    const made = jsonToYaml(JSON.stringify(tree));
    assert.deepEqual(made.counts, [], `${JSON.stringify(tree)}\n${made.text}`);
    for (const version of ["1.2", "1.1"]) {
      const text = JSON.stringify(parseDocument(made.text, { version }).toJS());
      if (version === "1.2") assert.equal(text, JSON.stringify(tree), made.text);
    }
  }
}

// ---------- a YAML as a JSON ----------
{
  // Lossless: two spaces and a line break at the end; numbers as written (1.0, an exponent, a big integer), a hex number as its value.
  const plain = yamlToJson("name: x\nn: 1\nf: 1.0\ne: 1e3\nbig: 12345678901234567890\nhex: 0x1F\noct: 0o17\nneg: -0\nlist:\n  - true\n  - ~\n  - [1, 2]\n  - {a: b}\nempty: {}\nnone:\ntext: |\n  one\n  two\nfolded: >\n  a\n  b\nq: 'it''s'\nd: \"t\\tab\"\ny: yes\ndate: 2001-12-14\n");
  assert.deepEqual(plain.counts, []);
  assert.equal(plain.text, '{\n  "name": "x",\n  "n": 1,\n  "f": 1.0,\n  "e": 1e3,\n  "big": 12345678901234567890,\n  "hex": 31,\n  "oct": 15,\n  "neg": -0,\n  "list": [\n    true,\n    null,\n    [\n      1,\n      2\n    ],\n    {\n      "a": "b"\n    }\n  ],\n  "empty": {},\n  "none": null,\n  "text": "one\\ntwo\\n",\n  "folded": "a b\\n",\n  "q": "it\'s",\n  "d": "t\\tab",\n  "y": "yes",\n  "date": "2001-12-14"\n}\n');
  assert.deepEqual(JSON.parse(plain.text), parseDocument("name: x\nn: 1\nf: 1.0\ne: 1e3\nhex: 0x1F\noct: 0o17\nneg: -0\nlist:\n  - true\n  - ~\n  - [1, 2]\n  - {a: b}\nempty: {}\nnone:\ntext: |\n  one\n  two\nfolded: >\n  a\n  b\nq: 'it''s'\nd: \"t\\tab\"\ny: yes\ndate: 2001-12-14\n").toJS() && { ...JSON.parse(plain.text) }, "a JSON");
  // S3-10 of the 2026-12-13 cross-check: an integer past 2^53 written any way but plain decimal (hex, octal, a sign +, leading
  // zeros; 1.1's underscores, octal, binary and base 60) is its exact value, never the nearest double with nothing counted, and
  // a float's own digits are kept (a sign +, a lone dot, leading zeros and 1.1's underscores made JSON's; 1.1's base 60 summed
  // as integers before its fraction). Asserted on the text itself: JSON.parse would round both sides alike.
  for (const [yaml, number] of [
    ["id: 0x20000000000001\n", "9007199254740993"],
    ["id: 0o400000000000000001\n", "9007199254740993"],
    ["id: +9007199254740993\n", "9007199254740993"],
    ["id: 0009007199254740993\n", "9007199254740993"],
    ["id: 0xFFFFFFFFFFFFFFFFFFFF\n", "1208925819614629174706175"],
    ["%YAML 1.1\n---\nid: 9_007_199_254_740_993\n", "9007199254740993"],
    ["%YAML 1.1\n---\nid: 0400000000000000001\n", "9007199254740993"],
    ["%YAML 1.1\n---\nid: 0b100000000000000000000000000000000000000000000000000001\n", "9007199254740993"],
    ["%YAML 1.1\n---\nid: -0x20000000000001\n", "-9007199254740993"],
    ["%YAML 1.1\n---\nid: 1:00:00:00:00:00:00:00:00:00:01\n", "604661760000000001"],
    ["id: +0.1000000000000000000001\n", "0.1000000000000000000001"],
    ["id: .5\n", "0.5"],
    ["id: 1.\n", "1.0"],
    ["id: -.0\n", "-0.0"],
    ["id: 01.50\n", "1.50"],
    ["id: +.5e3\n", "0.5e3"],
    ["%YAML 1.1\n---\nid: 1_000.000_000_000_000_000_001\n", "1000.000000000000000001"],
    ["%YAML 1.1\n---\nid: 190:20:30.15\n", "685230.15"],
    ["%YAML 1.1\n---\nid: -1:00:00:00:00:00:00:00:00:00:01.5\n", "-604661760000000001.5"],
  ]) {
    const made = yamlToJson(yaml);
    assert.equal(made.text, `{\n  "id": ${number}\n}\n`, yaml);
    assert.deepEqual(made.counts, [], `${yaml}: exact, nothing lost`);
  }
  assert.equal(yamlToJson("0x20000000000001: a\n").text, '{\n  "9007199254740993": "a"\n}\n', "a key its exact words too");
  assert.deepEqual(keys(yamlToJson("0x20000000000001: a\n")), { "yaml-keys": 1 });
  // numberWords itself: a form it has no exact JSON words for (none the package reads today) is null, which yamlToJson writes
  // as the value and counts as read back wrong.
  assert.equal(numberWords({ value: 1.5, source: "1,5" }), null);
  assert.equal(numberWords({ value: 9007199254740993n, source: "0x20000000000001" }), "9007199254740993");
  assert.equal(numberWords({ value: -0, source: "-0" }), "-0");
  assert.equal(yamlToJson("42").text, "42\n");
  assert.equal(yamlToJson("- a\n- b\n").text, '[\n  "a",\n  "b"\n]\n');
  assert.equal(yamlToJson("").text, "null\n", "an empty YAML is null");
  assert.deepEqual(yamlToJson("").counts, []);
  assert.equal(yamlToJson("---\n").text, "null\n");
  assert.equal(yamlToJson("a: 1\n---\n").text, '{\n  "a": 1\n}\n', "an empty document after it is no document");
  // What is lost: comments (a comment is not a `#` in a string), anchors and aliases, tags, documents, keys that are no strings, values JSON has none for.
  const rich = yamlToJson("# top\nbase: &b\n  x: 1 # note\n  y: '# not a comment'\nlist: [*b, *b]\nt: !!str 123\nk:\n  1: one\n  true: yes\n  ~: nothing\nw: .inf\nv: [.nan, -.inf]\n---\nsecond: doc\n");
  assert.deepEqual(keys(rich), { "yaml-comments": 2, "yaml-anchors": 3, "yaml-tags": 1, "yaml-docs": 2, "yaml-keys": 3, "yaml-values": 3 });
  assert.deepEqual(JSON.parse(rich.text), [{ base: { x: 1, y: "# not a comment" }, list: [{ x: 1, y: "# not a comment" }, { x: 1, y: "# not a comment" }], t: "123", k: { 1: "one", true: "yes", null: "nothing" }, w: null, v: [null, null] }, { second: "doc" }]);
  assert.deepEqual(chinese(rich.counts), ["注释 2 处", "锚点和别名 3 处（别名展开成各自的内容）", "标签 1 个", "多个文档 2 个（写成一个数组，每个文档一项）", "不是文字的键 3 个（写成文字）", "JSON 表示不了的值 3 个（.inf、.nan 写成 null，日期等写成文字）"]);
  assert.ok(english(rich.counts).every((line) => !/[一-鿿]/.test(line)), english(rich.counts).join(" | "));
  // A date and a binary: read by YAML 1.1 (a %YAML 1.1 file) and by their tags; their words.
  const old = yamlToJson("%YAML 1.1\n---\nd: 2001-12-14\nyes: yes\nb: !!binary aGVsbG8=\n");
  assert.deepEqual(JSON.parse(old.text), { d: "2001-12-14", true: true, b: "aGVsbG8=" });
  assert.deepEqual(keys(old), { "yaml-keys": 1, "yaml-tags": 1, "yaml-values": 2 });
  // Merge keys: merged where written, a key written after it winning, a sequence of them.
  const merged = yamlToJson("base: &b {x: 1, y: 2}\nmore: &m {z: 3}\na:\n  <<: *b\n  y: 9\nb:\n  y: 9\n  <<: *b\nc:\n  <<: [*b, *m]\n  w: 0\nd:\n  <<: {q: 1}\n");
  assert.deepEqual(JSON.parse(merged.text), { base: { x: 1, y: 2 }, more: { z: 3 }, a: { x: 1, y: 9 }, b: { y: 9, x: 1 }, c: { x: 1, y: 2, z: 3, w: 0 }, d: { q: 1 } });
  assert.deepEqual(Object.keys(JSON.parse(merged.text).a), ["x", "y"], "the merged keys where the merge key stands");
  assert.deepEqual(keys(merged), { "yaml-anchors": 6 }, "two anchors and four aliases");
  // Every document, an empty one in front and behind left out.
  assert.deepEqual(JSON.parse(yamlToJson("---\n---\na: 1\n---\nb: 2\n---\n").text), [{ a: 1 }, { b: 2 }]);
  // The same as the package's own reading (toJS), where nothing is lost: a corpus.
  for (const text of ["a: 1\nb: [1, 2, {c: d}]\n", "- 1\n- 2.5\n- x\n- null\n- true\n", "x:\n  y:\n    z: [a, b]\n", "a: &x [1, 2]\nb: *x\n", "s: \"multi\\nline\"\nt: 'x'\nu: |\n  keep\n   indent\n", "{a: 1, b: {c: [d, e]}}", "? [a, b]\n: v\n", "0: a\n1: b\n", "k: !!str 12\n"]) {
    const made = yamlToJson(text);
    assert.ok(!made.unreadable, `${text}: ${made.unreadable?.message}`);
    const doc = parseDocument(text, { merge: true });
    const expected = JSON.parse(JSON.stringify(doc.toJS({ maxAliasCount: 10000 }), (key, value) => value));
    const got = JSON.parse(made.text);
    if (!text.includes("? [")) assert.deepEqual(got, expected, text);
  }
  // Not a YAML: a syntax error (its line), a key twice, an alias of no anchor, a merge of no map, too deep, an alias bomb.
  assert.equal(said(yamlToJson("a: [1, 2\nb: 3\n")), "这个 YAML 有语法错误（第 2 行），没有转换");
  assert.match(said(yamlToJson("a:\n  - 1\n b: 2\n")), /^这个 YAML 有语法错误（第 \d+ 行），没有转换$/);
  assert.equal(said(yamlToJson("a: 1\nb: 2\na: 3\n")), "有重复的键「a」，YAML 里的键不能重复，没有转换");
  assert.equal(said(yamlToJson("a: *nope\n")), "引用了没有定义的锚点「nope」，没有转换");
  assert.deepEqual(JSON.parse(yamlToJson("a: &x 1\nb:\n  <<: 5\nc:\n  <<: *x\nd:\n  <<: []\n").text), { a: 1, b: { "<<": 5 }, c: { "<<": 1 }, d: { "<<": [] } }, "a << that names no mapping is a key, as YAML 1.2 reads it");
  assert.equal(said(yamlToJson(`${"[".repeat(405)}${"]".repeat(405)}`)), "嵌套超过 400 层，没有转换");
  assert.equal(said(yamlToJson("a: &a [1]\nb: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]\n".concat(Array.from({ length: 7 }, (_, at) => `c${at}: &c${at} [${Array(10).fill(`*${at ? `c${at - 1}` : "b"}`).join(", ")}]\n`).join("")).concat("z: [*c6, *c6, *c6, *c6, *c6, *c6, *c6, *c6, *c6, *c6]\n"))), "别名展开以后太大，没有转换", "an alias bomb");
  assert.ok(!yamlToJson("a: [1, 2\n").text);
  // The tree it writes is the one read back (the check): nothing counted for what is plain.
  assert.equal(parseJson(yamlToJson("a: [1, 2, {b: c}]\n").text).value[0], "o");
  // Round trips: a YAML through a JSON and back is the same data; a JSON through a YAML and back is the same text, pretty.
  const json = '{\n  "a": 1,\n  "b": [\n    true,\n    null,\n    "x"\n  ],\n  "c": {\n    "d": 1.50\n  }\n}\n';
  assert.equal(yamlToJson(jsonToYaml(json).text).text, json);
  assert.deepEqual(parseAllDocuments(jsonToYaml(json).text)[0].toJS(), JSON.parse(json));
}

// ---------- the table's converters ----------
{
  assert.deepEqual(["csv>jsonl", "csv>xlsx", "jsonl>csv", "json>yaml", "yaml>json"].filter((key) => !CONVERTERS[key]), [], "a converter of each");
  for (const key of ["csv>jsonl", "jsonl>csv", "json>yaml", "yaml>json"]) assert.equal(CONVERTERS[key].lossless, "check");
  const run = (type, payload) => convertInWorker(payload);
  const converted = await convertDocument({ from: "json", to: "yaml", text: '{"a":[1,2],"a":3}', file: "/x/a.json", stem: "a", root: "/x", run });
  assert.deepEqual([converted.text, converted.lossless, converted.losses.map((each) => told(each))], ["a: 3\n", false, ["重复的键 1 处（只留下最后一个的值）"]]);
  const refused = await convertDocument({ from: "yaml", to: "json", text: "a: [", file: "/x/a.yaml", stem: "a", root: "/x", run });
  assert.deepEqual(Object.keys(refused), ["unreadable"], "an unreadable source answers its words alone");
  const chosen = await convertDocument({ from: "csv", to: "jsonl", text: "a;b\n1;2\n", file: "/x/a.csv", stem: "a", root: "/x", dialect: { delimiter: ";", quote: '"', header: true }, run });
  assert.deepEqual([chosen.text, chosen.lossless], ['{"a":"1","b":"2"}\n', true]);
}

// ---------- in a folder: the lifecycle ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-convert-formats-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const quiet = { warn() {}, info() {} };
const files = sharedFileRegistry();
const states = (await import("../../src/server/document-states.mjs")).createDocumentStates();
const here = (type, payload) => convertInWorker(payload);
const opened = [];
async function folder(name, contents, lifecycle) {
  const root = path.join(temporary, name);
  for (const [relative, text] of Object.entries(contents)) await write(path.join(root, ...relative.split("/")), text);
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(temporary, `${name}-state`), watch: false, logger: quiet, lifecycle });
  await runtime.ready;
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  return { root, id, runtime, side: () => runtime.side(), idAt, read: (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8"), at: (relative) => path.join(root, ...relative.split("/")) };
}
const exists = (target) => fs.access(target).then(() => true, () => false);

try {
  const lifecycle = createDocumentLifecycle({ files, states, logger: quiet, convertRun: here });
  const a = await folder("data", {
    "人.csv": "名称,年龄\n张三,18\n李四,19\n",
    "半.csv": "a;b\n1;2\n",
    "表.jsonl": '{"a":1,"b":"x"}\n{"a":2,"b":"y"}\n',
    "纯.jsonl": '{"a":"1"}\n{"a":"2"}\n',
    "坏.jsonl": '{"a":1}\n{oops\n',
    "配置.json": '{"name":"x","list":[1,2]}\n',
    "旧.json": '{"a":1,\n',
    "服务.yaml": "name: x\nlist:\n  - 1\n  - 2\n",
    "注.yml": "# 说明\nname: x\n",
    "大.csv": `a,b\n${"一行,数据\n".repeat(300_000)}`,
    "gbk.csv": Buffer.from([0xc3, 0xfb, 0x2c, 0xc4, 0xea, 0x0a]),
  }, lifecycle);
  opened.push(a);
  const side = a.side();

  // A CSV into a JSONL, lossless: no question, the file beside it, the original in the bin, the record's format.
  {
    const done = await lifecycle.convert(side, { fileId: a.idAt("人.csv"), to: "jsonl" });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.ok(!done.ask, "lossless: no question");
    assert.deepEqual([done.made.relative, done.made.format, done.from.relative, done.lossless], ["人.jsonl", "jsonl", "人.csv", true]);
    assert.equal(await a.read("人.jsonl"), '{"名称":"张三","年龄":"18"}\n{"名称":"李四","年龄":"19"}\n');
    assert.ok(!(await exists(a.at("人.csv"))), "the original gone from the folder");
    assert.equal(files.get(done.made.id).format, "jsonl");
    assert.ok((await fs.readdir(process.env.GALLERY_SYSTEM_TRASH, { recursive: true })).some((name) => name.endsWith("人.csv")), "into the bin");
    // 撤销: the original back, the converted file gone.
    const undone = await lifecycle.unconvert(side, { undo: done.undo });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    assert.equal(await a.read("人.csv"), "名称,年龄\n张三,18\n李四,19\n");
    assert.ok(!(await exists(a.at("人.jsonl"))));
  }

  // The dialect the reader chose is what the CSV is read by (meta.json's csv, detected false): a semicolon file read as one of commas.
  {
    const id = a.idAt("半.csv");
    await write(states.for(id).meta, JSON.stringify({ version: 1, csv: { delimiter: ",", quote: '"', header: true, encoding: "utf-8", detected: false } }));
    const done = await lifecycle.convert(side, { fileId: id, to: "jsonl" });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(await a.read("半.jsonl"), '{"a;b":"1;2"}\n', "read by the reader's dialect, not the detected one");
  }

  // A JSONL into a CSV: strings alone lossless; numbers lossy, asked first (nothing done), done with the version asked about.
  {
    const lossless = await lifecycle.convert(side, { fileId: a.idAt("纯.jsonl"), to: "csv" });
    assert.deepEqual([lossless.ok, lossless.ask, lossless.lossless, lossless.made.relative], [true, undefined, true, "纯.csv"]);
    assert.equal(await a.read("纯.csv"), "a\n1\n2\n");
    const id = a.idAt("表.jsonl");
    const asked = await lifecycle.convert(side, { fileId: id, to: "csv" });
    assert.equal(asked.ask, "lossy");
    assert.deepEqual(inLanguage("zh", () => asked.losses.map(told)), ["数字 2 个（成为文字）"]);
    assert.ok(await exists(a.at("表.jsonl")) && !(await exists(a.at("表.csv"))), "nothing done while asked");
    const done = await lifecycle.convert(side, { fileId: id, to: "csv", confirm: asked.version });
    assert.equal(done.ok && !done.ask, true, JSON.stringify(done));
    assert.equal(await a.read("表.csv"), "a,b\n1,x\n2,y\n");
    assert.equal(done.lossless, false);
    assert.deepEqual(inLanguage("zh", () => done.losses.map(told)), ["数字 2 个（成为文字）"]);
  }

  // A JSON into a YAML, lossless; a YAML with a comment into a JSON asked first, its words said.
  {
    const done = await lifecycle.convert(side, { fileId: a.idAt("配置.json"), to: "yaml" });
    assert.deepEqual([done.ok, done.ask, done.lossless, done.made.relative, done.made.format], [true, undefined, true, "配置.yaml", "yaml"]);
    assert.equal(await a.read("配置.yaml"), "name: x\nlist:\n  - 1\n  - 2\n");
    const plain = await lifecycle.convert(side, { fileId: a.idAt("服务.yaml"), to: "json" });
    assert.deepEqual([plain.ok, plain.ask, plain.made.relative], [true, undefined, "服务.json"]);
    assert.equal(await a.read("服务.json"), '{\n  "name": "x",\n  "list": [\n    1,\n    2\n  ]\n}\n');
    const noted = await lifecycle.convert(side, { fileId: a.idAt("注.yml"), to: "json" });
    assert.deepEqual([noted.ask, inLanguage("zh", () => noted.losses.map(told))], ["lossy", ["注释 1 处"]]);
    assert.ok(await exists(a.at("注.yml")) && !(await exists(a.at("注.json"))), "nothing done while asked");
    const done2 = await lifecycle.convert(side, { fileId: a.idAt("注.yml"), to: "json", confirm: noted.version });
    assert.equal(done2.ok, true, JSON.stringify(done2));
    assert.deepEqual([done2.made.name, done2.made.format], ["注.json", "json"], "a .yml becomes a .json beside it");
    assert.equal(await a.read("注.json"), '{\n  "name": "x"\n}\n');
  }

  // Refused, said, nothing written: a source that is no file of its format (the line and why), a file past 2 MB, one that is not UTF-8.
  {
    const before = (await fs.readdir(a.root)).sort();
    const bad = await lifecycle.convert(side, { fileId: a.idAt("坏.jsonl"), to: "csv" });
    assert.deepEqual([bad.ok, bad.status, bad.reason, bad.message.message], [false, 409, "unreadable", "第 2 行不是合法的 JSON，没有转换"]);
    assert.deepEqual([bad.message.text, bad.message.values], ["第 {0} 行不是合法的 JSON，没有转换", [2]], "said(): the UI says it in its language");
    const old = await lifecycle.convert(side, { fileId: a.idAt("旧.json"), to: "yaml" });
    assert.deepEqual([old.ok, old.reason, old.message.message], [false, "unreadable", "这个 JSON 有语法错误（第 2 行），没有转换"]);
    const big = await lifecycle.convert(side, { fileId: a.idAt("大.csv"), to: "jsonl" });
    assert.deepEqual([big.ok, big.reason, big.message], [false, "locked", "这个文件超过 2 MB，转换要把整个文件读进来，所以不能转换"]);
    const gbk = await lifecycle.convert(side, { fileId: a.idAt("gbk.csv"), to: "jsonl" });
    assert.deepEqual([gbk.ok, gbk.reason, gbk.message], [false, "locked", "这个文件不是 UTF-8 编码，转换只读 UTF-8 的文字，所以不能转换"]);
    for (const [name, to] of [["坏.jsonl", "markdown"], ["旧.json", "csv"], ["大.csv", "yaml"]]) assert.equal((await lifecycle.convert(side, { fileId: a.idAt(name), to })).reason, "format", `${name} into ${to}: never out of its group`);
    assert.deepEqual((await fs.readdir(a.root)).sort(), before, "nothing written by any of them");
  }

  // The routes: the column lists a CSV, a JSONL, a JSON or a YAML past 2 MB `large` (no 转换为 › in its menu), a small one not; a convert
  // answers a lossy one's losses said, an unreadable one's reason said (409), and a lossless one's new file.
  {
    const TOKEN = "d".repeat(32);
    const root = path.join(temporary, "routes");
    await write(path.join(root, "大.jsonl"), `${'{"字":"一行数据"}\n'.repeat(130_000)}`);
    await write(path.join(root, "大.yaml"), `${"字: 一行数据\n".repeat(220_000)}`);
    await write(path.join(root, "表.csv"), "a,b\n1,2\n");
    await write(path.join(root, "数.jsonl"), '{"a":1}\n{"a":2}\n');
    await write(path.join(root, "坏.yaml"), "a: [1\n");
    await write(path.join(root, "好.json"), '{"a":[1,2]}\n');
    const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "routes-state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
    await runtime.ready;
    opened.push({ runtime });
    const http = await import("node:http");
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
      const listed = await fetch(`${origin}/__gallery/folder/tree?dir=`).then((response) => response.json());
      assert.deepEqual(listed.documents.filter((doc) => doc.large).map((doc) => doc.name).sort(), ["大.jsonl", "大.yaml"], "past 2 MB: listed read only");
      const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
      const refused = await post("/__gallery/folder/convert", { slug: idAt("坏.yaml"), to: "json" });
      assert.equal(refused.status, 409);
      assert.deepEqual([refused.body.ok, refused.body.reason, refused.body.message, refused.body.text, refused.body.values], [false, "unreadable", "这个 YAML 有语法错误（第 2 行），没有转换", "这个 YAML 有语法错误（第 {0} 行），没有转换", [2]], JSON.stringify(refused.body));
      const asked = await post("/__gallery/folder/convert", { slug: idAt("数.jsonl"), to: "csv" });
      assert.deepEqual([asked.status, asked.body.ask, asked.body.losses.map((loss) => loss.text), asked.body.losses.map((loss) => loss.values)], [200, "lossy", ["数字 {0} 个（成为文字）"], [[2]]], JSON.stringify(asked.body));
      assert.equal(typeof asked.body.version, "string");
      const done = await post("/__gallery/folder/convert", { slug: idAt("好.json"), to: "yaml" });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.deepEqual([done.body.doc.name, done.body.doc.format, done.body.lossless, typeof done.body.undo], ["好.yaml", "yaml", true, "string"]);
      const table = await post("/__gallery/folder/convert", { slug: idAt("表.csv"), to: "jsonl" });
      assert.deepEqual([table.status, table.body.doc?.name, table.body.doc?.format], [200, "表.jsonl", "jsonl"]);
      const undone = await post("/__gallery/folder/unconvert", { undo: table.body.undo });
      assert.equal(undone.status, 200, JSON.stringify(undone.body));
      assert.equal(undone.body.doc.name, "表.csv");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
} finally {
  for (const each of opened) await each.runtime.close?.();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
