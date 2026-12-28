# make-more-functions.ps1 -- answers/more-functions.json: the formulas of more-functions.mjs, calculated by the copy of Excel on this machine
# as they stand and after each change. Windows PowerShell 5.1, ASCII on purpose, like excel.ps1.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-more-functions.ps1 -Work <an empty folder>
#       [-Seed 1] [-Formulas 1200] [-Changes 3] [-CheckOnly]
#
# -CheckOnly keeps nothing: it asks Excel something new (another -Seed) and holds Gallery's calculator to what it says.
param([Parameter(Mandatory = $true)][string]$Work, [int]$Seed = 1, [int]$Formulas = 1200, [int]$Changes = 3, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
$script = Join-Path $here 'more-functions.mjs'
& node $script --write $Work --seed $Seed --formulas $Formulas --changes $Changes
if ($LASTEXITCODE -ne 0) { throw 'more-functions.mjs failed' }
$version = ''
$names = @()
$refused = @()
try {
  Start-OwnExcel
  $version = [string]$xl.Version + ' build ' + [string]$xl.Build + ' ' + (Get-Culture).Name
  $names = @(Get-OwnNames)
  foreach ($name in [IO.File]::ReadAllLines((Join-Path $Work 'list.txt'))) {
    $wb = $null
    try { $wb = $xl.Workbooks.Open((Join-Path $Work ('in\' + $name)), 0, $true) } catch { $refused += $name; continue }
    try {
      $xl.CalculateFullRebuild()
      $wb.SaveAs((Join-Path $Work ('out\' + $name)), 51)
    } finally { $wb.Close($false) }
  }
} finally { Stop-OwnExcel }
if ($refused.Count) { throw ('Excel refuses ' + ($refused -join ', ')) }
if ($CheckOnly) { & node $script --check $Work; exit $LASTEXITCODE }
& node $script --answers $Work --excel $version
if ($LASTEXITCODE -ne 0) { throw 'no answers' }
$check = @((Join-Path $here '..\scrub.mjs'), '--check', (Join-Path $here 'answers\more-functions.json'))
foreach ($name in $names) { $check += @('--name', $name) }
& node @check
if ($LASTEXITCODE -ne 0) { throw 'a name or a path is left' }
