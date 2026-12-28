# ask.ps1 -- formulas asked of the copy of Excel on this machine: each is put into a cell of a copy of base.xlsx and what became of it
# is written down. Windows PowerShell 5.1, ASCII on purpose. Used by args.mjs and typed.mjs (README.md, "Making them again").
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\ask.ps1 -List <[[cell, "=formula"]] .json> -Out <said.json> [-Plain]
#
# Of each: "typed" { f, t, v, spill } as somebody types it today (Formula2), or null where Excel refuses it; "plain" { f, t, v } the same
# formula as the plain one of a file reads (Formula): Excel then says it with an @ wherever one cell of an area is taken, or null.
# With -Plain only the second is asked.
param([Parameter(Mandatory = $true)][string]$List, [Parameter(Mandatory = $true)][string]$Out, [switch]$Plain)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
$asked = ConvertFrom-Json ([IO.File]::ReadAllText($List, [Text.Encoding]::UTF8))
$said = New-Object System.Collections.ArrayList

function Empty-Cell($c) {
  try { [void]$c.ClearContents(); return } catch {}
  [void]$c.CurrentArray.ClearContents()
}
function What-Is($c, [bool]$spills) {
  $kv = Value-Of $c.Value2
  $o = [ordered]@{ f = [string]$c.Formula2; t = $kv['t']; v = $kv['v'] }
  if ($spills) { $sp = $false; try { $sp = [bool]$c.HasSpill } catch {}; if ($sp) { $o['spill'] = $c.SpillingToRange.Address($false, $false) } }
  return $o
}

try {
  Start-OwnExcel
  $version = [string]$xl.Version + ' build ' + [string]$xl.Build + ', ' + (Get-Culture).Name
  $wb = $xl.Workbooks.Open((Join-Path $here 'base.xlsx'), 0, $true)
  try {
    $xl.ScreenUpdating = $false
    $ws = $wb.Worksheets.Item(1)
    foreach ($pair in $asked) {
      $c = $ws.Range([string]$pair[0]); $f = [string]$pair[1]
      $o = [ordered]@{}
      if (-not $Plain) {
        $o['typed'] = $null
        $took = $false; try { $c.Formula2 = $f; $took = $true } catch {}
        if ($took) { $o['typed'] = What-Is $c $true; Empty-Cell $c }
      }
      $o['plain'] = $null
      $took = $false; try { $c.Formula = $f; $took = $true } catch {}
      if ($took) { $o['plain'] = What-Is $c $false; Empty-Cell $c }
      [void]$said.Add((J $o))
      if ($said.Count % 2000 -eq 0) { Write-Host ('  ' + $said.Count + ' of ' + $asked.Count) }
    }
  } finally { $wb.Close($false) }
} finally { Stop-OwnExcel }
[IO.File]::WriteAllText($Out, '{"excel":' + (J $version) + ',"said":[' + "`n" + ($said -join ",`n") + "`n]}", $utf8)
