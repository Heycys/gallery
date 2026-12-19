# make-excel.ps1 -- the workbooks of tests/fixtures/xlsx/excel/ and Excel's answers about them (answers/), made with the copy of Excel
# on this machine (COM automation). Windows PowerShell 5.1; the file is ASCII on purpose: every Chinese name and format code comes from
# excel-specs.mjs as UTF-8 JSON, so no code page can touch it.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\make-excel.ps1 [-Only zh-basic.xlsx,formats.xlsx] [-OnlySamples values-kinds.xlsx] [-NoSamples] [-NoScrub]
#
# What it does: builds each workbook of excel-specs.mjs in a temporary folder with Excel (invisible, no alerts), saves it, closes it,
# then OPENS THE SAVED FILE again (read only) and writes what Excel says about it to answers/excel/<file>.json: for every sheet (name,
# visibility, the cells with a value or a formula: Range.Text, Value2, Formula, NumberFormat, bold, italic, alignment; the merged
# areas, the hidden rows and columns, the frozen panes, the column widths), and the workbook's active sheet and date system. Columns
# are widened in the reopened copy (never saved: the widths and hidden columns the file has are written down first) so that no Text is "####". Then it also opens the samples/ workbooks that index.mjs marks `excel` and
# writes answers/samples/<file>.json for them. Last it runs scrub.mjs: the author, the last editor and the saved-from path Excel put in
# every file are replaced (nothing of the person or the machine stays in git) and the finished files go to excel/.
#
# Only the Excel process this script started is ever stopped (its process id is printed first); an Excel the person has open is never
# touched. No Excel on the machine, or one that will not start: the script says so and stops. WPS (KET.Application) is tried for
# nothing: it has no COM registration here (see README.md).
param(
  [string]$Only = '',
  [string]$OnlySamples = '',
  [switch]$NoSamples,
  [switch]$NoScrub
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$outDir = Join-Path $here 'excel'
$answerDir = Join-Path $here 'answers'
$build = Join-Path ([IO.Path]::GetTempPath()) ('gallery-xlsx-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $build | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $answerDir 'excel') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $answerDir 'samples') | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)
$inv = [System.Globalization.CultureInfo]::InvariantCulture
$missing = [Type]::Missing
$warnings = New-Object System.Collections.ArrayList

# ---------- JSON, written by hand: one cell per line, doubles at full precision ----------
function Esc([string]$s) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $s.ToCharArray()) {
    $n = [int]$ch
    if ($n -eq 34) { [void]$sb.Append('\"') }
    elseif ($n -eq 92) { [void]$sb.Append('\\') }
    elseif ($n -eq 10) { [void]$sb.Append('\n') }
    elseif ($n -eq 13) { [void]$sb.Append('\r') }
    elseif ($n -eq 9) { [void]$sb.Append('\t') }
    elseif ($n -lt 32) { [void]$sb.Append(('\u{0:x4}' -f $n)) }
    else { [void]$sb.Append($ch) }
  }
  return $sb.ToString()
}
function J($x) {
  if ($null -eq $x) { return 'null' }
  if ($x -is [bool]) { if ($x) { return 'true' } else { return 'false' } }
  if ($x -is [string]) { return '"' + (Esc $x) + '"' }
  if ($x -is [double] -or $x -is [single] -or $x -is [decimal]) { return ([double]$x).ToString('R', $inv) }
  if ($x -is [int] -or $x -is [long] -or $x -is [int16] -or $x -is [byte] -or $x -is [uint32]) { return $x.ToString($inv) }
  if ($x -is [System.Collections.IDictionary]) {
    $parts = @(); foreach ($k in $x.Keys) { $parts += ((J ([string]$k)) + ':' + (J $x[$k])) }
    return '{' + ($parts -join ',') + '}'
  }
  if ($x -is [System.Collections.IEnumerable]) { $parts = @(); foreach ($e in $x) { $parts += (J $e) }; return '[' + ($parts -join ',') + ']' }
  return '"' + (Esc ([string]$x)) + '"'
}

# ---------- Excel ----------
Add-Type -AssemblyName Microsoft.VisualBasic
$before = @(Get-Process excel -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$xl = $null
$mine = @()
try {
  $xl = [Microsoft.VisualBasic.Interaction]::CreateObject('Excel.Application')
} catch {
  Write-Output ('Excel will not start: ' + $_.Exception.Message); exit 2
}
$mine = @(Get-Process excel -ErrorAction SilentlyContinue | ForEach-Object { $_.Id } | Where-Object { $before -notcontains $_ })
Write-Output ('Excel started by this script: process id ' + ($mine -join ','))

function Has($o, $name) { return ($o.PSObject.Properties.Name -contains $name) }
function To2D($rows) {
  $list = @($rows)
  if ($list.Count -gt 0 -and -not ($list[0] -is [array])) { $list = @(, $list) }
  $r = $list.Count
  $c = 0; foreach ($row in $list) { if (@($row).Count -gt $c) { $c = @($row).Count } }
  $arr = New-Object 'object[,]' $r, $c
  for ($i = 0; $i -lt $r; $i++) { $row = @($list[$i]); for ($j = 0; $j -lt $row.Count; $j++) { $v = $row[$j]; if ($v -is [decimal] -or $v -is [long]) { $v = [double]$v }; $arr[$i, $j] = $v } }
  return , $arr
}
function ColLetters([int]$n) { $s = ''; while ($n -gt 0) { $m = ($n - 1) % 26; $s = [char](65 + $m) + $s; $n = [int][math]::Floor(($n - 1) / 26) }; return $s }
function Set-Nf($rng, $code, [bool]$local) {
  try { if ($local) { $rng.NumberFormatLocal = $code } else { $rng.NumberFormat = $code } }
  catch { [void]$script:warnings.Add('number format refused: ' + $code) }
}

function Apply-Op($ws, $op) {
  $rng = $ws.Range($op.a)
  $arr = $null
  if (Has $op 'rows') { $arr = To2D $op.rows; $rng = $ws.Range($op.a).Resize($arr.GetLength(0), $arr.GetLength(1)) }
  if ((Has $op 'nf') -and $op.nf) { Set-Nf $rng $op.nf $false }
  if ((Has $op 'nfl') -and $op.nfl) { Set-Nf $rng $op.nfl $true }
  if ((Has $op 'text') -and $op.text) { $rng.NumberFormat = '@' }
  if ($null -ne $arr) { $rng.Value2 = $arr }
  elseif (Has $op 'v') {
    if ((Has $op 'apos') -and $op.apos) { $rng.Value2 = "'" + [string]$op.v }
    elseif ($op.v -is [string]) { $rng.Value2 = [string]$op.v }
    elseif ($op.v -is [bool]) { $rng.Value2 = [bool]$op.v }
    else { $rng.Value2 = [double]$op.v }
  }
  elseif (Has $op 'f') { $rng.Formula = $op.f }
  elseif (Has $op 'f2') { $rng.Formula2 = $op.f2 }
  elseif (Has $op 'fa') { $rng.FormulaArray = $op.fa }
  if ((Has $op 'b') -and $op.b) { $rng.Font.Bold = $true }
  if ((Has $op 'i') -and $op.i) { $rng.Font.Italic = $true }
  if ((Has $op 'wrap') -and $op.wrap) { $rng.WrapText = $true }
  if (Has $op 'ha') { $rng.HorizontalAlignment = @{ left = -4131; center = -4108; right = -4152 }[[string]$op.ha] }
  if (Has $op 'rich') { foreach ($run in $op.rich) { $ch = $rng.Characters([int]$run.s, [int]$run.n); if ((Has $run 'b') -and $run.b) { $ch.Font.Bold = $true }; if ((Has $run 'i') -and $run.i) { $ch.Font.Italic = $true } } }
}

function Build-Workbook($spec, $path) {
  $wb = $xl.Workbooks.Add()
  try {
    if ((Has $spec 'date1904') -and $spec.date1904) { $wb.Date1904 = $true }
    $sheets = @($spec.sheets)
    while ($wb.Worksheets.Count -lt $sheets.Count) { [void]$wb.Worksheets.Add($missing, $wb.Worksheets.Item($wb.Worksheets.Count)) }
    $src = $null
    if (Has $spec 'externalSource') {
      $src = $xl.Workbooks.Add()
      $src.Worksheets.Item(1).Name = $spec.externalSource.sheet
      $src.Worksheets.Item(1).Range($spec.externalSource.a).Value2 = [double]$spec.externalSource.v
      $src.SaveAs((Join-Path $build $spec.externalSource.file), 51)
    }
    for ($i = 0; $i -lt $sheets.Count; $i++) { $wb.Worksheets.Item($i + 1).Name = $sheets[$i].name }
    for ($i = 0; $i -lt $sheets.Count; $i++) {
      $s = $sheets[$i]; $ws = $wb.Worksheets.Item($i + 1)
      foreach ($op in @($s.ops)) { Apply-Op $ws $op }
      if (-not ((Has $s 'noWiden') -and $s.noWiden)) { $ws.UsedRange.Columns.ColumnWidth = 24 }
      if (Has $s 'widths') { foreach ($p in $s.widths.PSObject.Properties) { $ws.Range($p.Name + ':' + $p.Name).ColumnWidth = [double]$p.Value } }
      if (Has $s 'merges') { foreach ($m in @($s.merges)) { $ws.Range($m).Merge() } }
      if (Has $s 'hiddenRows') { foreach ($r in @($s.hiddenRows)) { $ws.Rows.Item([int]$r).Hidden = $true } }
      if (Has $s 'hiddenCols') { foreach ($c in @($s.hiddenCols)) { $ws.Columns.Item([int]$c).Hidden = $true } }
      if (Has $s 'freeze') {
        $ws.Activate(); $w = $xl.ActiveWindow
        $w.FreezePanes = $false; $w.ScrollRow = 1; $w.ScrollColumn = 1
        $w.SplitColumn = [int]$s.freeze.cols; $w.SplitRow = [int]$s.freeze.rows; $w.FreezePanes = $true
      }
    }
    for ($i = 0; $i -lt $sheets.Count; $i++) { $st = [int]$sheets[$i].state; if ($st -ne -1) { $wb.Worksheets.Item($i + 1).Visible = $st } }
    $wb.Worksheets.Item([int]$spec.active).Activate()
    if (Has $spec 'password') { $wb.SaveAs($path, [int]$spec.format, [string]$spec.password) } else { $wb.SaveAs($path, [int]$spec.format) }
    if ($null -ne $src) { $src.Close($false) }
  } finally { $wb.Close($false) }
}

$errorText = @{ 2000 = '#NULL!'; 2007 = '#DIV/0!'; 2015 = '#VALUE!'; 2023 = '#REF!'; 2029 = '#NAME?'; 2036 = '#NUM!'; 2042 = '#N/A'; 2043 = '#GETTING_DATA'; 2045 = '#SPILL!'; 2046 = '#CONNECT!'; 2047 = '#BLOCKED!'; 2048 = '#UNKNOWN!'; 2049 = '#FIELD!'; 2050 = '#CALC!' }

function Cell-Json($c, [bool]$merged) {
  $o = [ordered]@{}
  $o['a'] = $c.Address($false, $false)
  $v = $c.Value2; $t = [string]$c.Text
  $hf = [bool]$c.HasFormula
  $o['text'] = $t
  if ($v -is [string]) { $o['t'] = 'string'; $o['v'] = $v }
  elseif ($v -is [bool]) { $o['t'] = 'boolean'; $o['v'] = $v }
  elseif ($v -is [int] -and $t.StartsWith('#')) {
    $code = $v -band 0xFFFF; $o['t'] = 'error'; $o['v'] = $null; $o['code'] = $code
    $file = $errorText[[int]$code]; if ($null -eq $file) { $file = '#ERROR-' + $code }
    $o['fileText'] = $file
    if ($file -ne $t) { $o['known'] = 'this Excel shows the error as ' + $t + ' (its language); the file holds ' + $file }
  }
  elseif ($null -eq $v) { $o['t'] = 'empty'; $o['v'] = $null }
  else { $o['t'] = 'number'; $o['v'] = [double]$v }
  if ($hf) {
    $o['f'] = ([string]$c.Formula) -replace "[A-Za-z]:\\[^\[']*(?=\[)", ''  # the folder of a linked file is the machine's
    $arr = $false; try { $arr = [bool]$c.HasArray } catch {}
    if ($arr) { $o['array'] = $c.CurrentArray.Address($false, $false) }
    $sp = $false; try { $sp = [bool]$c.HasSpill } catch {}
    if ($sp) { $o['spill'] = $c.SpillingToRange.Address($false, $false); $o['f2'] = [string]$c.Formula2 }
  }
  $nf = [string]$c.NumberFormat; $nfl = [string]$c.NumberFormatLocal
  if ($nf -match '^G/') { $nf = 'General' }  # this Excel names it G/<the Chinese word> in both properties
  if ($nfl -match '^G/') { $nfl = 'General' }
  $o['nf'] = $nf
  if ($nfl -ne $nf) { $o['nfl'] = $nfl }
  $bold = $c.Font.Bold; if ($bold -eq $true) { $o['bold'] = $true }
  $ital = $c.Font.Italic; if ($ital -eq $true) { $o['italic'] = $true }
  $ha = $c.HorizontalAlignment; if ($ha -ne 1) { $o['align'] = $ha }
  if ($nf.Contains('*') -and $t -match '  ') { $o['text'] = ($t -replace ' {2,}', ' '); $o['known'] = 'the * of the format fills the column with spaces: the text is shown here with them collapsed to one' }
  if ($t -match '^#+$') { [void]$script:warnings.Add('a cell shows only #: ' + $o['a']) }
  return $o
}

function Answer-Of($wb, [string]$file) {
  $sheetJson = New-Object System.Collections.ArrayList
  $active = ''; try { $active = [string]$wb.ActiveSheet.Name } catch {}
  $sheetCount = $wb.Worksheets.Count
  for ($i = 1; $i -le $sheetCount; $i++) {
    $ws = $wb.Worksheets.Item($i)
    $ur = $ws.UsedRange
    $lastRow = $ur.Row + $ur.Rows.Count - 1; $lastCol = $ur.Column + $ur.Columns.Count - 1
    $meta = [ordered]@{}
    $meta['name'] = [string]$ws.Name; $meta['index'] = $i; $meta['state'] = [int]$ws.Visible
    $usedAddress = $ur.Address($false, $false)
    if ($usedAddress -match '^(\d+):(\d+)$') { $usedAddress = 'A' + $Matches[1] + ':XFD' + $Matches[2] }  # Excel says a used range of whole rows as 1:1048576
    $meta['used'] = $usedAddress
    $merges = @(); $hiddenRows = @(); $hiddenCols = @(); $widths = @()
    $small = ($lastRow -le 3000 -and $lastCol -le 200)
    if ($small) {
      for ($r = 1; $r -le $lastRow; $r++) { if ($ws.Rows.Item($r).Hidden -eq $true) { $hiddenRows += $r } }
      for ($c = 1; $c -le $lastCol; $c++) { if ($ws.Columns.Item($c).Hidden -eq $true) { $hiddenCols += $c } }
      if ($ur.MergeCells -ne $false) {
        $seenMerge = @{}
        foreach ($c in $ur.Cells) { if ($c.MergeCells -eq $true) { $addr = $c.MergeArea.Address($false, $false); if (-not $seenMerge.ContainsKey($addr)) { $seenMerge[$addr] = 1; $merges += $addr } } }
      }
      if ($lastCol -le 60) { for ($c = 1; $c -le $lastCol; $c++) { $widths += [double]$ws.Columns.Item($c).ColumnWidth } }
    }
    if ([int]$ws.Visible -eq -1) {
      try { $ws.Activate(); $w = $xl.ActiveWindow; if ($w.FreezePanes) { $meta['freeze'] = [ordered]@{ rows = [int]$w.SplitRow; cols = [int]$w.SplitColumn } } } catch {}
    }
    # The text of a cell in a hidden column is "#", and of a number in a narrow column "####": in this copy (opened read only, closed
    # without saving) the hidden columns are shown and every column made at least 60 wide, after what the file says is written down.
    if ($small) {
      foreach ($c in $hiddenCols) { $ws.Columns.Item([int]$c).Hidden = $false }
      for ($c = 1; $c -le $lastCol; $c++) { $col = $ws.Columns.Item($c); if ([double]$col.ColumnWidth -lt 60) { $col.ColumnWidth = 60 } }
    }
    $found = @{}
    foreach ($kind in @(2, -4123)) {
      $set = $null
      try { $set = $ws.Cells.SpecialCells($kind) } catch { $set = $null }
      if ($null -eq $set) { continue }
      foreach ($area in $set.Areas) { foreach ($c in $area.Cells) {
        $key = '{0:D8},{1:D6}' -f $c.Row, $c.Column
        if ($found.ContainsKey($key)) { continue }
        if (-not [bool]$c.HasFormula -and $null -eq $c.Value2) { continue }
        $found[$key] = (J (Cell-Json $c $false))
      } }
    }
    $meta['hiddenRows'] = $hiddenRows; $meta['hiddenCols'] = $hiddenCols; $meta['merges'] = $merges; $meta['colWidths'] = $widths
    $head = (J $meta); $head = $head.Substring(0, $head.Length - 1)
    $lines = ($found.Keys | Sort-Object | ForEach-Object { '  ' + $found[$_] }) -join ",`n"
    [void]$sheetJson.Add($head + ',"cells":[' + "`n" + $lines + "`n" + ']}')
  }
  $top = [ordered]@{
    file = $file
    excel = [ordered]@{ version = [string]$xl.Version; build = [string]$xl.Build; locale = (Get-Culture).Name }
    date1904 = [bool]$wb.Date1904
    activeSheet = $active
  }
  $t = (J $top); $t = $t.Substring(0, $t.Length - 1)
  return $t + ',"sheets":[' + "`n" + ($sheetJson -join ",`n") + "`n" + ']}' + "`n"
}

function Open-Answer([string]$path, [string]$password, [string]$label, [string]$answerFile) {
  if ($password) { $wb = $xl.Workbooks.Open($path, 0, $true, $missing, $password) } else { $wb = $xl.Workbooks.Open($path, 0, $true) }
  try { $json = Answer-Of $wb $label } finally { $wb.Close($false) }
  [IO.File]::WriteAllText($answerFile, $json, $utf8)
  Write-Output ('  answer written: ' + $label)
}

try {
  for ($i = 0; $i -lt 40; $i++) { try { $null = $xl.Version; break } catch { Start-Sleep -Milliseconds 500 } }
  $xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.ScreenUpdating = $false; $xl.EnableEvents = $false
  try { $xl.AskToUpdateLinks = $false } catch {}
  Write-Output ('Excel ' + $xl.Version + ' build ' + $xl.Build + ' ' + (Get-Culture).Name)

  $specFile = Join-Path $build 'specs.json'
  & node (Join-Path $here 'excel-specs.mjs') --write $specFile | Out-Null
  $specs = ConvertFrom-Json ([IO.File]::ReadAllText($specFile, [Text.Encoding]::UTF8))
  $onlyList = @(); if ($Only) { $onlyList = $Only -split "," }
  $samplesOnly = @(); if ($OnlySamples) { $samplesOnly = $OnlySamples -split "," }
  foreach ($spec in @($specs.workbooks)) {
    if ($samplesOnly.Count -gt 0) { break }
    if ($onlyList.Count -gt 0 -and $onlyList -notcontains $spec.file) { continue }
    Write-Output ('Building ' + $spec.file)
    $path = Join-Path $build $spec.file
    Build-Workbook $spec $path
    if ($spec.answer) { Open-Answer $path $null ('excel/' + $spec.file) (Join-Path $answerDir ('excel\' + $spec.file + '.json')) }
  }
  if (-not $NoSamples) {
    $list = (& node (Join-Path $here 'index.mjs') --list-excel) -split ','
    if ($samplesOnly.Count -gt 0) { $list = $samplesOnly }
    foreach ($name in $list) {
      if (-not $name) { continue }
      if ($onlyList.Count -gt 0 -and $samplesOnly.Count -eq 0) { continue }
      $path = Join-Path (Join-Path $here 'samples') $name
      Write-Output ('Opening sample ' + $name)
      try { $target = Join-Path $answerDir ('samples\' + $name + '.json'); Open-Answer $path $null ('samples/' + $name) $target }
      catch { [void]$warnings.Add('Excel could not open sample ' + $name + ': ' + $_.Exception.Message) }
    }
  }
  $names = @($xl.UserName, $env:USERNAME, $env:COMPUTERNAME) | Where-Object { $_ }
} finally {
  try { $xl.Quit() } catch {}
  if ($xl) { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($xl) }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  $until = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $until -and ($mine | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })) { Start-Sleep -Milliseconds 500 }
  foreach ($p in $mine) { if (Get-Process -Id $p -ErrorAction SilentlyContinue) { Write-Output ('stopping the Excel this script started: ' + $p); Stop-Process -Id $p -Force } }
}

if (-not $NoScrub) {
  $args2 = @((Join-Path $here 'scrub.mjs'), '--from', $build, '--to', $outDir)
  foreach ($n in $names) { $args2 += @('--name', $n) }
  & node @args2
  foreach ($copy in @($specs.copies)) {
    $from = Join-Path $outDir $copy.from
    if ((Test-Path $from) -and ($onlyList.Count -eq 0)) { Copy-Item $from (Join-Path $outDir $copy.to) -Force; Write-Output ('copy ' + $copy.from + ' -> ' + $copy.to) }
  }
}
if (-not $NoScrub) {
  $answerFiles = @(Get-ChildItem -Path $answerDir -Recurse -Filter *.json | ForEach-Object { $_.FullName })
  $args3 = @((Join-Path $here 'scrub.mjs'), '--check') + $answerFiles
  foreach ($n in $names) { $args3 += @('--name', $n) }
  & node @args3 | Where-Object { $_ -notmatch ': clean$' }
}
foreach ($w in $warnings) { Write-Output ('WARNING: ' + $w) }
Write-Output ('built in ' + $build + ' (delete it when done)')
