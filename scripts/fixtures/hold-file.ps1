param([string]$Target, [int]$HoldMilliseconds = 700)
$ErrorActionPreference = 'Stop'
# A normal reader that intentionally does not grant FILE_SHARE_DELETE.
# Only the test's temporary file is opened; no process is terminated.
$stream = [System.IO.File]::Open($Target, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
try {
  Write-Output ('LOCKED ' + $PID)
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds $HoldMilliseconds
} finally { $stream.Dispose() }
