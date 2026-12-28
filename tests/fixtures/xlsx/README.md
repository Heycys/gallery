# The xlsx corpus

The workbooks the Excel work (X0 of the `xlsx-view` plan) holds the reader to: what a copy of Excel writes, what another program writes,
and files that are not what their name says or that are made to hurt a reader. Two folders of files, one folder of answers and the
scripts that make them.

- `excel/` workbooks a copy of Excel wrote (`make-excel.ps1`), kept in git byte for byte (`.gitattributes` says `binary`): `zh-basic.xlsx`
  (five sheets with Chinese names, one hidden, one very hidden, the active one not the first), `formats.xlsx` (one column to a number or
  date format, the Chinese ones and the custom ones), `merges-hidden-frozen.xlsx` (merged areas across the frozen line, hidden rows and
  columns, a frozen pane of two rows and one column), `formulas.xlsx` (plain, shared, array, dynamic-array spill, across sheets, an
  external link, every error), `scroll-long.xlsx` (600 rows), `sparse-corners.xlsx` (A1 and XFD1048576), `date1904.xlsx`, `macro.xlsm`,
  `legacy.xls`, `binary.xlsb`, `encrypted.xlsx` (the open password is `gallery`) and the two renamed ones (`legacy-renamed.xlsx` is
  `legacy.xls` under a new name, `binary-renamed.xlsx` likewise).
- `answers/excel/<name>.json` and `answers/samples/<name>.json` what Excel itself says about the file, made by opening the saved file
  read only in Excel (never from the workbook it was built in): per sheet its name, position, state (`-1` visible, `0` hidden, `2` very
  hidden), used range, merged areas, hidden rows and columns, column widths, frozen panes (`freeze`), and for every cell with a value or
  a formula: `a` (address), `text` (`Range.Text`: what the cell shows), `t` and `v` (the value: `number`, `string`, `boolean`, `error`
  with its `code` and `fileText`, as the file writes it), `f` (the formula), `array`/`spill`/`f2` (the array's or the spill's range and
  the dynamic formula), `nf` (the number format code; `nfl` when the local spelling differs), `bold`, `italic`, `align`, and `known`
  when a text is a thing of this copy of Excel and not of the file (see below). The columns of a sheet were made at least 60 wide
  before the text was read (so that no cell shows `####`); the widths in the answer are the file's own, read before that.
- `samples/` workbooks made by `index.mjs` (the committed file is checked against it: `node tests/fixtures/xlsx/index.mjs --check`),
  each with one sentence of what it tests (the table below): another program's habits (no `r` attribute, text inside the cell, ISO dates,
  Strict OOXML, prefixed elements, formulas with no cached result, absolute relationship targets…), a damaged or lying file (a zip whose
  headers say 1 KB and that inflates to 16 MiB, a DOCTYPE with entities, a truncated zip, no bytes, a text file or a web page with an
  `.xlsx` name, an OLE file, an encrypted one) and the owner files Excel and WPS leave beside an open workbook (`samples/lock/`). The
  ones with the trait `excel` were also opened in Excel, for its answer in `answers/samples/`.
- `index.mjs` the list (`SAMPLES`: file, traits, note, what a reader makes of it: `outcome`, and `expect`, what is certain by
  construction), `readSample`, `samplesWith(trait)`, `answerOf("excel/zh-basic.xlsx")`, `excelFiles()` and `materialize(directory)`,
  which puts a copy of the corpus where a test can register it as a folder. `book.mjs`, `zipwrite.mjs` and `ole.mjs` are the small
  writers it uses (a deterministic zip, a minimal OLE compound file, the XML of a workbook); they are not the product's.
- `generate.mjs` the big workbooks, never in git: `node tests/fixtures/xlsx/generate.mjs --list`, then `grid --rows 1000000 --cols 12`
  (10.7 million cells of every kind), `wide` (a row of 16,384 columns), `strings --strings 5000000`, `merges --merges 100000`,
  `sparse` and `bomb --mib 64`. The sheet is written as it is made, so that a million rows is no memory; the same arguments make the
  same entries. They go to a folder under the system's temporary folder unless `--out` says another.
- `make-excel.ps1` makes `excel/` and the answers again, on a Windows machine with Excel (see below). `scrub.mjs` cleans what Excel
  wrote before it is kept.
- `input-specs.mjs` and `make-input.ps1` the words typed into a cell and what Excel makes of each (`answers/input/`, for
  `tests/unit/xlsx-input.mjs`): the script writes them into its own hidden Excel, a Chinese Excel's way (`FormulaLocal`) and the
  object model's English way (`Formula`), and notes the value, the number format and its built-in id. No workbook is kept.

## Making the Excel files again

```
powershell -NoProfile -ExecutionPolicy Bypass -File tests/fixtures/xlsx/make-excel.ps1 [-Only zh-basic.xlsx,formats.xlsx] [-OnlySamples values-kinds.xlsx] [-NoSamples] [-NoScrub]
```

- It starts its own Excel (hidden, no alerts), remembers the process id it started, and when it is done quits it, releases the COM
  objects and stops that one process only, if it is still there. An Excel the user has open is never touched. It reads what to build
  from `excel-specs.mjs` (`node tests/fixtures/xlsx/excel-specs.mjs --write <file.json>` shows it): the script itself holds no
  Chinese (Windows PowerShell 5.1 reads a script without a byte-order mark as ANSI), all of it comes from that JSON.
- A copy of Excel has to be installed and its COM automation has to work. In Windows PowerShell 5.1 `New-Object -ComObject
  Excel.Application` fails on some installs (`TYPE_E_CANTLOADLIBRARY`); the script uses
  `[Microsoft.VisualBasic.Interaction]::CreateObject('Excel.Application')`, which works there.
- What this copy of Excel is: it writes `G/通用格式` for General, `[红色]` for `[Red]` in `NumberFormat` and `Range.Text` of an error that
  a formula makes in the language of Excel (`#溢出!` for `#SPILL!`). The answers say `General` and keep the file's own spelling of an
  error in `fileText`, with `known` where the text is the Excel's language. Without a locale tag a date format's month and weekday names
  (`mmmm`, `dddd`, `AM/PM`) come out in English from this copy, as a number format with `[$-804]` comes out Chinese: the answers
  hold what was said, not what a reader should say.
- A cell whose format has a `*` (fill) is told with its spaces collapsed to one, and carries `known`: the fill is as wide as the column.
- No WPS: WPS Office has no COM class here (`KET.Application`, `ET.Application` are not registered), so there is no WPS-written file;
  the owner file WPS leaves is made by `index.mjs` (`samples/lock/.~report.xlsx`).
- No VBA: Excel's Trust Center keeps COM from writing a VBA project, and a security setting is not changed for a test file, so
  `excel/macro.xlsm` is saved in the macro-enabled format but holds no macro; `samples/macro-stub.xlsm` has a stub `xl/vbaProject.bin`.
- A workbook is cleaned before it is kept (`scrub.mjs`): author, last-modified-by and company become `Gallery`, the dates one fixed
  day, `x15ac:absPath` and `docProps/custom.xml` go, a drive path in a part or in a binary (`.xls`, `.xlsb`) is cut to its file name,
  an external link's target is the bare file name; the zip is written again in the same order. It refuses to write a file that still
  holds a name it was told about. `tests/unit/xlsx-fixtures.mjs` opens every file of the corpus and says so if a name, an
  absolute path or a drive path is in it; the answers are checked the same way.

## The samples

<!-- samples:start -->
| File (under samples/) | Outcome | Traits | What it tests |
| --- | --- | --- | --- |
| `no-r-attrs.xlsx` | ok | zip, no-r, inline, excel | Rows and cells with no r attribute (the place is the order they come in, the way some writers leave it), then a row and a cell that say where they are: A1, B1, A2, B2, D4, A5. |
| `inline-strings.xlsx` | ok | zip, inline, excel | Text written in the cell (inlineStr: leading and trailing spaces kept under xml:space, in runs, with a line break, with an entity) and no sharedStrings part at all. |
| `iso-dates.xlsx` | ok | zip, iso-date, excel | Dates as ISO text (t="d"): one with a date format (shown as that), one with no format (shown as the ISO text), one with a time, one that is only a time. |
| `strict-ooxml.xlsx` | ok | zip, strict, excel | Strict OOXML: the purl.oclc.org namespaces in the workbook, the sheet, the styles and the relationships; the content is what a transitional file would hold. |
| `prefixed-elements.xlsx` | ok | zip, prefix, excel | Every spreadsheet element written with a prefix (x:workbook, x:c, x:v), no default namespace, r: for relationships: a reader that matches the names without the prefix. |
| `formulas-openpyxl.xlsx` | ok | zip, no-cache, full-calc | What openpyxl writes: formulas with no cached result (an empty <v/>, or none) and calcPr fullCalcOnLoad=1. Each formula cell shows 'not calculated', never 0 or blank. |
| `formulas-xlsxwriter.xlsx` | ok | zip, no-cache, full-calc | What XlsxWriter writes: formulas with a cached result of 0 (its default) and calcPr fullCalcOnLoad=1: the 0 is not a result, so each formula cell shows 'not calculated' and the cell bar says what the file holds. |
| `formulas-no-cache.xlsx` | ok | zip, no-cache | A workbook that does not ask for a full calculation but whose formulas have no <v> (another tool's habit): 'not calculated', and the formula beside it that has its result shows it. |
| `rich-text-phonetic.xlsx` | ok | zip, rich | Shared strings in runs, with phonetic runs (rPh: not the text of the cell), a carriage return and a line feed written as _x000D_ and _x000A_, an entity and a numeric character reference, an escaped escape (_x005F_), a leading space under xml:space. |
| `absolute-targets.xlsx` | ok | zip, paths, excel | Relationship targets written absolute (/xl/workbook.xml, /xl/worksheets/sheet1.xml, /xl/styles.xml): resolved from the package's root, not from the folder of the part that holds them. |
| `part-name-case.xlsx` | ok | zip, paths | A part named in one case and its relationship written in another (the zip holds xl/worksheets/Sheet1.xml, the relationship says ../xl/worksheets/sheet1.xml): found by the second try, case folded. |
| `bom-parts.xlsx` | ok | zip, bom | Every XML part starts with a UTF-8 byte-order mark: it is not a character of the document. |
| `sparse-corners.xlsx` | ok | zip, sparse | Two cells only, A1 and XFD1048576, and a dimension that says A1:XFD1048576: a reader that sized a table by the last row and column would ask for 17 billion cells. |
| `many-merges.xlsx` | ok | zip, merges | 5,000 merged areas (A1:B1, A2:B2 … down a column), each with its text in the left cell: they are given by the window, not all at once. |
| `unordered-rows.xlsx` | ok | zip, order | Rows written 3, 1, 2 and the cells of a row out of order (C before A): the sheet reads as if they were in order. |
| `views-and-columns.xlsx` | ok | zip, views, excel | A frozen pane (2 rows, 1 column), another sheet with a pane that is only split (not frozen), a hidden row and a hidden column, a column style over the whole tail of the sheet (min 5, max 16384: not a wide table), a row with only a style (not data), an outlined row. |
| `chart-and-dialog-sheets.xlsx` | ok | zip, chartsheet | A worksheet, a chart sheet and a dialog sheet (their parts and relationships are not a worksheet's): listed as tabs; the other two open as 'this is a chart sheet, only cells are shown'. |
| `shared-and-array-formulas.xlsx` | ok | zip, shared | A shared formula (the anchor C2 holds the text, C3 and C4 only point at it, each with its own cached result), an array formula over E2:E3, and an ordinary one: the cell bar says 'shared, same as C2'. |
| `values-kinds.xlsx` | ok | zip, kinds, excel | Every kind of value: numbers at the edge (1E+25, 18 digits, a double's largest that Excel takes), booleans, errors (#N/A, #DIV/0!), a formula's text result, an empty-string result, a cell with only a style. |
| `error-values.xlsx` | ok | zip, kinds | Every error a cell can hold, written as the file writes it (t="e"): #NULL! #DIV/0! #VALUE! #REF! #NAME? #NUM! #N/A #SPILL! #CALC! #GETTING_DATA, one to a cell in a row: each shows as the file says (not as another language of Excel would). Excel itself takes #SPILL! and #CALC! only as the result of a formula, so it was not made to open this one. |
| `builtin-formats.xlsx` | ok | zip, builtin, excel | Number formats by their built-in id with no format code in the file: every id 0 to 58 on the number 1234.5678 (column B) and on the date 2026-12-15 08:30 (column C). Excel's answer is what each id means in a Chinese Excel (14 is yyyy/m/d, 27 to 36 and 50 to 58 are the Chinese dates). |
| `date1904-synthetic.xlsx` | ok | zip, date1904, excel | workbookPr date1904=1: the serial 0 is 1904-01-01, and the same serial in the 1900 system is four years and a day earlier (1,462 days between the two). |
| `macro-stub.xlsm` | ok | zip, macro | A macro-enabled workbook (the main part's content type says so) with a vbaProject.bin that holds a marker string and a workbook relationship to it: the cells are shown, that part is never opened. |
| `external-links.xlsx` | ok | zip, links | A formula over an external link (the cached 42 in externalLinks/, the link's target an external file), a workbook relationship to a web address (TargetMode External) and a connections part with a URL: the cached value is shown, nothing is followed, nothing is asked of the network. |
| `shared-string-past-the-table.xlsx` | ok | zip, bad-ref | Cells that point at shared string 99 (the table has two), -1 and 'x': a grey placeholder with the reason in the cell bar, the rest of the sheet intact; the table's count attribute says 4294967295 (it is not trusted). |
| `doctype-entities.xlsx` | corrupt | zip, hostile | A sheet part that starts with a DOCTYPE declaring entities (the shape of a billion-laughs file, small): refused at once as a damaged workbook, an entity never expanded. |
| `zip-liar.xlsx` | corrupt | zip, hostile | A sheet part whose headers declare 1,024 bytes and that inflates to 16 MiB of zeros (a zip bomb, small): the reader stops at the declared size and says the file is damaged; it never holds the 16 MiB. |
| `truncated.xlsx` | corrupt | zip, damaged | A valid workbook cut 300 bytes short (a download that stopped): the end of the zip, with its directory, is missing: 'damaged', not a crash. |
| `empty.xlsx` | empty | damaged | No bytes at all (a file just created, or one whose save failed): 'this file is empty'. |
| `text-renamed.xlsx` | text | damaged | A text file with an .xlsx name (tab-separated lines): 'this is not an Excel workbook (it is text)', never opened as a table. |
| `html-renamed.xlsx` | html | damaged | An old-style Excel export (an HTML table with Excel's namespaces) saved with an .xlsx name: 'not a workbook (it is a web page)'. |
| `ole-workbook.xlsx` | xls | ole, damaged | An OLE compound file with a Workbook stream, named .xlsx: an old .xls under a new name ('this is really an old Excel file (.xls)'). |
| `ole-encrypted.xlsx` | encrypted | ole, damaged | An OLE compound file with EncryptionInfo and EncryptedPackage streams: a workbook with an open password ('this workbook has a password'). |
| `binary-workbook.xlsx` | xlsb | zip, damaged | A zip whose workbook part is xl/workbook.bin (the binary .xlsb format) under an .xlsx name: 'this is a binary workbook (.xlsb)'. |
| `lock/~$report.xlsx` | not-a-workbook | lock, damaged | The owner file Excel leaves beside an open workbook (165 bytes, the user's name at the start, not a zip): the sidebar's scan skips it, never lists it as a workbook. |
| `lock/.~report.xlsx` | not-a-workbook | lock, damaged | The owner file WPS leaves beside an open workbook (the same shape, a dot and a tilde in front of the name): skipped by the scan too. |
<!-- samples:end -->
