# Run ON the Windows machine in PowerShell (manual path; the Ops Timeline
# plugin's "Find machines" command does the same over SSH).
# Usage:
#   Expand the zip, then:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\INSTALL.ps1
$ErrorActionPreference = "Stop"
$root = Join-Path $env:USERPROFILE "hermes-metrics-dash"
New-Item -ItemType Directory -Force -Path $root | Out-Null
Copy-Item -Force "$PSScriptRoot\forwarder.py" $root
Copy-Item -Force "$PSScriptRoot\benchmark.py" $root
Copy-Item -Force "$PSScriptRoot\pomps-forwarder.ps1" (Join-Path $root "pomps-forwarder.ps1")
Set-Location $root
$env:METRICS_DASH_URL = "http://100.73.11.35:8899"
$env:METRICS_HOST_LABEL = "Pomps"
$lms = Join-Path $env:USERPROFILE ".lmstudio\bin\lms.exe"
if (Test-Path $lms) { $env:LMS_BIN = $lms }

Write-Host "Installing from $root"
& powershell -NoProfile -ExecutionPolicy Bypass -File .\pomps-forwarder.ps1 -Install -Start
Start-Sleep -Seconds 2
$log = Join-Path $env:USERPROFILE ".hermes\logs\metricsfwd.log"
$err = Join-Path $env:USERPROFILE ".hermes\logs\metricsfwd.err.log"
if (Test-Path $log) { Write-Host "LOG:"; Get-Content $log -Tail 5 } else { Write-Host "NO_LOG yet" }
if (Test-Path $err) { Write-Host "ERR:"; Get-Content $err -Tail 20 }
$proc = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like "*forwarder.py*" }
if ($proc) { Write-Host "RUNNING pid=$($proc.ProcessId)" } else { Write-Host "NOT_RUNNING" }
Write-Host "Done."
