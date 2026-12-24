# The Windows installer's and uninstaller's helper (docs/desktop.md "The installer").
# nsis/installer.nsh runs it, hidden, with the machine's Windows PowerShell; it is carried inside the installer (the installer
# unpacks it to its own temporary folder) and into resources/installer/ (what the uninstaller runs). It reads what it needs from
# the environment, not from the command line, so that no path has to be quoted:
#   GALLERY_INSTDIR              the install folder it works on (Stop, Find)
#   GALLERY_BIN_DIR              the folder of the gallery commands, <install folder>\resources\bin (PathAdd, PathRemove)
#   GALLERY_INSTALLER_ENV_KEY    a test's: the subkey of HKCU PathAdd and PathRemove use instead of "Environment"
#   GALLERY_EXE                  the app's executable, <install folder>\Gallery.exe (AssocAdd, AssocCommands, AssocRemove)
#   GALLERY_ASSOC_TYPES          the list of the file types the system offers Gallery for, a copy of desktop/main/file-types.json
#                                (AssocAdd; AssocRemove reads it when it is there and still removes what its record names when not)
#   GALLERY_INSTALLER_LANG       zh or en: the language of the names AssocAdd writes (the installer's language; anything else is en)
#   GALLERY_INSTALLER_CLASSES_KEY  a test's: the subkey of HKCU AssocAdd and AssocRemove use instead of "Software" (its Classes,
#                                HeycysGallery and RegisteredApplications are the test's own; AssocCommands too)
# Actions (the exit code says what happened, the lines it prints are the installer's log):
#   Find        exit 1 when a program from the install folder runs, else 0
#   Stop        ends everything that runs from the install folder, gently first: the window is asked to close (so that it can save),
#               the background service is stopped with the app's own `gallery stop` (it drains its saves, and takes its announcement
#               and port away), and what is left of the folder's programs is ended. exit 0: nothing runs from the folder any more;
#               exit 1: something does (a service in the middle of a migration is never ended)
#   PathAdd     the commands folder at the end of the user's PATH (HKCU\Environment\Path), unless it is there already
#   PathRemove  the commands folder out of the user's PATH, if it is there
#   AssocAdd    Gallery made a candidate, and only a candidate, in the system's lists of programs for each file type of the list (the
#               Open with menu, the Default apps settings): under HKCU\Software, a program identifier Classes\HeycysGallery.<ext> (its
#               name, icon, the command "<opener>" -- "%1", an Application subkey), its name added to Classes\<ext>\OpenWithProgids (an
#               empty REG_NONE value, nothing else of the extension's key), HeycysGallery\Capabilities (its FileAssociations, ext =
#               identifier, is also the record of what this list registered) and RegisteredApplications' value HeycysGallery. Values
#               are set, no key is deleted and made again, so an update keeps the program the person chose; a type the record has and
#               the list no longer has is taken away as AssocRemove takes it. exit 2, nothing written: no executable, no list, or a list
#               that is not the one the build makes. exit 1: something could not be written (a key a security program or a policy
#               guards); that type is left as it was, every other is registered, and the last line names what was not
#               The opener is GalleryOpen.exe beside the app (it hands the file to the Gallery that runs, or starts Gallery.exe: desktop/
#               launcher/), when it is there and runs on this machine; else, and before 0.5.4, Gallery.exe itself. Everything below that
#               asks which install a command runs reads the two as one: the install whose folder they are in.
#   AssocCommands  the commands alone, set again: each identifier of Gallery's that runs this install is made to run what AssocAdd would
#               have it run now. The app asks for it when its GalleryOpen.exe is gone (desktop/main/opener.cjs: a security program took
#               it, a person deleted it), so that files open again; nothing else is written, and an install that registered nothing gets nothing
#   AssocRemove what AssocAdd made, and only that: each extension of the record and of the list loses the values of its OpenWithProgids
#               named HeycysGallery.<...>, and its default value only when that names one of them; every Classes key named
#               HeycysGallery.<...>; Classes\Applications\Gallery.exe and GalleryOpen.exe only when their command runs this very install;
#               RegisteredApplications' HeycysGallery only when it names this Capabilities; HeycysGallery\Capabilities, then
#               HeycysGallery itself when nothing else is in it. Two installs can be side by side: an identifier whose command runs
#               another install's Gallery.exe that is still there is that install's, and it, its names and the Capabilities and
#               RegisteredApplications that tell of it are left. Each piece is taken away on its own: one that cannot be does not
#               keep the others (exit 1, and the last line names it)
# Neither ever writes an extension's default program, touches the person's own choice of one (the record Explorer keeps of it),
# a URL protocol, or HKLM.
# The user's PATH is read as it is stored (its %VARIABLES% not expanded) and written back as it was, with its type, and only when
# something changed.
param(
  [Parameter(Mandatory = $true)][ValidateSet('Find', 'Stop', 'PathAdd', 'PathRemove', 'AssocAdd', 'AssocRemove', 'AssocCommands')][string]$Action,
  [int]$SelfPid = 0
)
$ErrorActionPreference = 'Stop'

function Say([string]$text) { Write-Output $text }

# The programs that run from the install folder (never this installer's own process).
function Running {
  $dir = $env:GALLERY_INSTDIR
  if (-not $dir) { return @() }
  $prefix = $dir.TrimEnd('\') + '\'
  return @(Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -and $_.ProcessId -ne $SelfPid -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
  })
}

function Names($processes) { return (($processes | ForEach-Object { $_.Name + ' ' + $_.ProcessId }) -join ', ') }

# Waits until nothing runs from the folder or `$seconds` pass; returns what still runs.
function WaitGone([double]$seconds, [string]$only = '') {
  $until = [DateTime]::UtcNow.AddSeconds($seconds)
  do {
    $left = Running
    if ($only) { $left = @($left | Where-Object { $_.Name -ieq $only }) }
    if ($left.Count -eq 0) { return @() }
    Start-Sleep -Milliseconds 250
  } while ([DateTime]::UtcNow -lt $until)
  return $left
}

function PathKey {
  $name = if ($env:GALLERY_INSTALLER_ENV_KEY) { $env:GALLERY_INSTALLER_ENV_KEY } else { 'Environment' }
  return [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($name)
}

# Does this PATH segment name the commands folder? (Its %VARIABLES% expanded, quotes and a closing \ ignored, case ignored.)
function SameFolder([string]$segment, [string]$bin) {
  $expanded = [Environment]::ExpandEnvironmentVariables($segment.Trim().Trim('"')).TrimEnd('\')
  return $expanded -ieq $bin
}

# ---- the file types (AssocAdd, AssocRemove) ----------------------------------------------------------------------------------
$Prefix = 'HeycysGallery.'      # every program identifier of Gallery's: HeycysGallery.<extension without its dot>, never renamed
$AppKey = 'HeycysGallery'       # Software\HeycysGallery\Capabilities, and RegisteredApplications' value
$AppUserModel = 'com.heycys.gallery'
$Hkcu = [Microsoft.Win32.Registry]::CurrentUser
$NoExpand = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames

function Refuse([string]$text) { Say $text; exit 2 }
function Ours([string]$name) { return $name -and $name.StartsWith($Prefix, [StringComparison]::OrdinalIgnoreCase) }

# HKCU\<this> holds Classes, HeycysGallery and RegisteredApplications: Software, or a test's own key.
function RegistryRoot {
  if ($env:GALLERY_INSTALLER_CLASSES_KEY) { return ([string]$env:GALLERY_INSTALLER_CLASSES_KEY).Trim('\') }
  return 'Software'
}

# The app's executable: a whole path to an .exe (one that is there, to add), with no % in it (a command's %1-like text is the shell's).
function ExePath([bool]$mustExist) {
  $exe = [string]$env:GALLERY_EXE
  if (-not $exe) { Refuse 'no executable given (GALLERY_EXE)' }
  if ($exe -notmatch '^([A-Za-z]:\\|\\\\)[^"%]+\.exe$') { Refuse "not a whole path to an .exe without % or quotes: $exe" }
  if ($mustExist -and -not (Test-Path -LiteralPath $exe -PathType Leaf)) { Refuse "the executable is not there: $exe" }
  return $exe
}

# The list (desktop/main/file-types.json): each entry an extension (a dot, lower case letters and digits), the identifier the build
# makes of it, a name in each language and, if any, the name of its document icon (lower case letters, digits and dashes: the
# resources\doc-icons\<name>.ico beside the app). To add (`$required`), a list that is missing or not that is refused before anything is
# written; to remove, it is only one of the two places the extensions come from, and a bad one is said and left out. Returns
# @{ types; why } (a function's output is its value: what it says is said by the caller).
function ReadTypes([bool]$required) {
  $file = [string]$env:GALLERY_ASSOC_TYPES
  $why = $null
  $types = @()
  if (-not $file) { $why = 'no list of file types given (GALLERY_ASSOC_TYPES)' }
  elseif (-not (Test-Path -LiteralPath $file -PathType Leaf)) { $why = "the list of file types is not there: $file" }
  else {
    try { $parsed = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($file, [Text.Encoding]::UTF8)) } catch { $parsed = $null }
    if ($null -eq $parsed) { $why = "the list of file types cannot be read: $file"; $parsed = @() }
    $seen = @{}
    foreach ($type in @($parsed)) {
      $ext = [string]$type.ext
      if ($ext -cnotmatch '^\.[a-z0-9]{1,16}$') { $why = "not an extension in the list: '$ext'"; break }
      if ([string]$type.progId -cne ($Prefix + $ext.Substring(1))) { $why = "${ext}: its identifier is not $Prefix$($ext.Substring(1))"; break }
      if (-not ([string]$type.names.zh) -or -not ([string]$type.names.en)) { $why = "${ext}: no name in each language"; break }
      if ($null -ne $type.icon -and [string]$type.icon -cnotmatch '^[a-z0-9-]{0,32}$') { $why = "${ext}: not the name of a document icon: '$([string]$type.icon)'"; break }
      if ($seen.ContainsKey($ext)) { $why = "${ext}: twice in the list"; break }
      $seen[$ext] = 1
      $types += $type
    }
    if (-not $why -and ($types.Count -lt 1 -or $types.Count -gt 100)) { $why = "the list of file types is not a list of 1 to 100: $file" }
  }
  if ($why -and $required) { Refuse $why }
  if ($why) { return @{ types = @(); why = $why } }
  return @{ types = $types; why = $null }
}

# What the last AssocAdd registered: Capabilities\FileAssociations, ext = identifier (the entries that look like Gallery's).
function Record([string]$root) {
  $found = @{}
  $key = $Hkcu.OpenSubKey("$root\$AppKey\Capabilities\FileAssociations")
  if ($key) {
    try {
      foreach ($name in $key.GetValueNames()) {
        $value = $key.GetValue($name, $null, $NoExpand)
        if ($name -match '^\.[A-Za-z0-9]{1,16}$' -and $value -is [string] -and (Ours $value)) { $found[$name.ToLowerInvariant()] = $value }
      }
    } finally { $key.Close() }
  }
  return $found
}

# A key's default value (and named values), made when missing; nothing else of the key is changed.
function SetValues([string]$path, [hashtable]$values) {
  $key = $Hkcu.CreateSubKey($path)
  try { foreach ($name in $values.Keys) { $key.SetValue($name, [string]$values[$name], [Microsoft.Win32.RegistryValueKind]::String) } } finally { $key.Close() }
}

# One piece of the work, on its own: what it throws (a key that refuses writing) is said, its name kept for the last line and the exit
# code, and the rest goes on. A piece that must know whether another succeeded has that one leave a mark as the last thing it does.
$Failed = New-Object Collections.ArrayList
function Attempt([string]$what, [scriptblock]$piece) {
  try { & $piece } catch { if (-not $Failed.Contains($what)) { [void]$Failed.Add($what) }; Say ($what + ': ' + $_.Exception.GetBaseException().Message) }
}
function Finish {
  if ($Failed.Count -eq 0) { exit 0 }
  Say ('associations: could not be done: ' + ($Failed -join ', '))
  exit 1
}

# A key and what is below it taken away. (.NET's own says nothing when the key may not be written: it is looked for again.)
function RemoveTree([string]$path) {
  $Hkcu.DeleteSubKeyTree($path, $false)
  $left = $Hkcu.OpenSubKey($path)
  if ($left) { $left.Close(); throw "the key could not be deleted: HKCU\$path" }
}

# One extension's mentions of Gallery taken away: the values of its OpenWithProgids named HeycysGallery.<...>, and its default value
# when that names one of Gallery's identifiers (which would point at nothing once they go), but not those of an identifier in `$keep`.
# The rest of its key, the OpenWithProgids key itself (another program's, maybe) and the values of other programs stay. Each of the two
# keys is opened for writing only when it has something to take away: the one may refuse it and the other not.
function Unoffer([string]$root, [string]$ext, [hashtable]$keep = @{}) {
  if ($ext -cnotmatch '^\.[a-z0-9]{1,16}$') { return }
  $path = "$root\Classes\$ext"
  $with = $Hkcu.OpenSubKey("$path\OpenWithProgids")
  if ($with) {
    try { $names = @($with.GetValueNames() | Where-Object { (Ours $_) -and -not $keep.ContainsKey($_) }) } finally { $with.Close() }
    if ($names.Count -gt 0) {
      $with = $Hkcu.OpenSubKey("$path\OpenWithProgids", $true)
      try { foreach ($name in $names) { $with.DeleteValue($name, $false) } } finally { $with.Close() }
    }
  }
  $key = $Hkcu.OpenSubKey($path)
  if (-not $key) { return }
  try { $default = $key.GetValue('', $null, $NoExpand) } finally { $key.Close() }
  if ($default -is [string] -and (Ours $default) -and -not $keep.ContainsKey($default)) {
    $key = $Hkcu.OpenSubKey($path, $true)
    try { $key.DeleteValue('', $false) } finally { $key.Close() }
    Say "${ext}: its default value $default taken away"
  }
}

# The program a command line runs: its first part, in quotes or up to the first space (%VARIABLES% expanded).
function ProgramOf([string]$command) {
  $text = [Environment]::ExpandEnvironmentVariables([string]$command).Trim()
  if ($text.StartsWith('"')) { $end = $text.IndexOf('"', 1); if ($end -lt 0) { return '' }; return $text.Substring(1, $end - 1) }
  $space = $text.IndexOf(' ')
  if ($space -lt 0) { return $text }
  return $text.Substring(0, $space)
}

# Are the two the same file? (Their case, a short name, a .. or a doubled \ in one of them make no difference.)
function SameProgram([string]$a, [string]$b) {
  try { return [IO.Path]::GetFullPath($a) -ieq [IO.Path]::GetFullPath($b) } catch { return $false }
}

# What the system runs to open a file (desktop/launcher/): beside the app's executable, since 0.5.4.
$OpenerName = 'GalleryOpen.exe'

# The Gallery.exe of the install a command's program belongs to: beside it when the program is the opener, else the program itself. The
# opener's own file need not be there.
function AppOf([string]$program) {
  if ($program -match '^(.+\\)GalleryOpen\.exe$') { return $Matches[1] + 'Gallery.exe' }
  return $program
}

# What a file's command runs in the install of `$exe`: the opener when it is there and runs on this machine (it is started once, told only
# to answer: a policy or a security program may stop an unknown program), else the app. Returns @{ program; why }.
function Opener([string]$exe) {
  $file = Join-Path (Split-Path -Parent $exe) $OpenerName
  if (-not [IO.File]::Exists($file)) { return @{ program = $exe; why = "no $file" } }
  $why = $null
  try {
    $start = New-Object Diagnostics.ProcessStartInfo $file, '--gallery-open-check'
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $check = [Diagnostics.Process]::Start($start)
    if (-not $check.WaitForExit(20000)) { $why = "$file did not answer in 20 s"; try { $check.Kill() } catch { } }
    elseif ($check.ExitCode -ne 64) { $why = "$file does not run here (exit $($check.ExitCode))" }
  } catch { $why = "$file does not run here: " + $_.Exception.GetBaseException().Message }
  if ($why) { return @{ program = $exe; why = $why } }
  return @{ program = $file; why = $null }
}
function CommandOf([string]$program) { return ('"' + $program + '" -- "%1"') }

# The executable of another install that an identifier of Gallery's runs, or '' when it runs this one, nothing, or a file that is not
# there any more. Two installs can be side by side (one for every user, one for this person alone); the identifiers are one set, the
# last one's that registered, and that one may be the one that stays.
function OtherInstall([string]$root, [string]$id, [string]$exe) {
  $key = $Hkcu.OpenSubKey("$root\Classes\$id\shell\open\command")
  if (-not $key) { return '' }
  try { $runs = AppOf (ProgramOf ([string]$key.GetValue(''))) } finally { $key.Close() }
  if ($runs -notmatch '^([A-Za-z]:\\|\\\\)' -or (SameProgram $runs $exe) -or -not [IO.File]::Exists($runs)) { return '' }
  return $runs
}

switch ($Action) {
  'Find' {
    if ((Running).Count -gt 0) { exit 1 }
    exit 0
  }
  'Stop' {
    $dir = $env:GALLERY_INSTDIR
    $found = Running
    if ($found.Count -eq 0) { Say 'nothing runs from the install folder'; exit 0 }
    Say ('running: ' + (Names $found))

    # 1. The window: asked to close, so that what it holds is saved (a hidden window, or none, has nothing to ask).
    $asked = 0
    foreach ($app in @($found | Where-Object { $_.Name -ieq 'Gallery.exe' })) {
      try { if ([Diagnostics.Process]::GetProcessById($app.ProcessId).CloseMainWindow()) { $asked++ } } catch { }
    }
    if ($asked -gt 0) {
      $left = WaitGone 8 'Gallery.exe'
      Say ('the window was asked to close: ' + $(if ($left.Count -eq 0) { 'it did' } else { 'it did not in 8 s' }))
    }

    # 2. The background service (a node.exe of the folder): stopped by the app's own command, which is the way an Agent
    # stops it and the way the service finishes its saves. Only when one of the folder's own runs: another install's service
    # (the npm package's, for one) is not the installer's to stop.
    $busy = $false
    $node = Join-Path $dir 'resources\node\node.exe'
    $cli = Join-Path $dir 'resources\gallery\bin\gallery.mjs'
    if ((Test-Path -LiteralPath $node) -and (Test-Path -LiteralPath $cli) -and @(Running | Where-Object { $_.Name -ieq 'node.exe' }).Count -gt 0) {
      $start = New-Object Diagnostics.ProcessStartInfo $node
      $start.Arguments = '"' + $cli + '" stop'
      $start.UseShellExecute = $false
      $start.CreateNoWindow = $true
      $start.RedirectStandardOutput = $true
      $start.RedirectStandardError = $true
      $stop = [Diagnostics.Process]::Start($start)
      if ($stop.WaitForExit(40000)) {
        $said = (($stop.StandardOutput.ReadToEnd() + ' ' + $stop.StandardError.ReadToEnd()) -replace '\s+', ' ').Trim()
        Say ("gallery stop (exit $($stop.ExitCode)): $said")
      } else {
        try { $stop.Kill() } catch { }
        $busy = $true
        Say 'gallery stop did not finish in 40 s (a service in the middle of a migration is not ended)'
      }
    }

    # 3. What is left of the folder's programs. A keeper starts a crashed server again, so everything goes in one pass, until nothing is left.
    if (-not $busy) {
      for ($round = 0; $round -lt 6; $round++) {
        $left = WaitGone 3
        if ($left.Count -eq 0) { break }
        Say ('ended: ' + (Names $left))
        foreach ($each in $left) { try { Stop-Process -Id $each.ProcessId -Force } catch { } }
        Start-Sleep -Milliseconds 500
      }
    }
    $left = Running
    if ($left.Count -gt 0) { Say ('still running: ' + (Names $left)); exit 1 }
    Say 'nothing runs from the install folder any more'
    exit 0
  }
  { $_ -in 'PathAdd', 'PathRemove' } {
    $bin = ([string]$env:GALLERY_BIN_DIR).TrimEnd('\')
    if (-not $bin) { Say 'no commands folder given'; exit 2 }
    $key = PathKey
    try {
      $raw = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      $kind = if ($null -eq $raw) { [Microsoft.Win32.RegistryValueKind]::ExpandString } else { $key.GetValueKind('Path') }
      $parts = if ($raw) { @(([string]$raw) -split ';') } else { @() }
      $has = @($parts | Where-Object { $_ -and (SameFolder $_ $bin) }).Count -gt 0
      if ($Action -eq 'PathAdd') {
        if ($has) { Say "PATH has $bin already"; exit 0 }
        $value = if ($raw) { ([string]$raw).TrimEnd(';') + ';' + $bin } else { $bin }
        $key.SetValue('Path', $value, $kind)
        Say "PATH: added $bin"
      } else {
        if (-not $has) { Say "PATH has no $bin"; exit 0 }
        $value = (@($parts | Where-Object { -not ($_ -and (SameFolder $_ $bin)) }) -join ';')
        $key.SetValue('Path', $value, $kind)
        Say "PATH: removed $bin"
      }
    } finally {
      $key.Close()
    }
    exit 0
  }
  'AssocAdd' {
    # Everything is checked before anything is written.
    $exe = ExePath $true
    $types = (ReadTypes $true).types
    $root = RegistryRoot
    $zh = ([string]$env:GALLERY_INSTALLER_LANG) -ieq 'zh'
    # "View and edit Markdown, web pages, tables and data files", in Chinese (this file is ASCII: Windows PowerShell reads a script
    # without a byte order mark in the system's code page).
    $description = if ($zh) { [regex]::Unescape('\u67e5\u770b\u548c\u7f16\u8f91 Markdown\u3001\u7f51\u9875\u3001\u8868\u683c\u548c\u6570\u636e\u6587\u4ef6') } else { 'View and edit Markdown, web pages, tables and data files' }
    $capabilities = "$root\$AppKey\Capabilities"
    # Each type's document icon: the one of its format the installer put beside the app (resources\doc-icons\<name>.ico), else the app's own.
    $icons = Join-Path (Split-Path -Parent $exe) 'resources\doc-icons'
    $opener = Opener $exe
    if ($opener.why) { Say "associations: $($opener.why): files are opened by the app itself" }
    $command = CommandOf $opener.program
    $wanted = @{}
    foreach ($type in $types) { $wanted[[string]$type.ext] = [string]$type.progId }

    # 1. What the last list registered and this one does not: taken away as AssocRemove takes it. One that cannot be is left whole, in
    # the record too, so that the next update or the uninstall finds it.
    $before = @{}
    Attempt "$AppKey\Capabilities" { $found = Record $root; foreach ($ext in $found.Keys) { $before[$ext] = $found[$ext] } }
    $stuck = @{}
    foreach ($ext in @($before.Keys)) {
      if ($wanted.ContainsKey($ext)) { continue }
      $stuck[$ext] = 1
      Attempt $ext {
        Unoffer $root $ext
        $old = $before[$ext]
        if ((Ours $old) -and -not ($wanted.Values -contains $old)) { RemoveTree "$root\Classes\$old" }
        $stuck.Remove($ext)
        Say "associations: $ext is no longer offered"
      }
    }

    # 2. Each type: its identifier (set value by value: a key that is there keeps what else it holds) and its name in OpenWithProgids
    # (written only when it is not there). One that cannot be written is left as it was: what an earlier version registered stays (the
    # person may have chosen it), and an identifier begun just now goes again.
    $offered = @{}
    foreach ($type in $types) {
      $ext = [string]$type.ext
      $id = [string]$type.progId
      $name = if ($zh) { [string]$type.names.zh } else { [string]$type.names.en }
      Attempt $ext {
        $there = $Hkcu.OpenSubKey("$root\Classes\$id")
        if ($there) { $there.Close() }
        try {
          SetValues "$root\Classes\$id" @{ '' = $name; 'FriendlyTypeName' = $name; 'AppUserModelID' = $AppUserModel }
          $icon = '"' + $exe + '",0'
          $named = [string]$type.icon
          if ($named) {
            $file = Join-Path $icons ($named + '.ico')
            if ([IO.File]::Exists($file)) { $icon = '"' + $file + '",0' } else { Say "associations: ${ext}: no $file, the app's icon instead" }
          }
          SetValues "$root\Classes\$id\DefaultIcon" @{ '' = $icon }
          SetValues "$root\Classes\$id\shell\open\command" @{ '' = $command }
          SetValues "$root\Classes\$id\Application" @{ 'ApplicationName' = 'Gallery'; 'ApplicationDescription' = $description; 'ApplicationIcon' = ($exe + ',0'); 'AppUserModelId' = $AppUserModel }
          $with = $Hkcu.OpenSubKey("$root\Classes\$ext\OpenWithProgids")
          $has = $false
          if ($with) { try { $has = $with.GetValueNames() -contains $id } finally { $with.Close() } }
          if (-not $has) {
            $with = $Hkcu.CreateSubKey("$root\Classes\$ext\OpenWithProgids")
            try { $with.SetValue($id, [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None) } finally { $with.Close() }
          }
        } catch {
          if (-not $there) { try { RemoveTree "$root\Classes\$id" } catch { } }
          throw
        }
        $offered[$ext] = $id
      }
    }

    # 3. The Capabilities the Default apps settings read, whose FileAssociations is the record of what is registered: the types above, and
    # what it already said of those that could not be written or taken away. With no type registered there is nothing to list Gallery for.
    if ($offered.Count -gt 0) {
      Attempt "$AppKey\Capabilities" {
        SetValues $capabilities @{ 'ApplicationName' = 'Gallery'; 'ApplicationDescription' = $description; 'ApplicationIcon' = ($exe + ',0') }
        $record = $Hkcu.CreateSubKey("$capabilities\FileAssociations")
        try {
          foreach ($name in $record.GetValueNames()) { if (-not $wanted.ContainsKey($name) -and -not $stuck.ContainsKey($name)) { $record.DeleteValue($name, $false) } }
          foreach ($ext in $offered.Keys) { $record.SetValue($ext, $offered[$ext], [Microsoft.Win32.RegistryValueKind]::String) }
        } finally { $record.Close() }
        SetValues "$root\RegisteredApplications" @{ $AppKey = $capabilities }
      }
    }
    Say ("associations: Gallery offered for " + $offered.Count + " types (" + (@($types | ForEach-Object { [string]$_.ext } | Where-Object { $offered.ContainsKey($_) }) -join ' ') + "), " + $(if ($zh) { 'zh' } else { 'en' }) + " names, run by $($opener.program)")
    Finish
  }
  'AssocCommands' {
    $exe = ExePath $true
    $root = RegistryRoot
    $opener = Opener $exe
    if ($opener.why) { Say "associations: $($opener.why): files are opened by the app itself" }
    $command = CommandOf $opener.program
    $ids = @()
    $classes = $Hkcu.OpenSubKey("$root\Classes")
    if ($classes) { try { $ids = @($classes.GetSubKeyNames() | Where-Object { Ours $_ }) } finally { $classes.Close() } }
    $set = @{}
    foreach ($id in $ids) {
      Attempt $id {
        $path = "$root\Classes\$id\shell\open\command"
        $key = $Hkcu.OpenSubKey($path)
        if ($key) {
          try { $now = [string]$key.GetValue('', '', $NoExpand) } finally { $key.Close() }
          if ($now -cne $command -and (SameProgram (AppOf (ProgramOf $now)) $exe)) { SetValues $path @{ '' = $command }; $set[$id] = 1 }
        }
      }
    }
    Say ("associations: " + $set.Count + " of " + $ids.Count + " commands set again, run by $($opener.program)")
    Finish
  }
  'AssocRemove' {
    $exe = ExePath $false
    $root = RegistryRoot
    $capabilities = "$root\$AppKey\Capabilities"
    $exts = @{}
    Attempt "$AppKey\Capabilities" { foreach ($ext in (Record $root).Keys) { $exts[$ext] = 1 } }
    $list = ReadTypes $false
    if ($list.why) { Say "$($list.why) (the record alone says what to take away)" }
    foreach ($type in $list.types) { $exts[[string]$type.ext] = 1 }

    # Every identifier of Gallery's (the prefix is Gallery's own), but those that run another install that is still there.
    $ids = @()
    $classes = $Hkcu.OpenSubKey("$root\Classes")
    if ($classes) { try { $ids = @($classes.GetSubKeyNames() | Where-Object { Ours $_ }) } finally { $classes.Close() } }
    $keep = @{}
    foreach ($id in $ids) { Attempt $id { $other = OtherInstall $root $id $exe; if ($other) { $keep[$id] = $other } } }
    if ($keep.Count -gt 0) { Say ("associations: " + $keep.Count + " identifiers of another install that is still there: left (" + (@($keep.Values | Sort-Object -Unique) -join ', ') + ")") }

    # Each piece on its own: this is the last run there is, so what one key refuses must not keep the rest.
    $sorted = @($exts.Keys | Sort-Object)
    foreach ($ext in $sorted) { Attempt $ext { Unoffer $root $ext $keep } }
    $gone = @{}
    foreach ($id in $ids) { if (-not $keep.ContainsKey($id)) { Attempt $id { RemoveTree "$root\Classes\$id"; $gone[$id] = 1 } } }

    # Applications\Gallery.exe and Applications\GalleryOpen.exe are any program of that file name's (the system makes one when a person
    # picks it in Open with): taken away only when it runs this very install.
    foreach ($file in @([IO.Path]::GetFileName($exe), $OpenerName)) {
      Attempt "Applications\$file" {
        $application = $Hkcu.OpenSubKey("$root\Classes\Applications\$file\shell\open\command")
        if ($application) {
          try { $runs = ProgramOf ([string]$application.GetValue('')) } finally { $application.Close() }
          if ($runs -and (SameProgram (AppOf $runs) $exe)) { RemoveTree "$root\Classes\Applications\$file"; Say "Classes\Applications\$file (it ran $runs) taken away" }
          else { Say "Classes\Applications\$file runs another program ($runs): left" }
        }
      }
    }

    if ($keep.Count -gt 0) {
      # The other install's: its record without what went, and its icon its own (this install's, when a type could not be moved to this one).
      Attempt "$AppKey\Capabilities" {
        $key = $Hkcu.OpenSubKey($capabilities, $true)
        if ($key) {
          try { if ([string]$key.GetValue('ApplicationIcon') -ieq ($exe + ',0')) { $key.SetValue('ApplicationIcon', (@($keep.Values)[0] + ',0'), [Microsoft.Win32.RegistryValueKind]::String) } } finally { $key.Close() }
        }
        $record = $Hkcu.OpenSubKey("$capabilities\FileAssociations", $true)
        if ($record) {
          try { foreach ($name in $record.GetValueNames()) { $id = [string]$record.GetValue($name); if ((Ours $id) -and -not $keep.ContainsKey($id)) { $record.DeleteValue($name, $false) } } } finally { $record.Close() }
        }
      }
    } else {
      Attempt 'RegisteredApplications' {
        $registered = $Hkcu.OpenSubKey("$root\RegisteredApplications")
        if ($registered) {
          try { $value = $registered.GetValue($AppKey, $null, $NoExpand) } finally { $registered.Close() }
          if ($value -is [string] -and $value -ieq $capabilities) {
            $registered = $Hkcu.OpenSubKey("$root\RegisteredApplications", $true)
            try { $registered.DeleteValue($AppKey, $false) } finally { $registered.Close() }
          } elseif ($null -ne $value) { Say "RegisteredApplications\$AppKey names another place ($value): left" }
        }
      }
      Attempt "$AppKey\Capabilities" {
        RemoveTree $capabilities
        $app = $Hkcu.OpenSubKey("$root\$AppKey")
        if ($app) {
          try { $empty = ($app.SubKeyCount -eq 0 -and $app.ValueCount -eq 0) } finally { $app.Close() }
          if ($empty) { $Hkcu.DeleteSubKey("$root\$AppKey", $false) }
        }
      }
    }
    Say ("associations: taken away: " + $gone.Count + " of " + $ids.Count + " identifiers, looked for under " + $exts.Count + " extensions")
    Finish
  }
}
