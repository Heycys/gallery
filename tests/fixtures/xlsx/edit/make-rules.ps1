# make-rules.ps1 -- rules.xlsx (the rules of rules.mjs, set and saved by the copy of Excel on this machine) and answers/rules.json (what
# Excel says of every value: whether its rule lets it stand), with the same of the workbook rules.mjs writes itself. Windows PowerShell
# 5.1, ASCII on purpose: the rules come from rules.mjs as UTF-8 JSON.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-rules.ps1 -Work <an empty folder>
param([Parameter(Mandatory = $true)][string]$Work)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
$specFile = Join-Path $Work 'rules-spec.json'; $writtenFile = Join-Path $Work 'rules-written.xlsx'
& node (Join-Path $here 'rules.mjs') --write $specFile $writtenFile
if ($LASTEXITCODE -ne 0) { throw 'rules.mjs failed' }
$spec = ConvertFrom-Json ([IO.File]::ReadAllText($specFile, [Text.Encoding]::UTF8))

function Put($c, $v) {
  if ($null -eq $v) { return }
  if ($v -is [bool]) { $c.Value2 = [bool]$v }
  elseif ($v -is [System.Management.Automation.PSCustomObject]) {
    $names = @($v.PSObject.Properties | ForEach-Object { $_.Name })
    if ($names -contains 'f') { $c.Formula = [string]$v.f }
    elseif ($names -contains 'e') { $c.Value2 = [string]$v.e }
    else { $c.Value2 = "'" + [string]$v.s }
  }
  else { $c.Value2 = [double]$v }
}
# What Excel says of one cell: { stands, formula1, formula2 } (stands null: no rule there)
function Ask($c) {
  $o = [ordered]@{}
  try { $o['type'] = [int]$c.Validation.Type } catch { $o['type'] = $null; $o['stands'] = $null; return $o }
  $o['stands'] = [bool]$c.Validation.Value
  return $o
}

try {
  Start-OwnExcel
  $wb = $xl.Workbooks.Add()
  $lines = New-Object System.Collections.ArrayList
  try {
    while ($wb.Worksheets.Count -lt 2) { [void]$wb.Worksheets.Add($missing, $wb.Worksheets.Item($wb.Worksheets.Count)) }
    $rulesName = -join ([char]0x89C4, [char]0x5219); $dataName = -join ([char]0x540D, [char]0x5355)
    $r = $wb.Worksheets.Item(1); $r.Name = $rulesName
    $d = $wb.Worksheets.Item(2); $d.Name = $dataName
    foreach ($p in $spec.data.PSObject.Properties) { Put $d.Range($p.Name) $p.Value }
    foreach ($n in $spec.names) { [void]$wb.Names.Add([string]$n.name, [string]$n.refers) }
    $r.Activate()
    foreach ($rule in $spec.rules) {
      $row = [int]$rule.row; $values = @($rule.values)
      $r.Cells.Item($row, 1).Value2 = [string]$rule.id
      for ($i = 0; $i -lt $values.Count; $i++) { Put $r.Cells.Item($row, $i + 2) $values[$i] }
      if ($rule.below) { $limits = @($rule.below); for ($i = 0; $i -lt $limits.Count; $i++) { Put $r.Cells.Item($row + 1, $i + 2) $limits[$i] } }
      $area = $r.Range($r.Cells.Item($row, 2), $r.Cells.Item($row, $values.Count + 1))
      $r.Cells.Item($row, 2).Select() | Out-Null
      $operator = 1; if ($null -ne $rule.operator) { $operator = [int]$rule.operator }
      try {
        if ($null -ne $rule.f2) { [void]$area.Validation.Add([int]$rule.type, [int]$rule.style, $operator, [string]$rule.f1, [string]$rule.f2) }
        else { [void]$area.Validation.Add([int]$rule.type, [int]$rule.style, $operator, [string]$rule.f1) }
      } catch { Write-Host ('  rule ' + $rule.id + ' was not taken: ' + $_.Exception.Message); throw }
      $v = $area.Validation
      $v.IgnoreBlank = [bool]$rule.blank
      if ($rule.quiet) { $v.ShowError = $false }
      if ($rule.hidden) { $v.InCellDropdown = $false }
      if ($rule.title) { $v.ErrorTitle = [string]$rule.title }
      if ($rule.error) { $v.ErrorMessage = [string]$rule.error }
      if ($rule.promptTitle) { $v.InputTitle = [string]$rule.promptTitle }
      if ($rule.prompt) { $v.InputMessage = [string]$rule.prompt }
      if ($rule.noPrompt) { $v.ShowInput = $false }
    }
    foreach ($n in $spec.names) { if ($n.then) { $wb.Names.Item([string]$n.name).RefersTo = [string]$n.then } }
    foreach ($p in $spec.later.PSObject.Properties) { Put $d.Range($p.Name) $p.Value }
    $xl.CalculateFull()
    foreach ($rule in $spec.rules) {
      $values = @($rule.values)
      for ($i = 0; $i -lt $values.Count; $i++) {
        $c = $r.Cells.Item([int]$rule.row, $i + 2)
        $kv = Value-Of $c.Value2
        $a = Ask $c
        [void]$lines.Add((J @([string]$rule.id, $c.Address($false, $false), $kv['t'], $kv['v'], $a['stands'])))
      }
    }
    $build = Join-Path $Work 'rules'; $clean = Join-Path $Work 'rules-clean'
    foreach ($dir in @($build, $clean)) { if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }; New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $r.Range('A1').Select() | Out-Null
    $wb.SaveAs((Join-Path $build 'rules.xlsx'), 51)
  } finally { $wb.Close($false) }

  # the workbook written by hand: does Excel open it, and what does it say of its cells
  $writtenLines = New-Object System.Collections.ArrayList
  $opens = $true; $refusal = ''
  try { $wb = $xl.Workbooks.Open($writtenFile, 0, $true) } catch { $opens = $false; $refusal = ([string]$_.Exception.Message -replace '\s+', ' ' -replace "[A-Za-z]:\\[^'""]*\\", '').Trim(); Write-Host ('written: REFUSED ' + $refusal) }
  if ($opens) {
    try {
      $w = $wb.Worksheets.Item(1)
      foreach ($a in $spec.writtenCells) {
        $c = $w.Range([string]$a); $kv = Value-Of $c.Value2; $said = Ask $c
        [void]$writtenLines.Add((J @([string]$a, $kv['t'], $kv['v'], $said['type'], $said['stands'])))
      }
    } finally { $wb.Close($false) }
  }

  $head = [ordered]@{ file = 'edit/rules.xlsx'; excel = [ordered]@{ version = [string]$xl.Version; build = [string]$xl.Build; locale = (Get-Culture).Name } }
  $text = J $head
  $text = $text.Substring(0, $text.Length - 1) + ',"values":[' + "`n" + (($lines | ForEach-Object { '  ' + $_ }) -join ",`n") + "`n" + '],"writtenOpens":' + (J $opens) + ',"written":[' + "`n" + (($writtenLines | ForEach-Object { '  ' + $_ }) -join ",`n") + "`n" + ']}' + "`n"
  New-Item -ItemType Directory -Force -Path (Join-Path $here 'answers') | Out-Null
  [IO.File]::WriteAllText((Join-Path $here 'answers\rules.json'), $text, $utf8)
  Write-Host ('values ' + $lines.Count + ', written ' + $writtenLines.Count)
  $names = Get-OwnNames
  $args2 = @((Join-Path $here '..\scrub.mjs'), '--from', $build, '--to', $clean)
  foreach ($name in $names) { $args2 += @('--name', $name) }
  & node @args2
  if ($LASTEXITCODE -ne 0) { throw 'scrub failed' }
  Copy-Item (Join-Path $clean 'rules.xlsx') (Join-Path $here 'rules.xlsx') -Force
  $check = @((Join-Path $here '..\scrub.mjs'), '--check', (Join-Path $here 'answers\rules.json'))
  foreach ($name in $names) { $check += @('--name', $name) }
  & node @check
} finally {
  Stop-OwnExcel
}
