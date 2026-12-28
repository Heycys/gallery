# make-functions.ps1 -- functions.xlsx (the cases of functions.mjs, calculated and saved by the copy of Excel on this machine) and
# answers/functions.json (what Excel says each gives). Windows PowerShell 5.1, ASCII on purpose: the cases come from functions.mjs as
# UTF-8 JSON.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-functions.ps1 -Work <an empty folder>
param([Parameter(Mandatory = $true)][string]$Work)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path

$specFile = Join-Path $Work 'functions-spec.json'
& node (Join-Path $here 'functions.mjs') --write $specFile
if ($LASTEXITCODE -ne 0) { throw 'functions.mjs failed' }
$spec = ConvertFrom-Json ([IO.File]::ReadAllText($specFile, [Text.Encoding]::UTF8))

try {
  Start-OwnExcel
  $wb = $xl.Workbooks.Add()
  try {
    while ($wb.Worksheets.Count -lt 2) { [void]$wb.Worksheets.Add($missing, $wb.Worksheets.Item($wb.Worksheets.Count)) }
    $d = $wb.Worksheets.Item(1); $d.Name = 'd'
    $f = $wb.Worksheets.Item(2); $f.Name = 'f'
    foreach ($pair in $spec.data) {
      $a = [string]$pair[0]; $v = $pair[1]
      if ($null -eq $v) { continue }
      $c = $d.Range($a)
      if ($v -is [string]) { $c.Value2 = [string]$v }
      elseif ($v -is [bool]) { $c.Value2 = [bool]$v }
      elseif ($v -is [System.Management.Automation.PSCustomObject]) {
        if ($v.PSObject.Properties.Name -contains 'f') { $c.Formula = [string]$v.f } else { $c.Value2 = "'" + [string]$v.text }
      }
      else { $c.Value2 = [double]$v }
    }
    $n = @($spec.cases).Count
    $refused = @{}
    $f.Activate()
    for ($i = 0; $i -lt $n; $i++) {
      $case = $spec.cases[$i]
      $f.Cells.Item($i + 1, 1).Value2 = [string]$case[0]
      $c = $f.Cells.Item($i + 1, 2)
      try { $c.Formula2 = [string]$case[1] } catch { $refused[$i] = 'refused'; $c.Value2 = 'refused'; continue }
      # a result of more than one cell would fill the rows below it: the case is kept as one that spills
      if ($c.HasSpill -eq $true -and $c.SpillingToRange.Count -gt 1) { $refused[$i] = 'spill'; $c.ClearContents(); $c.Value2 = 'spill' }
    }
    $xl.CalculateFull()
    $ur = $f.UsedRange
    if (($ur.Column + $ur.Columns.Count - 1) -gt 2) { throw ('a case spills past column B: ' + $ur.Address($false, $false)) }
    $values = $f.Range('B1:B' + $n).Value2
    $formulas = $f.Range('B1:B' + $n).Formula2
    $lines = New-Object System.Collections.ArrayList
    for ($i = 0; $i -lt $n; $i++) {
      $case = $spec.cases[$i]
      $cell = 'B' + ($i + 1)
      if ($refused[$i]) { $row = @($cell, [string]$case[0], [string]$case[1], [string]$refused[$i], $null) }
      else {
        $kv = Value-Of ($values[($i + 1), 1])
        $row = @($cell, [string]$case[0], [string]$case[1], $kv['t'], $kv['v'])
        $stored = [string]$formulas[($i + 1), 1]
        if ($stored -cne [string]$case[1]) { $row += $stored }
      }
      [void]$lines.Add((J $row))
    }
    $head = [ordered]@{ file = 'edit/functions.xlsx'; excel = [ordered]@{ version = [string]$xl.Version; build = [string]$xl.Build; locale = (Get-Culture).Name }; date1904 = $false }
    $text = J $head
    $text = $text.Substring(0, $text.Length - 1) + ',"cases":[' + "`n" + (($lines | ForEach-Object { '  ' + $_ }) -join ",`n") + "`n" + ']}' + "`n"
    New-Item -ItemType Directory -Force -Path (Join-Path $here 'answers') | Out-Null
    [IO.File]::WriteAllText((Join-Path $here 'answers\functions.json'), $text, $utf8)
    Write-Host ('cases ' + $n + ', refused by Excel ' + @($refused.Values | Where-Object { $_ -eq 'refused' }).Count + ', spilling ' + @($refused.Values | Where-Object { $_ -eq 'spill' }).Count)

    $build = Join-Path $Work 'functions'; $clean = Join-Path $Work 'functions-clean'
    foreach ($dir in @($build, $clean)) { if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }; New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $d.Activate()
    $wb.SaveAs((Join-Path $build 'functions.xlsx'), 51)
  } finally { $wb.Close($false) }
  $names = Get-OwnNames
  $args2 = @((Join-Path $here '..\scrub.mjs'), '--from', $build, '--to', $clean)
  foreach ($name in $names) { $args2 += @('--name', $name) }
  & node @args2
  if ($LASTEXITCODE -ne 0) { throw 'scrub failed' }
  Copy-Item (Join-Path $clean 'functions.xlsx') (Join-Path $here 'functions.xlsx') -Force
  $check = @((Join-Path $here '..\scrub.mjs'), '--check', (Join-Path $here 'answers\functions.json'))
  foreach ($name in $names) { $check += @('--name', $name) }
  & node @check
} finally {
  Stop-OwnExcel
}
