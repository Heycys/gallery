// Usage: node tests/fixtures/formats/index.mjs [--write] [--readme] [--check]
//
// The formats corpus (MF-0 of the multi-format work): the small samples kept under samples/ (the files a
// text, log, JSON, YAML, lockfile, plain web page, CSV, JSONL or Markdown file has when it is awkward: a byte-order mark, every
// kind of line ending, a character beyond the BMP, another encoding, a key written twice, a number past 2^53, an alias bomb…), each
// with one sentence of what it tests, and the big ones a script makes (./generate.mjs: never in git). The write-back segments (the
// text surface, JSON, YAML, plain HTML, the data paste) hold themselves to it: tests/unit/format-corpus-kit.mjs counts, over it,
// the writes right, the refused and the silently damaged (the last must be none).
//
// A sample with `make` has its bytes made here (the committed file is checked against them: git must never change a byte of
// samples/, .gitattributes says `-text` for it, and a checkout that did would be told at once); one without is a file written by
// hand. `--write` makes the files of every `make`; `--readme` writes the table of README.md; `--check` reports what is out of step.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeText } from "../../../src/formats/csv/encode.mjs";
import { logLine, longLineOf } from "./generate.mjs";

export const FORMATS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLES_DIR = path.join(FORMATS_DIR, "samples");

// ---------- bytes ----------
const utf8 = (text) => Buffer.from(text, "utf8");
const BOM8 = Buffer.from([0xef, 0xbb, 0xbf]);
const withBom = (text) => Buffer.concat([BOM8, utf8(text)]);
const lines = (list, ending, final = true) => list.join(ending) + (final ? ending : "");
const u16le = (text, bom = true) => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(text, "utf16le")]);
const u16be = (text, bom = true) => Buffer.concat([bom ? Buffer.from([0xfe, 0xff]) : Buffer.alloc(0), Buffer.from(text, "utf16le").swap16()]);
const gb = (text) => {
  const bytes = encodeText(text, "gb18030");
  if (!bytes) throw new Error(`no GB18030 bytes for ${JSON.stringify(text)}`);
  return bytes;
};
const char = (code) => String.fromCharCode(code);
const BS = char(92); // a backslash, written out so that no editor's escape handling touches it

const PROSE = ["第一行：你好，世界。", "Second line: plain ASCII text.", "第三行：中英 mixed 文字 123。", "", "最后一段，没有多余的东西。"];

/**
 * @typedef {object} Sample
 * @property {string} id          the path under samples/ (always with "/")
 * @property {string} file        the same
 * @property {string} format      the format it is a file of: txt, log, json, yaml, lock, html, csv, jsonl, md (resource: a file a page uses, no format of its own)
 * @property {readonly string[]} traits   what is awkward about it (the vocabulary below), for choosing samples
 * @property {string} note        one sentence: what it tests
 * @property {(() => Buffer) | null} make   its bytes made here; null: a file written by hand
 */
export const TRAITS = Object.freeze({
  bom: "starts with a byte-order mark",
  lf: "line endings are LF",
  crlf: "line endings are CRLF",
  cr: "line endings are a lone CR",
  "mixed-eol": "LF, CRLF and CR in one file",
  "no-final-newline": "the last line is not ended",
  astral: "characters beyond the BMP (a surrogate pair in UTF-16)",
  "non-utf8": "not UTF-8 (strict decoding fails or the file says another charset)",
  utf16: "UTF-16",
  gb18030: "GB18030",
  nul: "NUL bytes",
  empty: "no bytes, or only a mark",
  "long-line": "a line of more than 100 KB",
  invalid: "does not parse as its format (a syntax error)",
  "duplicate-keys": "a key written twice",
  "big-number": "a number a double cannot hold as written",
  "negative-zero": "-0",
  escapes: "escape sequences and characters that need them",
  deep: "nested at, or past, the reader's depth limit (src/shared/json-tree.mjs DEPTH_MOST)",
  "multi-document": "more than one document in the file",
  alias: "YAML anchors and aliases",
  "alias-bomb": "aliases that expand to far more than the file's size",
  lockfile: "a lockfile the sidebar skips (D8)",
  marker: "a workspace marker the sidebar skips (D8)",
  parser: "the HTML parser mends it (the source is not the tree)",
  active: "scripts, handlers, refresh, base: what an editing projection removes",
  sibling: "has files beside it it uses",
  tabs: "tab characters (indent or in data)",
  ragged: "rows of different lengths",
  quoted: "quoted fields holding commas, quotes and line breaks",
});

/** @type {Sample[]} */
const SAMPLE_LIST = [];
const add = (file, format, traits, note, make = null) => SAMPLE_LIST.push(Object.freeze({ id: file, file, format, traits: Object.freeze(traits), note, make }));

// ---------- TXT ----------
add("text/lf.txt", "txt", ["lf"], "The control: LF lines, a final newline, Chinese and ASCII, a blank line.", () => utf8(lines(PROSE, "\n")));
add("text/utf8-bom.txt", "txt", ["bom", "lf"], "A UTF-8 byte-order mark that an edit anywhere (and one at the very start) must keep.", () => withBom(lines(PROSE, "\n")));
add("text/crlf.txt", "txt", ["crlf"], "CRLF everywhere with a final CRLF: an edit's own new line must be CRLF too, a CRLF pair never split.", () => utf8(lines(PROSE, "\r\n")));
add("text/mixed-eol.txt", "txt", ["mixed-eol"], "LF, CRLF and a lone CR in turn: every line ending of the file stays what it was; a new line takes its neighbour's.", () => utf8("LF line\nCRLF line\r\nlone CR line\rLF again\nCRLF again\r\nlast line, CRLF\r\n"));
add("text/lone-cr.txt", "txt", ["cr"], "Only lone CRs (old Mac line ends): CM6 reads them as line breaks, the file must keep them as CR.", () => utf8("a\rb 第二行\rc\r"));
add("text/no-final-newline.txt", "txt", ["lf", "no-final-newline"], "The last line is not ended: saving must not add a newline, and typing at its end must not add one either.", () => utf8(lines(PROSE, "\n", false)));
add("text/astral.txt", "txt", ["astral"], "An emoji, CJK extension B, math script, a flag, a ZWJ family and a combining accent: a place in UTF-16 units is never inside a pair, and byte offsets count 4 bytes for it.", () => utf8("😀 emoji\n𠮷野家（CJK 扩展 B）\n𝒜𝓁𝑔𝑒𝑏𝓇𝒶 math script\n🇨🇳 flag, two regional indicators\n👨‍👩‍👧 family, a ZWJ sequence\ne" + char(0x301) + " an e and a combining accent\n"));
add("text/gb18030.txt", "txt", ["non-utf8", "gb18030", "crlf"], "GB18030 bytes (two-byte Chinese and a four-byte U+0080 and U+10000), CRLF: not UTF-8, so shown by guess and only read (D4).", () => Buffer.concat([gb(lines(PROSE, "\r\n")), gb("四字节："), Buffer.from([0x81, 0x30, 0x81, 0x30, 0x90, 0x30, 0x81, 0x30]), gb("\r\n")]));
add("text/utf16le-bom.txt", "txt", ["utf16", "bom", "crlf", "astral"], "UTF-16 LE with its mark (FF FE), CRLF and an emoji: recognized by the mark, shown, only read (D4).", () => u16le(lines([...PROSE, "😀 a pair"], "\r\n")));
add("text/utf16be-bom.txt", "txt", ["utf16", "bom", "lf"], "UTF-16 BE with its mark (FE FF): recognized by the mark, shown, only read (D4).", () => u16be(lines(PROSE, "\n")));
add("text/utf16le-nobom.txt", "txt", ["utf16", "non-utf8", "nul"], "UTF-16 LE with no mark (NULs between ASCII): not recognized as UTF-16, never decoded as UTF-8 text; how it is shown is pinned by whoever reads it.", () => u16le("plain ASCII in UTF-16\r\nsecond line\r\n", false));
add("text/latin1.txt", "txt", ["non-utf8"], "Windows-1252 bytes (an e-acute is E9): invalid UTF-8 and invalid GB18030; neither guess decodes it.", () => Buffer.from("caf" + char(0xe9) + " cr" + char(0xe8) + "me br" + char(0xfb) + "l" + char(0xe9) + "e\nna" + char(0xef) + "ve\n", "latin1"));
add("text/truncated-utf8.txt", "txt", ["non-utf8", "no-final-newline"], "UTF-8 cut in the middle of a character (a file being written): a strict read says it is not UTF-8, it is never repaired into a replacement character.", () => utf8("an unfinished line: 你好").subarray(0, -1));
add("text/nul-bytes.txt", "txt", ["nul", "lf"], "NUL bytes in the middle of lines: a binary file under a text name; read and written back byte for byte, or only shown.", () => Buffer.from("binary" + char(0) + "with" + char(0) + "nuls\nsecond line\n", "latin1"));
add("text/empty.txt", "txt", ["empty"], "No bytes at all: opens, shows, and the first typed character is the whole file.", () => Buffer.alloc(0));
add("text/only-bom.txt", "txt", ["empty", "bom"], "Only a UTF-8 mark: an empty text that still starts with its mark after an edit.", () => BOM8);
add("text/unicode-oddities.txt", "txt", ["escapes", "tabs", "lf"], "Tab, trailing spaces, form feed, vertical tab, NEL, U+2028, U+2029, NBSP, zero-width space, ZWJ, LRM, RLO, a U+FEFF inside the text and a U+FFFD that is really in the file: none is lost, normalized or taken for a line end.", () => utf8(["tab" + "\t" + "separated" + "\t" + "words", "trailing spaces   ", "form feed:" + char(0x0c) + "|", "vertical tab:" + char(0x0b) + "|", "NEL:" + char(0x85) + "|", "line separator:" + char(0x2028) + "|", "paragraph separator:" + char(0x2029) + "|", "nbsp:" + char(0xa0) + "|", "zero-width space:" + char(0x200b) + "|", "zero-width joiner:" + char(0x200d) + "|", "left-to-right mark:" + char(0x200e) + "|", "right-to-left override:" + char(0x202e) + "|", "a BOM inside:" + char(0xfeff) + "|", "a real replacement character:" + char(0xfffd) + "|"].join("\n") + "\n"));

// ---------- LOG ----------
add("log/app.log", "log", ["lf"], "A small ordinary log of 30 lines (the generated one's line shape): read, searched, followed.", () => utf8(Array.from({ length: 30 }, (_, at) => logLine(at)).join("\n") + "\n"));
add("log/ansi-progress.log", "log", ["escapes", "cr", "mixed-eol"], "ANSI colour codes and a progress bar rewritten with lone CRs: the escapes are shown or kept as they are, the CRs are not new lines of a CRLF.", () => utf8([char(27) + "[32mOK" + char(27) + "[0m step one", "downloading 10%\rdownloading 40%\rdownloading 100%", char(27) + "[31mFAILED" + char(27) + "[0m step two: 失败", "done"].join("\n") + "\n"));
add("log/long-line.log", "log", ["long-line", "astral", "lf"], "Three lines, one of 120,000 bytes (past 100 KB: the whole file drops a tier), two more; an emoji's two halves are the 10,000th and 10,001st units of the long line, where a display cut of 10,000 units would split it.", () => utf8([logLine(0), logLine(1), logLine(2), longLineOf(120000), logLine(3), logLine(4)].join("\n") + "\n"));
add("log/crlf-partial.log", "log", ["crlf", "no-final-newline"], "A Windows service log in CRLF whose last line is half written (no line end yet): the tail a follower shows is the last whole line; a write at its end keeps CRLF.", () => utf8([logLine(0), logLine(1), logLine(2)].join("\r\n") + "\r\n" + logLine(3).slice(0, 60)));

// ---------- JSON ----------
add("json/duplicate-keys.json", "json", ["duplicate-keys"], "A key written twice (also in a nested object and in an object inside an array): JSON.parse keeps the last, the tree must show both and write the one it was asked to.", () => utf8('{"a":1,"a":2,"nested":{"c":1,"c":2,"c":3},"list":[{"k":1,"k":null}]}\n'));
add("json/numbers-as-written.json", "json", ["big-number"], "Numbers past 2^53, with trailing zeros, exponents, 1e400 (Infinity in a double) and 5e-324: their text as written, never rounded by an edit elsewhere.", () => utf8(lines(["[", "  12345678901234567890,", "  -9007199254740993,", "  1.50,", "  1e5,", "  1E+2,", "  0.1000000000000000055511151231257827,", "  123456789012345678901234567890.5,", "  5e-324,", "  1.7976931348623157e308,", "  1e400", "]"], "\n")));
add("json/negative-zero.json", "json", ["negative-zero"], "-0, -0.0 and -0e0 beside 0: a double reads -0 back as 0; the text must stay.", () => utf8('{"a":-0,"b":-0.0,"c":0,"d":-0e0,"e":[-0]}\n'));
add("json/escapes.json", "json", ["escapes", "astral"], "Escapes of every kind: a unicode escape, a surrogate pair, a lone surrogate, an escaped slash, controls, raw non-ASCII, U+2028, a NUL and an escaped key: a string edited keeps the escapes of the ones it did not touch.", () => utf8(`{"ascii":"${BS}u0041${BS}u0042","pair":"${BS}ud83d${BS}ude00","lone":"${BS}ud800","slash":"${BS}/path${BS}/x","controls":"a${BS}tb${BS}nc${BS}${BS}d${BS}"e","raw":"中文 raw ✓ 😀","separators":"${BS}u2028${BS}u2029","nul":"${BS}u0000","key${BS}u0020with escape":1}\n`));
add("json/deep-at-limit.json", "json", ["deep"], "401 arrays inside one another: the deepest the reader takes (DEPTH_MOST 400 levels under the root).", () => utf8("[".repeat(401) + "]".repeat(401) + "\n"));
add("json/deep-over-limit.json", "json", ["deep", "invalid"], "402 nested arrays: valid JSON that the reader refuses for its depth, told apart from a syntax error.", () => utf8("[".repeat(402) + "]".repeat(402) + "\n"));
add("json/crlf-bom-pretty.json", "json", ["bom", "crlf"], "A mark and CRLF with 2-space indent (a Windows tool's output): a scalar rewritten keeps the mark, the CRLFs and the layout.", () => withBom(lines(["{", '  "name": "示例",', '  "version": 3,', '  "tags": ["a", "b"],', '  "nested": {', '    "ok": true,', '    "none": null', "  }", "}"], "\r\n")));
add("json/tab-indented.json", "json", ["tabs", "lf"], "Tab indent and a final newline: a rewritten scalar keeps the tabs.", () => utf8(lines(["{", '\t"list": [', "\t\t1,", "\t\t2.50,", '\t\t"three"', "\t],", '\t"flag": false', "}"], "\n")));
add("json/minified-one-line.json", "json", ["no-final-newline"], "Minified on one line with no final newline: a scalar's range is a few characters of a long line.", () => utf8('{"a":[1,2,3,{"b":"x","c":[true,false,null]}],"d":"中文","e":1.5e3}'));
add("json/root-scalar.json", "json", ["lf"], "A root that is a number: no container to page, a scalar edit is the whole value.", () => utf8("42\n"));
add("json/root-string.json", "json", ["lf"], "A root that is a string: the same, with escapes to keep.", () => utf8(`"just ${BS}"a${BS}" string ${BS}u4e2d"\n`));
add("json/empty-containers.json", "json", ["lf"], "Empty objects, arrays and strings, nested: nothing to page, nothing to edit but to add.", () => utf8('{"a":{},"b":[],"c":"","d":[[],[{}]]}\n'));
add("json/invalid-trailing-comma.json", "json", ["invalid"], "A comma before a closing bracket: a syntax error at a known place, the text view opens it for repair.", () => utf8('{"a":1,"b":[1,2,],}\n'));
add("json/invalid-truncated.json", "json", ["invalid", "no-final-newline"], "Cut off in the middle of a value (a download that stopped): ends before its value does.", () => utf8('{"items":[{"id":1},{"id":2},{"id":'));
add("json/invalid-comments.json", "json", ["invalid"], "JSON with // and /* */ comments and a trailing comma (a tsconfig's JSONC): not JSON, common, opened as text for repair.", () => utf8(lines(["{", "  // compiler options", '  "compilerOptions": { "strict": true, /* on */ "target": "es2022", },', "}"], "\n")));
add("json/invalid-single-quotes.json", "json", ["invalid"], "Single-quoted strings and keys: a Python repr, not JSON.", () => utf8("{'a': 'b', 'c': [1, 2]}\n"));

// ---------- YAML ----------
add("yaml/multi-document.yaml", "yaml", ["multi-document", "lf"], "A %YAML directive, three documents, an end marker (...) and a comment before the third: an outline per document.", null);
add("yaml/anchors-aliases.yaml", "yaml", ["alias", "lf"], "Anchors, aliases and a merge key (<<): shown as references, never expanded in the outline.", null);
add("yaml/alias-bomb.yaml", "yaml", ["alias", "alias-bomb", "lf"], "Nine levels of arrays of nine aliases of the one before (about 387 million leaves in 414 bytes): parses in milliseconds, toJS() refuses it; the outline must not expand it.", () => {
  const names = "abcdefghi";
  const out = [`a: &a [${Array(9).fill('"lol"').join(", ")}]`];
  for (let at = 1; at < names.length; at++) out.push(`${names[at]}: &${names[at]} [${Array(9).fill("*" + names[at - 1]).join(", ")}]`);
  return utf8(out.join("\n") + "\n");
});
add("yaml/crlf-bom.yml", "yaml", ["bom", "crlf"], "A .yml with a mark, CRLF and comments (a Windows editor's): both kept by an edit; the other extension.", () => withBom(lines(["# settings", "name: 示例", "enabled: true", "items:", "  - one   # trailing comment", "  - two"], "\r\n")));
add("yaml/block-scalars-and-quoting.yaml", "yaml", ["escapes", "lf"], "Literal, folded, strip and keep block scalars, escapes in double quotes, 1.1-style booleans and numbers, a date, a plain multi-line scalar and a complex key: an edit of one value keeps the rest as written.", () => utf8(lines([
  "literal: |", "  line one", "  line two", "folded: >", "  folded text", "  continues here", "", "strip: |-", "  no trailing newline", "keep: |+", "  keeps trailing newlines", "", "",
  `double: "tab${BS}there ${BS}"quoted${BS}" ${BS}u00e9 ${BS}u4e2d"`, "single: 'it''s'", "plain: yes", "bool_like: [yes, no, on, off, y, n, true, false, null, ~]",
  `number_like: [0o14, 0x1F, 1_000, 1e3, .inf, -.inf, .nan, 012, 0.5, "0.5"]`, "date: 2026-12-10", "timestamp: 2026-12-10T08:30:00Z", "multiline plain: this is a", "  plain scalar over two lines", "? complex key", ": complex value",
], "\n")));
add("yaml/invalid-indent.yaml", "yaml", ["invalid"], "A mapping item that does not start at its siblings' column: BAD_INDENT at line 3, column 1 (the library's report, 1-based).", () => utf8("a:\n  b: 1\n c: 2\n"));
add("yaml/invalid-tab.yaml", "yaml", ["invalid", "tabs"], "A tab as indentation: TAB_AS_INDENT at line 2, column 1.", () => utf8("key:\n\t- a\n"));
add("yaml/duplicate-keys.yaml", "yaml", ["duplicate-keys", "invalid"], "A key written twice at the top: DUPLICATE_KEY at line 3 (the default options refuse it); a viewer that is stricter or looser than the writer's must say which.", () => utf8("a: 1\nb: 2\na: 3\n"));
add("yaml/comments-only.yaml", "yaml", ["empty"], "Only comments and blank lines: a document with no content, no outline, an edit adds the first line.", () => utf8("# nothing here yet\n\n# but a note\n"));
add("yaml/github-actions.yaml", "yaml", ["lf"], "A realistic CI file (jobs, steps, a matrix, a multi-line run, expressions in ${{ }}): the ordinary case.", null);
// MF-8's (the YAML page edits): comments where an edit must leave them, LF and CRLF in one file; a mark, CRLF and two documents
// of a manifest's shape; flow collections, tags and characters beyond the BMP with no final newline.
add("yaml/comments-mixed-eol.yaml", "yaml", ["mixed-eol", "lf", "crlf"], "Comments on their own lines, after values, between items and indented deeper than their keys, a sequence indented less than its key, LF and CRLF lines in turn: an edit keeps every comment, indent and line end it did not touch.", () => utf8([
  "# 服务配置（注释要留着）\n", "service:   # 行尾注释\r\n", "  name: checkout\n", "  # 缩进更深的注释\r\n", "  ports:\n", "  - 8080   # 不缩进的列表\r\n", "  # 两项之间的注释\n", "  - 8443\r\n",
  "\n", "    # 比键缩进还深的注释\n", "env:\r\n", "  LOG_LEVEL: info\n", "  EMPTY:\r\n", "  QUOTED: \"a # not a comment\"\n", "# 结尾的注释\r\n",
].join("")));
add("yaml/manifest-bom-crlf.yaml", "yaml", ["multi-document", "bom", "crlf", "astral"], "A mark, CRLF and two documents of a Kubernetes manifest (a sequence of maps at its key's indent, labels with an emoji, a block scalar, quoted numbers): an edit in the second document keeps the first byte for byte, the mark and every CRLF.", () => withBom(lines([
  "apiVersion: v1", "kind: ConfigMap", "metadata:", "  name: 配置", "  labels:", "    app: \"web 🚀\"", "data:", "  config.yaml: |", "    port: 8080", "    debug: false", "---",
  "apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: web", "spec:", "  replicas: 3", "  template:", "    spec:", "      containers:", "      - name: web", "        image: \"nginx:1.27\"", "        ports:", "        - containerPort: 80", "        env:", "        - name: TZ", "          value: 'Asia/Shanghai'", "        - name: VERSION", "          value: \"1.0\"",
], "\r\n")));
add("yaml/flow-tags-astral.yaml", "yaml", ["astral", "escapes", "no-final-newline", "lf"], "Flow maps and sequences over lines, tags (!!str, !!binary, a custom !Ref), a single-quoted '' escape, an emoji key, empty and ~ values, a key of CJK extension B and no final newline: an edit at the very end adds no newline, a place is never inside a pair.", () => utf8(lines([
  "flow_map: {a: 1, b: [x, y], c: {d: e}}", "flow_seq: [", "  one,", "  \"two, with comma\",", "  {three: 3}", "]", "tagged: !!str 123", "binary: !!binary aGVsbG8=", "ref: !Ref MyBucket",
  "quote: 'it''s 😀'", "\"😀 key\": emoji", "𠮷: CJK 扩展 B", "empty:", "tilde: ~", "last: no newline after me",
], "\n", false)));

// ---------- lockfiles and workspace markers (D8: never listed) ----------
add("lock/package-lock.json", "lock", ["lockfile"], "An npm lockfile (v3): skipped by the sidebar's scan by name, not shown by any switch.", null);
add("lock/npm-shrinkwrap.json", "lock", ["lockfile"], "npm-shrinkwrap.json: the same, under its other name.", null);
add("lock/pnpm-lock.yaml", "lock", ["lockfile"], "A pnpm lockfile (v9): skipped by name.", null);
add("lock/gallery.json", "lock", ["marker"], "A workspace marker (gallery.json at a folder's root): skipped at the root, listed nowhere; the corpus keeps it as a file named exactly so.", () => utf8('{\n  "gallery": "workspace",\n  "version": 1\n}\n'));

// ---------- plain web pages (formats/web-html) ----------
add("web/dashboard/sales-dashboard.html", "html", ["sibling"], "Copied from a demo folder (a plain page: a module script, a fetch of data.json, a style, a try at the network): the page the sandbox shows as it is.", null);
add("web/dashboard/data.json", "json", ["sibling"], "The page's data, fetched by chart.js: a JSON that a page uses is a resource, listed or not.", null);
add("web/dashboard/style.css", "resource", ["sibling"], "The page's stylesheet (not a document: never listed).", null);
add("web/dashboard/chart.js", "resource", ["sibling", "active"], "The page's module script: runs in the live preview, never in an editing projection.", null);
add("web/entities-inline.html", "html", ["parser"], "Entities (&amp; &lt; &nbsp; a numeric one), text split by inline tags, a title with entities: a text node's source range is not its decoded text; an edit that touches an entity is refused.", null);
add("web/parser-fixups.html", "html", ["parser"], "Unclosed p and li, a table with no tbody and text foster-parented out of it, misnested b and i, a p inside a p: nodes the parser made that are nowhere in the source.", null);
add("web/template-noscript.html", "html", ["parser"], "template, noscript, textarea, pre with a leading newline, svg text, an iframe srcdoc, a JSON data block and a style: text nodes an edit must not take for page text.", null);
add("web/active-content.html", "html", ["active"], "Inline scripts holding </p> and <!-- , on* handlers, a javascript: link, a meta refresh, a base, an object and an embed: what the editing projection removes.", null);
add("web/crlf-bom.html", "html", ["bom", "crlf"], "A mark and CRLF in a small page: a text node's replacement keeps both.", () => withBom(lines(["<!doctype html>", '<html lang="zh-CN">', "<head>", '<meta charset="utf-8">', "<title>CRLF 页面</title>", "</head>", "<body>", "<h1>标题</h1>", "<p>第一段。</p>", "<p>第二段，带 <b>粗体</b> 字。</p>", "</body>", "</html>"], "\r\n")));
add("web/gbk-meta.html", "html", ["non-utf8", "gb18030"], "A page that says charset gbk and is GBK bytes: not UTF-8, so no edit may be written as UTF-8 into it (only read, or refused).", () => Buffer.concat([Buffer.from('<!doctype html>\n<html>\n<head>\n<meta charset="gbk">\n<title>', "latin1"), gb("中文标题"), Buffer.from("</title>\n</head>\n<body>\n<p>", "latin1"), gb("这一段是 GBK 编码的。"), Buffer.from("</p>\n</body>\n</html>\n", "latin1")]));
add("web/duplicate-attrs-and-case.html", "html", ["parser"], "Upper-case tags and names, unquoted attributes, a duplicated attribute (the second is dropped by the parser), a self-closed br and a void img: the source differs from the serialized tree everywhere.", null);
add("web/fragment-no-head.html", "html", ["parser"], "No doctype, html, head or body and no title: the parser invents them; an edit's source range is the fragment's own.", null);

// ---------- CSV ----------
add("csv/bom-crlf.csv", "csv", ["bom", "crlf"], "What Excel writes: a mark, CRLF, a quoted comma: a cell edited keeps the mark and the CRLFs.", () => withBom(lines(["订单,城市,金额,备注", '1,上海,100.5,"发票, 抬头"', "2,北京,200,", "3,广州,300.25,ok"], "\r\n")));
add("csv/mixed-eol.csv", "csv", ["mixed-eol"], "Rows ended by LF, CRLF and a lone CR in turn.", () => utf8("a,b,c\n1,2,3\r\n4,5,6\r7,8,9\n"));
add("csv/quoted-multiline.csv", "csv", ["quoted", "crlf"], "A quoted field holding a CRLF, a doubled quote and a comma: a row is more than a line.", () => utf8(lines(["id,note", '1,"two' + "\r\n" + 'lines"', '2,"He said ""yes"", then left"', "3,plain"], "\r\n")));
add("csv/no-final-newline.csv", "csv", ["no-final-newline", "lf"], "The last row is not ended: an appended row first needs the line end.", () => utf8("a,b\n1,2\n3,4"));
add("csv/gb18030.csv", "csv", ["non-utf8", "gb18030", "crlf"], "A Chinese Excel's GB18030 CSV: edited in its own encoding, a character it cannot hold refused.", () => gb(lines(["订单,城市,金额", "1,上海,100", "2,北京,200"], "\r\n")));
add("csv/utf16le-bom.csv", "csv", ["utf16", "bom", "crlf"], "UTF-16 LE with its mark (Excel's 'Unicode text'): edited in UTF-16.", () => u16le(lines(["订单,城市", "1,上海", "2,北京"], "\r\n")));
add("csv/ragged.csv", "csv", ["ragged", "lf"], "Rows of two, four and three fields under a header of three: a short row's missing cells are written when one is edited, a long row's extra ones kept.", () => utf8("a,b,c\n1,2\n1,2,3,4\n1,2,3\n"));

// ---------- JSONL ----------
add("jsonl/crlf-bom.jsonl", "jsonl", ["bom", "crlf"], "A mark and CRLF: a value edited keeps both.", () => withBom(lines(['{"id":1,"name":"张三"}', '{"id":2,"name":"李四","tags":["a","b"]}', '{"id":3,"name":"王五"}'], "\r\n")));
add("jsonl/bad-lines.jsonl", "jsonl", ["invalid", "duplicate-keys", "big-number", "lf"], "A bad line, a blank line, a key written twice and a number past 2^53 among good ones: each shown as it is.", () => utf8(lines(['{"id":1,"big":12345678901234567890}', "{bad json, 原样显示", "", '{"id":2,"k":"first","k":"second"}', '{"id":3}'], "\n")));
add("jsonl/no-final-newline.jsonl", "jsonl", ["no-final-newline", "lf"], "The last record is not ended: a record appended first needs the line end.", () => utf8('{"id":1}\n{"id":2}'));

// ---------- Markdown (more line-ending cases than tests/fixtures/markdown/crlf-bom.md) ----------
const MARKDOWN = ["# 标题", "", "一段文字，带 **粗体** 和 `code`。", "", "- 项目一", "- 项目二", "", "| 列 A | 列 B |", "| --- | --- |", "| 1 | 2 |"];
add("md/mixed-eol.md", "md", ["mixed-eol"], "LF, CRLF and CR lines in one document: an edit keeps every other line's ending.", () => utf8(MARKDOWN.map((line, at) => line + ["\n", "\r\n", "\r"][at % 3]).join("")));
add("md/lone-cr.md", "md", ["cr"], "Only lone CRs: the engine's line scan and the writer both meet them.", () => utf8(lines(MARKDOWN, "\r")));
add("md/crlf-no-final-newline.md", "md", ["crlf", "no-final-newline"], "CRLF and the last line not ended.", () => utf8(lines(MARKDOWN, "\r\n", false)));
add("md/bom-astral.md", "md", ["bom", "astral", "lf"], "A mark and a paragraph with emoji and CJK extension B: offsets count in UTF-16 units and bytes of four.", () => withBom("# 😀 标题\n\n𠮷野家的 **粗体** 😀\n"));

/** Every small sample, in the order of the list above. */
export const SAMPLES = Object.freeze(SAMPLE_LIST);

/** The sample with path `id`, or undefined. */
export const sampleOf = (id) => SAMPLES.find((each) => each.id === id);

/** The committed bytes of a sample (a Buffer). */
export const readSample = (sample) => fs.readFileSync(path.join(SAMPLES_DIR, ...(typeof sample === "string" ? sample : sample.file).split("/")));

/** The bytes a sample is meant to have: `make()`'s (a hand-written one: the file's own). */
export const intendedBytes = (sample) => (sample.make ? sample.make() : readSample(sample));

/** The samples of format `format` (a string or a list of them). */
export const samplesOf = (format) => SAMPLES.filter((each) => (Array.isArray(format) ? format.includes(each.format) : each.format === format));

/** The samples that have trait `trait` (a key of TRAITS). */
export const samplesWith = (trait) => SAMPLES.filter((each) => each.traits.includes(trait));

/**
 * Copies the samples (all, or those `pick` keeps) into `directory`, each under its own path (web/dashboard/ keeps its siblings
 * beside it), the bytes as they are; the list of the files made (paths relative to `directory`). For a test that wants a folder
 * of them to register.
 */
export function materialize(directory, pick = () => true) {
  const made = [];
  for (const sample of SAMPLES.filter(pick)) {
    const file = path.join(directory, ...sample.file.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, readSample(sample));
    made.push(sample.file);
  }
  return made;
}

// ---------- README.md's table ----------
const START = "<!-- samples:start -->";
const END = "<!-- samples:end -->";
const cell = (text) => text.replace(/\|/g, "\\|");

/** The table README.md holds between its two marks: one row per sample (file, format, traits, what it tests). */
export function readmeTable() {
  const rows = SAMPLES.map((each) => `| \`${each.file}\` | ${each.format} | ${each.traits.join(", ")} | ${cell(each.note)} |`);
  return ["| File (under samples/) | Format | Traits | What it tests |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

/** README.md with its table made anew. */
export function readmeWithTable(text) {
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  if (from === -1 || to === -1 || to < from) throw new Error(`README.md needs ${START} and ${END} around the table`);
  return `${text.slice(0, from + START.length)}\n${readmeTable()}\n${text.slice(to)}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const readme = path.join(FORMATS_DIR, "README.md");
  if (args.includes("--write")) {
    for (const sample of SAMPLES.filter((each) => each.make)) {
      const file = path.join(SAMPLES_DIR, ...sample.file.split("/"));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, sample.make());
    }
    console.log(`${SAMPLES.filter((each) => each.make).length} samples made under samples/`);
  }
  if (args.includes("--readme")) {
    fs.writeFileSync(readme, readmeWithTable(fs.readFileSync(readme, "utf8")));
    console.log("README.md's table written");
  }
  if (args.includes("--check") || args.length === 0) {
    const problems = [];
    for (const sample of SAMPLES) {
      if (!fs.existsSync(path.join(SAMPLES_DIR, ...sample.file.split("/")))) problems.push(`${sample.file}: no file`);
      else if (sample.make && !sample.make().equals(readSample(sample))) problems.push(`${sample.file}: the bytes are not what make() says (node tests/fixtures/formats/index.mjs --write)`);
    }
    if (fs.readFileSync(readme, "utf8") !== readmeWithTable(fs.readFileSync(readme, "utf8"))) problems.push("README.md's table is out of date (--readme)");
    console.log(problems.length ? problems.join("\n") : `${SAMPLES.length} samples, all as intended`);
    process.exitCode = problems.length ? 1 : 0;
  }
}
