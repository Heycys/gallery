# make-edit.ps1 -- the originals of this folder (base.xlsx, strict.xlsx) made by the copy of Excel on this machine, and Excel's answer
# about every edited file of edits.mjs (answers/<edit>.json). Windows PowerShell 5.1, ASCII on purpose: every Chinese name comes from
# edits.mjs as UTF-8 JSON.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-edit.ps1 -Work <an empty folder> [-Originals] [-Answers] [-Only 02-dependents-cleared,...]
#
# -Originals builds the workbooks again (the answers must then be made again too: -Answers). -Answers writes the edited files of
# edits.mjs into <Work>\made and asks Excel about each. Only the Excel this script starts is stopped.
param(
  [Parameter(Mandatory = $true)][string]$Work,
  [switch]$Originals,
  [switch]$Answers,
  [string]$Only = ''
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path

$wordsFile = Join-Path $Work 'words.json'
& node (Join-Path $here 'edits.mjs') --words $wordsFile
$w = ConvertFrom-Json ([IO.File]::ReadAllText($wordsFile, [Text.Encoding]::UTF8))

function To2D($rows) {
  $r = @($rows).Count; $c = @($rows[0]).Count
  $arr = New-Object 'object[,]' $r, $c
  for ($i = 0; $i -lt $r; $i++) { for ($j = 0; $j -lt $c; $j++) { $v = $rows[$i][$j]; if ($v -is [int] -or $v -is [long] -or $v -is [decimal]) { $v = [double]$v }; $arr[$i, $j] = $v } }
  return , $arr
}

function Build-Base([string]$path, [string]$picture) {
  $wb = $xl.Workbooks.Add()
  try {
    while ($wb.Worksheets.Count -lt 4) { [void]$wb.Worksheets.Add($missing, $wb.Worksheets.Item($wb.Worksheets.Count)) }
    $names = @($w.sales, $w.pivot, $w.form, $w.model)
    for ($i = 0; $i -lt 4; $i++) { $wb.Worksheets.Item($i + 1).Name = $names[$i] }
    $ws = $wb.Worksheets.Item(1)
    $ws.Range('A1:F1').Value2 = To2D(, @($w.heads))
    for ($r = 2; $r -le 11; $r++) {
      $ws.Cells.Item($r, 1).Value2 = [string]$w.regions[($r - 2) % 3]
      $ws.Cells.Item($r, 2).Value2 = [string]($w.product + [string]$r)
      $ws.Cells.Item($r, 3).Value2 = [double]($r * 2)
      $ws.Cells.Item($r, 4).Value2 = [double]($r + 0.5)
    }
    $ws.Range('F2').Value2 = [string]$w.note
    $lo = $ws.ListObjects.Add(1, $ws.Range('A1:F11'), $missing, 1)
    $lo.Name = 'SalesTable'
    $ws.Range('E2:E11').Formula = '=C2*D2'
    $lo.ShowTotals = $true
    $lo.ListColumns.Item(3).TotalsCalculation = 1
    $lo.ListColumns.Item(5).TotalsCalculation = 1
    $lo.ListColumns.Item(6).TotalsCalculation = 0
    $ws.Range('H1').Value2 = [string]$w.sum; $ws.Range('H2').Formula = '=SUM(E2:E11)'; $ws.Range('H3').Formula = '=H2*2'
    $ws.Range('I1').Value2 = [string]$w.plusOne; $ws.Range('I2:I6').Formula = '=C2+1'
    $ws.Range('J1').Value2 = [string]$w.arrayHead; $ws.Range('J2:J4').FormulaArray = '=C2:C4*10'
    $ws.Range('K1').Value2 = [string]$w.spillHead; $ws.Range('K2').Formula2 = '=C2:C4+100'
    $ws.Range('M1:N2').Merge(); $ws.Range('M1').Value2 = [string]$w.merged
    $ws.Range('O1').Value2 = [string]$w.rate; $ws.Range('O2').Value2 = 0.1; $ws.Range('O2').NumberFormat = '0.00%'; $ws.Range('O2').Interior.Color = 65535
    [void]$wb.Names.Add('Rate', ("='" + $w.sales + "'!`$O`$2"))
    $ws.Range('P1').Value2 = [string]$w.taxed; $ws.Range('P2').Formula = '=H2*(1+Rate)'
    $ws.Range('Q1').Value2 = [string]$w.total; $ws.Range('Q2').Formula = ('=SUM(SalesTable[' + $w.heads[2] + '])')
    $ws.Range('R1').Value2 = [string]$w.other
    $ws.Range('R2').Formula = '=A2&"-"&C2'
    $ws.Range('R3').Formula = '=C2>3'
    $ws.Range('R4').Formula = '=1/0'
    $ws.Range('R5').Formula = '=INDIRECT("H2")'
    $ws.Range('R6').Formula = '=SUM(OFFSET(C2,0,0,3,1))'
    [void]$ws.Hyperlinks.Add($ws.Range('T2'), 'https://example.com/', $missing, $missing, [string]$w.link)
    $ws.Range('A14').Value2 = [string]$w.regions[0]
    [void]$ws.Range('A14').Validation.Add(3, 1, 1, [string]($w.regions -join ','))
    $ws.Range('B14').Value2 = 5
    [void]$ws.Range('B14').Validation.Add(1, 1, 1, '1', '100')
    $ws.Range('C14').Value2 = 46023; $ws.Range('C14').NumberFormat = 'yyyy/m/d'
    [void]$ws.Range('C14').Validation.Add(4, 1, 1, '2026/1/1', '2026/12/31')
    [void]$ws.Range('C2:C11').FormatConditions.AddColorScale(3)
    [void]$ws.Range('B2').AddComment([string]$w.comment)
    $ws.Rows.Item(20).NumberFormat = '0.00%'; $ws.Range('A20').Value2 = 0.5
    $ws.Columns.Item(22).Font.Italic = $true; $ws.Range('V1').Value2 = [string]$w.italic
    $ws.Range('W1').Value2 = [string]$w.hidden; $ws.Columns.Item(23).Hidden = $true
    $ws.Rows.Item(9).Hidden = $true
    $chart = $ws.Shapes.AddChart2(201, 51, 20, 360, 360, 200)
    $chart.Chart.SetSourceData($ws.Range('B1:C11'))

    $p = $wb.Worksheets.Item(2)
    $cache = $wb.PivotCaches().Create(1, 'SalesTable')
    $pt = $cache.CreatePivotTable(("'" + $w.pivot + "'!R3C1"), 'Pivot1')
    $pt.PivotFields($w.heads[0]).Orientation = 1
    [void]$pt.AddDataField($pt.PivotFields($w.heads[2]))
    $p.Range('H1').Formula = ("='" + $w.sales + "'!H2")
    $p.Range('H2').Formula = '=H1+1'

    $f = $wb.Worksheets.Item(3)
    $f.Range('A1').Value2 = 5
    $f.Range('B1').Value2 = [string]$w.fill
    $f.Range('B2').Value2 = 10; $f.Range('B2:B3').Locked = $false
    $f.Range('C2').Formula = '=B2*2'
    $f.Range('D2').Formula = ("='" + $w.sales + "'!C2*2")
    $f.Protect()

    $m = $wb.Worksheets.Item(4)
    $m.Range('B1').Value2 = 100
    $m.Range('A5').Value2 = 1; $m.Range('A6').Value2 = 2; $m.Range('A7').Value2 = 3
    $m.Range('B4').Formula = '=B1*2'
    [void]$m.Range('A4:B7').Table($missing, $m.Range('B1'))
    try { $m.Range('D1').InsertPictureInCell($picture); Write-Host '  a picture was put in a cell' } catch { Write-Host ('  no picture in a cell: ' + $_.Exception.Message) }

    $ws.Activate()
    $wb.SaveAs($path, 51)
  } finally { $wb.Close($false) }
}

function Scrub-Into([string]$fromDir, [string]$toDir) {
  $names = Get-OwnNames
  $args2 = @((Join-Path $here '..\scrub.mjs'), '--from', $fromDir, '--to', $toDir)
  foreach ($n in $names) { $args2 += @('--name', $n) }
  & node @args2
  if ($LASTEXITCODE -ne 0) { throw 'scrub failed' }
}

try {
  Start-OwnExcel
  if ($Originals) {
    $build = Join-Path $Work 'build'; $clean = Join-Path $Work 'clean'
    foreach ($d in @($build, $clean)) { if (Test-Path $d) { Remove-Item $d -Recurse -Force }; New-Item -ItemType Directory -Force -Path $d | Out-Null }
    $picture = Join-Path $Work 'dot.png'
    & node (Join-Path $here 'edits.mjs') --picture $picture
    Build-Base (Join-Path $build 'base.xlsx') $picture
    Scrub-Into $build $clean
    Copy-Item (Join-Path $clean 'base.xlsx') (Join-Path $here 'base.xlsx') -Force
    # the same workbook saved again as Strict Open XML, from the clean copy
    $strictBuild = Join-Path $Work 'strict'; $strictClean = Join-Path $Work 'strict-clean'
    foreach ($d in @($strictBuild, $strictClean)) { if (Test-Path $d) { Remove-Item $d -Recurse -Force }; New-Item -ItemType Directory -Force -Path $d | Out-Null }
    $wb = $xl.Workbooks.Open((Join-Path $here 'base.xlsx'), 0, $true)
    try { $wb.SaveAs((Join-Path $strictBuild 'strict.xlsx'), 61) } finally { $wb.Close($false) }
    Scrub-Into $strictBuild $strictClean
    Copy-Item (Join-Path $strictClean 'strict.xlsx') (Join-Path $here 'strict.xlsx') -Force
  }
  if ($Answers) {
    $made = Join-Path $Work 'made'
    if (Test-Path $made) { Remove-Item $made -Recurse -Force }
    $argsMade = @((Join-Path $here 'edits.mjs'), '--write', $made)
    if ($Only) { $argsMade += @('--only', $Only) }
    $listText = & node @argsMade
    if ($LASTEXITCODE -ne 0) { throw 'edits.mjs --write failed' }
    $list = ConvertFrom-Json ($listText -join "`n")
    $answerDir = Join-Path $here 'answers'
    New-Item -ItemType Directory -Force -Path $answerDir | Out-Null
    foreach ($e in $list) {
      $path = Join-Path $made $e.file
      if ($e.protectedView) { Set-Content -LiteralPath $path -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3" }
      Write-Answer $path ('edit/' + $e.name) (Join-Path $answerDir ($e.name + '.json')) ([bool]$e.protectedView)
    }
    $names = Get-OwnNames
    $check = @((Join-Path $here '..\scrub.mjs'), '--check') + @(Get-ChildItem $answerDir -Filter *.json | ForEach-Object { $_.FullName })
    foreach ($n in $names) { $check += @('--name', $n) }
    & node @check | Where-Object { $_ -notmatch ': clean$' }
  }
} finally {
  Stop-OwnExcel
}
