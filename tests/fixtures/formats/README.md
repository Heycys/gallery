# The formats corpus

The samples the write-back segments of the multi-format work (MF-0) hold themselves
to: files a text, log, JSON, YAML, plain web page, CSV, JSONL or Markdown file has when it is awkward. Each is here with one sentence of
what it tests (the table below, made from `index.mjs` by `node tests/fixtures/formats/index.mjs --readme`: a unit checks it).

- `samples/` the small samples, kept in git byte for byte (`.gitattributes` says `-text` for it: git never changes a line ending or a
  byte-order mark here). Most are made by the `make` of their entry in `index.mjs` (`node tests/fixtures/formats/index.mjs --write`
  makes them again, `--check` tells what is out of step); the rest are files written by hand (the YAML, lockfile and plain web
  samples; `web/dashboard/` is copied from the folders demo). `tests/unit/format-corpus-kit.mjs` checks every committed byte against
  its `make`.
- `index.mjs` the list (`SAMPLES`: file, format, traits, note), `readSample`, `samplesOf(format)`, `samplesWith(trait)` and
  `materialize(directory)`, which puts a copy of the samples where a test can register them as a folder.
- `generate.mjs` the big files, never in git: `node tests/fixtures/formats/generate.mjs --list`, `--named json-10mb.json --out <dir>`,
  or `json --mb 2 --out <file>`. A 2 MB and a 10 MB JSON, YAML, TXT and log, a root array of 100,000 items, a log with a 1 MB line,
  a CSV of 500 columns, a Markdown of 100 KB and a JSONL of any size (the probe makes its 1 GB one through it). Deterministic: the same
  arguments, the same bytes.
- Counting what a write does with them (right, refused, silently damaged: the last must be none): `tests/unit/format-corpus-kit.mjs`.

<!-- samples:start -->
| File (under samples/) | Format | Traits | What it tests |
| --- | --- | --- | --- |
| `text/lf.txt` | txt | lf | The control: LF lines, a final newline, Chinese and ASCII, a blank line. |
| `text/utf8-bom.txt` | txt | bom, lf | A UTF-8 byte-order mark that an edit anywhere (and one at the very start) must keep. |
| `text/crlf.txt` | txt | crlf | CRLF everywhere with a final CRLF: an edit's own new line must be CRLF too, a CRLF pair never split. |
| `text/mixed-eol.txt` | txt | mixed-eol | LF, CRLF and a lone CR in turn: every line ending of the file stays what it was; a new line takes its neighbour's. |
| `text/lone-cr.txt` | txt | cr | Only lone CRs (old Mac line ends): CM6 reads them as line breaks, the file must keep them as CR. |
| `text/no-final-newline.txt` | txt | lf, no-final-newline | The last line is not ended: saving must not add a newline, and typing at its end must not add one either. |
| `text/astral.txt` | txt | astral | An emoji, CJK extension B, math script, a flag, a ZWJ family and a combining accent: a place in UTF-16 units is never inside a pair, and byte offsets count 4 bytes for it. |
| `text/gb18030.txt` | txt | non-utf8, gb18030, crlf | GB18030 bytes (two-byte Chinese and a four-byte U+0080 and U+10000), CRLF: not UTF-8, so shown by guess and only read (D4). |
| `text/utf16le-bom.txt` | txt | utf16, bom, crlf, astral | UTF-16 LE with its mark (FF FE), CRLF and an emoji: recognized by the mark, shown, only read (D4). |
| `text/utf16be-bom.txt` | txt | utf16, bom, lf | UTF-16 BE with its mark (FE FF): recognized by the mark, shown, only read (D4). |
| `text/utf16le-nobom.txt` | txt | utf16, non-utf8, nul | UTF-16 LE with no mark (NULs between ASCII): not recognized as UTF-16, never decoded as UTF-8 text; how it is shown is pinned by whoever reads it. |
| `text/latin1.txt` | txt | non-utf8 | Windows-1252 bytes (an e-acute is E9): invalid UTF-8 and invalid GB18030; neither guess decodes it. |
| `text/truncated-utf8.txt` | txt | non-utf8, no-final-newline | UTF-8 cut in the middle of a character (a file being written): a strict read says it is not UTF-8, it is never repaired into a replacement character. |
| `text/nul-bytes.txt` | txt | nul, lf | NUL bytes in the middle of lines: a binary file under a text name; read and written back byte for byte, or only shown. |
| `text/empty.txt` | txt | empty | No bytes at all: opens, shows, and the first typed character is the whole file. |
| `text/only-bom.txt` | txt | empty, bom | Only a UTF-8 mark: an empty text that still starts with its mark after an edit. |
| `text/unicode-oddities.txt` | txt | escapes, tabs, lf | Tab, trailing spaces, form feed, vertical tab, NEL, U+2028, U+2029, NBSP, zero-width space, ZWJ, LRM, RLO, a U+FEFF inside the text and a U+FFFD that is really in the file: none is lost, normalized or taken for a line end. |
| `log/app.log` | log | lf | A small ordinary log of 30 lines (the generated one's line shape): read, searched, followed. |
| `log/ansi-progress.log` | log | escapes, cr, mixed-eol | ANSI colour codes and a progress bar rewritten with lone CRs: the escapes are shown or kept as they are, the CRs are not new lines of a CRLF. |
| `log/long-line.log` | log | long-line, astral, lf | Three lines, one of 120,000 bytes (past 100 KB: the whole file drops a tier), two more; an emoji's two halves are the 10,000th and 10,001st units of the long line, where a display cut of 10,000 units would split it. |
| `log/crlf-partial.log` | log | crlf, no-final-newline | A Windows service log in CRLF whose last line is half written (no line end yet): the tail a follower shows is the last whole line; a write at its end keeps CRLF. |
| `json/duplicate-keys.json` | json | duplicate-keys | A key written twice (also in a nested object and in an object inside an array): JSON.parse keeps the last, the tree must show both and write the one it was asked to. |
| `json/numbers-as-written.json` | json | big-number | Numbers past 2^53, with trailing zeros, exponents, 1e400 (Infinity in a double) and 5e-324: their text as written, never rounded by an edit elsewhere. |
| `json/negative-zero.json` | json | negative-zero | -0, -0.0 and -0e0 beside 0: a double reads -0 back as 0; the text must stay. |
| `json/escapes.json` | json | escapes, astral | Escapes of every kind: a unicode escape, a surrogate pair, a lone surrogate, an escaped slash, controls, raw non-ASCII, U+2028, a NUL and an escaped key: a string edited keeps the escapes of the ones it did not touch. |
| `json/deep-at-limit.json` | json | deep | 401 arrays inside one another: the deepest the reader takes (DEPTH_MOST 400 levels under the root). |
| `json/deep-over-limit.json` | json | deep, invalid | 402 nested arrays: valid JSON that the reader refuses for its depth, told apart from a syntax error. |
| `json/crlf-bom-pretty.json` | json | bom, crlf | A mark and CRLF with 2-space indent (a Windows tool's output): a scalar rewritten keeps the mark, the CRLFs and the layout. |
| `json/tab-indented.json` | json | tabs, lf | Tab indent and a final newline: a rewritten scalar keeps the tabs. |
| `json/minified-one-line.json` | json | no-final-newline | Minified on one line with no final newline: a scalar's range is a few characters of a long line. |
| `json/root-scalar.json` | json | lf | A root that is a number: no container to page, a scalar edit is the whole value. |
| `json/root-string.json` | json | lf | A root that is a string: the same, with escapes to keep. |
| `json/empty-containers.json` | json | lf | Empty objects, arrays and strings, nested: nothing to page, nothing to edit but to add. |
| `json/invalid-trailing-comma.json` | json | invalid | A comma before a closing bracket: a syntax error at a known place, the text view opens it for repair. |
| `json/invalid-truncated.json` | json | invalid, no-final-newline | Cut off in the middle of a value (a download that stopped): ends before its value does. |
| `json/invalid-comments.json` | json | invalid | JSON with // and /* */ comments and a trailing comma (a tsconfig's JSONC): not JSON, common, opened as text for repair. |
| `json/invalid-single-quotes.json` | json | invalid | Single-quoted strings and keys: a Python repr, not JSON. |
| `yaml/multi-document.yaml` | yaml | multi-document, lf | A %YAML directive, three documents, an end marker (...) and a comment before the third: an outline per document. |
| `yaml/anchors-aliases.yaml` | yaml | alias, lf | Anchors, aliases and a merge key (<<): shown as references, never expanded in the outline. |
| `yaml/alias-bomb.yaml` | yaml | alias, alias-bomb, lf | Nine levels of arrays of nine aliases of the one before (about 387 million leaves in 414 bytes): parses in milliseconds, toJS() refuses it; the outline must not expand it. |
| `yaml/crlf-bom.yml` | yaml | bom, crlf | A .yml with a mark, CRLF and comments (a Windows editor's): both kept by an edit; the other extension. |
| `yaml/block-scalars-and-quoting.yaml` | yaml | escapes, lf | Literal, folded, strip and keep block scalars, escapes in double quotes, 1.1-style booleans and numbers, a date, a plain multi-line scalar and a complex key: an edit of one value keeps the rest as written. |
| `yaml/invalid-indent.yaml` | yaml | invalid | A mapping item that does not start at its siblings' column: BAD_INDENT at line 3, column 1 (the library's report, 1-based). |
| `yaml/invalid-tab.yaml` | yaml | invalid, tabs | A tab as indentation: TAB_AS_INDENT at line 2, column 1. |
| `yaml/duplicate-keys.yaml` | yaml | duplicate-keys, invalid | A key written twice at the top: DUPLICATE_KEY at line 3 (the default options refuse it); a viewer that is stricter or looser than the writer's must say which. |
| `yaml/comments-only.yaml` | yaml | empty | Only comments and blank lines: a document with no content, no outline, an edit adds the first line. |
| `yaml/github-actions.yaml` | yaml | lf | A realistic CI file (jobs, steps, a matrix, a multi-line run, expressions in ${{ }}): the ordinary case. |
| `yaml/comments-mixed-eol.yaml` | yaml | mixed-eol, lf, crlf | Comments on their own lines, after values, between items and indented deeper than their keys, a sequence indented less than its key, LF and CRLF lines in turn: an edit keeps every comment, indent and line end it did not touch. |
| `yaml/manifest-bom-crlf.yaml` | yaml | multi-document, bom, crlf, astral | A mark, CRLF and two documents of a Kubernetes manifest (a sequence of maps at its key's indent, labels with an emoji, a block scalar, quoted numbers): an edit in the second document keeps the first byte for byte, the mark and every CRLF. |
| `yaml/flow-tags-astral.yaml` | yaml | astral, escapes, no-final-newline, lf | Flow maps and sequences over lines, tags (!!str, !!binary, a custom !Ref), a single-quoted '' escape, an emoji key, empty and ~ values, a key of CJK extension B and no final newline: an edit at the very end adds no newline, a place is never inside a pair. |
| `lock/package-lock.json` | lock | lockfile | An npm lockfile (v3): skipped by the sidebar's scan by name, not shown by any switch. |
| `lock/npm-shrinkwrap.json` | lock | lockfile | npm-shrinkwrap.json: the same, under its other name. |
| `lock/pnpm-lock.yaml` | lock | lockfile | A pnpm lockfile (v9): skipped by name. |
| `lock/gallery.json` | lock | marker | A workspace marker (gallery.json at a folder's root): skipped at the root, listed nowhere; the corpus keeps it as a file named exactly so. |
| `web/dashboard/sales-dashboard.html` | html | sibling | Copied from a demo folder (a plain page: a module script, a fetch of data.json, a style, a try at the network): the page the sandbox shows as it is. |
| `web/dashboard/data.json` | json | sibling | The page's data, fetched by chart.js: a JSON that a page uses is a resource, listed or not. |
| `web/dashboard/style.css` | resource | sibling | The page's stylesheet (not a document: never listed). |
| `web/dashboard/chart.js` | resource | sibling, active | The page's module script: runs in the live preview, never in an editing projection. |
| `web/entities-inline.html` | html | parser | Entities (&amp; &lt; &nbsp; a numeric one), text split by inline tags, a title with entities: a text node's source range is not its decoded text; an edit that touches an entity is refused. |
| `web/parser-fixups.html` | html | parser | Unclosed p and li, a table with no tbody and text foster-parented out of it, misnested b and i, a p inside a p: nodes the parser made that are nowhere in the source. |
| `web/template-noscript.html` | html | parser | template, noscript, textarea, pre with a leading newline, svg text, an iframe srcdoc, a JSON data block and a style: text nodes an edit must not take for page text. |
| `web/active-content.html` | html | active | Inline scripts holding </p> and <!-- , on* handlers, a javascript: link, a meta refresh, a base, an object and an embed: what the editing projection removes. |
| `web/crlf-bom.html` | html | bom, crlf | A mark and CRLF in a small page: a text node's replacement keeps both. |
| `web/gbk-meta.html` | html | non-utf8, gb18030 | A page that says charset gbk and is GBK bytes: not UTF-8, so no edit may be written as UTF-8 into it (only read, or refused). |
| `web/duplicate-attrs-and-case.html` | html | parser | Upper-case tags and names, unquoted attributes, a duplicated attribute (the second is dropped by the parser), a self-closed br and a void img: the source differs from the serialized tree everywhere. |
| `web/fragment-no-head.html` | html | parser | No doctype, html, head or body and no title: the parser invents them; an edit's source range is the fragment's own. |
| `csv/bom-crlf.csv` | csv | bom, crlf | What Excel writes: a mark, CRLF, a quoted comma: a cell edited keeps the mark and the CRLFs. |
| `csv/mixed-eol.csv` | csv | mixed-eol | Rows ended by LF, CRLF and a lone CR in turn. |
| `csv/quoted-multiline.csv` | csv | quoted, crlf | A quoted field holding a CRLF, a doubled quote and a comma: a row is more than a line. |
| `csv/no-final-newline.csv` | csv | no-final-newline, lf | The last row is not ended: an appended row first needs the line end. |
| `csv/gb18030.csv` | csv | non-utf8, gb18030, crlf | A Chinese Excel's GB18030 CSV: edited in its own encoding, a character it cannot hold refused. |
| `csv/utf16le-bom.csv` | csv | utf16, bom, crlf | UTF-16 LE with its mark (Excel's 'Unicode text'): edited in UTF-16. |
| `csv/ragged.csv` | csv | ragged, lf | Rows of two, four and three fields under a header of three: a short row's missing cells are written when one is edited, a long row's extra ones kept. |
| `jsonl/crlf-bom.jsonl` | jsonl | bom, crlf | A mark and CRLF: a value edited keeps both. |
| `jsonl/bad-lines.jsonl` | jsonl | invalid, duplicate-keys, big-number, lf | A bad line, a blank line, a key written twice and a number past 2^53 among good ones: each shown as it is. |
| `jsonl/no-final-newline.jsonl` | jsonl | no-final-newline, lf | The last record is not ended: a record appended first needs the line end. |
| `md/mixed-eol.md` | md | mixed-eol | LF, CRLF and CR lines in one document: an edit keeps every other line's ending. |
| `md/lone-cr.md` | md | cr | Only lone CRs: the engine's line scan and the writer both meet them. |
| `md/crlf-no-final-newline.md` | md | crlf, no-final-newline | CRLF and the last line not ended. |
| `md/bom-astral.md` | md | bom, astral, lf | A mark and a paragraph with emoji and CJK extension B: offsets count in UTF-16 units and bytes of four. |
<!-- samples:end -->
