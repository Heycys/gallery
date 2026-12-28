# make-names.ps1 -- src/formats/xlsx/formula/names.json: how many arguments each of Excel's functions takes, the prefix it is written
# with and whether it is volatile, asked of the copy of Excel on this machine. Each function of names.mjs is typed into a cell with 0,
# 1, 2 ... references as arguments: Excel refuses a count the function does not take. Calculation is manual, so nothing a function could
# fetch or call is ever run. Windows PowerShell 5.1, ASCII on purpose.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\fixtures\xlsx\edit\make-names.ps1 -Work <an empty folder>
param([Parameter(Mandatory = $true)][string]$Work)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Work = (Resolve-Path $Work).Path
$listFile = Join-Path $Work 'names.json'
& node (Join-Path $here 'names.mjs') --list $listFile
if ($LASTEXITCODE -ne 0) { throw 'names.mjs failed' }
# Windows PowerShell 5.1: @() around ConvertFrom-Json would give one element that is the whole array
$list = ConvertFrom-Json ([IO.File]::ReadAllText($listFile, [Text.Encoding]::UTF8))
# nothing of these may run, not even to see whether Excel knows the name
$never = @('WEBSERVICE', 'CALL', 'REGISTER.ID', 'RTD', 'IMAGE', 'STOCKHISTORY', 'TRANSLATE', 'DETECTLANGUAGE', 'EUROCONVERT', 'CUBEKPIMEMBER', 'CUBEMEMBER', 'CUBEMEMBERPROPERTY', 'CUBERANKEDMEMBER', 'CUBESET', 'CUBESETCOUNT', 'CUBEVALUE')

function Try-Count($cell, [string]$name, [int]$n) {
  $given = ''; if ($n -gt 0) { $given = (@('Z1') * $n) -join ',' }
  try { $cell.Formula2 = ('=' + $name + '(' + $given + ')'); return $true } catch { return $false }
}

try {
  Start-OwnExcel
  $wb = $xl.Workbooks.Add()
  try {
    $ws = $wb.Worksheets.Item(1); $ws.Name = 'names'
    $xl.Calculation = -4135  # manual
    $xl.CalculateBeforeSave = $false
    $rows = New-Object System.Collections.ArrayList
    $row = 0
    $scratch = $ws.Range('D1')
    foreach ($name in (@('NOSUCHFUNCTION') + $list)) {
      $row++
      $counts = New-Object System.Collections.ArrayList
      for ($n = 0; $n -le 12; $n++) { if (Try-Count $scratch $name $n) { [void]$counts.Add($n) } }
      if (($counts -contains 11) -or ($counts -contains 12)) {
        foreach ($n in @(253, 254, 255, 256)) { if (Try-Count $scratch $name $n) { [void]$counts.Add($n) } }
        if (@($counts | Where-Object { $_ -ge 253 }).Count -eq 0) { for ($n = 13; $n -le 40; $n++) { if (Try-Count $scratch $name $n) { [void]$counts.Add($n) } } }
      }
      $unknown = $false
      if ($counts.Count) {
        # the formula that is saved, for its prefix: the fewest arguments the function takes
        $first = @($counts | Sort-Object)[0]
        $cell = $ws.Cells.Item($row, 2)
        [void](Try-Count $cell $name $first)
        if ($never -notcontains $name) {
          try { [void]$cell.Calculate(); $v = $cell.Value2; if ($v -is [int] -and (($v -band 0xFFFF) -eq 2029)) { $unknown = $true } } catch {}
        }
      }
      $scratch.ClearContents() | Out-Null
      if ($row -gt 1) { [void]$rows.Add([ordered]@{ name = $name; row = $row; counts = @($counts); unknown = $unknown }) }
      else { if (-not $unknown) { Write-Host 'the unknown name did not give #NAME?: unknown names cannot be told apart' } }
      if ($row % 100 -eq 0) { Write-Host ('  ' + $row + ' names') }
    }
    $probe = [ordered]@{ excel = ('Excel ' + $xl.Version + ' build ' + $xl.Build); functions = @($rows) }
    [IO.File]::WriteAllText((Join-Path $Work 'probe.json'), (J $probe), $utf8)
    $file = Join-Path $Work 'probe.xlsx'
    if (Test-Path $file) { Remove-Item $file -Force }
    $wb.SaveAs($file, 51)
    # a manual workbook marks every cell ca="1": which functions are volatile is asked again with calculation on, without those that
    # must not run
    foreach ($r in $rows) { if ($never -contains $r.name) { $ws.Cells.Item($r.row, 2).ClearContents() | Out-Null } }
    $xl.Calculation = -4105
    $xl.CalculateFull()
    $calculated = Join-Path $Work 'probe-calculated.xlsx'
    if (Test-Path $calculated) { Remove-Item $calculated -Force }
    $wb.SaveAs($calculated, 51)
  } finally { $wb.Close($false) }
} finally {
  Stop-OwnExcel
}
& node (Join-Path $here 'names.mjs') --build (Join-Path $Work 'probe.json') (Join-Path $Work 'probe.xlsx') (Join-Path $Work 'probe-calculated.xlsx') (Join-Path $here '..\..\..\..\src\formats\xlsx\formula\names.json')
if ($LASTEXITCODE -ne 0) { throw 'names.mjs --build failed' }
