# answers.ps1 -- what a hidden Excel of its own says of every workbook of a folder, each in a file beside it (name.xlsx: name.json, as
# excel.ps1 Write-Answer writes it): whether it opens as it is, what each sheet has, and every cell with its value, its formula, what it
# shows, its number format, bold and italic (tests/unit/sheet-looks-excel.mjs). ASCII on purpose. Opened read only.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File answers.ps1 -Folder <the folder>
param([Parameter(Mandatory = $true)][string]$Folder)
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'excel.ps1')
$Folder = (Resolve-Path $Folder).Path
try {
  Start-OwnExcel
  foreach ($file in (Get-ChildItem $Folder -File -Filter *.xlsx | Sort-Object Name)) {
    Write-Answer $file.FullName $file.Name (Join-Path $Folder ($file.BaseName + '.json')) $false
  }
} finally { Stop-OwnExcel }
