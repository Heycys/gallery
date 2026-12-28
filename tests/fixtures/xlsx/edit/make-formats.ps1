# make-formats.ps1 -- answers/formats.json: the number format Excel gives a cell that has none when one of the formulas of formats.mjs is
# typed into it. Windows PowerShell 5.1, ASCII on purpose.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-formats.ps1 -Work <an empty folder>
param([Parameter(Mandatory = $true)][string]$Work)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
& node (Join-Path $here 'formats.mjs') --list (Join-Path $Work 'list.json')
if ($LASTEXITCODE -ne 0) { throw 'formats.mjs failed' }
$list = ConvertFrom-Json ([IO.File]::ReadAllText((Join-Path $Work 'list.json'), [Text.Encoding]::UTF8))
$said = New-Object System.Collections.ArrayList
try {
  Start-OwnExcel
  $version = [string]$xl.Version + ' build ' + [string]$xl.Build + ', ' + (Get-Culture).Name
  $wb = $xl.Workbooks.Add()
  $ws = $wb.Worksheets.Item(1)
  $general = [string]$ws.Range('Z1').NumberFormat
  foreach ($cell in $list.cells) {
    $c = $ws.Range([string]$cell[0])
    if ([string]$cell[2] -ne '') { $c.NumberFormat = [string]$cell[2] }
    if ($cell[1] -is [string]) { $c.Value2 = [string]$cell[1] } elseif ($null -ne $cell[1]) { $c.Value2 = [double]$cell[1] }
  }
  $o = $wb.Worksheets.Add(); $o.Name = 'Other'; [void]$ws.Range('A1:A2').Copy($o.Range('A1'))
  # a table: a day and a sum of money
  $ws.Range('H1').Value2 = [string][char]0x65E5 + [char]0x671F; $ws.Range('I1').Value2 = [string][char]0x91D1 + [char]0x989D
  foreach ($r in 2, 3) { [void]$ws.Range('A1').Copy($ws.Range('H' + $r)); [void]$ws.Range('A5').Copy($ws.Range('I' + $r)) }
  $table = $ws.ListObjects.Add(1, $ws.Range('H1:I3'), $null, 1); $table.Name = 'SalesTable'
  [void]$wb.Names.Add('Day', $ws.Range('A1')); [void]$wb.Names.Add('Days', $ws.Range('A1:A2'))
  foreach ($f in $list.formulas) {
    $c = $ws.Range('C2')
    [void]$c.Clear()
    $c.Formula2 = '=' + [string]$f
    [void]$said.Add([string]$c.NumberFormat)
  }
  $wb.Close($false)
} finally { Stop-OwnExcel }
[IO.File]::WriteAllText((Join-Path $Work 'said.json'), (J ([ordered]@{ excel = $version; general = $general; said = $said })), $utf8)
& node (Join-Path $here 'formats.mjs') --answers (Join-Path $Work 'said.json')
if ($LASTEXITCODE -ne 0) { throw 'formats.mjs failed' }
