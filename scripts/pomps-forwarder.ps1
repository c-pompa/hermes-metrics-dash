# Pomps metrics forwarder (Windows)
# Installs/runs forwarder so Benchmark gets native CPU/mem/power from Pomps.
#
# Target machine: pomps-pc @ 10.88.1.235 (RTX 5080, LM Studio).
# Do NOT install on homelab-pc @ 10.88.1.168 (different GPU box; no LMS).
# SSH to .235 is not configured yet — run this on the Pomps desktop, or
# download http://10.88.1.208:8899/static/pomps-metrics-forwarder.zip
#
# Usage (PowerShell as the LM Studio user on .235):
#   cd C:\Users\<you>\hermes-metrics-dash
#   .\scripts\pomps-forwarder.ps1 -Install
#   .\scripts\pomps-forwarder.ps1 -Start

param(
  [switch]$Install,
  [switch]$Start,
  [switch]$Stop,
  [string]$DashUrl = "http://10.88.1.208:8899",
  [string]$HostLabel = "Pomps",
  # Flat zip layout puts this script next to forwarder.py; repo layout uses scripts/.
  [string]$RepoRoot = ""
)

$ErrorActionPreference = "Stop"
if (-not $RepoRoot) {
  if (Test-Path (Join-Path $PSScriptRoot "forwarder.py")) {
    $RepoRoot = $PSScriptRoot
  } else {
    $RepoRoot = Split-Path -Parent $PSScriptRoot
  }
}

$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCmd) { $pythonCmd = Get-Command python3 -ErrorAction SilentlyContinue }
if (-not $pythonCmd) { throw "python/python3 not found on PATH" }
$python = $pythonCmd.Source

$forwarder = Join-Path $RepoRoot "forwarder.py"
if (-not (Test-Path $forwarder)) { throw "missing $forwarder (RepoRoot=$RepoRoot)" }

$logDir = Join-Path $env:USERPROFILE ".hermes\logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$taskName = "HermesMetricsForwarder"

function Start-ForwarderProcess {
  $env:METRICS_DASH_URL = $DashUrl
  $env:METRICS_HOST_LABEL = $HostLabel
  $outLog = Join-Path $logDir "metricsfwd.log"
  $errLog = Join-Path $logDir "metricsfwd.err.log"
  Start-Process -FilePath $python -ArgumentList "`"$forwarder`"" `
    -WorkingDirectory $RepoRoot -WindowStyle Hidden `
    -RedirectStandardOutput $outLog -RedirectStandardError $errLog
  Write-Host "Started forwarder host=$HostLabel -> $DashUrl"
}

if ($Install) {
  $action = New-ScheduledTaskAction -Execute $python -Argument "`"$forwarder`"" -WorkingDirectory $RepoRoot
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  $settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $envPairs = @(
    New-ScheduledTaskEnvironmentVariable -Name "METRICS_DASH_URL" -Value $DashUrl
    New-ScheduledTaskEnvironmentVariable -Name "METRICS_HOST_LABEL" -Value $HostLabel
  ) 2>$null
  # Environment variables on tasks vary by Windows version — set via a wrapper cmd.
  $wrapper = Join-Path $logDir "run-metricsfwd.cmd"
  @"
@echo off
set METRICS_DASH_URL=$DashUrl
set METRICS_HOST_LABEL=$HostLabel
"$python" "$forwarder"
"@ | Set-Content -Path $wrapper -Encoding ASCII
  $action = New-ScheduledTaskAction -Execute $wrapper
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Host "Installed scheduled task $taskName"
}

if ($Stop) {
  Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='python3.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*forwarder.py*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Write-Host "Stopped forwarder processes"
}

if ($Start -or (-not $Install -and -not $Stop -and -not $Start)) {
  Start-ForwarderProcess
}
