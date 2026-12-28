# excel.ps1 -- dot-sourced by the scripts of this folder (make-edit.ps1, make-functions.ps1, make-probe.ps1): a hidden Excel of their own,
# JSON written by hand, and what Excel says about a workbook it has open. ASCII on purpose, like ../make-excel.ps1.
#
# The process of the Excel started here is found through its window handle, not by comparing the list of processes before and after:
# another program may start an Excel at the same moment. Only that process is ever stopped. An Excel with a window a person can see
# stops the scripts before they begin.

Add-Type -AssemblyName Microsoft.VisualBasic
Add-Type -Namespace GalleryXlsx -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);'

$utf8 = New-Object System.Text.UTF8Encoding($false)
$inv = [System.Globalization.CultureInfo]::InvariantCulture
$missing = [Type]::Missing
$xl = $null
$mine = [uint32]0

function Assert-NoOpenExcel {
  $seen = @(Get-Process excel -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
  if ($seen.Count) { throw ('an Excel window is open (process ' + (($seen | ForEach-Object { $_.Id }) -join ',') + '): close it or wait, this script leaves it alone') }
}

function Start-OwnExcel {
  Assert-NoOpenExcel
  $script:xl = [Microsoft.VisualBasic.Interaction]::CreateObject('Excel.Application')
  for ($i = 0; $i -lt 60; $i++) { try { $null = $script:xl.Version; break } catch { Start-Sleep -Milliseconds 500 } }
  $script:xl.Visible = $false; $script:xl.DisplayAlerts = $false; $script:xl.EnableEvents = $false
  try { $script:xl.AskToUpdateLinks = $false } catch {}
  $script:xl.AutomationSecurity = 3  # macros never run
  $id = [uint32]0
  [void][GalleryXlsx.Win]::GetWindowThreadProcessId([IntPtr]$script:xl.Hwnd, [ref]$id)
  $script:mine = $id
  Write-Host ('Excel ' + $script:xl.Version + ' build ' + $script:xl.Build + ' ' + (Get-Culture).Name + ', process ' + $id)
}

function Stop-OwnExcel {
  if ($null -eq $script:xl) { return }
  try { $script:xl.Quit() } catch {}
  try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($script:xl) } catch {}
  $script:xl = $null
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  for ($i = 0; $i -lt 40; $i++) { if (-not (Get-Process -Id $script:mine -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 500 }
  $left = Get-Process -Id $script:mine -ErrorAction SilentlyContinue
  if ($left -and $left.ProcessName -eq 'EXCEL') { Write-Host ('stopping the Excel this script started: ' + $script:mine); Stop-Process -Id $script:mine -Force }
}

# The names of this computer and of the person, for scrub.mjs to take out of what Excel wrote.
function Get-OwnNames { return @(@($script:xl.UserName, $env:USERNAME, $env:COMPUTERNAME) | Where-Object { $_ }) }

# ---------- JSON: doubles at full precision ----------
function Esc([string]$s) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $s.ToCharArray()) {
    $n = [int]$ch
    if ($n -eq 34) { [void]$sb.Append('\"') }
    elseif ($n -eq 92) { [void]$sb.Append('\\') }
    elseif ($n -eq 10) { [void]$sb.Append('\n') }
    elseif ($n -eq 13) { [void]$sb.Append('\r') }
    elseif ($n -eq 9) { [void]$sb.Append('\t') }
    elseif ($n -lt 32 -or ($n -ge 0xD800 -and $n -le 0xDFFF)) { [void]$sb.Append(('\u{0:x4}' -f $n)) }
    else { [void]$sb.Append($ch) }
  }
  return $sb.ToString()
}
function J($x) {
  if ($null -eq $x) { return 'null' }
  if ($x -is [bool]) { if ($x) { return 'true' } else { return 'false' } }
  if ($x -is [string]) { return '"' + (Esc $x) + '"' }
  if ($x -is [double] -or $x -is [single] -or $x -is [decimal]) { return ([double]$x).ToString('R', $inv) }
  if ($x -is [int] -or $x -is [long] -or $x -is [int16] -or $x -is [byte] -or $x -is [uint32]) { return $x.ToString($inv) }
  if ($x -is [System.Collections.IDictionary]) {
    $parts = New-Object System.Collections.ArrayList; foreach ($k in $x.Keys) { [void]$parts.Add((J ([string]$k)) + ':' + (J $x[$k])) }
    return '{' + ($parts -join ',') + '}'
  }
  if ($x -is [System.Collections.IEnumerable]) { $parts = New-Object System.Collections.ArrayList; foreach ($e in $x) { [void]$parts.Add((J $e)) }; return '[' + ($parts -join ',') + ']' }
  return '"' + (Esc ([string]$x)) + '"'
}

# ---------- what Excel says ----------
$errorText = @{ 2000 = '#NULL!'; 2007 = '#DIV/0!'; 2015 = '#VALUE!'; 2023 = '#REF!'; 2029 = '#NAME?'; 2036 = '#NUM!'; 2042 = '#N/A'; 2043 = '#GETTING_DATA'; 2045 = '#SPILL!'; 2046 = '#CONNECT!'; 2047 = '#BLOCKED!'; 2048 = '#UNKNOWN!'; 2049 = '#FIELD!'; 2050 = '#CALC!' }

# Value2 of a cell or of what a function gave, as { t, v } (and code for an error: Value2 gives an error as an Int32)
function Value-Of($v) {
  $o = [ordered]@{}
  if ($v -is [string]) { $o['t'] = 'string'; $o['v'] = $v }
  elseif ($v -is [bool]) { $o['t'] = 'boolean'; $o['v'] = $v }
  elseif ($v -is [int]) { $code = $v -band 0xFFFF; $name = $errorText[[int]$code]; if ($null -eq $name) { $name = '#ERROR-' + $code }; $o['t'] = 'error'; $o['v'] = $name }
  elseif ($null -eq $v) { $o['t'] = 'empty'; $o['v'] = $null }
  else { $o['t'] = 'number'; $o['v'] = [double]$v }
  return $o
}

function Cell-Answer($c, [bool]$full) {
  $o = [ordered]@{}
  $o['a'] = $c.Address($false, $false)
  $v = $c.Value2; $t = [string]$c.Text
  $o['text'] = $t
  $kv = Value-Of $v
  $o['t'] = $kv['t']; $o['v'] = $kv['v']
  if ([bool]$c.HasFormula) {
    $o['f'] = [string]$c.Formula
    $arr = $false; try { $arr = [bool]$c.HasArray } catch {}
    if ($arr) { $o['array'] = $c.CurrentArray.Address($false, $false) }
    $sp = $false; try { $sp = [bool]$c.HasSpill } catch {}
    if ($sp) { $o['spill'] = $c.SpillingToRange.Address($false, $false) }
  }
  if ($full) {
    $nf = [string]$c.NumberFormat
    if ($nf -match '^G/') { $nf = 'General' }
    if ($nf -ne 'General') { $o['nf'] = $nf }
    if ($c.Font.Bold -eq $true) { $o['bold'] = $true }
    if ($c.Font.Italic -eq $true) { $o['italic'] = $true }
  }
  return $o
}

function Count-Or($script, $fallback) { try { return (& $script) } catch { return $fallback } }

# Everything about an open workbook that an edit must leave as it was, and every cell's value: the answer about one edited file.
function Workbook-Answer($wb) {
  $sheets = New-Object System.Collections.ArrayList
  $script:cellsSeen = [ordered]@{}
  $count = $wb.Worksheets.Count
  for ($i = 1; $i -le $count; $i++) {
    $ws = $wb.Worksheets.Item($i)
    $s = [ordered]@{}
    $s['name'] = [string]$ws.Name
    $s['state'] = [int]$ws.Visible
    $s['protected'] = [bool]$ws.ProtectContents
    $ur = $ws.UsedRange
    $s['used'] = $ur.Address($false, $false)
    $s['charts'] = [int]$ws.ChartObjects().Count
    if ($s['charts'] -gt 0) { $s['chartValues'] = @(Count-Or { @($ws.ChartObjects(1).Chart.SeriesCollection(1).Values) | ForEach-Object { if ($_ -is [double]) { $_ } else { $null } } } @()) }
    $s['pivots'] = [int](Count-Or { $ws.PivotTables().Count } 0)
    $tables = @(); for ($k = 1; $k -le $ws.ListObjects.Count; $k++) { $lo = $ws.ListObjects.Item($k); $tables += ($lo.Name + ' ' + $lo.Range.Address($false, $false)) }
    $s['tables'] = $tables
    $s['conditionalFormats'] = [int](Count-Or { $ws.Cells.FormatConditions.Count } -1)
    $s['comments'] = [int]$ws.Comments.Count
    $s['hyperlinks'] = [int]$ws.Hyperlinks.Count
    $s['pictures'] = [int](Count-Or { $ws.Shapes.Count } 0) - $s['charts']
    $validation = New-Object System.Collections.ArrayList
    try { $dv = $ws.Cells.SpecialCells(-4174); foreach ($c in $dv.Cells) { [void]$validation.Add($c.Address($false, $false) + ':' + $c.Validation.Type) } } catch {}
    $s['validation'] = @($validation)
    $lastRow = $ur.Row + $ur.Rows.Count - 1; $lastCol = $ur.Column + $ur.Columns.Count - 1
    $merges = @(); $hiddenRows = @(); $hiddenCols = @()
    if ($lastRow -le 2000 -and $lastCol -le 200) {
      for ($r = 1; $r -le $lastRow; $r++) { if ($ws.Rows.Item($r).Hidden -eq $true) { $hiddenRows += $r } }
      for ($c = 1; $c -le $lastCol; $c++) { if ($ws.Columns.Item($c).Hidden -eq $true) { $hiddenCols += $c } }
      if ($ur.MergeCells -ne $false) { $seen = @{}; foreach ($c in $ur.Cells) { if ($c.MergeCells -eq $true) { $a = $c.MergeArea.Address($false, $false); if (-not $seen.ContainsKey($a)) { $seen[$a] = 1; $merges += $a } } } }
    }
    $s['merges'] = $merges; $s['hiddenRows'] = $hiddenRows; $s['hiddenCols'] = $hiddenCols
    # a cell of a hidden column or a narrow one shows only #: the reopened copy is widened, never saved (a protected sheet refuses)
    try { foreach ($c in $hiddenCols) { $ws.Columns.Item([int]$c).Hidden = $false }; for ($c = 1; $c -le [math]::Min($lastCol, 60); $c++) { $col = $ws.Columns.Item($c); if ([double]$col.ColumnWidth -lt 40) { $col.ColumnWidth = 40 } } } catch {}
    $cells = New-Object System.Collections.ArrayList
    $found = @{}
    foreach ($kind in @(2, -4123)) {
      $set = $null
      try { $set = $ws.Cells.SpecialCells($kind) } catch { $set = $null }
      if ($null -eq $set) { continue }
      foreach ($area in $set.Areas) { foreach ($c in $area.Cells) {
        $key = '{0:D8},{1:D6}' -f $c.Row, $c.Column
        if ($found.ContainsKey($key)) { continue }
        $found[$key] = (J (Cell-Answer $c $true))
      } }
    }
    if ($found.Count -eq 0) {
      # SpecialCells refuses a protected sheet: every cell of the used range is asked instead
      foreach ($c in $ur.Cells) { if ([bool]$c.HasFormula -or $null -ne $c.Value2) { $found[('{0:D8},{1:D6}' -f $c.Row, $c.Column)] = (J (Cell-Answer $c $true)) } }
    }
    foreach ($key in ($found.Keys | Sort-Object)) { $script:cellsSeen[[string]$ws.Name + '|' + $key] = $found[$key] }
    $lines = ($found.Keys | Sort-Object | ForEach-Object { '   ' + $found[$_] }) -join ",`n"
    $head = (J $s); $head = $head.Substring(0, $head.Length - 1)
    [void]$sheets.Add('  ' + $head + ',"cells":[' + "`n" + $lines + "`n" + '  ]}')
  }
  $names = @(); for ($k = 1; $k -le $wb.Names.Count; $k++) { $n = $wb.Names.Item($k); if ($n.Visible) { $names += ($n.Name + ' ' + $n.RefersTo) } }
  $top = [ordered]@{}
  $top['calculation'] = [int](Count-Or { $xl.Calculation } 0)
  $top['vba'] = [bool](Count-Or { $wb.HasVBProject } $false)
  $top['names'] = $names
  return @{ top = $top; sheets = ($sheets -join ",`n") }
}

# Opens a file read only (protected: in a protected view window, as a downloaded file opens) and writes the answer. A file Excel
# refuses to open with its questions off is one it would ask to repair: opens false, with what it said.
function Write-Answer([string]$path, [string]$label, [string]$answerFile, [bool]$protectedView) {
  $top = [ordered]@{ file = $label; excel = [ordered]@{ version = [string]$xl.Version; build = [string]$xl.Build; locale = (Get-Culture).Name } }
  $wb = $null; $pv = $null
  try {
    if ($protectedView) { $pv = $xl.ProtectedViewWindows.Open($path); $wb = $pv.Workbook } else { $wb = $xl.Workbooks.Open($path, 0, $true) }
  } catch {
    $top['opens'] = $false
    $top['refusal'] = ([string]$_.Exception.Message -replace '\s+', ' ' -replace "[A-Za-z]:\\[^'""]*\\", '').Trim()
    [IO.File]::WriteAllText($answerFile, (J $top) + "`n", $utf8)
    Write-Host ('  ' + $label + ': REFUSED')
    return
  }
  try {
    $answer = Workbook-Answer $wb
    $top['opens'] = $true
    if ($protectedView) { $top['protectedView'] = $true }
    foreach ($k in $answer.top.Keys) { $top[$k] = $answer.top[$k] }
    $text = J $top; $text = $text.Substring(0, $text.Length - 1) + ',"sheets":[' + "`n" + $answer.sheets + "`n" + ']'
    # what a person does next: "enable editing" on a protected view, F9 in a manual workbook; the cells that then read another way
    $before = $script:cellsSeen
    $then = $null
    if ($protectedView) { $wb = $pv.Edit(); $pv = $null; $then = 'afterEnableEditing' }
    elseif ($answer.top['calculation'] -eq -4135) { $xl.Calculate(); $then = 'afterF9' }
    if ($then) {
      [void](Workbook-Answer $wb)
      $changed = @($script:cellsSeen.Keys | Where-Object { $script:cellsSeen[$_] -cne $before[$_] } | ForEach-Object { $sheetName = $_.Split('|')[0]; '   {"sheet":' + (J $sheetName) + ',' + $script:cellsSeen[$_].Substring(1) })
      $text += ',' + (J $then) + ':[' + "`n" + ($changed -join ",`n") + "`n" + ']'
    }
    [IO.File]::WriteAllText($answerFile, $text + '}' + "`n", $utf8)
    Write-Host ('  ' + $label + ': opened')
  } catch {
    Write-Host ('  ' + $label + ': opened, but reading failed: ' + $_.Exception.Message)
    throw
  } finally {
    if ($pv) { try { $pv.Close() | Out-Null } catch {} } else { try { $wb.Close($false) } catch {} }
  }
}
