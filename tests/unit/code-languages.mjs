import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { StreamLanguage, StringStream, ensureSyntaxTree } from "@codemirror/language";
import { insertNewlineAndIndent, toggleComment } from "@codemirror/commands";
import { calm } from "../../src/editor/surface/legacy.mjs";
import { FORMATS, formatById, formatOf, languageOf } from "../../src/shared/format-rows.mjs";
import { TEXT_LANGUAGE_NAMES } from "../../src/shared/surface-languages.mjs";

// The languages of the code files (docs/folders.md "Code files", "Its colours"): CodeMirror's legacy modes of Go, Rust, Java, C, C++,
// C#, Kotlin, Swift, Ruby, TOML, PowerShell, Lua, R, Perl, Groovy (Gradle) and INI, each in a module of its own
// (src/editor/surface/lang-<name>.mjs), made calm by src/editor/surface/legacy.mjs. Held here, as tests/unit/latex-files.mjs holds
// TeX's: the tokens of each mode (what CodeMirror's own `StringStream` reads), read as the surface reads them:
//   - a keyword, a string, a comment and a number of each a style the surface's HIGHLIGHT colours (src/editor/surface/index.mjs:
//     keyword, string, comment, number: the theme's colours, `--tv-token-*`); which the browser draws is tests/browser/scenarios/
//     folder-code.mjs's `folderCodeColors`;
//   - none called an error (the red of a mode that takes a stray character for a mistake), whatever the text: `calm` as such, and
//     each mode over text it was not made for;
//   - no word the page's CodeMirror does not know (it warns "Unknown highlighting tag" once, in the page's console);
//   - Ctrl+/ (the surface's Mod-/ is CodeMirror's toggleComment) writing the language's comment: // # -- or ;
//   - Enter (insertNewlineAndIndent, CodeMirror's own keys) keeping the line's own indentation, never the mode's (CodeMirror's unit of two
//     spaces would write two inside a file of four);
//   - the rows: every extension and whole name of the code row has a language or is of the few that are plain on purpose (a table
//     here: one added later with no colour fails until it is said), every language of the surface is some row's, `languageOf` reads
//     a dot name (.editorconfig) whole;
//   - the extensions H2 `code-ext-more` added (.cc .cxx .hh .hxx, .kts, .psd1, .pm, .groovy, .properties, .rake .gemspec and the whole
//     names Gemfile and Rakefile): each read as the language it shares with an extension already there, and a sample of it coloured by that
//     language's mode, no error.

const SAMPLES = {
  go: String.raw`package main

import "fmt"

// Greeter says hello
type Greeter struct {
	Name string
}

func (g *Greeter) Hello(n int) string {
	if n > 3 {
		return fmt.Sprintf("hi %s", g.Name)
	}
	/* block */
	var x = 0x1F + 3.5
	return ${"`"}raw${"`"}
}`,
  rust: String.raw`use std::io;

// comment
#[derive(Debug)]
pub struct Point<T> {
    x: T,
}

fn main() -> Result<(), String> {
    let s = "hello \n";
    let n: u32 = 42;
    let c = 'x';
    let mut v = vec![1, 2, 3];
    if n > 3 { println!("{}", s); }
    'a: loop { break 'a; }
    /* block */
    Ok(())
}`,
  java: `package a.b;

import java.util.List;

/** Doc */
@Override
public class Foo<T> extends Bar implements Baz {
    // line
    private static final int N = 42;
    public String name(int a) {
        String s = "text";
        if (a > 3) { return s; }
        return null;
    }
}`,
  c: `#include <stdio.h>
#define MAX 10
/* block */
// line
typedef struct { int x; } P;
static int add(int a, int b) {
    char *s = "str";
    char c = 'c';
    if (a > 3) return a + b * 0x1F;
    return 1.5f;
}`,
  cpp: `#include <vector>
namespace a {
template <typename T>
class Foo : public Bar {
public:
    // line
    std::string name() const { return "x"; }
    auto f(int a) -> int { return a ? 1 : 2; }
};
}
int main() { auto v = new int[3]; return nullptr == v; }`,
  csharp: `using System;
namespace A {
    /// <summary>doc</summary>
    public class Foo : Bar {
        [Obsolete]
        private readonly int _n = 42;
        public string Name { get; set; }
        public async Task<int> F(string s) {
            var x = $"hi {s}";
            return await Task.FromResult(1);
        }
    }
}`,
  kotlin: `package a.b

import kotlin.io.println

// line
/** doc */
data class Foo(val name: String, var n: Int = 42) {
    fun greet(): String {
        val s = "hi $name"
        if (n > 3) return s
        return """raw"""
    }
}
fun main() = println("x")`,
  swift: String.raw`import Foundation

// line
/* block */
@objc class Foo: Bar {
    var name: String = "x"
    let n = 42
    func greet(_ a: Int) -> String? {
        if a > 3 { return "hi \(name)" }
        return nil
    }
}
enum E { case a, b }`,
  ruby: `# comment
require 'json'
class Foo < Bar
  attr_reader :name
  def initialize(name, n = 42)
    @name = name
    puts "hi #{name}"
  end
  def self.make; new('x'); end
end
=begin
block
=end`,
  toml: `# comment
title = "TOML"
[owner]
name = "Tom"
dob = 1979-05-27T07:32:00-08:00
[database]
ports = [ 8000, 8001 ]
enabled = true
pi = 3.14
[[products]]
sku = 738594937`,
  powershell: `# comment
<# block #>
function Get-Foo {
    param([string]$Name, [int]$N = 42)
    $x = "hi $Name"
    if ($N -gt 3) { Write-Host 'x' }
    foreach ($i in 1..3) { $i }
    return $null
}
Get-ChildItem -Path . | Where-Object { $_.Length -gt 1KB }`,
  lua: `-- comment
--[[ block ]]
local function foo(a, b)
  local s = "str"
  if a > 3 then return s .. b end
  for i = 1, 10 do print(i) end
  return nil
end
local t = { x = 1, y = 0x1F }`,
  r: `# comment
library(dplyr)
f <- function(x, n = 42) {
  s <- "hi"
  if (x > 3) return(TRUE)
  df %>% filter(a == 1)
  NULL
}
x <- c(1, 2.5, NA)`,
  perl: `#!/usr/bin/perl
# comment
use strict;
my $x = "hi $name";
my @a = (1, 2, 3);
my %h = (a => 1);
sub foo {
    my ($a, $b) = @_;
    if ($a =~ /re+/i) { print "ok\\n"; }
    return 42;
}`,
  groovy: `// comment
/* block */
plugins {
    id 'java'
}
def x = "hi \${name}"
class Foo extends Bar {
    String name = 'x'
    int n = 42
    def greet(a) {
        if (a > 3) return "s"
        return null
    }
}
dependencies { implementation 'a:b:1.0' }`,
  ini: `; comment
# also comment
[section]
key = value
name: Tom
count = 42
flag = true
[other.section]
a=1`,
};

// Each language: its module's mode (the export), its row's extension for languageOf, its comment (Ctrl+/), and the tokens that each
// carry a style the surface colours: [the text of a token, its style]. A style the table does not name is the mode's own (variable,
// def, builtin…: no colour, the text's own).
const LANGUAGES = {
  go: { mode: "goMode", file: "main.go", comment: "//", tokens: [["func", "keyword"], ['"fmt"', "string"], ["// Greeter says hello", "comment"], ["/* block */", "comment"], ["0x1F", "number"], ["3.5", "number"]] },
  rust: { mode: "rustMode", file: "lib.rs", comment: "//", tokens: [["fn", "keyword"], ["hello \\n", "string"], ["// comment", "comment"], ["42", "number"], ["#[derive(Debug)]", "meta"], ["u32", "atom"], ["'x'", "string.special"]] },
  java: { mode: "javaMode", file: "Foo.java", comment: "//", tokens: [["class", "keyword"], ['"text"', "string"], ["// line", "comment"], ["/** Doc */", "comment"], ["42", "number"], ["int", "type"], ["@Override", "meta"], ["null", "atom"]] },
  c: { mode: "cMode", file: "a.c", comment: "//", tokens: [["return", "keyword"], ['"str"', "string"], ["// line", "comment"], ["0x1F", "number"], ["1.5f", "number"], ["int", "type"], ["#include <stdio.h>", "meta"]] },
  cpp: { mode: "cppMode", file: "a.cpp", comment: "//", tokens: [["namespace", "keyword"], ["template", "keyword"], ['"x"', "string"], ["// line", "comment"], ["1", "number"], ["int", "type"], ["#include <vector>", "meta"], ["nullptr", "atom"]] },
  csharp: { mode: "csharpMode", file: "A.cs", comment: "//", tokens: [["using", "keyword"], ['"hi {s}"', "string"], ["/// <summary>doc</summary>", "comment"], ["42", "number"], ["string", "type"]] },
  kotlin: { mode: "kotlinMode", file: "a.kt", comment: "//", tokens: [["val", "keyword"], ['"x"', "string"], ["// line", "comment"], ["/** doc */", "comment"], ["42", "number"], ["Int", "type"]] },
  swift: { mode: "swiftMode", file: "a.swift", comment: "//", tokens: [["func", "keyword"], ['"x"', "string"], ["// line", "comment"], ["/* block */", "comment"], ["42", "number"], ["String", "type"], ["@objc", "meta"], ["nil", "atom"]] },
  ruby: { mode: "rubyMode", file: "a.rb", comment: "#", tokens: [["def", "keyword"], ["'json'", "string"], ["# comment", "comment"], ["=begin", "comment"], ["42", "number"], ["Foo", "typeName"], ["@name", "variableName"], [":name", "atom"]] },
  toml: { mode: "tomlMode", file: "a.toml", comment: "#", tokens: [["true", "atom"], ['"TOML"', "string"], ["# comment", "comment"], ["3.14", "number"], ["title", "property"], ["[owner]", "atom"]] },
  powershell: { mode: "powershellMode", file: "a.ps1", comment: "#", tokens: [["function", "keyword"], ["'x'", "string"], ["# comment", "comment"], ["<# block #>", "comment"], ["42", "number"]] },
  lua: { mode: "luaMode", file: "a.lua", comment: "--", tokens: [["local", "keyword"], ['"str"', "string"], ["-- comment", "comment"], ["--[[ block ]]", "comment"], ["0x1F", "number"]] },
  r: { mode: "rMode", file: "a.R", comment: "#", tokens: [["function", "keyword"], ['"', "string"], ["# comment", "comment"], ["42", "number"], ["TRUE", "atom"]] },
  perl: { mode: "perlMode", file: "a.pl", comment: "#", tokens: [["sub", "keyword"], ["my", "keyword"], ['"hi $name"', "string"], ["# comment", "comment"], ["42", "number"], ["strict", null]] },
  groovy: { mode: "groovyMode", file: "build.gradle", comment: "//", tokens: [["class", "keyword"], ["def", "keyword"], ["'java'", "string"], ["// comment", "comment"], ["/* block */", "comment"], ["42", "number"], ["plugins", "variable"]] },
  ini: { mode: "iniMode", file: "a.ini", comment: ";", tokens: [["[section]", "keyword"], ["k", "propertyName"], ["v", "string"], ["; comment", "comment"], ["# also comment", "comment"]] },
};
// The words a mode of each may call a token that the renaming (calm's `rename`) takes away: none of them is left.
const RENAMED = { swift: ["attribute"], ruby: ["tag", "propertyName"], perl: ["meta", "def"], ini: ["header", "def", "quote"] };

// The tokens of `text` by mode `mode`: [[text, style], …] a line each (a blank line: blankLine), read as CodeMirror's StreamLanguage
// reads a line (a StringStream, a state copied from line to line: its own tests/unit/latex-files.mjs `tokens`).
function tokens(mode, text) {
  const state = mode.startState(2);
  return text.split("\n").map((line) => {
    if (line === "") {
      mode.blankLine?.(state, 2);
      return [];
    }
    const stream = new StringStream(line, 4, 2);
    const out = [];
    while (!stream.eol()) {
      const style = mode.token(stream, state);
      assert.ok(stream.pos > stream.start, `the mode moves on: ${JSON.stringify(line)} at ${stream.pos}`);
      out.push([stream.current(), style ?? null]);
      stream.start = stream.pos;
    }
    return out;
  });
}

const modules = Object.fromEntries(await Promise.all(Object.keys(LANGUAGES).map(async (name) => [name, await import(`../../src/editor/surface/lang-${name}.mjs`)])));

// ---------- `calm`: what it takes away, what it keeps ----------
{
  // A mode that calls the characters of "abcdefghi" each by a style of the list below.
  const STYLES = ["error", "invalid", "keyword", "def", "error keyword", "variable-2", null, "", "quote"];
  const raw = { name: "x", startState: () => ({ at: 0 }), token(stream, state) { stream.next(); return STYLES[state.at++]; }, languageData: { commentTokens: { line: "//" } }, indent: () => 4 };
  const read = (mode) => tokens(mode, "abcdefghi")[0].map(([, style]) => style);
  assert.deepEqual(read(raw), STYLES, "(the raw mode, as the helper reads it)");
  const plain = calm(raw);
  assert.deepEqual(read(plain), [null, null, "keyword", "def", "keyword", "variable-2", null, null, "quote"], "an error is no style (alone or among others'), every other kept, a null and an empty one none");
  assert.equal(plain.indent, undefined, "the mode's indentation not kept (Enter keeps the line's own: below)");
  assert.deepEqual(plain.languageData, raw.languageData, "its language data kept");
  const changed = calm(raw, { rename: { def: "propertyName", quote: null, "variable-2": "string" }, languageData: { commentTokens: { line: ";" } } });
  assert.deepEqual(read(changed), [null, null, "keyword", "propertyName", "keyword", "string", null, null, null], "a style renamed, one renamed to null taken away");
  assert.deepEqual(changed.languageData, { commentTokens: { line: ";" } }, "language data put over the mode's");
  assert.equal(raw.languageData.commentTokens.line, "//", "the mode itself unchanged");
}

// ---------- the tokens of each language ----------
for (const [name, { mode: exported, tokens: expected }] of Object.entries(LANGUAGES)) {
  const mode = modules[name][exported];
  assert.ok(mode && typeof mode.token === "function", `${name}: the module exports its mode ${exported}`);
  assert.equal(typeof modules[name].language, "function", `${name}: and its language`);
  const lines = tokens(mode, SAMPLES[name]);
  const all = lines.flat();
  for (const [text, style] of expected) {
    const found = all.find(([each]) => each === text);
    assert.ok(found, `${name}: a token ${JSON.stringify(text)} in ${JSON.stringify(all.map(([each]) => each).slice(0, 40))}…`);
    assert.equal(found[1], style, `${name}: ${JSON.stringify(text)} is ${style}`);
  }
  // The four a reader looks for in every language, as the surface colours them (keyword, string, comment, number: not INI's, a
  // value of which is a string whatever it is, nor TOML's, whose keywords are its booleans).
  const styles = new Set(all.map(([, style]) => style));
  for (const style of name === "ini" ? ["keyword", "string", "comment"] : name === "toml" ? ["atom", "string", "comment", "number"] : ["keyword", "string", "comment", "number"]) assert.ok(styles.has(style), `${name}: has ${style}`);
  assert.ok(![...styles].some((style) => /(^| )(error|invalid)( |$)/.test(String(style))), `${name}: no error style`);
  for (const word of RENAMED[name] ?? []) assert.ok(![...styles].some((style) => String(style).split(" ").includes(word)), `${name}: no ${word} left (renamed)`);
}

// ---------- no error, whatever the text: each mode over what it was not made for ----------
{
  const TORTURE = ["\"unclosed string", "'also", "} ) ] stray }}", "\\", "$#@!`~^&*", "0x 1e 09 0b2 1.2.3", "日本語 と 😀 の 文字", "<<<EOF", "=begin", "/* never closed", "#!/bin/sh", "[[[x", "@@@", "%w( {", "\t\t  \t", ""].join("\n");
  const others = Object.values(SAMPLES).join("\n");
  for (const [name, { mode: exported }] of Object.entries(LANGUAGES)) {
    const mode = modules[name][exported];
    for (const text of [TORTURE, others, SAMPLES[name].split("\n").reverse().join("\n")]) {
      const styles = tokens(mode, text).flat().map(([, style]) => String(style));
      assert.ok(!styles.some((style) => /(^| )(error|invalid)( |$)/.test(style)), `${name}: no error style over odd text`);
    }
  }
}

// ---------- the page's CodeMirror knows every word: no "Unknown highlighting tag" ----------
{
  const warned = [];
  const warn = console.warn;
  console.warn = (...args) => warned.push(args.join(" "));
  try {
    for (const [name, { mode: exported }] of Object.entries(LANGUAGES)) {
      const state = EditorState.create({ doc: `${SAMPLES[name]}\n${Object.values(SAMPLES).join("\n")}`, extensions: [modules[name].language()] });
      assert.ok(ensureSyntaxTree(state, state.doc.length, 20_000), `${name}: parsed whole`);
    }
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(warned, [], `no warning from CodeMirror (${warned.join("; ")})`);
}

// ---------- Ctrl+/ and Enter ----------
for (const [name, { mode: exported, comment }] of Object.entries(LANGUAGES)) {
  const doc = SAMPLES[name];
  const first = doc.split("\n").findIndex((line) => line.trim() && !line.startsWith(comment));
  const lineStart = doc.split("\n").slice(0, first).reduce((at, line) => at + line.length + 1, 0);
  const text = doc.split("\n")[first];
  let state = EditorState.create({ doc, selection: { anchor: lineStart }, extensions: [StreamLanguage.define(modules[name][exported])] });
  const dispatch = (transaction) => (state = transaction.state);
  assert.ok(toggleComment({ state, dispatch }), `${name}: Ctrl+/ comments`);
  assert.equal(state.doc.line(first + 1).text, `${comment} ${text}`, `${name}: commented with ${comment}`);
  toggleComment({ state, dispatch });
  assert.equal(state.doc.toString(), doc, `${name}: and back`);
  // Enter at the end of each line: a new line with the line's own indentation (a tab as four spaces, as on any plain page), never the
  // mode's (which opens a block by two spaces and closes it by none: the sample's lines are indented by four, and a Go's by a tab).
  const lines = doc.split("\n");
  for (const [at, line] of lines.entries()) {
    const end = lines.slice(0, at + 1).join("\n").length;
    state = EditorState.create({ doc, selection: { anchor: end }, extensions: [StreamLanguage.define(modules[name][exported])] });
    assert.ok(insertNewlineAndIndent({ state, dispatch }), `${name}: Enter`);
    assert.equal(state.doc.lines, lines.length + 1, `${name}: a line more`);
    assert.equal(state.doc.sliceString(0, end), doc.slice(0, end), `${name}: what was before the caret as it was`);
    assert.equal(state.doc.line(at + 2).text, /^\s*/.exec(line)[0].replaceAll("\t", "    "), `${name}: line ${at + 1} ${JSON.stringify(line)}: the next line indented as it is`);
  }
}

// ---------- the rows: the languages of a code file, those that are plain on purpose ----------
{
  const codeRow = formatById("code");
  // Plain on purpose (docs/folders.md "Code files", "Its colours"): no mode of CodeMirror's reads them (PHP, a batch file, a Makefile), or what they
  // hold is anything (.cfg and .conf: HAProxy's, nginx's, systemd's…, which an INI's rules would colour wrong), or text with no syntax. A file added
  // to the code row with no colour fails here until it is named: whether it should have one is decided.
  const PLAIN_EXTENSIONS = [".php", ".bat", ".cmd", ".cfg", ".conf"];
  const PLAIN_NAMES = ["Makefile", "LICENSE", ".gitignore", ".gitattributes", ".nvmrc"];
  for (const extension of codeRow.match.extensions) {
    const language = languageOf(codeRow, `file${extension}`);
    if (PLAIN_EXTENSIONS.includes(extension)) assert.equal(language, null, `${extension}: plain on purpose`);
    else assert.ok(TEXT_LANGUAGE_NAMES.includes(language), `${extension}: a language of the surface, or named plain here (${language})`);
  }
  for (const name of codeRow.match.names) {
    const language = languageOf(codeRow, name);
    if (PLAIN_NAMES.includes(name)) assert.equal(language, null, `${name}: plain on purpose`);
    else assert.ok(TEXT_LANGUAGE_NAMES.includes(language), `${name}: a language of the surface, or named plain here (${language})`);
  }
  assert.deepEqual(PLAIN_EXTENSIONS.filter((extension) => !codeRow.match.extensions.includes(extension)), [], "the plain ones are all the row's");
  assert.deepEqual(PLAIN_NAMES.filter((name) => !codeRow.match.names.includes(name)), [], "and the plain names");
  // The chunks: none of the surface's is dead (a row names each).
  const used = new Set(FORMATS.flatMap((row) => (typeof row.language === "string" ? [row.language] : Object.values(row.language ?? {}))));
  for (const name of TEXT_LANGUAGE_NAMES) assert.ok(used.has(name), `${name}: some row's language`);
  // What a file is read as: the extension in any case, a dot name whole, a header as C++ (D18), Gradle as Groovy.
  for (const [name, language] of [["main.go", "lang-go"], ["lib.rs", "lang-rust"], ["A.java", "lang-java"], ["a.c", "lang-c"], ["a.cpp", "lang-cpp"], ["a.hpp", "lang-cpp"], ["a.h", "lang-cpp"], ["A.CS", "lang-csharp"], ["a.kt", "lang-kotlin"], ["a.swift", "lang-swift"], ["a.rb", "lang-ruby"], ["Cargo.toml", "lang-toml"], ["run.ps1", "lang-powershell"], ["m.psm1", "lang-powershell"], ["a.lua", "lang-lua"], ["a.r", "lang-r"], ["a.R", "lang-r"], ["a.pl", "lang-perl"], ["build.gradle", "lang-groovy"], ["a.ini", "lang-ini"], ["a.cc", "lang-cpp"], ["A.CXX", "lang-cpp"], ["a.hh", "lang-cpp"], ["a.hxx", "lang-cpp"], ["a.kts", "lang-kotlin"], ["build.gradle.kts", "lang-kotlin"], ["a.psd1", "lang-powershell"], ["Foo.pm", "lang-perl"], ["a.groovy", "lang-groovy"], ["app.properties", "lang-ini"], ["a.rake", "lang-ruby"], ["a.gemspec", "lang-ruby"], ["Gemfile", "lang-ruby"], ["gemfile", "lang-ruby"], ["sub/Rakefile", "lang-ruby"], [".editorconfig", "lang-ini"], [".EditorConfig", "lang-ini"], [".npmrc", "lang-ini"], ["sub/dir/.npmrc", "lang-ini"], ["a.js", "lang-javascript"], ["Dockerfile", "lang-dockerfile"], ["a.php", null], ["a.bat", null], ["a.cfg", null], ["Makefile", null], [".nvmrc", null], [".gitignore", null]]) {
    assert.equal(languageOf(codeRow, name), language, `${name}: ${language}`);
    assert.equal(formatOf(name)?.id, "code", `${name}: a code file`);
  }
  // A table with no row (a plugin's `{ language }`, src/server/folder-text.mjs) reads a dot name whole too.
  assert.equal(languageOf({ language: codeRow.language }, ".editorconfig"), "lang-ini");
  assert.equal(languageOf({ language: { ".js": "lang-javascript" } }, ".js"), "lang-javascript", "a dot name that is a table's key is that file's whole name");
  assert.equal(languageOf({ language: { ".js": "lang-javascript" } }, "a.js"), "lang-javascript");
  assert.equal(languageOf({ language: { ".js": "lang-javascript" } }, "x.mjs"), null);
}

// ---------- H2: the extensions that share a language ----------
{
  const codeRow = formatById("code");
  // [a file's name, the language it is read as, a sample of it, the tokens of the sample: [text, style]]. The language is one of the
  // table above (the extension's own module would be a chunk more: the extensions here ride on the language's, a .properties on INI's).
  const SHARED = [
    ["engine.cc", "lang-cpp", '// c\nclass A { int n = 42; const char *s = "hi"; };', [["class", "keyword"], ['"hi"', "string"], ["42", "number"], ["// c", "comment"]]],
    ["engine.cxx", "lang-cpp", '// c\nint main() { return 42; }', [["return", "keyword"], ["42", "number"], ["// c", "comment"]]],
    ["engine.hh", "lang-cpp", "// c\nnamespace a { template <typename T> class B {}; }", [["namespace", "keyword"], ["template", "keyword"], ["// c", "comment"]]],
    ["engine.hxx", "lang-cpp", '// c\nclass A : public B { const char *s = "hi"; };', [["class", "keyword"], ['"hi"', "string"], ["// c", "comment"]]],
    ["build.gradle.kts", "lang-kotlin", '// c\nval n = 42\nval s = "hi"', [["val", "keyword"], ['"hi"', "string"], ["42", "number"], ["// c", "comment"]]],
    ["scripts.kts", "lang-kotlin", "fun main() = println(1)", [["fun", "keyword"], ["1", "number"]]],
    ["Mod.psd1", "lang-powershell", "# c\n@{\n    ModuleVersion = '1.0.0'\n    Count = 42\n}", [["'1.0.0'", "string"], ["42", "number"], ["# c", "comment"]]],
    ["Foo.pm", "lang-perl", '# c\npackage Foo;\nmy $x = "hi";\nsub new { return 42 }', [["package", "keyword"], ["my", "keyword"], ['"hi"', "string"], ["42", "number"], ["# c", "comment"]]],
    ["a.groovy", "lang-groovy", "// c\ndef n = 42\ndef s = 'hi'", [["def", "keyword"], ["'hi'", "string"], ["42", "number"], ["// c", "comment"]]],
    // A Java properties file: the INI mode reads its # and ! comments (and ;), a key as a property and a value as a string.
    ["app.properties", "lang-ini", "# c\n! bang\n; semi\nserver.port=8080\nname = Gallery", [["# c", "comment"], ["! bang", "comment"], ["; semi", "comment"], ["s", "propertyName"], ["8", "string"]]],
    ["tasks.rake", "lang-ruby", '# c\ntask :default do\n  puts "hi"\n  n = 42\nend', [["do", "keyword"], ['"hi"', "string"], ["42", "number"], ["# c", "comment"], [":default", "atom"]]],
    ["x.gemspec", "lang-ruby", "# c\nGem::Specification.new do |s|\n  s.name = 'x'\nend", [["do", "keyword"], ["'x'", "string"], ["# c", "comment"]]],
    ["Gemfile", "lang-ruby", '# c\nsource "https://rubygems.org"\ngroup :test do\n  gem \'rspec\', 42\nend', [["do", "keyword"], ['"https://rubygems.org"', "string"], ["'rspec'", "string"], ["42", "number"], ["# c", "comment"], [":test", "atom"]]],
    ["Rakefile", "lang-ruby", "# c\nnamespace :db do\nend", [["do", "keyword"], ["# c", "comment"], [":db", "atom"]]],
  ];
  for (const [name, language, sample, expected] of SHARED) {
    assert.equal(languageOf(codeRow, name), language, `${name}: read as ${language}`);
    assert.equal(formatOf(name)?.id, "code", `${name}: a code file`);
    const key = language.slice("lang-".length);
    const mode = modules[key][LANGUAGES[key].mode];
    const all = tokens(mode, sample).flat();
    for (const [word, style] of expected) {
      const found = all.find(([each]) => each === word);
      assert.ok(found, `${name}: a token ${JSON.stringify(word)} in ${JSON.stringify(all.map(([each]) => each))}`);
      assert.equal(found[1], style, `${name}: ${JSON.stringify(word)} is ${style}`);
    }
    assert.ok(![...new Set(all.map(([, style]) => style))].some((style) => /(^| )(error|invalid)( |$)/.test(String(style))), `${name}: no error style`);
  }
  // Every extension and whole name H2 added is in the table above (a new one added later without a sample is not asked for here: the rows' loop
  // names it a language or a plain one; this list is only the sample of each of H2's).
  const ADDED_EXTENSIONS = [".cc", ".cxx", ".hh", ".hxx", ".kts", ".psd1", ".pm", ".groovy", ".properties", ".rake", ".gemspec"];
  const ADDED_NAMES = ["Gemfile", "Rakefile"];
  for (const extension of ADDED_EXTENSIONS) {
    assert.ok(codeRow.match.extensions.includes(extension), `${extension}: one of the code row's`);
    assert.ok(SHARED.some(([name]) => name.toLowerCase().endsWith(extension)), `${extension}: has a sample above`);
  }
  for (const name of ADDED_NAMES) {
    assert.ok(codeRow.match.names.includes(name), `${name}: one of the code row's whole names`);
    assert.ok(SHARED.some(([each]) => each.split("/").pop() === name), `${name}: has a sample above`);
  }
  // None of them is plain, and none is a language of its own: each is a chunk the surface already had (no new module for an extension).
  for (const [, language] of SHARED) assert.ok(TEXT_LANGUAGE_NAMES.includes(language), `${language}: a chunk of the surface already`);
}

console.log("Checked the code files' languages: Go, Rust, Java, C, C++, C#, Kotlin, Swift, Ruby, TOML, PowerShell, Lua, R, Perl, Groovy and INI (the tokens of each mode, no error, no unknown tag, Ctrl+/ and Enter, the rows' extensions and whole names, the plain ones named; the extensions H2 added read as the language they share, a sample of each coloured).");
