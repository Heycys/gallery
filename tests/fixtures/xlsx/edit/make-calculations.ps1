# make-calculations.ps1 -- answers/calculations.json: the formulas and workbooks of calculations.mjs, calculated by the copy of Excel on
# this machine, and formulas it copied; spills.xlsx and answers/spills.json: arrays that spill, typed into it. Windows PowerShell 5.1,
# ASCII on purpose, like excel.ps1.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-calculations.ps1 -Work <an empty folder>
#       [-Seed 1] [-Formulas 2500] [-Books 6] [-Changes 6] [-CheckOnly]
#
# -CheckOnly keeps nothing: it asks Excel something new (another -Seed) and holds Gallery's calculator to what it says.
param([Parameter(Mandatory = $true)][string]$Work, [int]$Seed = 1, [int]$Formulas = 2500, [int]$Books = 6, [int]$Changes = 6, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
& node (Join-Path $here 'calculations.mjs') --write $Work --seed $Seed --formulas $Formulas --books $Books --changes $Changes
if ($LASTEXITCODE -ne 0) { throw 'calculations.mjs failed' }
$spec = ConvertFrom-Json ([IO.File]::ReadAllText((Join-Path $Work 'spec.json'), [Text.Encoding]::UTF8))
$version = ''
# A text, a number or a formula of the list into a cell (ConvertFrom-Json wraps what it reads: cast where it is given to Excel).
function Set-Given([object]$range, $value) {
  if ($null -eq $value) { [void]$range.ClearContents() }
  elseif ($value -isnot [string]) { $range.Value2 = [double]$value }
  elseif ($value.StartsWith('=')) { $range.Formula2 = [string]$value }
  else { $range.Value2 = [string]$value }
}
try {
  Start-OwnExcel
  $version = [string]$xl.Version + ' build ' + [string]$xl.Build + ' ' + (Get-Culture).Name
  foreach ($name in [IO.File]::ReadAllLines((Join-Path $Work 'list.txt'))) {
    $wb = $null
    try { $wb = $xl.Workbooks.Open((Join-Path $Work ('in\' + $name)), 0, $true) } catch { Write-Host ('  ' + $name + ': REFUSED'); continue }
    try {
      $xl.CalculateFullRebuild()
      if ($name -like 'copies-*') {
        $sheet = $wb.Worksheets.Item('S')
        [void]$wb.Names.Add('Rate', '=T!$A$1')
        $from = $sheet.Range([string]$spec.copies.from)
        foreach ($to in $spec.copies.to) { [void]$from.Copy($sheet.Range([string]$to)) }
      }
      $wb.SaveAs((Join-Path $Work ('out\' + $name)), 51)
    } finally { $wb.Close($false) }
  }
  # arrays that spill: typed, calculated and saved; then each change to a copy of it
  $wb = $xl.Workbooks.Add()
  while ($wb.Worksheets.Count -gt 1) { $wb.Worksheets.Item($wb.Worksheets.Count).Delete() }
  $sheet = $wb.Worksheets.Item(1); $sheet.Name = 'S'
  foreach ($cell in $spec.spills.cells) {
    Set-Given $sheet.Range([string]$cell[0]) $cell[1]
  }
  $xl.CalculateFullRebuild()
  $whole = Join-Path $Work 'out\spills.xlsx'
  $wb.SaveAs($whole, 51); $wb.Close($false)
  $k = 0
  foreach ($change in $spec.spills.changes) {
    $wb = $xl.Workbooks.Open($whole, 0, $true)
    Set-Given $wb.Worksheets.Item('S').Range([string]$change[0]) $change[1]
    $xl.Calculate()
    $wb.SaveAs((Join-Path $Work ('out\spills-' + $k + '.xlsx')), 51); $wb.Close($false)
    $k += 1
  }
} finally { Stop-OwnExcel }
if ($CheckOnly) { & node (Join-Path $here 'calculations.mjs') --check $Work; exit $LASTEXITCODE }
& node (Join-Path $here 'calculations.mjs') --answers $Work --excel $version
if ($LASTEXITCODE -ne 0) { throw 'no answers' }
$raw = Join-Path $Work 'spills'; $clean = Join-Path $Work 'spills-clean'
foreach ($dir in @($raw, $clean)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
Copy-Item (Join-Path $Work 'out\spills.xlsx') $raw -Force
$names = @(Get-OwnNames)
$scrub = @((Join-Path $here '..\scrub.mjs'), '--from', $raw, '--to', $clean)
$check = @((Join-Path $here '..\scrub.mjs'), '--check', (Join-Path $here 'answers\calculations.json'), (Join-Path $here 'answers\spills.json'), (Join-Path $clean 'spills.xlsx'))
foreach ($name in $names) { $scrub += @('--name', $name); $check += @('--name', $name) }
& node @scrub
if ($LASTEXITCODE -ne 0) { throw 'scrub failed' }
& node @check
if ($LASTEXITCODE -ne 0) { throw 'a name or a path is left' }
Copy-Item (Join-Path $clean 'spills.xlsx') (Join-Path $here 'spills.xlsx') -Force
