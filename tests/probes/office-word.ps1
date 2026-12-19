# office-word.ps1 -- what the copy of Word on this machine says about the Word files and the rich text Gallery makes (the Word half of
# tests/probes/office-word.mjs, which writes the job file and reads the result back). Windows PowerShell 5.1; ASCII on purpose: every
# Chinese word comes from the job file as UTF-8 JSON, so no code page can touch it.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -STA -File tests\probes\office-word.ps1 -JobFile <job.json>
#
# What it does, with a Word of its own (a new instance: invisible, no alerts, macros off):
#   - each .docx of the job's `files`: opened READ ONLY (OpenAndRepair false, so a file that needs repair fails to open or waits on
#     a dialog, which the caller's watchdog sees as silence), then counted: pages, paragraphs, tables, inline pictures, formulas
#     (OMaths), footnotes and their words, hyperlinks, the picture kinds, the title and author; its text written out (`text`); saved as
#     a PDF (`pdf`: the caller makes the pictures of its pages);
#   - each fragment of `html` (the rich text Gallery copies, as a file): put into a new document by Word's own HTML import
#     (Range.InsertFile: the clipboard is not touched), counted the same way, saved as a PDF;
#   - `paste`: only when the clipboard is EMPTY or holds PLAIN TEXT alone (its text formats, nothing else): the fragment is put on the
#     clipboard as CF_HTML with its plain text, pasted into a new document (Selection.Paste, what Ctrl+V does), counted, and the
#     clipboard put back as it was (the text it had, or cleared); not put back when something else copied meanwhile (the person's new
#     copy wins). With anything else on the clipboard (a picture, files, rich text, any other format) the step is skipped and says so;
#     nothing of the clipboard is read or changed then but its list of formats.
#
# Only the Word process this script started is ever stopped (its process id is printed first); a Word the person has open is never
# touched: where the new instance is the person's own (no new process id), the script stops before it opens anything. Every file is
# opened read only (the new documents are Word's, never saved); every file written is in the job's own folders (never one of the person's).
param([Parameter(Mandatory = $true)][string]$JobFile)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName Microsoft.VisualBasic
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class GalleryClipboardProbe { [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber(); }'
$job = [IO.File]::ReadAllText($JobFile, $utf8) | ConvertFrom-Json
$missing = [Type]::Missing
$report = [ordered]@{ word = $null; files = @(); html = @(); paste = $null }

function Has($o, $name) { return ($null -ne $o -and ($o.PSObject.Properties.Name -contains $name)) }
function Say([string]$line) { Write-Output $line }
# A number from Word, -1 where Word would not say.
function Count-Of([scriptblock]$what) { try { return [int](& $what) } catch { return -1 } }
function Prop($doc, [string]$name) {
  try {
    $props = $doc.BuiltInDocumentProperties
    $item = [System.__ComObject].InvokeMember('Item', 'GetProperty', $null, $props, @($name))
    return [string][System.__ComObject].InvokeMember('Value', 'GetProperty', $null, $item, $null)
  } catch { return $null }
}
# What Word counts in a document.
function Inspect-Doc($doc) {
  $linked = 0; $pictures = 0; $other = 0
  try {
    foreach ($shape in $doc.InlineShapes) {
      $kind = [int]$shape.Type
      if ($kind -eq 3) { $pictures++ } elseif ($kind -eq 4) { $linked++ } else { $other++ }
    }
  } catch {}
  $sizes = @()
  $notes = @()
  try { foreach ($f in $doc.Footnotes) { $notes += [string]$f.Range.Text } } catch {}
  try { foreach ($t in $doc.Tables) { $sizes += ('' + $t.Rows.Count + 'x' + $t.Columns.Count) } } catch {}
  return [ordered]@{
    pages = (Count-Of { $doc.ComputeStatistics(2) })
    paragraphs = (Count-Of { $doc.Paragraphs.Count })
    tables = (Count-Of { $doc.Tables.Count })
    tableSizes = $sizes
    inlineShapes = (Count-Of { $doc.InlineShapes.Count })
    pictures = $pictures
    linkedPictures = $linked
    otherInline = $other
    shapes = (Count-Of { $doc.Shapes.Count })
    oMaths = (Count-Of { $doc.OMaths.Count })
    footnotes = (Count-Of { $doc.Footnotes.Count })
    footnoteTexts = $notes
    hyperlinks = (Count-Of { $doc.Hyperlinks.Count })
    compatibilityMode = (Count-Of { $doc.CompatibilityMode })
  }
}
function Save-Pdf($doc, [string]$file) {
  if (-not $file) { return $false }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $file) | Out-Null
  try { $doc.ExportAsFixedFormat($file, 17); return (Test-Path $file) } catch { Say ('PDF not saved: ' + $_.Exception.Message); return $false }
}
function Save-Text($doc, [string]$file) {
  if (-not $file) { return $false }
  try { [IO.File]::WriteAllText($file, [string]$doc.Content.Text, $utf8); return $true } catch { return $false }
}
function Close-Doc($doc) { try { $doc.Close(0) } catch {} }
# CF_HTML of a fragment: the header's byte offsets counted in UTF-8, as the browsers write it.
function New-CfHtml([string]$fragment) {
  $pre = '<html><body><!--StartFragment-->'; $post = '<!--EndFragment--></body></html>'
  $template = "Version:0.9`r`nStartHTML:{0:D10}`r`nEndHTML:{1:D10}`r`nStartFragment:{2:D10}`r`nEndFragment:{3:D10}`r`n"
  $head = $utf8.GetByteCount(($template -f 0, 0, 0, 0))
  $startFragment = $head + $utf8.GetByteCount($pre)
  $endFragment = $startFragment + $utf8.GetByteCount($fragment)
  $endHtml = $endFragment + $utf8.GetByteCount($post)
  $whole = ($template -f $head, $endHtml, $startFragment, $endFragment) + $pre + $fragment + $post
  return $utf8.GetBytes($whole) + [byte]0
}
$PLAIN = @('Text', 'UnicodeText', 'System.String', 'OEMText', 'Locale')

# ---------- Word ----------
$before = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$word = $null
$mine = @()
try {
  $word = [Microsoft.VisualBasic.Interaction]::CreateObject('Word.Application')
} catch {
  Say ('Word will not start: ' + $_.Exception.Message); exit 2
}
$mine = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id } | Where-Object { $before -notcontains $_ })
if (-not $mine.Count) {
  Say 'The new Word is not a process of its own (it is the Word that was open already): nothing is opened, and it is left as it is.'
  exit 3
}
Say ('Word started by this script: process id ' + ($mine -join ','))
$report.word = [ordered]@{ version = [string]$word.Version; build = [string]$word.Build; processId = ($mine -join ',') }
try {
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $word.AutomationSecurity = 3
  Say ('Word ' + $word.Version + ' (build ' + $word.Build + ')')

  # ---------- the Word files ----------
  foreach ($entry in @($job.files)) {
    $row = [ordered]@{ name = $entry.name; file = $entry.docx; opened = $false; readOnly = $false; error = $null }
    Say ('Opening ' + $entry.name)
    $doc = $null
    try {
      # (FileName, ConfirmConversions, ReadOnly, AddToRecentFiles, ..., Visible, OpenAndRepair)
      $doc = $word.Documents.Open([string]$entry.docx, $false, $true, $false, $missing, $missing, $missing, $missing, $missing, $missing, $missing, $false, $false)
      $row.opened = $true
      $row.readOnly = [bool]$doc.ReadOnly
      Say ('Counting ' + $entry.name)
      foreach ($pair in (Inspect-Doc $doc).GetEnumerator()) { $row[$pair.Key] = $pair.Value }
      # The file's own properties (a new document of Word's has its owner's name: never asked for).
      $row.title = Prop $doc 'Title'
      $row.author = Prop $doc 'Author'
      $row.lastAuthor = Prop $doc 'Last Author'
      $row.textSaved = Save-Text $doc $entry.text
      Say ('Saving the PDF of ' + $entry.name)
      $row.pdfSaved = Save-Pdf $doc $entry.pdf
    } catch {
      $row.error = $_.Exception.Message
      Say ('Failed on ' + $entry.name + ': ' + $_.Exception.Message)
    } finally {
      if ($doc) { Close-Doc $doc }
    }
    $report.files += , $row
  }

  # ---------- the rich text, by Word's own HTML import (the clipboard not touched) ----------
  foreach ($entry in @($job.html)) {
    $row = [ordered]@{ name = $entry.name; opened = $false; error = $null }
    Say ('Importing the HTML of ' + $entry.name)
    $doc = $null
    try {
      $doc = $word.Documents.Add()
      $page = '<html><head><meta charset="utf-8"></head><body>' + [IO.File]::ReadAllText([string]$entry.html, $utf8) + '</body></html>'
      $copy = [IO.Path]::ChangeExtension([string]$entry.copy, '.html')
      [IO.File]::WriteAllText($copy, $page, $utf8)
      $doc.Range().InsertFile($copy, '', $false, $false, $false)
      $row.opened = $true
      foreach ($pair in (Inspect-Doc $doc).GetEnumerator()) { $row[$pair.Key] = $pair.Value }
      $row.textSaved = Save-Text $doc $entry.text
      $row.pdfSaved = Save-Pdf $doc $entry.pdf
    } catch {
      $row.error = $_.Exception.Message
      Say ('Failed on the HTML of ' + $entry.name + ': ' + $_.Exception.Message)
    } finally {
      if ($doc) { Close-Doc $doc }
    }
    $report.html += , $row
  }

  # ---------- the clipboard, only where it is free ----------
  $paste = [ordered]@{ ran = $false; formats = @(); why = $null; results = @() }
  $report.paste = $paste
  if ($job.noPaste) { $paste.why = 'asked not to (--no-paste)' }
  else {
    $data = $null
    try { $data = [System.Windows.Forms.Clipboard]::GetDataObject() } catch { $paste.why = 'the clipboard is held by another program: ' + $_.Exception.Message }
    if (-not $paste.why) {
      $formats = @()
      if ($data) { $formats = @($data.GetFormats()) }
      $paste.formats = $formats
      $others = @($formats | Where-Object { $PLAIN -notcontains $_ })
      if ($others.Count) { $paste.why = 'the clipboard holds more than plain text (' + ($others -join ', ') + '): left alone' }
    }
    if (-not $paste.why) {
      $kept = $null
      $hadText = $false
      if ($data -and $formats.Count) { try { $kept = [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText); $hadText = $true } catch {} }
      $paste.ran = $true
      $sequence = 0
      try {
        foreach ($entry in @($job.html)) {
          $row = [ordered]@{ name = $entry.name; pasted = $false; error = $null }
          Say ('Pasting ' + $entry.name)
          $doc = $null
          try {
            $fragment = [IO.File]::ReadAllText([string]$entry.html, $utf8)
            $plain = [IO.File]::ReadAllText([string]$entry.plain, $utf8)
            $object = New-Object System.Windows.Forms.DataObject
            $object.SetData('HTML Format', (New-Object System.IO.MemoryStream(, (New-CfHtml $fragment))))
            $object.SetText($plain, [System.Windows.Forms.TextDataFormat]::UnicodeText)
            [System.Windows.Forms.Clipboard]::SetDataObject($object, $true, 5, 200)
            $sequence = [GalleryClipboardProbe]::GetClipboardSequenceNumber()
            $doc = $word.Documents.Add()
            $word.Selection.Paste()
            $row.pasted = $true
            foreach ($pair in (Inspect-Doc $doc).GetEnumerator()) { $row[$pair.Key] = $pair.Value }
            $row.textSaved = Save-Text $doc $entry.pasteText
            $row.pdfSaved = Save-Pdf $doc $entry.pastePdf
          } catch {
            $row.error = $_.Exception.Message
            Say ('Failed pasting ' + $entry.name + ': ' + $_.Exception.Message)
          } finally {
            if ($doc) { Close-Doc $doc }
          }
          $paste.results += , $row
        }
      } finally {
        # The clipboard as it was: its text, or empty. Not where the person copied something meanwhile.
        try {
          $now = [GalleryClipboardProbe]::GetClipboardSequenceNumber()
          if ($sequence -eq 0 -or $now -eq $sequence) {
            if ($hadText) { [System.Windows.Forms.Clipboard]::SetText($kept, [System.Windows.Forms.TextDataFormat]::UnicodeText) } else { [System.Windows.Forms.Clipboard]::Clear() }
            $paste.restored = $true
          } else { $paste.restored = $false; $paste.restoredNot = 'the clipboard was copied to meanwhile: the new copy was kept' }
        } catch { $paste.restored = $false; $paste.restoredNot = $_.Exception.Message }
      }
    }
  }
} finally {
  try { $word.Quit(0) } catch {}
  if ($word) { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  $until = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $until -and ($mine | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })) { Start-Sleep -Milliseconds 500 }
  foreach ($p in $mine) { if (Get-Process -Id $p -ErrorAction SilentlyContinue) { Say ('stopping the Word this script started: ' + $p); Stop-Process -Id $p -Force } }
  [IO.File]::WriteAllText([string]$job.result, (($report | ConvertTo-Json -Depth 8)), $utf8)
  Say 'done'
}
