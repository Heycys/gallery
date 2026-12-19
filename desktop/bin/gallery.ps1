#!/usr/bin/env pwsh
# The gallery command the desktop app carries (see bin/gallery).
$here = Split-Path -Parent $MyInvocation.MyCommand.Definition
$node = Join-Path $here "..\node\node.exe"
$cli = Join-Path $here "..\gallery\bin\gallery.mjs"
if ($MyInvocation.ExpectingInput) { $input | & $node $cli @args } else { & $node $cli @args }
exit $LASTEXITCODE
