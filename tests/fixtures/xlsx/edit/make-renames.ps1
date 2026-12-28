# make-renames.ps1 -- renames.xlsx: a workbook in which everything that can name a sheet names one, made by the copy of Excel on this
# machine, and renames-excel.xlsx: the same with that sheet given another name by Excel itself, which Gallery's own renaming is held to
# (tests/unit/sheet-rename.mjs). Windows PowerShell 5.1, ASCII on purpose: the few Chinese words are written by their characters' numbers.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-renames.ps1 -Work <an empty folder>
param([Parameter(Mandatory = $true)][string]$Work)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
$built = Join-Path $Work 'built'; $clean = Join-Path $Work 'clean'
foreach ($d in @($built, $clean)) { if (Test-Path $d) { Remove-Item $d -Recurse -Force }; New-Item -ItemType Directory -Force -Path $d | Out-Null }

$data = -join [char[]](0x6570, 0x636E)                          # the sheet that is named
$report = -join [char[]](0x6C47, 0x603B)                        # the one that names it
$other = 'Q1 ' + (-join [char[]](0x660E, 0x7EC6))               # one more, for an address over several sheets
$renamed = "2026 " + (-join [char[]](0x9500, 0x552E)) + " & 'A'"  + '1' # what it is called then: with a space, an &, a quote
$renamed = $renamed.Trim()

function Tried([string]$what, $script) { try { & $script } catch { Write-Host ('  not made: ' + $what + ': ' + $_.Exception.Message) } }

try {
  Start-OwnExcel
  $wb = $xl.Workbooks.Add()
  try {
    while ($wb.Worksheets.Count -lt 3) { [void]$wb.Worksheets.Add($missing, $wb.Worksheets.Item($wb.Worksheets.Count)) }
    $d = $wb.Worksheets.Item(1); $d.Name = $data
    $o = $wb.Worksheets.Item(2); $o.Name = $other
    $r = $wb.Worksheets.Item(3); $r.Name = $report
    $d.Range('A1').Value2 = 'Area'; $d.Range('B1').Value2 = 'Q1'; $d.Range('C1').Value2 = 'Q2'
    for ($i = 2; $i -le 7; $i++) { $d.Cells.Item($i, 1).Value2 = ('N' + ($i % 3)); $d.Cells.Item($i, 2).Value2 = [double]($i * 10); $d.Cells.Item($i, 3).Value2 = [double]($i * 3) }
    $o.Range('B2').Value2 = 5
    $d.Range('E1').Formula = "=SUM('" + $data + "'!B2:B7)"        # it names itself

    # ---------- formulas ----------
    $q = "'" + $data + "'!"
    $r.Range('A1').Formula = '=SUM(' + $q + 'B2:B7)'
    $r.Range('A2').Formula = '=' + $q + 'B2&"' + $data + '!B2"'     # its name in words: stays
    $r.Range('A3').Formula = '=INDIRECT("' + $data + '!B3")'        # the same
    $r.Range('A4').Formula = "=SUM('" + $data + ':' + $other + "'!B2)" # over several sheets
    $r.Range('A5').Formula = '=VLOOKUP("N1",' + $q + '$A:$C,3,FALSE)'
    $r.Range('A6').Formula2 = '=SORT(' + $q + 'B2:B7)'
    $r.Range('B1').FormulaArray = '=SUM(' + $q + 'B2:B7*' + $q + 'C2:C7)'
    for ($i = 1; $i -le 4; $i++) { $r.Cells.Item($i, 3).Formula = '=' + $q + 'B' + ($i + 1) + '*2' }
    [void]$r.Range('C1').AutoFill($r.Range('C1:C6'), 0)
    $r.Range('B3').Value2 = 1

    # ---------- names ----------
    [void]$wb.Names.Add('Sales', ('=' + $q + '$B$2:$B$7'))
    [void]$d.Names.Add('Own', ('=' + $q + '$C$2'))
    $r.Range('D1').Formula = '=SUM(Sales)+' + $q + 'Own'
    $d.PageSetup.PrintArea = '$A$1:$C$7'
    $d.PageSetup.PrintTitleRows = '$1:$1'
    [void]$d.Range('A1:C7').AutoFilter()

    # ---------- a condition, rules, small lines, a table ----------
    [void]$r.Range('F1:F6').FormatConditions.Add(2, 0, ('=' + $q + '$B2>30'))
    $r.Range('F1:F6').FormatConditions.Item(1).Font.Bold = $true
    Tried 'a data bar' { $bar = $r.Range('G1:G6').FormatConditions.AddDatabar(); $bar.MaxPoint.Modify(4, ('=' + $q + '$B$7')); $bar.MinPoint.Modify(0, 0) }
    [void]$r.Range('F8').Validation.Add(3, 1, 1, ('=' + $q + '$A$2:$A$7'))
    [void]$r.Range('F9').Validation.Add(1, 1, 1, ('=' + $q + '$B$2'), ('=' + $q + '$B$7'))
    [void]$r.Range('H1').SparklineGroups.Add(1, ($q + 'B2:B7'))
    $r.Range('J1').Value2 = 'Key'; $r.Range('K1').Value2 = 'Got'
    $r.Range('J2').Value2 = 2; $r.Range('J3').Value2 = 3
    $lo = $r.ListObjects.Add(1, $r.Range('J1:K3'), $missing, 1); $lo.Name = 'Looked'
    $r.Range('K2').Formula = '=[@Key]*' + $q + '$B$2'

    # ---------- links ----------
    [void]$r.Hyperlinks.Add($r.Range('M1'), '', ($q + 'B3'), $missing, 'to a cell')
    [void]$r.Hyperlinks.Add($r.Range('M2'), 'https://example.com/', $missing, $missing, 'outside')
    $r.Range('M3').Formula = '=HYPERLINK("#' + $data + '!B3","in words")'

    # ---------- a chart, shapes, a control ----------
    $chart = $r.Shapes.AddChart2(201, 51, 20, 220, 360, 200).Chart
    while ($chart.SeriesCollection().Count -gt 0) { [void]$chart.SeriesCollection(1).Delete() }
    $s = $chart.SeriesCollection().NewSeries()
    $s.Name = '=' + $q + '$B$1'; $s.Values = '=' + $q + '$B$2:$B$7'; $s.XValues = '=' + $q + '$A$2:$A$7'
    Tried 'labels from cells' { $s.HasDataLabels = $true; [void]$s.DataLabels().Format.TextFrame2.TextRange.InsertChartField(7, ('=' + $q + '$C$2:$C$7')); $s.DataLabels().ShowRange = $true }
    $chart.HasTitle = $true; $chart.ChartTitle.Formula = '=' + $q + '$A$1'
    Tried 'a newer chart' { $r.Range('A1').Select | Out-Null; $d.Activate(); $d.Range('A1:B7').Select() | Out-Null; $new = $d.Shapes.AddChart2(410, 123, 200, 160, 300, 180) }
    $box = $r.Shapes.AddShape(1, 420, 220, 120, 40)
    $box.DrawingObject.Formula = '=' + $q + '$B$2'
    [void]$r.Hyperlinks.Add($box, '', ($q + 'A1'))
    $list = $r.Shapes.AddFormControl(6, 420, 280, 120, 60)
    $list.ControlFormat.ListFillRange = $q + '$A$2:$A$7'; $list.ControlFormat.LinkedCell = $q + '$G$1'

    # ---------- a pivot table over it, and its chart ----------
    $p = $wb.Worksheets.Add($missing, $wb.Worksheets.Item(3)); $p.Name = 'Pivot'
    $cache = $wb.PivotCaches().Create(1, ($q + 'R1C1:R7C3'))
    $pt = $cache.CreatePivotTable("Pivot!R3C1", 'PivotOne')
    $pt.PivotFields('Area').Orientation = 1
    [void]$pt.AddDataField($pt.PivotFields('Q1'))
    $pt2 = $wb.PivotCaches().Create(1, ($q + 'R1C1:R7C3')).CreatePivotTable(($q + 'R12C1'), 'PivotTwo') # one that stands on it
    $pt2.PivotFields('Area').Orientation = 1
    [void]$pt2.AddDataField($pt2.PivotFields('Q2'))
    $pc = $r.Shapes.AddChart2(201, 51, 20, 440, 360, 200).Chart
    $pc.SetSourceData($pt2.TableRange1)

    # ---------- a sheet that is a chart ----------
    $cs = $wb.Charts.Add($missing, $wb.Sheets.Item($wb.Sheets.Count)); $cs.Name = 'Chart1'
    $cs.ChartType = 51; $cs.SetSourceData($d.Range('A1:B7'))
    $r.Activate()
    $wb.SaveAs((Join-Path $built 'renames.xlsx'), 51)
    $d.Name = $renamed
    $wb.SaveAs((Join-Path $built 'renames-excel.xlsx'), 51)
  } finally { $wb.Close($false) }
  $names = Get-OwnNames
  $args2 = @((Join-Path $here '..\scrub.mjs'), '--from', $built, '--to', $clean)
  foreach ($n in $names) { $args2 += @('--name', $n) }
  & node @args2
  if ($LASTEXITCODE -ne 0) { throw 'scrub failed' }
  Copy-Item (Join-Path $clean 'renames.xlsx') (Join-Path $here 'renames.xlsx') -Force
  Copy-Item (Join-Path $clean 'renames-excel.xlsx') (Join-Path $here 'renames-excel.xlsx') -Force
} finally { Stop-OwnExcel }
