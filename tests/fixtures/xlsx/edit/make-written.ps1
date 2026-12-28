# make-written.ps1 -- answers/written.json: the formulas of written.mjs, each written into a copy of base.xlsx, opened by the copy of
# Excel on this machine: whether the workbook opens, the formula as Excel says it, its value. Windows PowerShell 5.1, ASCII on purpose.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-written.ps1 -Work <an empty folder>
param([Parameter(Mandatory = $true)][string]$Work)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
& node (Join-Path $here 'written.mjs') --write $Work
if ($LASTEXITCODE -ne 0) { throw 'written.mjs failed' }
$list = ConvertFrom-Json ([IO.File]::ReadAllText((Join-Path $Work 'list.json'), [Text.Encoding]::UTF8))
$said = New-Object System.Collections.ArrayList
$version = ''
try {
  Start-OwnExcel
  $version = [string]$xl.Version + ' build ' + [string]$xl.Build + ', ' + (Get-Culture).Name
  foreach ($pair in $list) {
    $o = [ordered]@{ opens = $false }
    $wb = $null
    try { $wb = $xl.Workbooks.Open((Join-Path $Work $pair[0]), 0, $true) } catch {}
    if ($wb) {
      $c = $wb.Worksheets.Item(1).Range([string]$pair[1])
      $kv = Value-Of $c.Value2
      $o['opens'] = $true; $o['f'] = [string]$c.Formula; $o['t'] = $kv['t']; $o['v'] = $kv['v']
      $wb.Close($false)
    }
    [void]$said.Add((J $o))
  }
} finally { Stop-OwnExcel }
[IO.File]::WriteAllText((Join-Path $Work 'said.json'), '[' + ($said -join ",`n") + ']', $utf8)
& node (Join-Path $here 'written.mjs') --answers $Work --excel $version
if ($LASTEXITCODE -ne 0) { throw 'written.mjs failed' }
