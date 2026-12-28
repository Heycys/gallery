# make-input.ps1 -- what Excel makes of words typed into a cell (answers/input/), with the copy of Excel on this machine (COM
# automation). Windows PowerShell 5.1; the file is ASCII on purpose: the words come from input-specs.mjs as UTF-8 JSON.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\make-input.ps1
#
# For each set of input-specs.mjs a new workbook (of the 1904 date system where the set says so), one word to a cell of column A,
# written through the property the set names (FormulaLocal: this Excel's own way; Formula: the English way of the object model),
# the cell's number format set first where the case has one. What Excel holds then (Value2, NumberFormat, its formula) is noted,
# the workbook saved to a temporary folder so that the built-in format ids can be read from it, and input-specs.mjs --answers makes
# the answers. Only the Excel this script started is ever stopped; one the person has open is never touched.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$specs = Join-Path $here 'input-specs.mjs'
$build = Join-Path ([IO.Path]::GetTempPath()) ('gallery-xlsx-input-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $build | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)
$inv = [System.Globalization.CultureInfo]::InvariantCulture

$setsFile = Join-Path $build 'sets.json'
& node $specs --write $setsFile
if ($LASTEXITCODE -ne 0) { throw 'input-specs.mjs --write failed' }
$sets = [IO.File]::ReadAllText($setsFile, [Text.Encoding]::UTF8) | ConvertFrom-Json

Add-Type -AssemblyName Microsoft.VisualBasic
$before = @(Get-Process excel -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$xl = $null
try {
  $xl = [Microsoft.VisualBasic.Interaction]::CreateObject('Excel.Application')
} catch {
  Write-Output ('Excel will not start: ' + $_.Exception.Message); exit 2
}
$mine = @(Get-Process excel -ErrorAction SilentlyContinue | ForEach-Object { $_.Id } | Where-Object { $before -notcontains $_ })
Write-Output ('Excel started by this script: process id ' + ($mine -join ','))
try {
  $xl.Visible = $false
  $xl.DisplayAlerts = $false
  foreach ($set in $sets) {
    $book = $xl.Workbooks.Add()
    if ($set.date1904) { $book.Date1904 = $true }
    $sheet = $book.Worksheets.Item(1)
    $sheet.Columns.Item(1).ColumnWidth = 60
    $answers = New-Object System.Collections.ArrayList
    $row = 0
    foreach ($case in $set.cases) {
      $row++
      $cell = $sheet.Cells.Item($row, 1)
      if ($case.format) { $cell.NumberFormat = [string]$case.format }
      try {
        if ($set.property -eq 'Formula') { $cell.Formula = [string]$case.words } else { $cell.FormulaLocal = [string]$case.words }
      } catch {
        # Excel refused the words (a formula that is none): the cell stays empty, which the answer says
      }
      $value = $cell.Value2
      $type = $null
      if ($null -ne $value) {
        if ($value -is [double]) { $type = 'number'; $value = $value.ToString('R', $inv) }
        elseif ($value -is [bool]) { $type = 'bool'; $value = [string]$value }
        elseif ($value -is [int]) { $type = 'error'; $value = [string]$value }
        else { $type = 'string'; $value = [string]$value }
      }
      [void]$answers.Add([pscustomobject]@{ words = $case.words; t = $type; v = $value; nf = [string]$cell.NumberFormat; has = [bool]$cell.HasFormula; f = [string]$cell.Formula })
    }
    [IO.File]::WriteAllText((Join-Path $build ($set.name + '.raw.json')), (ConvertTo-Json @($answers) -Depth 4 -Compress), $utf8)
    $book.SaveAs((Join-Path $build ($set.name + '.xlsx')), 51)
    $book.Close($false)
  }
} finally {
  try { $xl.Quit() } catch {}
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  Start-Sleep -Milliseconds 800
  foreach ($id in $mine) { if (Get-Process -Id $id -ErrorAction SilentlyContinue) { Stop-Process -Id $id -Force; Write-Output ('stopped Excel ' + $id) } }
}
& node $specs --answers $build
$code = $LASTEXITCODE
Remove-Item -Recurse -Force -LiteralPath $build
exit $code
