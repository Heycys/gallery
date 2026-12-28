# xlsx-edits.ps1 -- what a hidden Excel of its own says of every workbook in a folder (tests/probes/xlsx-edits.mjs, which writes them
# and reads this): whether it opens as it is, every cell's value, and how many of each object there are. ASCII on purpose.
# The workbooks are opened read only, their macros and links left alone; only the Excel started here is ever stopped.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\probes\xlsx-edits.ps1 -Folder <the folder --write made>
param([Parameter(Mandatory = $true)][string]$Folder)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here '..\fixtures\xlsx\edit\excel.ps1')
Add-Type -TypeDefinition @'
using System; using System.Globalization; using System.Text;
public static class GalleryCells {
  static void Text(StringBuilder o, string s) {
    o.Append('"');
    foreach (char c in s) { if (c == '"' || c == '\\') o.Append('\\').Append(c); else if (c < 32 || c > 126) o.Append("\\u").Append(((int)c).ToString("x4")); else o.Append(c); }
    o.Append('"');
  }
  static void One(StringBuilder o, int row, int col, object v) {
    if (v == null) return;
    if (o.Length > 0) o.Append(',');
    o.Append('[').Append(row).Append(',').Append(col).Append(',');
    if (v is string) Text(o, (string)v);
    else if (v is bool) o.Append((bool)v ? "true" : "false");
    else if (v is int) o.Append("{\"error\":").Append(((int)v) & 0xFFFF).Append('}');
    else o.Append(Convert.ToDouble(v).ToString("R", CultureInfo.InvariantCulture));
    o.Append(']');
  }
  // the cells of an area whose first is (row, col), from 0
  public static void Area(StringBuilder o, int row, int col, object values) {
    var grid = values as object[,];
    if (grid == null) { One(o, row, col, values); return; }
    for (int r = grid.GetLowerBound(0); r <= grid.GetUpperBound(0); r++) for (int c = grid.GetLowerBound(1); c <= grid.GetUpperBound(1); c++) One(o, row + r - grid.GetLowerBound(0), col + c - grid.GetLowerBound(1), grid[r, c]);
  }
}
'@
$Folder = (Resolve-Path $Folder).Path
$out = Join-Path $Folder 'said.jsonl'
$said = @{}
if (Test-Path $out) { foreach ($line in [IO.File]::ReadAllLines($out, $utf8)) { if ($line -match '^\{"file":"([^"]+)"') { $said[$Matches[1]] = 1 } } }

function Alive { try { return ($null -ne $script:xl -and $null -ne $script:xl.Workbooks -and $null -ne (Get-Process -Id $script:mine -ErrorAction SilentlyContinue)) } catch { return $false } }

function Cells-Of($ws) {
  $sb = New-Object System.Text.StringBuilder
  $ur = $ws.UsedRange
  if ([double]$ur.CountLarge -le 500000) { [GalleryCells]::Area($sb, $ur.Row - 1, $ur.Column - 1, $ur.Value2) }
  else {
    foreach ($kind in @(2, -4123)) {
      $set = $null; try { $set = $ws.Cells.SpecialCells($kind) } catch {}
      if ($set) { foreach ($area in $set.Areas) { [GalleryCells]::Area($sb, $area.Row - 1, $area.Column - 1, $area.Value2) } }
    }
  }
  return $sb.ToString()
}

try {
  Start-OwnExcel
  $n = 0
  foreach ($file in (Get-ChildItem $Folder -File | Where-Object { $_.Extension -match '^\.xls[xm]$' } | Sort-Object Name)) {
    if ($said.ContainsKey($file.Name)) { continue }
    $o = '{"file":' + (J $file.Name)
    $wb = $null
    # an Excel that went down is started again
    if (-not (Alive)) { Stop-OwnExcel; Start-OwnExcel }
    try { $wb = $xl.Workbooks.Open($file.FullName, 0, $true) } catch { $o += ',"opens":false,"refusal":' + (J (([string]$_.Exception.Message -replace '\s+', ' ' -replace "[A-Za-z]:\\[^'""]*\\", '').Trim())) }
    if ($wb) {
      try {
        $sheets = New-Object System.Collections.ArrayList
        for ($i = 1; $i -le $wb.Worksheets.Count; $i++) {
          $ws = $wb.Worksheets.Item($i)
          $s = [ordered]@{ name = [string]$ws.Name; state = [int]$ws.Visible; protected = [bool]$ws.ProtectContents }
          $s['charts'] = [int](Count-Or { $ws.ChartObjects().Count } -1)
          $s['pivots'] = [int](Count-Or { $ws.PivotTables().Count } -1)
          $s['tables'] = @(Count-Or { for ($k = 1; $k -le $ws.ListObjects.Count; $k++) { $lo = $ws.ListObjects.Item($k); $lo.Name + ' ' + $lo.Range.Address($false, $false) } } @())
          $s['formats'] = [int](Count-Or { $ws.Cells.FormatConditions.Count } -1)
          $s['comments'] = [int](Count-Or { $ws.Comments.Count } -1)
          $s['links'] = [int](Count-Or { $ws.Hyperlinks.Count } -1)
          # a line (type 9) may be the arrow Excel draws as it finds a circle: told apart
          $lines = 0; $shapes = 0
          foreach ($shape in $ws.Shapes) { if ([int]$shape.Type -eq 9) { $lines++ } else { $shapes++ } }
          $s['shapes'] = $shapes; $s['lines'] = $lines
          $s['validated'] = [double](Count-Or { $ws.Cells.SpecialCells(-4174).CountLarge } 0)
          $s['filter'] = [string](Count-Or { $ws.AutoFilter.Range.Address($false, $false) } '')
          $head = J $s
          [void]$sheets.Add($head.Substring(0, $head.Length - 1) + ',"cells":[' + (Cells-Of $ws) + ']}')
        }
        $names = @(foreach ($name in $wb.Names) { if ($name.Visible) { $name.Name + ' ' + $name.RefersTo } }) # (its hidden ones are the new functions' that formulas say)
        $o += ',"opens":true,"sheetCount":' + $wb.Sheets.Count + ',"names":' + (J $names) + ',"sheets":[' + ($sheets -join ',') + ']'
      } catch { $o += ',"opens":true,"broke":' + (J ([string]$_.Exception.Message)) }
      finally { try { $wb.Close($false) } catch {} }
    }
    if (-not (Alive)) { Write-Host ('  Excel went down with ' + $file.Name + ': asked again by the next run'); continue }
    [IO.File]::AppendAllText($out, $o + "}`n", $utf8)
    $n++; if ($n % 50 -eq 0) { Write-Host ('  ' + $n + ' asked') }
  }
  Write-Host ('  ' + $n + ' workbooks asked')
} finally { Stop-OwnExcel }
