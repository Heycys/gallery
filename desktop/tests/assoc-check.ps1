# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File desktop\tests\assoc-check.ps1 [-Types <file-types.json>] [-Expect installed|uninstalled] [-Key <HKCU subkey>]
#
# What the system knows of Gallery's file types on this machine, read only (docs/desktop.md "Opening files from the system", and
# testing.md "The desktop app by hand": after an install, an update and an uninstall). For each type of the list (desktop/main/
# file-types.json beside this script, or -Types: an installed app's resources\installer\file-types.json), it says
#   - whether Gallery is a candidate: its identifier HeycysGallery.<ext> named under the extension's OpenWithProgids (the merged view
#     the shell reads, HKCR), and what that identifier runs;
#   - the extension's default program now, as the shell answers it (AssocQueryString: its name and its identifier; ASSOCF_NOFIXUPS, so
#     that the question repairs nothing), and whether that is Gallery (only the person makes it so, in the system's settings);
# then whether HKCU\Software\HeycysGallery\Capabilities and RegisteredApplications' value HeycysGallery are there (what the Default
# apps page lists Gallery by), and what of Gallery's is left anywhere it registers (identifiers, OpenWithProgids values, Capabilities,
# RegisteredApplications, Classes\Applications\Gallery.exe and GalleryOpen.exe).
# -Expect installed: exit 1 unless Gallery is a candidate for every type of the list, by a command whose program is there, and
# Capabilities and RegisteredApplications are there; -Expect uninstalled: exit 1 unless nothing of Gallery's is left. With no -Expect it
# only says (exit 0).
# -Key (a test's, as the installer helper's GALLERY_INSTALLER_CLASSES_KEY): the HKCU subkey that stands for HKCU\Software; Gallery's
# registrations are read there (its Classes, HeycysGallery, RegisteredApplications) instead of the shell's view, the default programs
# are still the system's.
# It changes nothing: it opens keys to read them, never to write, and calls nothing that writes or tells the system anything.
param(
  [string]$Types = '',
  [ValidateSet('', 'installed', 'uninstalled')][string]$Expect = '',
  [string]$Key = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class GalleryAssocCheck {
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int AssocQueryStringW(int flags, int what, string assoc, string extra, StringBuilder output, ref int size);
  // ASSOCF_NOTRUNCATE 0x20 | ASSOCF_NOFIXUPS 0x100 (repair nothing) | ASSOCF_INIT_IGNOREUNKNOWN 0x400 (no "Unknown" when there is none)
  public static string Ask(string ext, int what) {
    int size = 2048; StringBuilder text = new StringBuilder(size);
    int result = AssocQueryStringW(0x20 | 0x100 | 0x400, what, ext, "open", text, ref size);
    return result == 0 ? text.ToString() : "";
  }
}
'@
$ASSOCSTR_COMMAND = 1; $ASSOCSTR_FRIENDLYAPPNAME = 4; $ASSOCSTR_PROGID = 20

if (-not $Types) { $Types = Join-Path $PSScriptRoot '..\main\file-types.json' }
if (-not (Test-Path -LiteralPath $Types)) { Write-Output "assoc-check: the list $Types is not there (pass -Types)"; exit 2 }
$parsed = Get-Content -LiteralPath $Types -Raw -Encoding UTF8 | ConvertFrom-Json
$list = @($parsed)
if ($Key -and $Key -notmatch '^Software\\[A-Za-z0-9._-]+(\\[A-Za-z0-9._-]+)*$') { Write-Output "assoc-check: -Key is a subkey of HKCU\Software (Software\<name>), not $Key"; exit 2 }
$soft = if ($Key) { $Key } else { 'Software' }

$hkcu = [Microsoft.Win32.Registry]::CurrentUser
$hkcr = [Microsoft.Win32.Registry]::ClassesRoot
$hklm = [Microsoft.Win32.Registry]::LocalMachine
function Read-Value($root, [string]$name, [string]$value) {
  $opened = $root.OpenSubKey($name)
  if (-not $opened) { return $null }
  try { return $opened.GetValue($value, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } finally { $opened.Close() }
}
function Read-Names($root, [string]$name) {
  $opened = $root.OpenSubKey($name)
  if (-not $opened) { return @() }
  try { return @($opened.GetValueNames()) } finally { $opened.Close() }
}
function Read-Keys($root, [string]$name) {
  $opened = $root.OpenSubKey($name)
  if (-not $opened) { return @() }
  try { return @($opened.GetSubKeyNames()) } finally { $opened.Close() }
}
# Where Gallery's registrations are read: the shell's merged view (HKCR), or the test's key
$classes = if ($Key) { $hkcu } else { $hkcr }
$classesUnder = if ($Key) { "$soft\Classes\" } else { '' }

$candidates = 0; $defaults = 0; $left = @(); $gone = @()
Write-Output ("{0,-10} {1,-10} {2,-40} {3}" -f 'type', 'candidate', 'its identifier runs', 'the default program now')
foreach ($type in $list) {
  $ext = [string]$type.ext; $progId = [string]$type.progId
  $named = (Read-Names $classes "$classesUnder$ext\OpenWithProgids") -contains $progId
  $mine = @(Read-Names $hkcu "$soft\Classes\$ext\OpenWithProgids" | Where-Object { $_ -like 'HeycysGallery.*' })
  $left += @($mine | ForEach-Object { "HKCU\$soft\Classes\$ext\OpenWithProgids\$_" })
  $command = Read-Value $classes "$classesUnder$progId\shell\open\command" ''
  $defaultName = [GalleryAssocCheck]::Ask($ext, $ASSOCSTR_FRIENDLYAPPNAME)
  $defaultId = [GalleryAssocCheck]::Ask($ext, $ASSOCSTR_PROGID)
  $defaultCommand = [GalleryAssocCheck]::Ask($ext, $ASSOCSTR_COMMAND)
  $isGallery = ($defaultId -like 'HeycysGallery.*') -or ($defaultCommand -match '\\Gallery(Open)?\.exe"? -- ')
  if ($named) { $candidates += 1 }
  # The program the command runs (GalleryOpen.exe since 0.5.4, Gallery.exe before): a command that runs nothing opens nothing
  if ($named -and $command -match '^"([^"]+)"' -and -not (Test-Path -LiteralPath $Matches[1])) { $gone += "$progId runs $($Matches[1]), which is not there" }
  if ($isGallery) { $defaults += 1 }
  $default = if ($defaultName -or $defaultId) { "$defaultName ($defaultId)" } else { '(none: the system asks)' }
  if ($isGallery) { $default += '  <- Gallery' }
  $runs = if ($command) { $command } elseif ($named) { '(no identifier)' } else { '-' }
  Write-Output ("{0,-10} {1,-10} {2,-40} {3}" -f $ext, $(if ($named) { 'yes' } else { 'no' }), $runs, $default)
}

$capabilities = "$soft\HeycysGallery\Capabilities"
$hasCapabilities = [bool]$hkcu.OpenSubKey($capabilities)
$registered = Read-Value $hkcu "$soft\RegisteredApplications" 'HeycysGallery'
$recorded = @(Read-Names $hkcu "$capabilities\FileAssociations")
Write-Output ''
Write-Output ("Capabilities (HKCU\$capabilities): " + $(if ($hasCapabilities) { "there, its record names $($recorded.Count) type(s)" } else { 'not there' }))
Write-Output ("RegisteredApplications\HeycysGallery (HKCU\$soft): " + $(if ($registered) { $registered } else { 'not there' }))
if (-not $Key) {
  $machine = Read-Value $hklm 'Software\RegisteredApplications' 'HeycysGallery'
  if ($machine) { Write-Output "RegisteredApplications\HeycysGallery (HKLM, which no Gallery installer writes): $machine" }
}

$identifiers = @(Read-Keys $hkcu "$soft\Classes" | Where-Object { $_ -like 'HeycysGallery.*' })
$left += @($identifiers | ForEach-Object { "HKCU\$soft\Classes\$_" })
if ($hasCapabilities) { $left += "HKCU\$capabilities" }
if ($registered) { $left += "HKCU\$soft\RegisteredApplications\HeycysGallery" }
foreach ($file in 'Gallery.exe', 'GalleryOpen.exe') {
  $application = Read-Value $hkcu "$soft\Classes\Applications\$file\shell\open\command" ''
  if ($application) { Write-Output "Classes\Applications\$file (the system makes it when Gallery is chosen in 'Choose another app'; left to it): $application" }
}

Write-Output ''
Write-Output ("Gallery is a candidate for $candidates of $($list.Count) type(s), the default program of $defaults" + $(if ($left.Count) { "; Gallery's registrations: $($left.Count) (identifiers $($identifiers.Count))" } else { "; nothing of Gallery's is registered" }))
if ($Expect -eq 'installed') {
  $ok = ($candidates -eq $list.Count) -and $hasCapabilities -and [bool]$registered -and ($gone.Count -eq 0)
  foreach ($each in $gone) { Write-Output "  $each" }
  Write-Output $(if ($ok) { 'as installed: yes' } else { 'as installed: NO' })
  exit $(if ($ok) { 0 } else { 1 })
}
if ($Expect -eq 'uninstalled') {
  $ok = ($candidates -eq 0) -and ($left.Count -eq 0)
  if (-not $ok) { foreach ($each in $left) { Write-Output "  left: $each" } }
  Write-Output $(if ($ok) { 'as uninstalled: yes' } else { 'as uninstalled: NO' })
  exit $(if ($ok) { 0 } else { 1 })
}
exit 0
