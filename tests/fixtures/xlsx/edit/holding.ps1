# holding.ps1 -- a hidden Excel of its own that has a workbook open as a person has, for tests/unit/sheet-write-excel.mjs. ASCII on purpose.
# It opens the workbook to change it, writes the file `opened` into -Signals, and waits for the file `go` there; then it writes -Value into
# -Cell of the first sheet, saves, closes the workbook, and writes `closed`. Only the Excel started here is ever stopped.
param([Parameter(Mandatory = $true)][string]$File, [Parameter(Mandatory = $true)][string]$Signals, [string]$Cell = 'O5', [double]$Value = 42)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'excel.ps1')
$wb = $null
try {
  Start-OwnExcel
  $wb = $xl.Workbooks.Open($File, 0, $false)
  [IO.File]::WriteAllText((Join-Path $Signals 'opened'), [string][bool]$wb.ReadOnly)
  for ($i = 0; $i -lt 600 -and -not (Test-Path (Join-Path $Signals 'go')); $i++) { Start-Sleep -Milliseconds 100 }
  $wb.Worksheets.Item(1).Range($Cell).Value2 = $Value
  $wb.Save()
  $wb.Close($false)
  $wb = $null
  [IO.File]::WriteAllText((Join-Path $Signals 'closed'), '')
} finally {
  if ($wb) { try { $wb.Close($false) } catch {} }
  Stop-OwnExcel
}
