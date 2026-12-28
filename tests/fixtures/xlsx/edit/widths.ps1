# widths.ps1 -- what a hidden Excel of its own says of the columns of every workbook of a folder, each in a file beside it (name.xlsx:
# name.widths.json): whether it opens as it is, and of each sheet its first 30 columns and the last one (in points, in characters,
# hidden, its outline's level, whether its cells are bold) and the shapes over it (tests/unit/sheet-widths-excel.mjs). ASCII on purpose.
# Opened read only.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File widths.ps1 -Folder <the folder>
param([Parameter(Mandatory = $true)][string]$Folder)
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'excel.ps1')
$Folder = (Resolve-Path $Folder).Path
try {
  Start-OwnExcel
  foreach ($file in (Get-ChildItem $Folder -File -Filter *.xlsx | Sort-Object Name)) {
    $top = [ordered]@{ opens = $false }
    $wb = $null
    try { $wb = $xl.Workbooks.Open($file.FullName, 0, $true) } catch { $top['refusal'] = ([string]$_.Exception.Message -replace '\s+', ' ') }
    if ($null -ne $wb) {
      $top['opens'] = $true
      $sheets = New-Object System.Collections.ArrayList
      foreach ($ws in $wb.Worksheets) {
        $columns = New-Object System.Collections.ArrayList
        foreach ($c in (@(1..30) + 16384)) {
          $col = $ws.Columns.Item([int]$c)
          [void]$columns.Add([ordered]@{ c = $c - 1; points = [double]$col.Width; characters = [double]$col.ColumnWidth; hidden = [bool]$col.Hidden; outline = [int]$col.OutlineLevel; bold = ($col.Font.Bold -eq $true) })
        }
        $shapes = New-Object System.Collections.ArrayList
        foreach ($shape in $ws.Shapes) { [void]$shapes.Add([ordered]@{ name = [string]$shape.Name; placement = [int]$shape.Placement; left = [double]$shape.Left; width = [double]$shape.Width }) }
        [void]$sheets.Add([ordered]@{ name = [string]$ws.Name; columns = $columns; shapes = $shapes })
      }
      $top['sheets'] = $sheets
      $wb.Close($false)
    }
    [IO.File]::WriteAllText((Join-Path $Folder ($file.BaseName + '.widths.json')), (J $top) + "`n", $utf8)
  }
} finally { Stop-OwnExcel }
