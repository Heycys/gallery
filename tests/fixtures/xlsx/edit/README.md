# The edit cases and Excel's answers

What Gallery's workbook writer and calculator are held to, all made by a copy of Excel on Windows (16.0, Chinese); the check of the folder is `tests/unit/xlsx-fixtures.mjs`, which needs no Excel.

| File | What it is |
| --- | --- |
| `base.xlsx`, `strict.xlsx` | the workbooks the edits start from, the second saved as Strict Open XML (`make-edit.ps1`; what is in them: the top of `edits.mjs`) |
| `edits.mjs` | the edits, each with its steps in a writer's terms and the file it makes by plain text editing of the parts, apart from `src/` on purpose |
| `answers/<edit>.json` | Excel's answer about each made file: whether it opens, every cell's value and text, how many charts, pivot tables and the rest; `afterF9` and `afterEnableEditing` are the cells that read another way once a manual workbook is calculated or a protected view is left |
| `functions.mjs`, `functions.xlsx`, `answers/functions.json` | formulas, the data they read, and what Excel makes of each (`refused`: it would not take the formula; `spill`: it takes more than its cell) |
| `calculations.mjs`, `answers/calculations.json` | formulas asked in lists and made at random, workbooks whose formulas read one another with changes to them, and formulas copied to other cells, each with what Excel makes of it |
| `more-functions.mjs`, `answers/more-functions.json` | the same for the functions added after them (`functions-more.mjs`: `SUBTOTAL`, `TEXT`, `WORKDAY` and the rest), asked in lists, made at random and with their arguments replaced by anything, each workbook with changes to it |
| `written.mjs`, `answers/written.json` | formulas written into a file's `<f>` as they are typed: whether Excel opens the file, how it reads the formula, what it comes to |
| `typed.mjs`, `answers/typed.json` | formulas as a person types them: whether Excel takes each, whether its answer takes several cells, what it comes to, and what the same words come to as the plain formula of a file (`tests/unit/xlsx-formula-check.mjs`) |
| `formats.mjs`, `answers/formats.json` | the number format Excel gives a cell of none when a formula is typed into it |
| `args.mjs`, `ask.ps1` | what each argument of Excel's functions takes (`args` in `names.json`); `ask.ps1` asks Excel about any list of formulas |
| `rules.mjs`, `rules.xlsx`, `answers/rules.json` | the rules a workbook sets for its cells (data validation), 700 values under them, and whether Excel lets each stand (`Validation.Value`); in `written` the same of a workbook written by hand, with what Excel itself never writes |
| `spills.xlsx`, `answers/spills.json` | arrays that spill, and changes that make them grow, shrink and run into something |
| `renames.xlsx`, `renames-excel.xlsx` | a workbook in which everything that can name a sheet names one, and the same with that sheet given another name by Excel (`tests/unit/sheet-rename.mjs`) |
| `calculator.mjs` | a workbook opened from its bytes and its formulas held to such answers (the unit's, and `calculations.mjs --check`) |
| `joined.mjs` | edits made by the product's own layers, from the words to the new file, and random ones (`tests/unit/xlsx-edit.mjs`, `tests/probes/xlsx-edits.mjs`) |
| `names.mjs` | the function names; what Excel says of each is `src/formats/xlsx/formula/names.json` |

## Making them again

Excel is run hidden, on copies, by these scripts alone, and only the Excel a script started is stopped. They stop before doing anything when an Excel with a window is open. `<work>` is an empty folder.

```
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-edit.ps1 -Work <work> -Originals -Answers
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-functions.ps1 -Work <work>
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-names.ps1 -Work <work>
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-calculations.ps1 -Work <work>
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-more-functions.ps1 -Work <work>
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-rules.ps1 -Work <work>
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-written.ps1 -Work <work>
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-formats.ps1 -Work <work>
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-renames.ps1 -Work <work>
```

`args` in `names.json` goes with `make-names.ps1`, which writes the file without them: run this after it. `answers/typed.json` is made the same way (`typed.mjs --list`, `ask.ps1`, `typed.mjs --answers`).

```
node tests\fixtures\xlsx\edit\args.mjs --list <work>\list.json
powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\ask.ps1 -List <work>\list.json -Out <work>\said.json
node tests\fixtures\xlsx\edit\args.mjs --build <work>\said.json
```

`make-calculations.ps1 -Work <work> -Seed 41 -CheckOnly` keeps nothing: it makes other formulas and workbooks, has Excel work them out and holds Gallery's calculator to them (seed 1 is the one kept). `make-more-functions.ps1` takes the same two.

`-Originals` makes `base.xlsx` and `strict.xlsx` again (their parts come out a little different each time, so make the answers with them); `-Answers` alone, with `-Only 07-wrong-result-kept,...`, answers some edits. Every workbook is saved with the author `Gallery` and no folder of this computer (`../scrub.mjs`).

## What Excel did that the writer must know

- A file that keeps a formula's old result and the calculation id (`calcPr calcId`) it was made with is shown as it is, a wrong result too. With `calcId="1"` Excel works every formula out as it opens.
- A workbook with `INDIRECT` or `OFFSET` in a formula is calculated as a whole when opened, whatever its `calcId` (48); the cases about kept results have those two cells cleared.
- A manual workbook calculates nothing until F9, also with `fullCalcOnLoad="1"`; a protected view calculates nothing until editing is enabled. There a cleared result is blank.
- Excel refuses the whole file for: a `calcChain.xml` entry on a cell with no formula, a shared formula whose first cell went without the formula moving, a table header cell changed without the table's part, a formula with too few arguments, `calcPr` after `pivotCaches`, cells out of order, a row deleted by moving cells only.
- Excel opens and says nothing for: a value written into an array's or a spill's further cell (it is dropped), a function written without its `_xlfn.` prefix (`#NAME?`), a row inserted by moving cells only (formulas then read the wrong rows), a sheet renamed in `workbook.xml` alone (`#REF!`).
- Excel refuses the whole file for a formula it would only have asked about when typed: a wrong number of arguments, a value where a reference has to be (`COUNTIF(5,1)`, `ROW(5)`), `Table[@[x]]`, a space around the colon of `Table[[x]:[y]]`, `A1#`, a link to a workbook that is not listed (`[1]S!A1`), `SORT(` without its prefix (most newer functions without theirs open as `#NAME?`), an array constant whose rows differ, a text of more than 255 characters, `1E400`, `R` or `C` as a name, a tab or a no-break space, a `LET` whose names have no `_xlpm.`, `GET.WORKBOOK`, one kept in more than 16 KB.
- `_xHHHH_` in a formula or a defined name is read as the character, as in a text.
- A circle makes Excel draw a line shape on the sheet, and a formula with a newer function a hidden `_xlfn.` name: neither is in the file.

What the calculator must know, found the same way:

- An array that spills never takes a cell that holds something, nor another array's: the one that grows says `#SPILL!`, whichever was typed first, after a full calculation too.
- A formula copied off the sheet's edge loses that address (`#REF!`); a shared formula's cell goes round to the other end instead.
- `=SUM(ROW(A1:A3))` typed into Excel is kept as an array formula and is 6; the same text in a file as a plain formula is 1.
- `Table[@x]` in a file is `#REF!`, though it is what Excel shows; a file says `Table[[#This Row],[x]]`. A table's name alone is `#NAME?`; `Table[]` is the table.
- A plain formula in a file is worked out as formulas were before they could spill: where one value is wanted, an area gives the cell of the formula's own row or column. `SUM(A1:A9*2)` is 9 cells typed and one in a file, `SUMPRODUCT(SUM(A1:A9*2))` nine, `SUMPRODUCT(SUM(ABS(A1:A9)))` one again; which argument takes what is `args` in `names.json`, one function in another the last part of `typed.mjs`.
- `EDATE`, `NETWORKDAYS` and the rest that came with an add-in once take no area: `#VALUE!`.
- A number less than 2^-22 short of a whole one is that one where most functions want a whole number, and is cut to the one below by `MID`, `REPT`, `CHOOSE`, `LARGE`, `SMALL`, `EDATE`, `EOMONTH` and `WORKDAY`.
- A row given a height of 0 by hand is hidden to `SUBTOTAL(109, ...)`; one of a sheet whose rows are all 0 high (`zeroHeight`) is not.
- `WEEKNUM(x,-1)` changes from one calculation to the next: Excel reads memory it should not.
- A picture in a cell and a linked data type are written `#VALUE!` in the file, and are no error to a formula.

## Holding other workbooks to Excel

`node tests/probes/xlsx-answers.mjs --dir <folder>` takes the results any workbooks keep for Excel's and works every formula out again (not part of the automated tests). `node tests/probes/xlsx-edits.mjs --write <folder> --books <folder>` changes any workbooks and `tests/probes/xlsx-edits.ps1` has Excel open what came out (`docs/testing.md`).
