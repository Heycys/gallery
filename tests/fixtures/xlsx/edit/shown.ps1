# shown.ps1 -- how a hidden Excel of its own shows given cells of every workbook of a folder (tests/unit/sheet-shown-excel.mjs): beside each
# name.xlsx a name.ask.json, [{ "sheet": "...", "cells": ["A1", ...] }], is answered in name.json: { "opens": true or what was said,
# "cells": [{ sheet, a, h (HorizontalAlignment), v, wrap, indent, locked, ground (RRGGBB, null: none), pattern, ink (RRGGBB, null:
# automatic), bold, italic, text }] }. ASCII on purpose. Opened read only: a file that Excel would mend first does not open.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File shown.ps1 -Folder <the folder>
param([Parameter(Mandatory = $true)][string]$Folder)
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'excel.ps1')
$Folder = (Resolve-Path $Folder).Path
# Excel gives a colour as blue, green, red from the highest byte down.
function Hex-Of($colour) {
  $n = [int]$colour
  return ('{0:x2}{1:x2}{2:x2}' -f ($n -band 255), (($n -shr 8) -band 255), (($n -shr 16) -band 255))
}
try {
  Start-OwnExcel
  foreach ($file in (Get-ChildItem $Folder -File -Filter *.xlsx | Sort-Object Name)) {
    $ask = ConvertFrom-Json ([IO.File]::ReadAllText((Join-Path $Folder ($file.BaseName + '.ask.json')), $utf8))
    $out = [ordered]@{ opens = $true }
    $wb = $null
    try { $wb = $xl.Workbooks.Open($file.FullName, 0, $true) } catch { $out['opens'] = [string]$_.Exception.Message }
    if ($wb) {
      $cells = New-Object System.Collections.ArrayList
      foreach ($each in $ask) {
        $ws = $wb.Worksheets.Item([string]$each.sheet)
        foreach ($address in $each.cells) {
          $c = $ws.Range([string]$address)
          $o = [ordered]@{ sheet = [string]$each.sheet; a = [string]$address }
          $o['h'] = [int]$c.HorizontalAlignment; $o['v'] = [int]$c.VerticalAlignment; $o['wrap'] = [bool]$c.WrapText; $o['indent'] = [int]$c.IndentLevel; $o['locked'] = [bool]$c.Locked
          $o['pattern'] = [int]$c.Interior.Pattern
          if ([int]$c.Interior.ColorIndex -eq -4142) { $o['ground'] = $null } else { $o['ground'] = Hex-Of $c.Interior.Color }
          if ([int]$c.Font.ColorIndex -eq -4105) { $o['ink'] = $null } else { $o['ink'] = Hex-Of $c.Font.Color }
          $o['bold'] = [bool]$c.Font.Bold; $o['italic'] = [bool]$c.Font.Italic; $o['text'] = [string]$c.Text
          [void]$cells.Add($o)
        }
      }
      $out['cells'] = $cells
      $wb.Close($false)
    }
    [IO.File]::WriteAllText((Join-Path $Folder ($file.BaseName + '.json')), (J $out), $utf8)
    Write-Host ('  ' + $file.Name + ': ' + $out['opens'])
  }
} finally { Stop-OwnExcel }
